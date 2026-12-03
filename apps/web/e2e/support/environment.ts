import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import pg from 'pg';

/**
 * The end-to-end environment of block B16: a throwaway PostgreSQL database
 * (TEST_DATABASE_ADMIN_URL on machines without Docker, Testcontainers
 * otherwise — as the api's integration tests), migrated with dbmate, the
 * demo seed, fixture staff, and the built api on API_PORT. The web preview
 * proxies /api to it. Passwords are random per run and live only in
 * test-results/ (git-ignored). Block B30 adds the storage and scanner
 * doubles (file-doubles.mjs) for attachments.
 */
export const ROOT = resolve(import.meta.dirname, '../../../..');
const STATE = resolve(import.meta.dirname, '../../test-results/e2e-environment.json');
export const API_PORT = Number(process.env.E2E_API_PORT ?? 3100);
/** The mail catcher (block B37): an SMTP sink on this port, every message appended to MAIL_FILE. */
export const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? 3125);
const MAIL_FILE = resolve(import.meta.dirname, '../../test-results/e2e-mail.jsonl');
/** The storage and scanner doubles of block B30 (file-doubles.mjs). */
export const STORAGE_PORT = Number(process.env.E2E_STORAGE_PORT ?? 3190);
export const SCANNER_PORT = Number(process.env.E2E_SCANNER_PORT ?? 3191);
const STORAGE_ENV = {
  OBJECT_STORAGE_ENDPOINT: `http://127.0.0.1:${STORAGE_PORT}`,
  OBJECT_STORAGE_REGION: 'eu-central-1',
  OBJECT_STORAGE_BUCKET_QUARANTINE: 'guestit-quarantine',
  OBJECT_STORAGE_BUCKET_CLEAN: 'guestit-clean',
  OBJECT_STORAGE_ACCESS_KEY: 'e2e',
  OBJECT_STORAGE_SECRET_KEY: 'e2e',
};
/** The web preview the public links lead to (playwright.config.ts; HTTPS for WebKit, block B26). */
export const WEB_BASE_URL = `${process.env.E2E_HTTPS === '1' ? 'https' : 'http'}://localhost:${process.env.E2E_WEB_PORT ?? 4173}`;
/**
 * Block B36: the simulated messaging provider (never in production; register
 * DR-06, DR-100 a) for the api and the worker, and the secret its webhook is
 * signed with — a test value of this throwaway environment only.
 */
export const MESSAGING_WEBHOOK_SECRET = 'e2e-messaging-webhook-secret-of-32-characters';
const MESSAGING_ENV = { MESSAGING_PROVIDER: 'simulated', MESSAGING_WEBHOOK_SECRET };

export interface Person {
  email: string;
  name: string;
  password: string;
}

export interface Environment {
  pid: number;
  /** The mail catcher's process (block B37). */
  mailPid: number;
  /** The storage and scanner doubles' process (block B30). */
  filesPid: number;
  /** Connection strings of the throwaway database: the application login (RLS) and the owner. */
  appUrl: string;
  ownerUrl: string;
  database: string;
  adminUrl: string | null;
  containerId: string | null;
  appRole: string;
  people: { admin: Person; manager: Person; host: Person & { pin: string }; floorStaff: Person };
  locations: { utrecht: string; amersfoort: string };
  /** Business dates (Europe/Amsterdam) of block B17: the flows, and the day with 1,000 reservations. */
  dates: { flow: string; busy: string };
}

export function readEnvironment(): Environment {
  return JSON.parse(readFileSync(STATE, 'utf8')) as Environment;
}

const ARGON2ID = 2; // Algorithm.Argon2id (a const enum in @node-rs/argon2)
const secret = () => randomBytes(15).toString('base64url');

function withDatabase(url: string, database: string, user?: { name: string; password: string }) {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  if (user) {
    parsed.username = user.name;
    parsed.password = user.password;
  }
  if (!parsed.searchParams.has('sslmode')) parsed.searchParams.set('sslmode', 'disable');
  return parsed.toString();
}

export async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(
  url: string,
  text: string,
  values: unknown[] = [],
) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(text, values)).rows;
  } finally {
    await client.end();
  }
}

function run(command: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

async function waitForApi(child: ChildProcess) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`the api exited with ${child.exitCode}`);
    try {
      const res = await fetch(`http://localhost:${API_PORT}/health/ready`);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('the api did not become ready');
}

/** Adds an active staff member with a password (and optionally a PIN) directly, as the seed does. */
async function addPerson(
  url: string,
  person: Person,
  membership: { organisationId: string; locationId: string | null; role: string },
  pin?: string,
) {
  const [user] = await sql<{ id: string }>(
    url,
    `INSERT INTO user_ (email, name, locale, email_verified_at) VALUES ($1, $2, 'nl', now()) RETURNING id`,
    [person.email, person.name],
  );
  await sql(url, 'INSERT INTO password_credential (user_id, password_hash) VALUES ($1, $2)', [
    user!.id,
    await hash(person.password, { algorithm: ARGON2ID }),
  ]);
  if (pin) {
    await sql(url, 'INSERT INTO staff_pin (user_id, pin_hash) VALUES ($1, $2)', [
      user!.id,
      await hash(pin, { algorithm: ARGON2ID }),
    ]);
  }
  await sql(
    url,
    `INSERT INTO membership (user_id, organisation_id, location_id, role_id, status, accepted_at)
     SELECT $1, $2, $3, r.id, 'active', now() FROM role r WHERE r.organisation_id IS NULL AND r.key = $4`,
    [user!.id, membership.organisationId, membership.locationId, membership.role],
  );
}

/** The local date in Amsterdam, `days` from now. */
function amsterdamDate(days: number) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(Date.now() + days * 86_400_000);
}

/**
 * The floor and services of block B17 (the seed has none). Utrecht: zones
 * Kamer (K1, K2: 4 seats) and Serre (S1, S2: 2 seats), every day dinner
 * 17:00–21:45 and a late service 22:00–01:00 that runs past midnight.
 * Amersfoort: one zone with four tables and a service all day (00:00–23:59), so
 * the waitlist — which offers and seats "now" — works whenever the suite runs.
 * Utrecht also gets 1,000 reservations on one day for the day-view
 * performance check (acceptance 8).
 */
async function addFloor(url: string, organisationId: string, utrecht: string, amersfoort: string, busy: string) {
  const zone = async (location: string, name: string, order: number) =>
    (
      await sql<{ id: string }>(
        url,
        'INSERT INTO zone (organisation_id, location_id, name, sort_order) VALUES ($1, $2, $3, $4) RETURNING id',
        [organisationId, location, name, order],
      )
    )[0]!.id;
  const table = (location: string, zoneId: string, label: string, seats: number, order: number) =>
    sql(
      url,
      `INSERT INTO floor_table (organisation_id, location_id, zone_id, label, seats, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [organisationId, location, zoneId, label, seats, order],
    );
  const service = (location: string, name: string, from: string, to: string) =>
    sql(
      url,
      `INSERT INTO service (organisation_id, location_id, weekday, name, start_time, end_time)
       SELECT $1, $2, d, $3, $4, $5 FROM generate_series(1, 7) AS d`,
      [organisationId, location, name, from, to],
    );
  const kamer = await zone(utrecht, 'Kamer', 0);
  const serre = await zone(utrecht, 'Serre', 1);
  await table(utrecht, kamer, 'K1', 4, 0);
  await table(utrecht, kamer, 'K2', 4, 1);
  await table(utrecht, serre, 'S1', 2, 0);
  await table(utrecht, serre, 'S2', 2, 1);
  await service(utrecht, 'Diner', '17:00', '21:45');
  await service(utrecht, 'Laat', '22:00', '01:00');
  const zaal = await zone(amersfoort, 'Zaal', 0);
  await table(amersfoort, zaal, 'A1', 4, 0);
  await table(amersfoort, zaal, 'A2', 4, 1);
  await table(amersfoort, zaal, 'A3', 4, 2);
  await table(amersfoort, zaal, 'A4', 4, 3);
  await service(amersfoort, 'Hele dag', '00:00', '23:59');
  await sql(
    url,
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                              party_size, zone_id, booking_status, channel, source, guest_name)
     SELECT $1, $2, (($3::date + time '17:00') AT TIME ZONE 'Europe/Amsterdam') + ((i % 20) * interval '15 minutes'),
            $3::date, 'Europe/Amsterdam', 90, 1 + (i % 6), CASE WHEN i % 2 = 0 THEN $4::uuid ELSE $5::uuid END,
            'confirmed', 'counter', 'phone', 'Drukte ' || lpad(i::text, 4, '0')
     FROM generate_series(1, 1000) AS i`,
    [organisationId, utrecht, busy, kamer, serre],
  );
}

export async function startEnvironment(): Promise<void> {
  mkdirSync(resolve(STATE, '..'), { recursive: true });
  const id = randomBytes(5).toString('hex');
  const database = `guestit_e2e_${id}`;
  const appRole = `guestit_e2e_app_${id}`;
  const appPassword = secret();
  const adminUrl = process.env.TEST_DATABASE_ADMIN_URL ?? null;
  let serverUrl: string;
  let containerId: string | null = null;
  if (adminUrl) {
    await sql(adminUrl, `CREATE DATABASE "${database}"`);
    serverUrl = adminUrl;
  } else {
    const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
    const container = await new PostgreSqlContainer('postgres:16.15-alpine').withDatabase(database).start();
    serverUrl = container.getConnectionUri();
    containerId = container.getId();
  }
  const ownerUrl = withDatabase(serverUrl, database);
  run('npx', ['--no-install', 'dbmate', '--migrations-dir', 'db/migrations', '--no-dump-schema', 'up'], {
    DATABASE_URL: ownerUrl,
  });
  await sql(
    ownerUrl,
    `CREATE ROLE "${appRole}" LOGIN PASSWORD '${appPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
  );
  await sql(ownerUrl, `GRANT guestit_app TO "${appRole}"`);
  const appUrl = withDatabase(serverUrl, database, { name: appRole, password: appPassword });

  if (!existsSync(resolve(ROOT, 'apps/api/dist/main.js')) || process.env.E2E_BUILD_API !== '0') {
    run('npm', ['run', 'build', '--workspace', '@guestit/api']);
  }
  // Block B37: the booking lifecycle runs the real worker, which sends the confirmation to the mail catcher.
  if (!existsSync(resolve(ROOT, 'apps/worker/dist/main.js')) || process.env.E2E_BUILD_API !== '0') {
    run('npm', ['run', 'build', '--workspace', '@guestit/worker']);
  }
  run('node', ['apps/api/dist/seed/main.js'], { DATABASE_URL: appUrl, NODE_ENV: 'development' });

  const [group] = await sql<{ id: string }>(ownerUrl, `SELECT id FROM organisation WHERE name = 'Demo Groep Noord'`);
  const locations = await sql<{ id: string; name: string }>(
    ownerUrl,
    'SELECT id, name FROM location WHERE organisation_id = $1',
    [group!.id],
  );
  const utrecht = locations.find((l) => l.name.includes('Utrecht'))!.id;
  const amersfoort = locations.find((l) => l.name.includes('Amersfoort'))!.id;
  const people = {
    admin: { email: `admin-${id}@e2e.invalid`, name: 'Anouk Beheer', password: secret() },
    manager: { email: `manager-${id}@e2e.invalid`, name: 'Mila Manager', password: secret() },
    host: { email: `host-${id}@e2e.invalid`, name: 'Hanna Host', password: secret(), pin: '135790' },
    floorStaff: { email: `floor-${id}@e2e.invalid`, name: 'Fenna Vloer', password: secret() },
  };
  await addPerson(ownerUrl, people.admin, { organisationId: group!.id, locationId: null, role: 'organisation_admin' });
  await addPerson(ownerUrl, people.manager, {
    organisationId: group!.id,
    locationId: utrecht,
    role: 'location_manager',
  });
  await addPerson(
    ownerUrl,
    people.host,
    { organisationId: group!.id, locationId: utrecht, role: 'host' },
    people.host.pin,
  );
  await addPerson(ownerUrl, people.floorStaff, {
    organisationId: group!.id,
    locationId: utrecht,
    role: 'floor_staff',
  });
  const dates = { flow: amsterdamDate(7), busy: amsterdamDate(14) };
  await addFloor(ownerUrl, group!.id, utrecht, amersfoort, dates.busy);

  const api = spawn('node', ['apps/api/dist/main.js'], {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DATABASE_URL: appUrl,
      PORT: String(API_PORT),
      COMMIT_SHA: 'e2e',
      LOG_LEVEL: 'warn',
      // Block B37: the public pages' links lead to the preview; the captcha test double (never in
      // production); the preview proxy is trusted, so a test can act from its own client address.
      PUBLIC_BOOKING_BASE_URL: WEB_BASE_URL,
      CAPTCHA_PROVIDER: 'test',
      TRUST_PROXY: 'loopback',
      // Block B30: attachments against the doubles; a random link secret per run.
      ...STORAGE_ENV,
      ATTACHMENT_LINK_SECRET: randomBytes(32).toString('base64url'),
      // Block B34: the restaurant data system, simulated (never in production; register DR-02, DR-98 d).
      EXTERNAL_DATA: 'on',
      EXTERNAL_DATA_PROVIDER: 'simulated',
      // Block B35: the POS walk-in import with the simulated POS (never in production; register DR-03, DR-99 a).
      POS_WALKINS: 'on',
      POS_WALKINS_PROVIDER: 'simulated',
      ENCRYPTION_KEY: randomBytes(32).toString('base64url'),
      // Block B36: the simulated messaging provider and its webhook.
      ...MESSAGING_ENV,
    },
  });
  let startupError = '';
  api.stderr?.on('data', (chunk: Buffer) => {
    startupError = (startupError + chunk.toString()).slice(-8000);
  });
  api.unref();
  const files = spawn(
    'node',
    [resolve(import.meta.dirname, 'file-doubles.mjs'), String(STORAGE_PORT), String(SCANNER_PORT)],
    { detached: true, stdio: 'ignore' },
  );
  files.unref();
  try {
    await waitForApi(api);
  } catch (error) {
    stopProcess(api.pid!);
    stopProcess(files.pid!);
    throw new Error(`${String(error)}\n${startupError}`, { cause: error });
  }

  rmSync(MAIL_FILE, { force: true });
  writeFileSync(MAIL_FILE, '');
  const mail = spawn('node', [resolve(import.meta.dirname, 'mail-catcher.mjs'), String(SMTP_PORT), MAIL_FILE], {
    detached: true,
    stdio: 'ignore',
  });
  mail.unref();

  const environment: Environment = {
    pid: api.pid!,
    mailPid: mail.pid!,
    filesPid: files.pid!,
    appUrl,
    ownerUrl,
    database,
    adminUrl,
    containerId,
    appRole,
    people,
    locations: { utrecht, amersfoort },
    dates,
  };
  writeFileSync(STATE, JSON.stringify(environment, null, 2), { mode: 0o600 });
}

function stopProcess(pid: number) {
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
}

/**
 * Starts the real worker against the e2e database (block B37): it sends the
 * guest messages to the mail catcher. Only the files that need delivery start
 * it, and stop it again, so the others see messages stay queued (block B22b).
 */
export function startWorker(environment: Environment): number {
  const worker = spawn('node', ['apps/worker/dist/main.js'], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DATABASE_URL: environment.appUrl,
      APP_BASE_URL: WEB_BASE_URL,
      PUBLIC_BOOKING_BASE_URL: WEB_BASE_URL,
      EMAIL_PROVIDER: 'smtp',
      SMTP_URL: `smtp://127.0.0.1:${SMTP_PORT}`,
      EMAIL_FROM_ADDRESS: 'reserveringen@e2e.invalid',
      LOG_LEVEL: 'warn',
      // Block B30: the scan job reads the quarantined file and asks the scanner double.
      ...STORAGE_ENV,
      MALWARE_SCANNER_URL: `tcp://127.0.0.1:${SCANNER_PORT}`,
      // Block B34: the restaurant data system, simulated (never in production; register DR-02, DR-98 d).
      EXTERNAL_DATA: 'on',
      EXTERNAL_DATA_PROVIDER: 'simulated',
      // Block B36: SMS go to the simulated messaging provider.
      ...MESSAGING_ENV,
      // Block B23: the import analysis with the simulated AI provider (never in production; DR-101 a).
      AI_PROVIDER: 'simulated',
    },
  });
  worker.unref();
  return worker.pid!;
}

export const stopWorker = stopProcess;

/** The messages the mail catcher received for an address, oldest first, as raw MIME text. */
export function mailsTo(address: string): string[] {
  if (!existsSync(MAIL_FILE)) return [];
  return readFileSync(MAIL_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { to: string[]; raw: string })
    .filter((mail) => mail.to.includes(address))
    .map((mail) => mail.raw);
}

export async function stopEnvironment(): Promise<void> {
  if (!existsSync(STATE)) return;
  const environment = readEnvironment();
  if (environment.mailPid) stopProcess(environment.mailPid);
  if (environment.filesPid) stopProcess(environment.filesPid);
  try {
    process.kill(-environment.pid, 'SIGTERM');
  } catch {
    try {
      process.kill(environment.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  if (environment.adminUrl) {
    await sql(environment.adminUrl, `DROP DATABASE IF EXISTS "${environment.database}" WITH (FORCE)`);
    await sql(environment.adminUrl, `DROP ROLE IF EXISTS "${environment.appRole}"`);
  } else if (environment.containerId) {
    spawnSync('docker', ['rm', '-f', environment.containerId]);
  }
  rmSync(STATE, { force: true });
}
