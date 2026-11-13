import type { INestApplication } from '@nestjs/common';
import { OperationalDay, Service, ServiceException } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B09: the services, exceptions and settings of organisation A are
// invisible to organisation B — through every route (404) and in the database
// itself (row-level security); and a location's configuration is invisible
// from another location's context.

let tdb: TestDatabase;
let app: INestApplication;
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };
let secondA: string;
let adminA: Awaited<ReturnType<typeof signIn>>;
let adminB: Awaited<ReturnType<typeof signIn>>;
let serviceA: Service;
let exceptionA: ServiceException;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding, locations } = services(app);
  orgA = await onboarding.createOrganisation(onboardingCommand('services-iso-a'));
  orgB = await onboarding.createOrganisation(onboardingCommand('services-iso-b'));
  secondA = (
    await locations.create(
      { organisationId: orgA.organisationId },
      { ...onboardingCommand('services-iso-a2').firstLocation, slug: 'second', publicSlug: 'services-iso-second' },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const a = await createStaff(app);
  const b = await createStaff(app);
  await grant(app, a.id, { organisationId: orgA.organisationId }, 'organisation_admin');
  await grant(app, b.id, { organisationId: orgB.organisationId }, 'organisation_admin');
  adminA = await signIn(app, a.email);
  adminB = await signIn(app, b.email);
  const base = `/orgs/${orgA.organisationId}/locations/${orgA.locationId}`;
  serviceA = Service.parse(
    (
      await adminA.send(
        'post',
        `${base}/services`,
        { weekday: 2, name: 'Alleen A', startTime: '17:00', endTime: '22:00' },
        { headers: idempotency() },
      )
    ).body,
  );
  exceptionA = ServiceException.parse(
    (
      await adminA.send(
        'post',
        `${base}/service-exceptions`,
        { kind: 'close', dateFrom: '2026-12-24', dateTo: '2026-12-26', online: true, counter: true },
        { headers: idempotency() },
      )
    ).body,
  );
  await adminA.send(
    'put',
    `${base}/service-settings`,
    {
      defaultStayMinutes: 100,
      turnMinutes: 5,
      autoCheckoutMinutes: 0,
      partySizeRules: [],
      customRules: [],
      version: 0,
    },
    { headers: idempotency() },
  );
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('another organisation (404, as if it did not exist)', () => {
  it('organisation B cannot read or change A’s services, exceptions, settings or operational day', async () => {
    const base = `/orgs/${orgA.organisationId}/locations/${orgA.locationId}`;
    for (const suffix of ['/services', '/service-exceptions', '/service-settings', '/operational-day']) {
      expect((await adminB.send('get', `${base}${suffix}`)).status, suffix).toBe(404);
    }
    const put = await adminB.send(
      'put',
      `${base}/services/${serviceA.id}`,
      { weekday: 2, name: 'Gekaapt', startTime: '17:00', endTime: '22:00', active: true, archived: true, version: 1 },
      { headers: idempotency() },
    );
    expect(put.status).toBe(404);
  });

  it('A’s ids through B’s own location are unknown (404), and B cannot reference A’s service in an exception', async () => {
    const base = `/orgs/${orgB.organisationId}/locations/${orgB.locationId}`;
    const put = await adminB.send(
      'put',
      `${base}/services/${serviceA.id}`,
      { weekday: 2, name: 'Gekaapt', startTime: '17:00', endTime: '22:00', active: true, archived: true, version: 1 },
      { headers: idempotency() },
    );
    expect(put.status).toBe(404);
    const exception = await adminB.send(
      'put',
      `${base}/service-exceptions/${exceptionA.id}`,
      {
        kind: 'close',
        dateFrom: '2026-12-24',
        dateTo: '2026-12-26',
        online: true,
        counter: true,
        archived: true,
        version: 1,
      },
      { headers: idempotency() },
    );
    expect(exception.status).toBe(404);
    const shift = await adminB.send(
      'post',
      `${base}/service-exceptions`,
      {
        kind: 'amend',
        dateFrom: '2026-12-24',
        dateTo: '2026-12-24',
        online: true,
        counter: true,
        shifts: [{ serviceId: serviceA.id, mode: 'closed' }],
      },
      { headers: idempotency() },
    );
    expect(shift.status).toBe(422);
    const day = OperationalDay.parse(
      (await adminB.send('get', `${base}/operational-day?businessDate=2026-09-22`)).body,
    );
    expect(day.services).toEqual([]);
  });
});

describe('another location of the same organisation', () => {
  it('A’s second location does not see the first location’s services, and cannot address them', async () => {
    const base = `/orgs/${orgA.organisationId}/locations/${secondA}`;
    const list = await adminA.send('get', `${base}/services`);
    expect((list.body as { items: Service[] }).items).toEqual([]);
    const put = await adminA.send(
      'put',
      `${base}/services/${serviceA.id}`,
      {
        weekday: 2,
        name: 'Verkeerde zaak',
        startTime: '17:00',
        endTime: '22:00',
        active: true,
        archived: false,
        version: 1,
      },
      { headers: idempotency() },
    );
    expect(put.status).toBe(404);
  });
});

describe('row-level security in the database', () => {
  it('in organisation B’s context, A’s rows do not exist; without a context nothing is visible', async () => {
    const client = await appClient(tdb);
    try {
      const tables = ['service', 'service_channel_policy', 'service_exception', 'location_service_settings'];
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [orgB.organisationId]);
      for (const table of tables) {
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE organisation_id = $1`, [
          orgA.organisationId,
        ]);
        expect(rows[0].n, table).toBe(0);
      }
      await expect(
        client.query(
          `INSERT INTO service (organisation_id, location_id, weekday, name, start_time, end_time)
           VALUES ($1, $2, 1, 'Ingeschoven', '12:00', '14:00')`,
          [orgA.organisationId, orgA.locationId],
        ),
      ).rejects.toThrow(/row-level security/);
      await client.query('ROLLBACK');

      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [orgA.organisationId]);
      await client.query(`SELECT set_config('app.location_id', $1, true)`, [secondA]);
      const { rows } = await client.query('SELECT count(*)::int AS n FROM service');
      expect(rows[0].n).toBe(0);
      await client.query('ROLLBACK');

      const { rows: none } = await client.query('SELECT count(*)::int AS n FROM service');
      expect(none[0].n).toBe(0);
    } finally {
      await client.end();
    }
  });
});
