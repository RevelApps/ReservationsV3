import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appClient, asMigrator, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B03, acceptance 4: btree_gist is available — the exclusion
// constraint shape that later makes double table occupancy impossible
// (docs/architecture/CONCURRENCY-AND-TIME.md) — and citext compares
// case-insensitively.

let db: TestDatabase;
let app: Client;

beforeAll(async () => {
  db = await startTestDatabase();
  await asMigrator(db, [
    `CREATE TABLE occupancy_probe (
       id serial PRIMARY KEY,
       table_id uuid NOT NULL,
       period tstzrange NOT NULL,
       CONSTRAINT occupancy_probe_no_overlap_excl EXCLUDE USING gist (table_id WITH =, period WITH &&))`,
    'CREATE TABLE citext_probe (email citext NOT NULL, CONSTRAINT citext_probe_email_key UNIQUE (email))',
  ]);
  app = await appClient(db);
}, 180_000);

afterAll(async () => {
  await app?.end();
  await db?.stop();
});

const TABLE_1 = '0192f0a0-0000-7000-8000-000000000001';
const TABLE_2 = '0192f0a0-0000-7000-8000-000000000002';
const insert = (table: string, from: string, to: string) =>
  app.query('INSERT INTO occupancy_probe (table_id, period) VALUES ($1, tstzrange($2, $3))', [table, from, to]);

describe('btree_gist (block B03)', () => {
  it('rejects an overlapping period on the same table with an exclusion violation', async () => {
    await insert(TABLE_1, '2026-11-12T18:00:00Z', '2026-11-12T20:00:00Z');
    await expect(insert(TABLE_1, '2026-11-12T19:30:00Z', '2026-11-12T21:00:00Z')).rejects.toMatchObject({
      code: '23P01',
      constraint: 'occupancy_probe_no_overlap_excl',
    });
  });

  it('accepts adjacent periods and other tables', async () => {
    // tstzrange is [from, to): a booking may start when the previous one ends.
    await insert(TABLE_1, '2026-11-12T20:00:00Z', '2026-11-12T22:00:00Z');
    await insert(TABLE_2, '2026-11-12T18:00:00Z', '2026-11-12T20:00:00Z');
    const { rows } = await app.query('SELECT count(*)::int AS n FROM occupancy_probe');
    expect(rows[0]).toEqual({ n: 3 });
  });
});

describe('citext (block B03)', () => {
  it('treats addresses that differ only in case as equal', async () => {
    await app.query("INSERT INTO citext_probe (email) VALUES ('Anna@Example.nl')");
    await expect(app.query("INSERT INTO citext_probe (email) VALUES ('anna@example.NL')")).rejects.toMatchObject({
      code: '23505',
    });
    const { rows } = await app.query("SELECT count(*)::int AS n FROM citext_probe WHERE email = 'ANNA@EXAMPLE.NL'");
    expect(rows[0]).toEqual({ n: 1 });
  });
});
