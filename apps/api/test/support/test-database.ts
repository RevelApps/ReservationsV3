import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { Client } from 'pg';

/**
 * One isolated, migrated PostgreSQL database per test file (block B03;
 * docs/testing/TEST-STRATEGY.md § Test databases).
 *
 * - Default: a Testcontainers PostgreSQL 16 container of its own (CI).
 * - With TEST_DATABASE_ADMIN_URL: a uniquely named database on that server,
 *   for machines without Docker. The URL needs a role that may create
 *   databases and roles; never point it at a shared or production server.
 *
 * Migrations run through dbmate (the only migration tool). Every run also
 * gets its own LOGIN role that is a member of guestit_app, so tests connect
 * exactly as the application does.
 */
export interface TestDatabase {
  /** Database name, unique per run. */
  name: string;
  /** Connection as the migration role (owner, DDL). */
  migrationUrl: string;
  /** Connection as the run's application login (member of guestit_app). */
  appUrl: string;
  /** Name of that login role. */
  appRole: string;
  stop(): Promise<void>;
}

const ROOT = resolve(__dirname, '../../../..');
const POSTGRES_IMAGE = 'postgres:16.15-alpine';

export function dbmate(url: string, ...args: string[]): string {
  const result = spawnSync(
    'npx',
    ['--no-install', 'dbmate', '--migrations-dir', resolve(ROOT, 'db/migrations'), '--no-dump-schema', ...args],
    // The URL travels in the environment, not on the command line.
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: url } },
  );
  if (result.status !== 0) {
    throw new Error(`dbmate ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return `${result.stdout}${result.stderr}`;
}

function withDatabase(url: string, database: string, user?: { name: string; password: string }): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  if (user) {
    parsed.username = user.name;
    parsed.password = user.password;
  }
  if (!parsed.searchParams.has('sslmode')) parsed.searchParams.set('sslmode', 'disable');
  return parsed.toString();
}

async function run(url: string, statements: string[]): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
}

const suffix = () => randomBytes(6).toString('hex');

// Roles are cluster-wide: on a shared server (TEST_DATABASE_ADMIN_URL) runs
// that migrate or roll back must not interleave, or one run could drop
// guestit_app while another is granting to it. Advisory locks are scoped to
// one database, so the lock is held on the admin URL's database.
const SERVER_LOCK = 4_202_603;

export async function withServerLock<T>(work: () => Promise<T> | T): Promise<T> {
  const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
  if (!adminUrl) return work();
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [SERVER_LOCK]);
    return await work();
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [SERVER_LOCK]).catch(() => undefined);
    await client.end();
  }
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const id = suffix();
  const name = `guestit_test_${id}`;
  const appRole = `guestit_test_app_${id}`;
  const password = randomBytes(18).toString('base64url');

  const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
  let serverUrl: string;
  let stopServer: () => Promise<void>;

  if (adminUrl) {
    await run(adminUrl, [`CREATE DATABASE "${name}"`]);
    serverUrl = adminUrl;
    stopServer = () => run(adminUrl, [`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`]);
  } else {
    const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
    const container = await new PostgreSqlContainer(POSTGRES_IMAGE).withDatabase(name).start();
    serverUrl = container.getConnectionUri();
    stopServer = async () => {
      await container.stop();
    };
  }

  const migrationUrl = withDatabase(serverUrl, name);
  try {
    await withServerLock(() => dbmate(migrationUrl, 'up'));
    await run(migrationUrl, [
      `CREATE ROLE "${appRole}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
      `GRANT guestit_app TO "${appRole}"`,
    ]);
  } catch (error) {
    await stopServer();
    throw error;
  }

  return {
    name,
    migrationUrl,
    appUrl: withDatabase(serverUrl, name, { name: appRole, password }),
    appRole,
    async stop() {
      await stopServer();
      // Roles are cluster-wide; on a shared server remove the run's login.
      if (adminUrl) await run(adminUrl, [`DROP ROLE IF EXISTS "${appRole}"`]);
    },
  };
}

/** Runs SQL as the migration role (test set-up only). */
export function asMigrator(db: TestDatabase, statements: string[]): Promise<void> {
  return run(db.migrationUrl, statements);
}

/** A connected client as the application login; the caller ends it. */
export async function appClient(db: TestDatabase): Promise<Client> {
  const client = new Client({ connectionString: db.appUrl });
  await client.connect();
  return client;
}
