import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// Block B20: the decision-log migration only adds (expand; MIGRATION-STANDARD):
// a new table with row-level security, insert and select for the application
// and an update grant on the outcome columns only. Down removes it.

const DECISIONS = '20261130090000_optimizer_decisions.sql';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const LATER = MIGRATIONS.filter((f) => f > DECISIONS).length;
const back = (url: string, steps: number) => {
  for (let step = 0; step < steps; step++) dbmate(url, 'rollback');
};

let db: TestDatabase;
let client: Client;

beforeAll(async () => {
  db = await startTestDatabase();
  client = new Client({ connectionString: db.migrationUrl });
  await client.connect();
}, 180_000);

afterAll(async () => {
  await client?.end();
  await db?.stop();
});

const exists = async (table: string) =>
  (await client.query<{ t: string | null }>('SELECT to_regclass($1)::text AS t', [table])).rows[0]!.t !== null;

describe('the decision-log migration (block B20)', () => {
  it('exists, and is stepped alone', () => {
    expect(MIGRATIONS).toContain(DECISIONS);
  });

  it('down removes the table; up adds it with row-level security and outcome-only updates', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, LATER + 1);
      expect(await exists('optimizer_decision')).toBe(false);
      dbmate(db.migrationUrl, 'up');
    });
    expect(await exists('optimizer_decision')).toBe(true);
    const rls = await client.query<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class WHERE relname = 'optimizer_decision'`,
    );
    expect(rls.rows[0]!.relrowsecurity).toBe(true);
    const grants = await client.query<{ privilege_type: string }>(
      `SELECT DISTINCT privilege_type FROM information_schema.role_table_grants
        WHERE table_name = 'optimizer_decision' AND grantee = 'guestit_app' ORDER BY 1`,
    );
    expect(grants.rows.map((row) => row.privilege_type)).toEqual(['INSERT', 'SELECT']);
    const columns = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.column_privileges
        WHERE table_name = 'optimizer_decision' AND grantee = 'guestit_app' AND privilege_type = 'UPDATE' ORDER BY 1`,
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'actual_arrival_at',
      'actual_combination_id',
      'actual_departed_at',
      'actual_seated_at',
      'actual_table_id',
      'final_status',
    ]);
  }, 60_000);
});
