import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// Block B03, acceptance 1: `db:up` followed by stepping all the way down
// leaves an empty database, and the migrations apply again afterwards.

const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
}, 180_000);

afterAll(async () => {
  await db?.stop();
});

async function inspect(url: string) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const one = async (query: string) => (await client.query<{ v: string }>(query)).rows.map((r) => r.v);
    return {
      applied: await one('SELECT version AS v FROM schema_migrations ORDER BY version'),
      // Tables, views, sequences, indexes and types of our own — dbmate's table excepted.
      relations: await one(`
        SELECT c.relname AS v FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname NOT IN ('schema_migrations', 'schema_migrations_pkey')`),
      functions: await one(`
        SELECT p.proname AS v FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'`),
      extensions: await one('SELECT extname AS v FROM pg_extension ORDER BY extname'),
      policies: await one('SELECT policyname AS v FROM pg_policies'),
      // Schemas of our own besides public (pgboss, block B07).
      schemas: await one(`
        SELECT nspname AS v FROM pg_namespace
        WHERE nspname NOT IN ('public', 'information_schema') AND nspname NOT LIKE 'pg\\_%' ORDER BY 1`),
    };
  } finally {
    await client.end();
  }
}

describe('migrations up and all the way down (block B03)', () => {
  it('applies every migration file', async () => {
    const state = await inspect(db.migrationUrl);
    expect(state.applied).toHaveLength(MIGRATIONS.length);
    expect(state.extensions).toEqual(expect.arrayContaining(['btree_gist', 'citext']));
    expect(state.functions).toEqual(expect.arrayContaining(['app_current_organisation_id', 'app_current_location_id']));
  });

  it('leaves an empty database after stepping down through every migration, then applies again', async () => {
    await withServerLock(async () => {
      for (let step = 0; step < MIGRATIONS.length; step++) dbmate(db.migrationUrl, 'rollback');

      const empty = await inspect(db.migrationUrl);
      expect(empty.applied).toEqual([]);
      expect(empty.relations).toEqual([]);
      expect(empty.functions).toEqual([]);
      expect(empty.extensions).toEqual(['plpgsql']);
      expect(empty.policies).toEqual([]);
      expect(empty.schemas).toEqual([]);

      dbmate(db.migrationUrl, 'up');
    });
    const again = await inspect(db.migrationUrl);
    expect(again.applied).toHaveLength(MIGRATIONS.length);
    expect(again.schemas).toEqual(['pgboss']);
    // One dbmate process per migration: the time grows with every migration (block B17 passed
    // vitest's default 5 s), so the limit is explicit, as in beforeAll. The assertions are unchanged.
  }, 120_000);
});
