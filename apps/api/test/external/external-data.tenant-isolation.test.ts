import type { INestApplication } from '@nestjs/common';
import { simulatedProvider } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { externalEnv, platformAdmin, syncer, verifiedLink } from './external-setup';

// Block B34 — EXTERNAL-RESTAURANT-DATA.md acceptance 8 (CLAUDE.md § 7, three
// locks): data of one organisation never lands in another. Each sync runs in
// its link's tenant scope; a link of A synchronised under B's scope is not
// found; row-level security keeps the runs, products and revenue to their
// tenant.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let sync: ReturnType<typeof syncer>;
let restore: () => void;
const clock = new FakeClock();
let a: { organisationId: string; locationId: string; linkId: string };
let b: { organisationId: string; locationId: string; linkId: string };

beforeAll(async () => {
  restore = externalEnv(true);
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  sync = syncer(tdb.appUrl);
  const admin = await platformAdmin(app, owner, clock);
  const orgA = await services(app).onboarding.createOrganisation(
    onboardingCommand('ext-iso-a', { name: 'Iso A', town: 'Utrecht', ownerEmail: 'ext-iso-a@test.invalid' }),
  );
  const orgB = await services(app).onboarding.createOrganisation(
    onboardingCommand('ext-iso-b', { name: 'Iso B', town: 'Amsterdam', ownerEmail: 'ext-iso-b@test.invalid' }),
  );
  a = { ...orgA, linkId: (await verifiedLink(admin.browser, orgA.locationId, 'SIM-1001')).id };
  b = { ...orgB, linkId: (await verifiedLink(admin.browser, orgB.locationId, 'SIM-1002')).id };
  await sync.run(simulatedProvider(), a, a.linkId);
  await sync.run(simulatedProvider(), b, b.linkId);
}, 180_000);

afterAll(async () => {
  restore();
  await sync?.close();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('external data never crosses a tenant', () => {
  it('every imported row carries its own link’s organisation and location', async () => {
    for (const table of ['external_product', 'revenue_record', 'external_sync_run']) {
      const { rows } = await owner.query<{ link_id: string; organisation_id: string; location_id: string }>(
        `SELECT DISTINCT link_id, organisation_id, location_id FROM ${table}`,
      );
      expect(
        rows.sort((x, y) => x.link_id.localeCompare(y.link_id)),
        table,
      ).toEqual(
        [
          { link_id: a.linkId, organisation_id: a.organisationId, location_id: a.locationId },
          { link_id: b.linkId, organisation_id: b.organisationId, location_id: b.locationId },
        ].sort((x, y) => x.link_id.localeCompare(y.link_id)),
      );
    }
    const names = await owner.query('SELECT id, name FROM location WHERE id IN ($1, $2) ORDER BY name', [
      a.locationId,
      b.locationId,
    ]);
    expect(names.rows).toEqual([
      { id: a.locationId, name: 'Brasserie De Zon' },
      { id: b.locationId, name: 'Restaurant Het Anker' },
    ]);
  });

  it("A's link run under B's scope is not found and writes nothing", async () => {
    const before = (await owner.query('SELECT count(*) AS n FROM external_sync_run')).rows[0].n;
    expect(
      await sync.run(simulatedProvider(), { organisationId: b.organisationId, locationId: b.locationId }, a.linkId),
    ).toEqual({ skipped: true });
    expect((await owner.query('SELECT count(*) AS n FROM external_sync_run')).rows[0].n).toBe(before);
  });

  it('row-level security: the application login sees only its tenant context', async () => {
    const client = new Client({ connectionString: tdb.appUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      for (const table of ['external_product', 'revenue_record', 'external_sync_run']) {
        expect((await client.query(`SELECT 1 FROM ${table}`)).rows, table).toEqual([]);
      }
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.organisationId]);
      const seen = await client.query('SELECT DISTINCT link_id FROM external_product');
      expect(seen.rows).toEqual([{ link_id: b.linkId }]);
      await expect(
        client.query(
          `INSERT INTO external_product (organisation_id, location_id, link_id, external_id, name, active, synced_at)
           VALUES ($1, $2, $3, 'X', 'X', true, now())`,
          [a.organisationId, a.locationId, a.linkId],
        ),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });

  it('the application cannot delete imported data', async () => {
    const client = new Client({ connectionString: tdb.appUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [a.organisationId]);
      await expect(client.query('DELETE FROM revenue_record')).rejects.toThrow(/permission denied/);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });
});
