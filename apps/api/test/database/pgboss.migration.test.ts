import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createBoss } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// The generator the migration was written from (plain ESM script).
import { constructionSql } from '../../../../scripts/pgboss-schema.mjs';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B07 acceptance 6: the pg-boss schema exists only through dbmate
// migrations. The migration holds exactly the construction SQL of the
// installed pg-boss version; api and worker start pg-boss with its own
// migrations off; the application role has no DDL rights on the schema.

const MIGRATION = readFileSync(
  resolve(__dirname, '../../../../db/migrations/20261113190000_pgboss_schema.sql'),
  'utf8',
);

let db: TestDatabase;
let owner: Client;

beforeAll(async () => {
  db = await startTestDatabase();
  owner = new Client({ connectionString: db.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await db?.stop();
});

describe('the pg-boss schema through dbmate (acceptance 6)', () => {
  it('the migration is exactly the construction SQL of the installed pg-boss version', () => {
    const up = MIGRATION.slice(MIGRATION.indexOf('-- migrate:up\n') + '-- migrate:up\n'.length);
    const generated = up.slice(0, up.indexOf('\n\n-- The application role')).trim();
    expect(generated).toBe(constructionSql());
  });

  it('the installed schema version is the one pg-boss expects, and pg-boss starts without migrating', async () => {
    const { rows } = await owner.query<{ version: string }>('SELECT version::text FROM pgboss.version');
    expect(constructionSql()).toContain(`INSERT INTO pgboss.version(version) VALUES ('${rows[0]!.version}')`);
    const before = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'pgboss'",
    );
    const boss = createBoss({ connectionString: db.appUrl, role: 'consumer', max: 2 });
    await boss.start();
    await boss.stop({ graceful: false });
    const after = await owner.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'pgboss'",
    );
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
  });

  it('the application role cannot create or change anything in the pgboss schema', async () => {
    const { rows } = await owner.query<{ create: boolean; owner: string }>(
      `SELECT has_schema_privilege('guestit_app', 'pgboss', 'CREATE') AS create,
              pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = 'pgboss'`,
    );
    expect(rows[0]!.create).toBe(false);
    expect(rows[0]!.owner).not.toBe('guestit_app');
    const owned = await owner.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'pgboss' AND pg_get_userbyid(c.relowner) = 'guestit_app'`,
    );
    expect(owned.rows).toEqual([]);
  });
});
