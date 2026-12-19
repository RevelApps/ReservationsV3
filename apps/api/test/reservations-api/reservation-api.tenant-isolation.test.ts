import type { INestApplication } from '@nestjs/common';
import { ReservationResult } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReservationList } from '@guestit/contracts';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B15 tenant isolation (three locks): a reservation of one organisation
// is unreachable through another's routes — read, change, cancel, visit all
// answer 404, the same as an unknown id — and a public page lists and books
// only its own location.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'res-iso-a');
  b = await restaurant(app, 'res-iso-b');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('reservations across tenants', () => {
  it("another organisation's reservation is 404 on every route, and nothing changes", async () => {
    const created = await a.admin.send(
      'post',
      a.path('/reservations'),
      { date: '2026-09-24', time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'table', id: a.s1.id } },
      { headers: idempotency() },
    );
    const made = ReservationResult.parse(created.body).reservation;
    const id = made.id;
    expect((await b.admin.send('get', b.path(`/reservations/${id}`))).status).toBe(404);
    expect(
      (
        await b.admin.send(
          'patch',
          b.path(`/reservations/${id}`),
          { version: 1, patch: { note: 'x' } },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(404);
    expect(
      (await b.admin.send('post', b.path(`/reservations/${id}/cancel`), {}, { headers: idempotency() })).status,
    ).toBe(404);
    expect(
      (
        await b.admin.send(
          'post',
          b.path(`/reservations/${id}/visit`),
          { visitStatus: 'arrived' },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(404);
    // ZC item 2: putting it under option (or lifting one) is out of reach too.
    expect(
      (
        await b.admin.send(
          'post',
          b.path(`/reservations/${id}/option`),
          { until: '2026-09-23T10:00:00.000Z', version: made.version },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await b.admin.send(
          'post',
          a.path(`/reservations/${id}/option`),
          { until: null, version: made.version },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(404);
    // B's admin naming A's organisation in the path: out of scope.
    expect((await b.admin.send('get', a.path(`/reservations/${id}`))).status).toBe(404);
    const list = await b.admin.send('get', b.path('/reservations?businessDate=2026-09-24'));
    expect(list.body.items).toEqual([]);
    const still = await a.admin.send('get', a.path(`/reservations/${id}`));
    expect(still.body).toMatchObject({
      version: made.version,
      bookingStatus: 'confirmed',
      note: null,
      optionUntil: null,
    });
  });

  it('a public booking at B lands in B only', async () => {
    const res = await request(app.getHttpServer())
      .post('/public/book/pub-res-iso-b/reservations')
      .set(idempotency())
      .send({
        date: '2026-09-25',
        time: '19:00',
        partySize: 2,
        language: 'nl',
        guest: { name: 'B', email: 'b@example.nl', phone: '+31 6 1234 5678' },
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await a.admin.send('get', a.path('/reservations?businessDate=2026-09-25'))).body.items).toEqual([]);
    expect((await b.admin.send('get', b.path('/reservations?businessDate=2026-09-25'))).body.items).toHaveLength(1);
  });
});

describe('search stays in the user’s own location (block B26; RES-010)', () => {
  it('a location manager finds their location’s bookings; another location of the same organisation is 404', async () => {
    const date = '2026-09-25';
    for (const name of ['Zoekbaar Eerste', 'Zoekbaar Tweede']) {
      const res = await a.admin.send(
        'post',
        a.path('/reservations'),
        {
          date,
          time: '19:00',
          partySize: 2,
          channel: 'counter',
          seat: { type: 'zone', id: a.kamer.id },
          guest: { name },
        },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const second = await services(app).locations.create(
      { organisationId: a.scope.organisationId },
      { ...onboardingCommand('res-iso-a2').firstLocation, slug: 'tweede', publicSlug: 'res-iso-tweede' },
      { actorType: 'staff', actorId: a.adminId },
    );
    const user = await createStaff(app);
    await grant(app, user.id, a.scope, 'location_manager');
    const manager = await signIn(app, user.email);

    const own = await manager.send('get', a.path(`/reservations?businessDate=${date}&q=Zoekbaar`));
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    const items = ReservationList.parse(own.body).items;
    expect(items.map((r) => r.guest?.name).sort()).toEqual(['Zoekbaar Eerste', 'Zoekbaar Tweede']);
    expect(items.every((r) => r.locationId === a.scope.locationId)).toBe(true);

    const elsewhere = `/orgs/${a.scope.organisationId}/locations/${second.id}/reservations?businessDate=${date}&q=Zoekbaar`;
    expect((await manager.send('get', elsewhere)).status).toBe(404);
    // Another organisation's search never finds them either.
    const theirs = ReservationList.parse(
      (await b.admin.send('get', b.path(`/reservations?businessDate=${date}&q=Zoekbaar`))).body,
    );
    expect(theirs.items).toEqual([]);
  });
});
