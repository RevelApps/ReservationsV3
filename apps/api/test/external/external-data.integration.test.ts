import type { INestApplication } from '@nestjs/common';
import {
  externalSyncJob,
  externalSyncSweep,
  ProviderUnavailableError,
  type SimulatedCall,
  simulatedProvider,
} from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { CreatedAdminOrganisation, ExternalRecordList, Location } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { staffApi } from '../experiences/experiences-setup';
import { errorOf } from '../support/auth-client';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { startTestWorker } from '../support/test-worker';
import { externalEnv, linkStatus, platformAdmin, restaurantRecord, send, syncer, verifiedLink } from './external-setup';
import { alertSignal } from '../support/alerts';

// Block B34 over HTTP and against the real database: the external restaurant
// data adapter with the simulated provider (EXT-001..003, ADM-002; decisions
// B4, B6, T8; registers DR-02, DR-98; EXTERNAL-RESTAURANT-DATA.md acceptance
// 1–6). Onboarding from an external record, synchronisation with checkpoints
// and idempotent upserts, per-record validation, the read-only reference
// fields, and reservations that keep working while the provider is down.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let sync: ReturnType<typeof syncer>;
let restore: () => void;
const clock = new FakeClock();
let admin: Awaited<ReturnType<typeof platformAdmin>>;
let zon: { organisationId: string; locationId: string; linkId: string };
const silent = createLogger({ service: 'worker', level: 'fatal' });

const count = async (table: string, linkId: string) =>
  Number(
    (await owner.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE link_id = $1`, [linkId])).rows[0]!.n,
  );
const runs = async (linkId: string) =>
  (
    await owner.query<{ kind: string; status: string; checkpoint: string | null; attempts: number; failure: string }>(
      'SELECT kind, status, checkpoint, attempts, failure FROM external_sync_run WHERE link_id = $1 ORDER BY kind',
      [linkId],
    )
  ).rows;
const linkOf = async (locationId: string) =>
  (
    await owner.query<{ id: string; status: string }>(
      "SELECT id, status FROM external_restaurant_link WHERE location_id = $1 AND status IN ('proposed', 'verified')",
      [locationId],
    )
  ).rows[0]!;

beforeAll(async () => {
  restore = externalEnv(true);
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  sync = syncer(tdb.appUrl);
  admin = await platformAdmin(app, owner, clock);
}, 180_000);

afterAll(async () => {
  restore();
  await sync?.close();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('onboarding from an external record (decision B4; DR-98 c)', () => {
  it('searches the provider; creates organisation, location and a verified link in one step, audited', async () => {
    const found = await send(admin.browser, 'get', '/admin/external-records?q=zon');
    expect(found.status, JSON.stringify(found.body)).toBe(200);
    expect(ExternalRecordList.parse(found.body).items).toEqual([
      expect.objectContaining({ externalId: 'SIM-1001', name: 'Brasserie De Zon', linkedLocationId: null }),
    ]);

    const created = await send(admin.browser, 'post', '/admin/organisations/from-external', {
      externalRestaurantId: 'SIM-1001',
      slug: 'brasserie-de-zon',
      publicSlug: 'brasserie-de-zon',
      timezone: 'Europe/Amsterdam',
      ownerEmail: 'zon-owner@test.invalid',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const ids = CreatedAdminOrganisation.parse(created.body);
    const link = await linkOf(ids.locationId);
    expect(link.status).toBe('verified');
    zon = { ...ids, linkId: link.id };

    const { rows } = await owner.query(
      `SELECT o.onboarding_channel, l.name, l.address_line, l.postal_code, l.town, l.phone, l.vat_number, l.coc_number
       FROM organisation o JOIN location l ON l.organisation_id = o.id WHERE l.id = $1`,
      [ids.locationId],
    );
    expect(rows[0]).toEqual({
      onboarding_channel: 'external_import',
      name: 'Brasserie De Zon',
      address_line: 'Oudegracht 101',
      postal_code: '3511 AB',
      town: 'Utrecht',
      phone: '030 111 2233',
      vat_number: 'NL001234567B01',
      coc_number: '30123456',
    });
    const audit = await owner.query<{ action: string; actor_id: string; after_json: Record<string, unknown> }>(
      `SELECT action, actor_id, after_json FROM audit_event WHERE organisation_id = $1
       AND action IN ('organisation.created', 'externallink.verified') ORDER BY action`,
      [ids.organisationId],
    );
    expect(audit.rows.map((a) => [a.action, a.actor_id])).toEqual([
      ['externallink.verified', admin.user.id],
      ['organisation.created', admin.user.id],
    ]);
    expect(audit.rows[1]!.after_json).toMatchObject({ channel: 'external_import' });

    const again = await send(admin.browser, 'get', '/admin/external-records?q=SIM-1001');
    expect(ExternalRecordList.parse(again.body).items[0]).toMatchObject({ linkedLocationId: ids.locationId });
  });

  it('the same record again is a duplicate (external record signal); with a reason still refused: already linked', async () => {
    const body = {
      externalRestaurantId: 'SIM-1001',
      slug: 'zon-twee',
      publicSlug: 'zon-twee',
      timezone: 'Europe/Amsterdam',
      ownerEmail: 'zon-two@test.invalid',
    };
    const dup = await send(admin.browser, 'post', '/admin/organisations/from-external', body);
    expect(dup.status).toBe(409);
    expect(errorOf(dup).code).toBe('ORGANISATION_POSSIBLE_DUPLICATE');
    expect(
      (dup.body as { error: { duplicates: { signal: string }[] } }).error.duplicates.map((d) => d.signal),
    ).toContain('external_record');
    const forced = await send(admin.browser, 'post', '/admin/organisations/from-external', {
      ...body,
      duplicateReason: 'Tweede vestiging, zelfde record',
    });
    expect(forced.status).toBe(409);
    expect(errorOf(forced).code).toBe('EXTERNAL_RECORD_LINKED');
    const left = await owner.query("SELECT 1 FROM organisation WHERE slug = 'zon-twee'");
    expect(left.rows).toEqual([]);
  });

  it('an unknown record is 422 and creates nothing', async () => {
    const res = await send(admin.browser, 'post', '/admin/organisations/from-external', {
      externalRestaurantId: 'SIM-9999',
      slug: 'onbekend',
      publicSlug: 'onbekend',
      timezone: 'Europe/Amsterdam',
      ownerEmail: 'nobody@test.invalid',
    });
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toEqual([{ field: 'externalRestaurantId', code: 'not_found' }]);
  });
});

describe('synchronisation (EXTERNAL-RESTAURANT-DATA.md acceptance 2–4)', () => {
  it('imports reference data, products and revenue; a second run with unchanged data changes no row', async () => {
    const provider = simulatedProvider({ pageSize: 3 });
    const first = await sync.run(provider, zon, zon.linkId);
    expect(first).toMatchObject({
      skipped: false,
      kinds: [
        // The record was copied at onboarding: nothing to change.
        { kind: 'reference', status: 'succeeded', changed: 0, seen: 1 },
        { kind: 'products', status: 'succeeded', changed: 7, seen: 7, rejected: 0 },
        { kind: 'revenue', status: 'succeeded', changed: 70, seen: 70, rejected: 0 },
      ],
    });
    const stamps = await owner.query('SELECT external_id, updated_at FROM external_product ORDER BY external_id');
    const second = await sync.run(provider, zon, zon.linkId);
    expect(second).toMatchObject({
      kinds: [
        { kind: 'reference', changed: 0 },
        { kind: 'products', changed: 0, seen: 7 },
        { kind: 'revenue', changed: 0, seen: 70 },
      ],
    });
    expect(
      (await owner.query('SELECT external_id, updated_at FROM external_product ORDER BY external_id')).rows,
    ).toEqual(stamps.rows);
    expect(await count('external_product', zon.linkId)).toBe(7);
    expect(await count('revenue_record', zon.linkId)).toBe(70);

    const status = await linkStatus(admin.browser, zon.linkId);
    expect(status.sync).toMatchObject({ state: 'ok', products: 7, revenueRecords: 70 });
    expect(status.sync.lastSuccessAt).not.toBeNull();
  });

  it('the provider owns name, address and phone: a drifted value is restored and audited as a system change', async () => {
    await owner.query("UPDATE location SET name = 'Handmatig', phone = NULL WHERE id = $1", [zon.locationId]);
    const outcome = await sync.run(simulatedProvider(), zon, zon.linkId);
    expect(outcome).toMatchObject({ kinds: [{ kind: 'reference', changed: 1 }, {}, {}] });
    const { rows } = await owner.query('SELECT name, phone FROM location WHERE id = $1', [zon.locationId]);
    expect(rows[0]).toEqual({ name: 'Brasserie De Zon', phone: '030 111 2233' });
    const audit = await owner.query(
      "SELECT actor_type, before_json, after_json FROM audit_event WHERE entity_id = $1 AND action = 'location.external_updated'",
      [zon.locationId],
    );
    expect(audit.rows).toEqual([
      {
        actor_type: 'system',
        before_json: { name: 'Handmatig', phone: null },
        after_json: { name: 'Brasserie De Zon', phone: '030 111 2233' },
      },
    ]);
  });

  it('a failed run resumes from its checkpoint instead of starting over', async () => {
    const org = await services(app).onboarding.createOrganisation(
      onboardingCommand('ext-resume', { name: 'Resume', town: 'Zwolle', ownerEmail: 'ext-resume@test.invalid' }),
    );
    const link = await verifiedLink(admin.browser, org.locationId, 'T-RESUME');
    const restaurants = [
      {
        record: restaurantRecord('T-RESUME', 'Resume', 'Zwolle'),
        products: [1, 2, 3, 4, 5].map((n) => ({
          externalId: `R-${n}`,
          name: `Product ${n}`,
          groupId: null,
          groupName: null,
          priceCents: n * 100,
          active: true,
        })),
        billsPerDay: 0,
      },
    ];
    const calls: SimulatedCall[] = [];
    let down = true;
    const provider = simulatedProvider({
      restaurants,
      pageSize: 2,
      fail: (call) => {
        calls.push(call);
        return down && call.method === 'products' && call.cursor === '2';
      },
    });
    const scope = { organisationId: org.organisationId, locationId: org.locationId };
    await expect(sync.run(provider, scope, link.id)).rejects.toBeInstanceOf(ProviderUnavailableError);
    const failed = (await runs(link.id)).find((r) => r.kind === 'products')!;
    expect(failed).toMatchObject({ status: 'failed', failure: 'provider_unavailable', attempts: 1 });
    expect(JSON.parse(failed.checkpoint!)).toEqual({ cursor: '2' });
    expect(await count('external_product', link.id)).toBe(2);
    const failing = await linkStatus(admin.browser, link.id);
    expect(failing.sync.state).toBe('failing');
    expect(failing.sync.kinds.find((k) => k.kind === 'products')).toMatchObject({
      lastStatus: 'failed',
      failure: 'provider_unavailable',
      lastSuccessAt: null,
    });

    down = false;
    calls.length = 0;
    await sync.run(provider, scope, link.id);
    expect(calls.filter((c) => c.method === 'products').map((c) => c.cursor)).toEqual(['2', '4']);
    expect(await count('external_product', link.id)).toBe(5);
    expect((await runs(link.id)).find((r) => r.kind === 'products')).toMatchObject({
      status: 'succeeded',
      attempts: 2,
      checkpoint: null,
    });
    expect((await linkStatus(admin.browser, link.id)).sync.state).toBe('ok');
  });

  it('an unverified or unlinked link is never synchronised; imported data stays, shown as not synchronised', async () => {
    const org = await services(app).onboarding.createOrganisation(
      onboardingCommand('ext-unverified', { name: 'Voorstel', town: 'Delft', ownerEmail: 'ext-unv@test.invalid' }),
    );
    const proposed = await send(admin.browser, 'post', '/admin/external-links', {
      locationId: org.locationId,
      externalRestaurantId: 'T-PROPOSED',
      externalName: 'Voorstel',
    });
    const proposedId = (proposed.body as { id: string }).id;
    const scope = { organisationId: org.organisationId, locationId: org.locationId };
    expect(await sync.run(simulatedProvider(), scope, proposedId)).toEqual({ skipped: true });
    expect(await runs(proposedId)).toEqual([]);
    expect((await linkStatus(admin.browser, proposedId)).sync.state).toBe('not_synced');

    const link = await linkStatus(admin.browser, zon.linkId);
    const unlinked = await send(admin.browser, 'post', `/admin/external-links/${zon.linkId}/unlink`, {
      version: link.version,
      reason: 'Restaurant verlaat het systeem',
    });
    expect(unlinked.status).toBe(200);
    expect(await sync.run(simulatedProvider(), zon, zon.linkId)).toEqual({ skipped: true });
    const after = await linkStatus(admin.browser, zon.linkId);
    expect(after.sync).toMatchObject({ state: 'not_synced', products: 7, revenueRecords: 70 });
  });
});

describe('read-only reference fields (acceptance 5; DR-98 b)', () => {
  let r: Restaurant;
  let linkId: string;

  beforeAll(async () => {
    r = await restaurant(app, 'ext-readonly');
    linkId = (await verifiedLink(admin.browser, r.scope.locationId, 'SIM-1003')).id;
  }, 60_000);

  const location = async (browser = r.admin) => {
    const res = await browser.send('get', `/orgs/${r.scope.organisationId}/locations/${r.scope.locationId}`);
    expect(res.status).toBe(200);
    return Location.parse(res.body);
  };
  const update = (current: Location, change: Partial<Location>) => {
    const next = { ...current, ...change };
    return staffApi(r)('put', `/orgs/${r.scope.organisationId}/locations/${r.scope.locationId}`, {
      name: next.name,
      slug: next.slug,
      publicSlug: next.publicSlug,
      timezone: next.timezone,
      address: next.address,
      phone: next.phone,
      email: next.email,
      version: next.version,
    });
  };

  it('while linked, name, address and phone are refused; Guestit-owned fields still change', async () => {
    await sync.run(simulatedProvider(), r.scope, linkId);
    const current = await location();
    expect(current).toMatchObject({ externallyOwned: true, name: 'Eetcafé De Molen', vatNumber: null });
    const refused = await update(current, { name: 'Anders', address: { ...current.address, town: 'Oss' } });
    expect(refused.status).toBe(409);
    expect(errorOf(refused)).toMatchObject({
      code: 'EXTERNALLY_OWNED',
      details: [
        { field: 'name', code: 'externally_owned' },
        { field: 'address.town', code: 'externally_owned' },
      ],
    });
    const email = await update(current, { email: 'molen@test.invalid' });
    expect(email.status, JSON.stringify(email.body)).toBe(200);
    expect(Location.parse(email.body)).toMatchObject({ email: 'molen@test.invalid', name: 'Eetcafé De Molen' });
  });

  it('a rejected record is reported with id, field and code; the run goes on', async () => {
    const status = await linkStatus(admin.browser, linkId);
    expect(status.sync.kinds.find((k) => k.kind === 'products')).toMatchObject({
      lastStatus: 'succeeded',
      rejected: 1,
      issues: [{ externalId: 'M-2', field: 'priceCents', code: 'too_small' }],
    });
    expect(await count('external_product', linkId)).toBe(2);
  });

  it('with the provider unreachable, reservations keep working and the console shows the last success (acceptance 6)', async () => {
    const before = (await linkStatus(admin.browser, linkId)).sync.lastSuccessAt;
    expect(before).not.toBeNull();
    const down = simulatedProvider({ fail: () => true });
    await expect(sync.run(down, r.scope, linkId)).rejects.toBeInstanceOf(ProviderUnavailableError);
    // Block B26 (DR-109): the failed synchronisation is the external-sync alert's signal.
    expect(alertSignal('external-sync-failed', sync.logs).matching).toBeGreaterThanOrEqual(1);
    const booked = await staffApi(r)('post', r.path('/reservations'), {
      date: '2026-09-26',
      time: '19:00',
      partySize: 2,
      seat: { type: 'zone', id: r.kamer.id },
      channel: 'counter',
      source: 'phone',
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const status = await linkStatus(admin.browser, linkId);
    expect(status.sync).toMatchObject({ state: 'failing', lastSuccessAt: before });
  });

  it('after unlinking, the fields are Guestit’s again', async () => {
    const link = await linkStatus(admin.browser, linkId);
    await send(admin.browser, 'post', `/admin/external-links/${linkId}/unlink`, {
      version: link.version,
      reason: 'Koppeling niet meer nodig',
    });
    const current = await location();
    expect(current.externallyOwned).toBe(false);
    const renamed = await update(current, { name: 'De Molen' });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
  });
});

describe('the worker synchronises a newly verified link at once', () => {
  it('verifying queues the sync; the worker imports through the provider', async () => {
    const worker = await startTestWorker(tdb.appUrl, { external: { enabled: true, provider: simulatedProvider() } });
    try {
      const created = await send(admin.browser, 'post', '/admin/organisations/from-external', {
        externalRestaurantId: 'SIM-1002',
        slug: 'het-anker',
        publicSlug: 'het-anker',
        timezone: 'Europe/Amsterdam',
        ownerEmail: 'anker-owner@test.invalid',
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const { locationId } = CreatedAdminOrganisation.parse(created.body);
      const link = await linkOf(locationId);
      await expect
        // Every kind finished: `ok` alone also covers a run still going.
        .poll(async () => (await linkStatus(admin.browser, link.id)).sync.kinds.map((k) => k.lastStatus), {
          timeout: 20_000,
          interval: 250,
        })
        .toEqual(['succeeded', 'succeeded', 'succeeded']);
      expect((await linkStatus(admin.browser, link.id)).sync).toMatchObject({ products: 3, revenueRecords: 70 });
    } finally {
      await worker.stop();
    }
  });

  it('switched off, the sweep queues nothing and a queued job does nothing', async () => {
    const worker = await startTestWorker(tdb.appUrl, { external: { enabled: false, provider: simulatedProvider() } });
    try {
      const before = Number((await owner.query('SELECT count(*) AS n FROM external_sync_run')).rows[0].n);
      expect(await externalSyncSweep(worker.db, worker.queue, { enabled: false }, silent)).toBe(0);
      const outcome = await externalSyncJob(
        { db: worker.db, provider: simulatedProvider(), logger: silent, now: () => new Date() },
        { enabled: false },
        zon,
        zon.linkId,
      );
      expect(outcome).toEqual({ skipped: true });
      expect(Number((await owner.query('SELECT count(*) AS n FROM external_sync_run')).rows[0].n)).toBe(before);
    } finally {
      await worker.stop();
    }
  });

  it('switched on, the sweep queues every verified link', async () => {
    const worker = await startTestWorker(tdb.appUrl);
    try {
      const verified = Number(
        (await owner.query("SELECT count(*) AS n FROM external_restaurant_link WHERE status = 'verified'")).rows[0].n,
      );
      expect(verified).toBeGreaterThan(0);
      expect(await externalSyncSweep(worker.db, worker.queue, { enabled: true }, silent)).toBe(verified);
    } finally {
      await worker.stop();
    }
  });
});
