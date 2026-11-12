import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appClient, asMigrator, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B03, acceptance 3: the application role cannot run DDL, and has
// exactly the data access the migration standard allows.

let db: TestDatabase;
let app: Client;

beforeAll(async () => {
  db = await startTestDatabase();
  // A table created by the migration role, as every later migration does.
  await asMigrator(db, ['CREATE TABLE role_probe (id serial PRIMARY KEY, label text NOT NULL)']);
  app = await appClient(db);
}, 180_000);

afterAll(async () => {
  await app?.end();
  await db?.stop();
});

async function sqlState(statement: string): Promise<string | undefined> {
  try {
    await app.query(statement);
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

const INSUFFICIENT_PRIVILEGE = '42501';

describe('application role (block B03)', () => {
  it('is an ordinary role without superuser, role, database or RLS-bypass rights', async () => {
    const { rows } = await app.query<{
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolbypassrls: boolean;
    }>('SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    expect(rows[0]).toEqual({ rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false });
    const member = await app.query("SELECT pg_has_role(current_user, 'guestit_app', 'MEMBER') AS m");
    expect(member.rows[0]).toEqual({ m: true });
  });

  it.each([
    ['create a table', 'CREATE TABLE app_made (id int)'],
    ['create a temporary table', 'CREATE TEMP TABLE app_tmp (id int)'],
    ['create a schema', 'CREATE SCHEMA app_schema'],
    ['create a function', 'CREATE FUNCTION app_fn() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$'],
    ['create an extension', 'CREATE EXTENSION IF NOT EXISTS pg_trgm'],
    ['alter a table', 'ALTER TABLE role_probe ADD COLUMN extra text'],
    ['drop a table', 'DROP TABLE role_probe'],
    ['create an index', 'CREATE INDEX role_probe_label_idx ON role_probe (label)'],
    ['truncate a table', 'TRUNCATE role_probe'],
    ['disable row-level security', 'ALTER TABLE role_probe DISABLE ROW LEVEL SECURITY'],
    ['read dbmate bookkeeping', 'SELECT * FROM schema_migrations'],
  ])('cannot %s', async (_label, statement) => {
    expect(await sqlState(statement)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('cannot grant itself more rights', async () => {
    // Without grant option PostgreSQL only warns and grants nothing.
    await app.query('GRANT TRUNCATE ON role_probe TO guestit_app').catch(() => undefined);
    const { rows } = await app.query("SELECT has_table_privilege('role_probe', 'TRUNCATE') AS t");
    expect(rows[0]).toEqual({ t: false });
  });

  it('can read and write rows of tables the migration role creates (default privileges)', async () => {
    await app.query("INSERT INTO role_probe (label) VALUES ('a'), ('b')");
    await app.query("UPDATE role_probe SET label = 'c' WHERE label = 'b'");
    await app.query("DELETE FROM role_probe WHERE label = 'a'");
    const { rows } = await app.query<{ label: string }>('SELECT label FROM role_probe');
    expect(rows).toEqual([{ label: 'c' }]);
  });

  it('can call the row-level-security helpers', async () => {
    const { rows } = await app.query('SELECT app_current_organisation_id() AS o, app_current_location_id() AS l');
    expect(rows[0]).toEqual({ o: null, l: null });
  });
});
