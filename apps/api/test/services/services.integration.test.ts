import type { INestApplication } from '@nestjs/common';
import { autoCheckout, createDatabase, type Database } from '@guestit/backend';
import { OperationalDay, Service, ServiceException, ServiceList, ServiceSettings } from '@guestit/contracts';
import { createLogger } from '@guestit/observability/node';
import { Client } from 'pg';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B09: services, channel policy, date exceptions, service settings and
// the operational day against a real database with the production wiring.
// Dates: September 2026 is summer time in Amsterdam (UTC+2); 29 March 2026
// starts it (02:00 → 03:00), 25 October 2026 ends it (03:00 → 02:00).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let db: Database;
const clock = new FakeClock(new Date('2026-11-13T10:00:00.000Z'));
let org: { organisationId: string; locationId: string };
let london: string;
let admin: Awaited<ReturnType<typeof signIn>>;
let adminId: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  const { onboarding, locations } = services(app);
  org = await onboarding.createOrganisation(onboardingCommand('services-a'));
  london = (
    await locations.create(
      { organisationId: org.organisationId },
      {
        ...onboardingCommand('services-a2').firstLocation,
        slug: 'london',
        publicSlug: 'services-a-london',
        timezone: 'Europe/London',
      },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const user = await createStaff(app);
  adminId = user.id;
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  admin = await signIn(app, user.email);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  db = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await db?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const at = (locationId = org.locationId) => `/orgs/${org.organisationId}/locations/${locationId}`;

async function createService(body: Record<string, unknown>, locationId = org.locationId): Promise<Service> {
  const res = await admin.send('post', `${at(locationId)}/services`, body, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return Service.parse(res.body);
}

async function updateService(service: Service, changes: Record<string, unknown>) {
  const {
    id: _i,
    locationId: _l,
    crossesMidnight: _c,
    createdAt: _a,
    updatedAt: _u,
    archivedAt: _r,
    ...fields
  } = service;
  return admin.send(
    'put',
    `${at(service.locationId)}/services/${service.id}`,
    { ...fields, ...changes },
    {
      headers: idempotency(),
    },
  );
}

async function createException(body: Record<string, unknown>, locationId = org.locationId): Promise<ServiceException> {
  const res = await admin.send('post', `${at(locationId)}/service-exceptions`, body, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ServiceException.parse(res.body);
}

async function day(businessDate?: string, locationId = org.locationId): Promise<OperationalDay> {
  const query = businessDate ? `?businessDate=${businessDate}` : '';
  const res = await admin.send('get', `${at(locationId)}/operational-day${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return OperationalDay.parse(res.body);
}

async function auditActions(entityId: string): Promise<{ action: string; actor_id: string | null }[]> {
  const { rows } = await owner.query(
    'SELECT action, actor_id FROM audit_event WHERE entity_id = $1 ORDER BY occurred_at, id',
    [entityId],
  );
  return rows;
}

describe('week services and channel policy (SVC-001, SVC-002; acceptance 1, 2)', () => {
  it('creates a service with its own channel windows and an explicit capacity mode', async () => {
    const diner = await createService({
      weekday: 2,
      name: 'Diner',
      startTime: '17:00',
      endTime: '00:00',
      channels: {
        online: { mode: 'own', from: '17:00', to: '21:30' },
        counter: { mode: 'own', from: '17:00', to: '23:30' },
      },
      capacity: { mode: 'own', value: 60 },
    });
    expect(diner).toMatchObject({
      weekday: 2,
      crossesMidnight: true,
      capacity: { mode: 'own', value: 60 },
      active: true,
      archived: false,
      version: 1,
      archivedAt: null,
    });
    expect(await auditActions(diner.id)).toEqual([{ action: 'service.created', actor_id: adminId }]);
  });

  it('defaults: inherit on both channels and inherit capacity', async () => {
    const lunch = await createService({ weekday: 3, name: 'Lunch', startTime: '12:00', endTime: '15:00' });
    expect(lunch.channels).toEqual({ online: { mode: 'inherit' }, counter: { mode: 'inherit' } });
    expect(lunch.capacity).toEqual({ mode: 'inherit' });
    expect(lunch.crossesMidnight).toBe(false);
  });

  it('the operational day shows one service per week service with clamped channel windows, local and UTC', async () => {
    const tuesday = await day('2026-09-22');
    expect(tuesday).toMatchObject({ timeZone: 'Europe/Amsterdam', businessDate: '2026-09-22', weekday: 2 });
    expect(tuesday.services).toHaveLength(1);
    const [diner] = tuesday.services;
    expect(diner).toMatchObject({
      name: 'Diner',
      startTime: '17:00',
      endTime: '00:00',
      crossesMidnight: true,
      startsAt: '2026-09-22T15:00:00.000Z',
      endsAt: '2026-09-22T22:00:00.000Z',
      closed: false,
      capacity: { mode: 'own', value: 60 },
    });
    expect(diner!.serviceKey).toBe(`2026-09-22|${diner!.serviceId}`);
    expect(diner!.channels.online).toEqual({
      open: true,
      from: '17:00',
      to: '21:30',
      fromAt: '2026-09-22T15:00:00.000Z',
      toAt: '2026-09-22T19:30:00.000Z',
      source: 'policy',
      clamped: false,
    });
    expect(diner!.channels.counter).toMatchObject({ open: true, from: '17:00', to: '23:30', source: 'policy' });
  });

  it('a window wider than the service is clamped, never stretching it', async () => {
    const wide = await createService({
      weekday: 4,
      name: 'Diner',
      startTime: '17:00',
      endTime: '23:00',
      channels: { counter: { mode: 'own', from: '12:00', to: '23:30' } },
    });
    const thursday = await day('2026-09-24');
    const service = thursday.services.find((s) => s.serviceId === wide.id)!;
    expect(service.channels.counter).toMatchObject({ open: true, from: '17:00', to: '23:00', clamped: true });
  });

  it('a window entirely outside the service is refused (422)', async () => {
    const res = await admin.send(
      'post',
      `${at()}/services`,
      {
        weekday: 4,
        name: 'Fout',
        startTime: '17:00',
        endTime: '23:00',
        channels: { online: { mode: 'own', from: '10:00', to: '12:00' } },
      },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toContainEqual({ field: 'channels.online', code: 'outside_service' });
  });

  it('refuses an ambiguous capacity: own without a value, inherit with one', async () => {
    for (const capacity of [{ mode: 'own' }, { mode: 'inherit', value: 10 }, { mode: 'own', value: 0 }]) {
      const res = await admin.send(
        'post',
        `${at()}/services`,
        { weekday: 1, name: 'Cap', startTime: '17:00', endTime: '22:00', capacity },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(capacity)).toBe(422);
    }
  });
});

describe('a service past midnight keeps its business date (SVC-003; acceptance 3)', () => {
  it('Saturday 17:00–01:00 ends on Sunday 01:00 local, in the operational day of Saturday', async () => {
    const late = await createService({
      weekday: 6,
      name: 'Laat',
      startTime: '17:00',
      endTime: '01:00',
      channels: {
        online: { mode: 'own', from: '17:00', to: '21:30' },
        counter: { mode: 'own', from: '17:00', to: '00:30' },
      },
    });
    const saturday = await day('2026-09-26');
    const service = saturday.services.find((s) => s.serviceId === late.id)!;
    expect(service).toMatchObject({
      crossesMidnight: true,
      startsAt: '2026-09-26T15:00:00.000Z',
      endsAt: '2026-09-26T23:00:00.000Z',
      serviceKey: `2026-09-26|${late.id}`,
    });
    expect(service.channels.counter).toMatchObject({ to: '00:30', toAt: '2026-09-26T22:30:00.000Z' });
    // Sunday does not list Saturday's service.
    expect((await day('2026-09-27')).services.map((s) => s.serviceId)).not.toContain(late.id);
  });
});

describe('date exceptions (SVC-004, SVC-005; acceptance 2)', () => {
  let diner: Service;

  beforeAll(async () => {
    diner = await createService({
      weekday: 1,
      name: 'Diner maandag',
      startTime: '17:00',
      endTime: '22:00',
      channels: { online: { mode: 'own', from: '17:00', to: '20:00' } },
    });
  });

  it('an amend override wins over the week policy on its channel only', async () => {
    const exception = await createException({
      kind: 'amend',
      dateFrom: '2026-12-07',
      dateTo: '2026-12-07',
      online: true,
      counter: false,
      reason: 'Kerstdiner',
      shifts: [{ serviceId: diner.id, mode: 'override', from: '18:00', to: '19:00' }],
    });
    const monday = await day('2026-12-07');
    const service = monday.services.find((s) => s.serviceId === diner.id)!;
    expect(service.channels.online).toMatchObject({ open: true, from: '18:00', to: '19:00', source: 'exception' });
    expect(service.channels.counter).toMatchObject({ open: true, from: '17:00', to: '22:00', source: 'service' });
    expect(service.exceptionIds).toEqual([exception.id]);
    // The week after: back to the week policy.
    const next = (await day('2026-12-14')).services.find((s) => s.serviceId === diner.id)!;
    expect(next.channels.online).toMatchObject({ from: '17:00', to: '20:00', source: 'policy' });
  });

  it('inherit falls back to the week policy; a service not listed in an amend is closed', async () => {
    const other = await createService({ weekday: 1, name: 'Lunch maandag', startTime: '12:00', endTime: '14:00' });
    await createException({
      kind: 'amend',
      dateFrom: '2026-12-21',
      dateTo: '2026-12-21',
      online: true,
      counter: true,
      shifts: [{ serviceId: diner.id, mode: 'inherit' }],
    });
    const monday = await day('2026-12-21');
    expect(monday.services.find((s) => s.serviceId === diner.id)!.channels.online).toMatchObject({
      from: '17:00',
      to: '20:00',
      source: 'policy',
    });
    const lunch = monday.services.find((s) => s.serviceId === other.id)!;
    expect(lunch).toMatchObject({ closed: true });
    expect(lunch.channels.online).toMatchObject({ open: false, from: null, fromAt: null, source: 'exception' });
  });

  it('a close for several days closes every service on the chosen channels; the service stays listed', async () => {
    await createException({ kind: 'close', dateFrom: '2026-12-28', dateTo: '2027-01-04', online: true, counter: true });
    for (const date of ['2026-12-28', '2027-01-04']) {
      const service = (await day(date)).services.find((s) => s.serviceId === diner.id)!;
      expect(service.closed, date).toBe(true);
    }
    expect((await day('2027-01-11')).services.find((s) => s.serviceId === diner.id)!.closed).toBe(false);
  });

  it('lists exceptions overlapping a range, from the location’s today by default', async () => {
    const past = await createException({
      kind: 'close',
      dateFrom: '2026-10-05',
      dateTo: '2026-10-05',
      online: true,
      counter: false,
    });
    const listed = await admin.send('get', `${at()}/service-exceptions`);
    expect(listed.status).toBe(200);
    const ids = (listed.body as { items: ServiceException[] }).items.map((e) => e.id);
    expect(ids).not.toContain(past.id);
    const range = await admin.send('get', `${at()}/service-exceptions?from=2026-10-01&to=2026-10-31`);
    expect((range.body as { items: ServiceException[] }).items.map((e) => e.id)).toEqual([past.id]);
    const bad = await admin.send('get', `${at()}/service-exceptions?from=2026-10-31&to=2026-10-01`);
    expect(bad.status).toBe(422);
  });

  it('archives an exception instead of deleting it; the day returns to normal', async () => {
    const exception = await createException({
      kind: 'close',
      dateFrom: '2027-02-01',
      dateTo: '2027-02-01',
      online: true,
      counter: true,
    });
    expect((await day('2027-02-01')).services.find((s) => s.serviceId === diner.id)!.closed).toBe(true);
    const res = await admin.send(
      'put',
      `${at()}/service-exceptions/${exception.id}`,
      {
        kind: 'close',
        dateFrom: '2027-02-01',
        dateTo: '2027-02-01',
        online: true,
        counter: true,
        archived: true,
        version: 1,
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ServiceException.parse(res.body)).toMatchObject({ archived: true, version: 2 });
    expect((await day('2027-02-01')).services.find((s) => s.serviceId === diner.id)!.closed).toBe(false);
    expect((await auditActions(exception.id)).map((a) => a.action)).toEqual([
      'service.exception_created',
      'service.exception_archived',
    ]);
    const stale = await admin.send(
      'put',
      `${at()}/service-exceptions/${exception.id}`,
      {
        kind: 'close',
        dateFrom: '2027-02-01',
        dateTo: '2027-02-01',
        online: true,
        counter: true,
        archived: false,
        version: 1,
      },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
  });

  // FEAT-024 P8 (register DR-161 s): a closing day as in the prototype.
  it('a closure keeps its description, part of the day, widget notice and note; its services stay open', async () => {
    const closure = await createException({
      kind: 'close',
      dateFrom: '2027-02-01',
      dateTo: '2027-02-01',
      online: true,
      counter: true,
      name: ' Besloten feest ',
      closedFrom: '17:00',
      closedTo: '19:00',
      widgetNotice: true,
      guestText: 'Vanaf 19:00 ben je weer welkom.',
      note: 'Bedrijfsfeest van de buren',
    });
    expect(closure).toMatchObject({
      name: 'Besloten feest',
      closedFrom: '17:00',
      closedTo: '19:00',
      widgetNotice: true,
      guestText: 'Vanaf 19:00 ben je weer welkom.',
      note: 'Bedrijfsfeest van de buren',
    });
    const service = (await day('2027-02-01')).services.find((s) => s.serviceId === diner.id)!;
    expect(service.closed).toBe(false);
    // Left out: the whole day, no notice — as before.
    const whole = await createException({
      kind: 'close',
      dateFrom: '2027-02-08',
      dateTo: '2027-02-08',
      online: true,
      counter: true,
    });
    expect(whole).toMatchObject({ name: null, closedFrom: null, closedTo: null, widgetNotice: false, note: null });
    expect((await day('2027-02-08')).services.find((s) => s.serviceId === diner.id)!.closed).toBe(true);
  });

  it('refuses exceptions that make no sense, naming the field', async () => {
    const cases: [Record<string, unknown>, { field: string; code: string }][] = [
      [
        { kind: 'close', dateFrom: '2026-12-10', dateTo: '2026-12-09', online: true, counter: true },
        { field: 'dateTo', code: 'before_from' },
      ],
      [
        { kind: 'close', dateFrom: '2026-01-01', dateTo: '2027-06-01', online: true, counter: true },
        { field: 'dateTo', code: 'range_too_long' },
      ],
      [
        { kind: 'close', dateFrom: '2026-12-10', dateTo: '2026-12-10', online: false, counter: false },
        { field: 'online', code: 'no_channel' },
      ],
      [
        {
          kind: 'close',
          dateFrom: '2026-12-10',
          dateTo: '2026-12-10',
          online: true,
          counter: true,
          shifts: [{ serviceId: diner.id, mode: 'closed' }],
        },
        { field: 'shifts', code: 'not_allowed_for_close' },
      ],
      [
        {
          kind: 'amend',
          dateFrom: '2026-12-10',
          dateTo: '2026-12-10',
          online: true,
          counter: true,
          shifts: [{ serviceId: '0192f0a0-0000-7000-8000-000000000009', mode: 'closed' }],
        },
        { field: 'shifts.0.serviceId', code: 'unknown_service' },
      ],
      [
        {
          kind: 'amend',
          dateFrom: '2026-12-10',
          dateTo: '2026-12-10',
          online: true,
          counter: true,
          shifts: [
            { serviceId: diner.id, mode: 'closed' },
            { serviceId: diner.id, mode: 'inherit' },
          ],
        },
        { field: 'shifts.1.serviceId', code: 'duplicate' },
      ],
      [
        {
          kind: 'close',
          dateFrom: '2026-12-10',
          dateTo: '2026-12-10',
          online: true,
          counter: true,
          closedFrom: '18:00',
          closedTo: '17:00',
        },
        { field: 'closedTo', code: 'before_from' },
      ],
      [
        {
          kind: 'close',
          dateFrom: '2026-12-10',
          dateTo: '2026-12-10',
          online: true,
          counter: true,
          closedFrom: '18:00',
        },
        { field: 'closedTo', code: 'window_incomplete' },
      ],
      [
        {
          kind: 'amend',
          dateFrom: '2026-12-10',
          dateTo: '2026-12-10',
          online: true,
          counter: true,
          closedFrom: '18:00',
          closedTo: '19:00',
          shifts: [{ serviceId: diner.id, mode: 'inherit' }],
        },
        { field: 'closedFrom', code: 'only_for_close' },
      ],
    ];
    for (const [body, detail] of cases) {
      const res = await admin.send('post', `${at()}/service-exceptions`, body, { headers: idempotency() });
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(errorOf(res).details).toContainEqual(detail);
    }
  });
});

describe('archive instead of delete (SVC-006; acceptance 4)', () => {
  it('an archived service leaves the operational day and the list, stays readable, and can be restored', async () => {
    const svc = await createService({ weekday: 5, name: 'Vrijdag', startTime: '18:00', endTime: '22:00' });
    expect((await day('2026-09-25')).services.map((s) => s.serviceId)).toContain(svc.id);
    const archived = await updateService(svc, { archived: true });
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    const body = Service.parse(archived.body);
    expect(body).toMatchObject({ active: true, archived: true, version: 2 });
    expect(body.archivedAt).toBe(clock.now().toISOString());
    expect((await day('2026-09-25')).services.map((s) => s.serviceId)).not.toContain(svc.id);
    const list = ServiceList.parse((await admin.send('get', `${at()}/services`)).body);
    expect(list.items.map((s) => s.id)).not.toContain(svc.id);
    const all = ServiceList.parse((await admin.send('get', `${at()}/services?includeArchived=true`)).body);
    expect(all.items.map((s) => s.id)).toContain(svc.id);
    const restored = await updateService(body, { archived: false });
    expect(Service.parse(restored.body)).toMatchObject({ archived: false, archivedAt: null, version: 3 });
    expect((await auditActions(svc.id)).map((a) => a.action)).toEqual([
      'service.created',
      'service.archived',
      'service.restored',
    ]);
  });

  it('an inactive service stays listed and in the operational day, closed on every channel', async () => {
    const svc = await createService({ weekday: 5, name: 'Tijdelijk dicht', startTime: '15:00', endTime: '17:00' });
    const off = await updateService(svc, { active: false });
    expect(Service.parse(off.body)).toMatchObject({ active: false, archived: false, version: 2 });
    const friday = (await day('2026-09-25')).services.find((s) => s.serviceId === svc.id)!;
    expect(friday).toMatchObject({ closed: true });
    expect(friday.channels.counter).toMatchObject({ open: false, source: 'inactive' });
    expect((await auditActions(svc.id)).map((a) => a.action)).toEqual(['service.created', 'service.updated']);
  });

  it('the database refuses to delete a service, even for the application', async () => {
    const svc = await createService({ weekday: 5, name: 'Niet weg', startTime: '12:00', endTime: '14:00' });
    const app_ = new Client({ connectionString: tdb.appUrl });
    await app_.connect();
    try {
      await app_.query('BEGIN');
      await app_.query(`SELECT set_config('app.organisation_id', $1, true)`, [org.organisationId]);
      await expect(app_.query('DELETE FROM service WHERE id = $1', [svc.id])).rejects.toThrow(/permission denied/);
      await app_.query('ROLLBACK');
    } finally {
      await app_.end();
    }
  });

  it('updates need the version last read', async () => {
    const svc = await createService({ weekday: 5, name: 'Versie', startTime: '12:00', endTime: '14:00' });
    expect((await updateService(svc, { name: 'Versie 2' })).status).toBe(200);
    const stale = await updateService(svc, { name: 'Versie oud' });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    const missing = await admin.send(
      'put',
      `${at()}/services/0192f0a0-0000-7000-8000-000000000123`,
      { weekday: 5, name: 'X', startTime: '12:00', endTime: '14:00', active: true, archived: false, version: 1 },
      { headers: idempotency() },
    );
    expect(missing.status).toBe(404);
  });
});

describe('summer time in Amsterdam (acceptance 5, 6)', () => {
  it('on the spring Sunday a service 01:00–04:00 lasts two real hours', async () => {
    const svc = await createService({ weekday: 7, name: 'Nacht', startTime: '01:00', endTime: '04:00' });
    const spring = (await day('2026-03-29')).services.find((s) => s.serviceId === svc.id)!;
    expect(spring).toMatchObject({ startsAt: '2026-03-29T00:00:00.000Z', endsAt: '2026-03-29T02:00:00.000Z' });
    const autumn = (await day('2026-10-25')).services.find((s) => s.serviceId === svc.id)!;
    expect(autumn).toMatchObject({ startsAt: '2026-10-24T23:00:00.000Z', endsAt: '2026-10-25T03:00:00.000Z' });
    const ordinary = (await day('2026-11-01')).services.find((s) => s.serviceId === svc.id)!;
    expect(ordinary).toMatchObject({ startsAt: '2026-11-01T00:00:00.000Z', endsAt: '2026-11-01T03:00:00.000Z' });
  });
});

describe('two locations in different zones (acceptance 7)', () => {
  it('the same 19:00 service is a different UTC instant in Amsterdam and London; each day carries its zone', async () => {
    const ams = await createService({ weekday: 3, name: 'Diner', startTime: '19:00', endTime: '22:00' });
    const ldn = await createService({ weekday: 3, name: 'Dinner', startTime: '19:00', endTime: '22:00' }, london);
    const amsDay = await day('2026-09-23');
    const ldnDay = await day('2026-09-23', london);
    expect(ldnDay.timeZone).toBe('Europe/London');
    expect(amsDay.services.find((s) => s.serviceId === ams.id)!.startsAt).toBe('2026-09-23T17:00:00.000Z');
    expect(ldnDay.services.find((s) => s.serviceId === ldn.id)!.startsAt).toBe('2026-09-23T18:00:00.000Z');
    // London's services are not Amsterdam's.
    expect(amsDay.services.map((s) => s.serviceId)).not.toContain(ldn.id);
  });
});

describe('the location’s current business date', () => {
  it('is today in the location’s zone; after midnight inside yesterday’s service it is still yesterday', async () => {
    expect((await day()).today).toBe('2026-11-13');
    // Saturday 14 November 2026, Amsterdam (UTC+1): the late service runs 17:00–01:00.
    clock.advance(Date.parse('2026-11-14T23:30:00Z') - clock.now().getTime());
    try {
      const after = await day();
      expect(after.today).toBe('2026-11-14');
      expect(after.businessDate).toBe('2026-11-14');
      clock.advance(60 * 60_000); // 01:30 local: the service is over
      expect((await day()).today).toBe('2026-11-15');
    } finally {
      clock.advance(Date.parse('2026-11-13T10:00:00Z') - clock.now().getTime());
    }
  });

  it('refuses a business date that is not a date', async () => {
    const res = await admin.send('get', `${at()}/operational-day?businessDate=2026-02-30`);
    expect(res.status).toBe(422);
  });
});

describe('service settings: stay duration, turn time, auto-checkout (SVC-007; DR-54)', () => {
  const settings = {
    defaultStayMinutes: 105,
    turnMinutes: 10,
    autoCheckoutMinutes: 15,
    partySizeRules: [
      { partySize: 2, minMinutes: 90, maxMinutes: 105 },
      { partySize: 6, minMinutes: 120, maxMinutes: 150 },
    ],
    customRules: [
      { partySize: 2, weekdays: [5, 1, 2], from: '12:00', to: '15:00', minMinutes: 75, maxMinutes: 90 },
      { partySize: 4, weekdays: [], from: null, to: null, minMinutes: 120, maxMinutes: 135 },
    ],
  };

  it('answers the defaults with version 0 until first saved', async () => {
    const res = await admin.send('get', `${at(london)}/service-settings`);
    expect(ServiceSettings.parse(res.body)).toEqual({
      locationId: london,
      defaultStayMinutes: 90,
      turnMinutes: 15,
      autoCheckoutMinutes: 0,
      partySizeRules: [],
      customRules: [],
      version: 0,
    });
  });

  it('the operational day carries the turn time and the slot step for the matrix (FEAT-024 P2)', async () => {
    // Defaults until saved: turn time 15 and the capacity's 15-minute slot.
    expect(await day(undefined, london)).toMatchObject({ turnMinutes: 15, slotMinutes: 15 });
    const res = await admin.send(
      'put',
      `${at(london)}/service-settings`,
      // Auto-checkout stays off: the auto-checkout job test below counts the locations that use it.
      { ...settings, autoCheckoutMinutes: 0, version: 0 },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await day(undefined, london)).toMatchObject({ turnMinutes: 10, slotMinutes: 15 });
  });

  it('saves everything with version 0, keeps the rule order, and refuses a second first save', async () => {
    const res = await admin.send(
      'put',
      `${at()}/service-settings`,
      { ...settings, version: 0 },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const saved = ServiceSettings.parse(res.body);
    expect(saved).toMatchObject({ defaultStayMinutes: 105, turnMinutes: 10, autoCheckoutMinutes: 15, version: 1 });
    expect(saved.customRules.map((r) => r.partySize)).toEqual([2, 4]);
    expect(saved.customRules[0]!.weekdays).toEqual([1, 2, 5]);
    const again = await admin.send(
      'put',
      `${at()}/service-settings`,
      { ...settings, version: 0 },
      { headers: idempotency() },
    );
    expect(again.status).toBe(409);
    const replaced = await admin.send(
      'put',
      `${at()}/service-settings`,
      { ...settings, partySizeRules: [], customRules: [], version: 1 },
      { headers: idempotency() },
    );
    expect(ServiceSettings.parse(replaced.body)).toMatchObject({ partySizeRules: [], customRules: [], version: 2 });
    expect((await auditActions(org.locationId)).map((a) => a.action)).toEqual([
      'service.settings_updated',
      'service.settings_updated',
    ]);
  });

  it('refuses contradictory rules, naming the field', async () => {
    const res = await admin.send(
      'put',
      `${at(london)}/service-settings`,
      {
        ...settings,
        partySizeRules: [
          { partySize: 2, minMinutes: 90, maxMinutes: 105 },
          { partySize: 2, minMinutes: 120, maxMinutes: 60 },
        ],
        customRules: [{ partySize: 2, weekdays: [1, 1], from: '12:00', to: null, minMinutes: 60, maxMinutes: 60 }],
        version: 0,
      },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toEqual(
      expect.arrayContaining([
        { field: 'partySizeRules.1.partySize', code: 'duplicate' },
        { field: 'partySizeRules.1.maxMinutes', code: 'below_min' },
        { field: 'customRules.0.to', code: 'window_incomplete' },
        { field: 'customRules.0.weekdays', code: 'duplicate' },
      ]),
    );
  });
});

describe('the auto-checkout job (block B09 base; DR-54)', () => {
  it('finds the locations with auto-checkout on, with their zone and cutoff; checks out nothing before B13', async () => {
    const lines: string[] = [];
    const logger = createLogger({
      service: 'worker',
      level: 'trace',
      destination: new Writable({
        write(chunk, _enc, done) {
          lines.push(String(chunk));
          done();
        },
      }),
    });
    const now = new Date('2026-11-13T22:00:00.000Z');
    const result = await autoCheckout(db, now, logger);
    expect(result).toEqual([
      {
        organisationId: org.organisationId,
        locationId: org.locationId,
        timeZone: 'Europe/Amsterdam',
        marginMinutes: 15,
        cutoff: new Date('2026-11-13T21:45:00.000Z'),
        checkedOut: 0,
      },
    ]);
    // A handler supplied later (block B13) gets each location and its cutoff.
    const seen: string[] = [];
    await autoCheckout(db, now, logger, async (_db, location, cutoff) => {
      seen.push(`${location.locationId}@${cutoff.toISOString()}`);
      return 2;
    });
    expect(seen).toEqual([`${org.locationId}@2026-11-13T21:45:00.000Z`]);
    expect(lines.join('')).toContain('"checkedOut":2');
  });
});

describe('arrival times closed online every week (ZC item 14, Codex: persistence round-trip)', () => {
  it('stores them sorted and unique, keeps them when a PUT leaves them out, clears them with [], refuses a bad time', async () => {
    const own = (
      await services(app).locations.create(
        { organisationId: org.organisationId },
        {
          ...onboardingCommand('services-zc14').firstLocation,
          slug: 'zc14',
          publicSlug: 'services-a-zc14',
          timezone: 'Europe/Amsterdam',
        },
        { actorType: 'system', actorId: null },
      )
    ).id;
    const created = await createService(
      {
        weekday: 3,
        name: 'Diner',
        startTime: '17:00',
        endTime: '22:00',
        onlineClosedTimes: ['19:15', '19:00', '19:15'],
      },
      own,
    );
    expect(created.onlineClosedTimes).toEqual(['19:00', '19:15']);
    // A PUT without the field leaves the stored times as they are.
    const { onlineClosedTimes: _times, ...withoutTimes } = created;
    const renamed = await updateService(withoutTimes as Service, { name: 'Diner laat' });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    const kept = Service.parse(renamed.body);
    expect(kept.onlineClosedTimes).toEqual(['19:00', '19:15']);
    const read = ServiceList.parse((await admin.send('get', `${at(own)}/services`)).body);
    expect(read.items.find((s) => s.id === created.id)?.onlineClosedTimes).toEqual(['19:00', '19:15']);
    // One element holding two times is refused, not stored.
    const bad = await updateService(kept, { onlineClosedTimes: ['19:00,19:15'] });
    expect(bad.status).toBe(422);
    // An empty list clears them.
    const cleared = await updateService(kept, { onlineClosedTimes: [] });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(Service.parse(cleared.body).onlineClosedTimes).toEqual([]);
  });
});
