import type { INestApplication } from '@nestjs/common';
import { HqDay, PublicReservationResult, type Reservation, ReservationResult, Zone } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { book, PANNINGEN, patch } from './invoice-details-setup';

// Block B31 — who may read and change invoice details, HQ visibility and
// leakage (FEAT-006 P6, P7, acceptance 8, 9; B31 acceptance 3, 5):
//   - read with reservation.read, write with reservation.modify, the guest
//     copy with guest.modify; Floor Staff and Read only change nothing;
//   - an HQ user reaches invoice details exactly where the reservation is
//     reachable: an organisation-wide grant at every location, a location
//     grant at its own only (404 elsewhere); the HQ day list carries the
//     paperclip facts, never the details or the remark;
//   - the booking page refuses invoice details, and neither its answer nor
//     the guest's manage page carries them.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-10-20T10:00:00.000Z'));
const people = {} as Record<'floor' | 'readOnly' | 'hqReader' | 'manager', Awaited<ReturnType<typeof signIn>>>;
const second = { id: '', zone: '', path: (_: string) => '' };
let withDetails: Reservation;
let atSecond: Reservation;

const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  r = await restaurant(app, 'invsec');
  // A second location of the organisation (block B04 route) with a dinner service and a zone.
  const created = await r.admin.send(
    'post',
    org('/locations'),
    {
      name: 'Amersfoort',
      slug: 'invsec-amersfoort',
      publicSlug: 'pub-invsec-amersfoort',
      timezone: 'Europe/Amsterdam',
      address: { town: 'Amersfoort', country: 'NL' },
    },
    { headers: idempotency() },
  );
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  second.id = created.body.id;
  second.path = (suffix: string) => org(`/locations/${second.id}${suffix}`);
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    const res = await r.admin.send(
      'post',
      second.path('/services'),
      { weekday, name: 'Diner', startTime: '17:00', endTime: '22:00' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
  second.zone = Zone.parse(
    (await r.admin.send('post', second.path('/zones'), { name: 'Zaal' }, { headers: idempotency() })).body,
  ).id;

  const table = await r.admin.send(
    'post',
    second.path('/tables'),
    { zoneId: second.zone, label: 'A1', seats: 6 },
    { headers: idempotency() },
  );
  expect(table.status, JSON.stringify(table.body)).toBe(201);

  for (const [who, role, scope] of [
    ['floor', 'floor_staff', r.scope],
    ['readOnly', 'read_only', r.scope],
    ['hqReader', 'read_only', { organisationId: r.scope.organisationId }],
    ['manager', 'location_manager', r.scope],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, scope, role);
    people[who] = await signIn(app, user.email);
  }

  withDetails = await book(r, {
    invoiceDetails: PANNINGEN,
    note: 'Allergie noten',
    guest: { name: 'Marieke', email: 'marieke@example.test' },
  });
  const res = await r.admin.send(
    'post',
    second.path('/reservations'),
    {
      date: '2026-11-05',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: second.zone },
      invoiceDetails: { name: 'Amersfoort BV', description: 'Jubileum' },
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  atSecond = ReservationResult.parse(res.body).reservation;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('the permission split (FEAT-006 P6)', () => {
  it('Floor Staff and Read only see the invoice details but cannot change them', async () => {
    for (const who of [people.floor, people.readOnly]) {
      const res = await who.send('get', r.path(`/reservations/${withDetails.id}`));
      expect(res.status).toBe(200);
      expect(res.body.invoiceDetails).toEqual(PANNINGEN);
      const changed = await who.send(
        'patch',
        r.path(`/reservations/${withDetails.id}`),
        { version: withDetails.version, patch: { invoiceDetails: null } },
        { headers: idempotency() },
      );
      expect(changed.status).toBe(403);
    }
    const res = await r.admin.send('get', r.path(`/reservations/${withDetails.id}`));
    expect(res.body.invoiceDetails).toEqual(PANNINGEN);
  });

  it('saving to the guest profile needs guest.modify', async () => {
    const path = org(`/guests/${withDetails.guestId}/invoice-details`);
    for (const who of [people.floor, people.readOnly]) {
      const res = await who.send('put', path, { version: 1, invoiceDetails: PANNINGEN }, { headers: idempotency() });
      expect(res.status).toBe(403);
    }
  });

  it('a change without an Idempotency-Key is refused', async () => {
    const noKey = await r.admin.send('patch', r.path(`/reservations/${withDetails.id}`), {
      version: withDetails.version,
      patch: { invoiceDetails: null },
    });
    expect(noKey.status).toBe(400);
  });
});

describe('HQ visibility follows reservation access (B31 acceptance 3)', () => {
  it('an organisation-wide reader sees invoice details at every location', async () => {
    const here = await people.hqReader.send('get', r.path(`/reservations/${withDetails.id}`));
    expect(here.status).toBe(200);
    const there = await people.hqReader.send('get', second.path(`/reservations/${atSecond.id}`));
    expect(there.status).toBe(200);
    expect(there.body.invoiceDetails).toMatchObject({ name: 'Amersfoort BV', description: 'Jubileum' });
  });

  it('a location grant reaches its own location only: the other location is 404', async () => {
    expect((await people.manager.send('get', r.path(`/reservations/${withDetails.id}`))).status).toBe(200);
    const elsewhere = await people.manager.send('get', second.path(`/reservations/${atSecond.id}`));
    expect(elsewhere.status).toBe(404);
    const list = await people.manager.send('get', second.path('/reservations?businessDate=2026-11-05'));
    expect(list.status).toBe(404);
  });

  it('the HQ day list carries the paperclip facts, never the details or the remark', async () => {
    const res = await r.admin.send('get', org(`/reservations?businessDate=${withDetails.businessDate}`));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const day = HqDay.parse(res.body);
    const item = day.locations.flatMap((l) => l.items).find((i) => i.id === withDetails.id)!;
    expect(item).toMatchObject({ hasRemark: true, attachmentCount: 0, hasInvoiceDetails: true });
    const json = JSON.stringify(res.body);
    expect(json).not.toContain('Panningenevents');
    expect(json).not.toContain('Allergie');
  });
});

describe('nothing reaches the guest (FEAT-006 P7, acceptance 8)', () => {
  const guest = () => {
    const ip = '203.0.113.31';
    return {
      get: (path: string) => request(app.getHttpServer()).get(path).set('X-Forwarded-For', ip),
      post: (path: string, body: object) =>
        request(app.getHttpServer())
          .post(path)
          .set('X-Forwarded-For', ip)
          .set('Idempotency-Key', crypto.randomUUID())
          .send(body),
    };
  };

  it('the booking page refuses invoice details; neither its answer nor the manage page carries them', async () => {
    const booking = {
      date: '2026-11-06',
      time: '19:00',
      partySize: 2,
      language: 'nl',
      guest: { name: 'Online Gast', email: 'online@example.test', phone: '+31 6 1234 5678' },
    };
    const refused = await guest().post('/public/book/pub-invsec/reservations', {
      ...booking,
      invoiceDetails: { name: 'Stiekem BV' },
    });
    expect(refused.status).toBe(422);

    const booked = await guest().post('/public/book/pub-invsec/reservations', booking);
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const result = PublicReservationResult.parse(booked.body).reservation;
    expect(JSON.stringify(booked.body)).not.toMatch(/invoice/i);

    // Staff add invoice details afterwards; the manage page still shows none of it.
    const list = await r.admin.send('get', r.path('/reservations?businessDate=2026-11-06'));
    const staffView = (list.body.items as Reservation[]).find((x) => x.guest?.name === 'Online Gast')!;
    const added = await patch(r, staffView, { invoiceDetails: PANNINGEN });
    expect(added.status).toBe(200);
    const token = result.manageUrl.slice(result.manageUrl.lastIndexOf('/') + 1);
    const manage = await guest().get(`/manage/${token}`);
    expect(manage.status).toBe(200);
    const json = JSON.stringify(manage.body);
    expect(json).not.toMatch(/invoice/i);
    for (const value of Object.values(PANNINGEN)) expect(json).not.toContain(value.split('\n')[0]);
  });
});
