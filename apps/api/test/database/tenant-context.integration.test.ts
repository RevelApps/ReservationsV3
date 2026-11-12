import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../../src/database/database';
import { withTenantContext } from '../../src/database/tenant-context';
import { asMigrator, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B03: the transaction helper sets app.organisation_id and
// app.location_id for one transaction only, and the RLS helpers turn a
// missing context into "no rows" (ADR 0002, lock 3).

const ORG_A = '0192f0a0-0000-7000-8000-00000000000a';
const ORG_B = '0192f0a0-0000-7000-8000-00000000000b';
const LOC_A1 = '0192f0a0-0000-7000-8000-0000000000a1';

let tdb: TestDatabase;
let db: Database;

beforeAll(async () => {
  tdb = await startTestDatabase();
  // A probe table with the policy shape later tenant tables use.
  await asMigrator(tdb, [
    `CREATE TABLE rls_probe (
       id serial PRIMARY KEY,
       organisation_id uuid NOT NULL,
       location_id uuid,
       label text NOT NULL)`,
    'ALTER TABLE rls_probe ENABLE ROW LEVEL SECURITY',
    `CREATE POLICY rls_probe_tenant_isolation ON rls_probe
       USING (organisation_id = app_current_organisation_id())
       WITH CHECK (organisation_id = app_current_organisation_id())`,
    `INSERT INTO rls_probe (organisation_id, location_id, label) VALUES
       ('${ORG_A}', '${LOC_A1}', 'a1'), ('${ORG_A}', NULL, 'a-org'), ('${ORG_B}', NULL, 'b')`,
  ]);
  // One connection, so the test proves the scope does not survive on a pooled connection.
  db = createDatabase(tdb.appUrl, { maxConnections: 1 });
}, 180_000);

afterAll(async () => {
  await db?.destroy();
  await tdb?.stop();
});

type Row = { label: string };
const labels = (rows: Row[]) => rows.map((r) => r.label).sort();

describe('tenant context (block B03)', () => {
  it('sees no rows without a context (fails closed)', async () => {
    const { rows } = await sql<Row>`SELECT label FROM rls_probe`.execute(db);
    expect(rows).toEqual([]);
  });

  it('sees only its own organisation inside withTenantContext', async () => {
    const a = await withTenantContext(db, { organisationId: ORG_A }, (trx) =>
      sql<Row>`SELECT label FROM rls_probe`.execute(trx),
    );
    expect(labels(a.rows)).toEqual(['a-org', 'a1']);
    const b = await withTenantContext(db, { organisationId: ORG_B }, (trx) =>
      sql<Row>`SELECT label FROM rls_probe`.execute(trx),
    );
    expect(labels(b.rows)).toEqual(['b']);
  });

  it('exposes both values to the helpers, and clears them when the transaction ends', async () => {
    const inside = await withTenantContext(db, { organisationId: ORG_A, locationId: LOC_A1 }, (trx) =>
      sql<{ o: string; l: string }>`SELECT app_current_organisation_id() AS o, app_current_location_id() AS l`.execute(
        trx,
      ),
    );
    expect(inside.rows[0]).toEqual({ o: ORG_A, l: LOC_A1 });

    const after = await sql<{
      o: string | null;
      l: string | null;
    }>`SELECT app_current_organisation_id() AS o, app_current_location_id() AS l`.execute(db);
    expect(after.rows[0]).toEqual({ o: null, l: null });
  });

  it('clears the scope after a rollback too', async () => {
    await expect(
      withTenantContext(db, { organisationId: ORG_A }, async () => {
        throw new Error('work failed');
      }),
    ).rejects.toThrow('work failed');
    const { rows } = await sql<Row>`SELECT label FROM rls_probe`.execute(db);
    expect(rows).toEqual([]);
  });

  it('cannot write a row for another organisation', async () => {
    await expect(
      withTenantContext(db, { organisationId: ORG_A }, (trx) =>
        sql`INSERT INTO rls_probe (organisation_id, label) VALUES (${ORG_B}, 'smuggled')`.execute(trx),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('rejects a malformed scope before touching the database', async () => {
    await expect(withTenantContext(db, { organisationId: 'not-a-uuid' }, async () => 1)).rejects.toThrow();
    await expect(
      withTenantContext(db, { organisationId: ORG_A, locationId: "x' OR '1'='1" }, async () => 1),
    ).rejects.toThrow();
  });

  it('raises an error instead of matching when the setting is not a UUID', async () => {
    await expect(
      db.transaction().execute(async (trx) => {
        await sql`SELECT set_config('app.organisation_id', 'garbage', true)`.execute(trx);
        return sql`SELECT label FROM rls_probe`.execute(trx);
      }),
    ).rejects.toMatchObject({ code: '22P02' });
  });
});
