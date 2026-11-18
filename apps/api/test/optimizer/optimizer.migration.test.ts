import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// Block B19: the optimizer migration only adds (expand; MIGRATION-STANDARD).
// Up: the two configuration tables (empty: the built-in defaults apply), the
// reservation's attribute columns (empty for existing rows, only the fixed
// catalogue allowed) and the plan columns of table_assignment, set exactly
// when the optimizer wrote the row. Down removes them and keeps what was there.

const OPTIMIZER = '20261129090000_optimizer.sql';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const LATER = MIGRATIONS.filter((f) => f > OPTIMIZER).length;
const back = (url: string, steps: number) => {
  for (let step = 0; step < steps; step++) dbmate(url, 'rollback');
};

let db: TestDatabase;
let client: Client;
let organisation: string;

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
const columns = async (table: string) =>
  (
    await client.query<{ column_name: string; column_default: string | null; is_nullable: string }>(
      `SELECT column_name, column_default, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 ORDER BY column_name`,
      [table],
    )
  ).rows;
const constraint = async (name: string) =>
  (
    await client.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = $1`,
      [name],
    )
  ).rows[0]?.def ?? null;

describe('the optimizer migration (block B19)', () => {
  it('exists, and is stepped alone', () => {
    expect(MIGRATIONS).toContain(OPTIMIZER);
  });

  it('up: empty configuration tables; reservation attributes empty by default; plan columns tied to the optimizer', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, LATER + 1);
      expect(await exists('organisation_optimizer_config')).toBe(false);
      organisation = (
        await client.query<{ id: string }>(
          `INSERT INTO organisation (name, slug, country, onboarding_channel) VALUES ('Mig', 'org-mig-o', 'NL', 'admin') RETURNING id`,
        )
      ).rows[0]!.id;
      dbmate(db.migrationUrl, 'up');
    });
    expect(await exists('organisation_optimizer_config')).toBe(true);
    expect(await exists('location_optimizer_config')).toBe(true);
    expect((await client.query('SELECT count(*)::int AS n FROM organisation_optimizer_config')).rows[0]).toEqual({
      n: 0,
    });
    const reservation = (await columns('reservation')).filter((c) => c.column_name.endsWith('_attributes'));
    expect(reservation).toEqual([
      { column_name: 'preferred_attributes', column_default: "'{}'::text[]", is_nullable: 'NO' },
      { column_name: 'required_attributes', column_default: "'{}'::text[]", is_nullable: 'NO' },
    ]);
    expect(await constraint('reservation_required_attributes_check')).toContain("'wheelchair'");
    expect(await constraint('table_assignment_plan_check')).toContain("'optimizer'");
    // Row-level security on both configuration tables.
    const rls = await client.query<{ relname: string; relrowsecurity: boolean }>(
      `SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('organisation_optimizer_config', 'location_optimizer_config') ORDER BY relname`,
    );
    expect(rls.rows).toEqual([
      { relname: 'location_optimizer_config', relrowsecurity: true },
      { relname: 'organisation_optimizer_config', relrowsecurity: true },
    ]);
  }, 60_000);

  it('down removes the new tables and columns and keeps the organisation; up again works', async () => {
    await withServerLock(async () => {
      back(db.migrationUrl, LATER + 1);
      expect(await exists('organisation_optimizer_config')).toBe(false);
      expect(await exists('location_optimizer_config')).toBe(false);
      expect((await columns('reservation')).some((c) => c.column_name === 'required_attributes')).toBe(false);
      expect((await columns('table_assignment')).some((c) => c.column_name === 'plan_id')).toBe(false);
      expect((await client.query('SELECT name FROM organisation WHERE id = $1', [organisation])).rows).toEqual([
        { name: 'Mig' },
      ]);
      dbmate(db.migrationUrl, 'up');
    });
    expect(await exists('organisation_optimizer_config')).toBe(true);
  }, 60_000);
});
