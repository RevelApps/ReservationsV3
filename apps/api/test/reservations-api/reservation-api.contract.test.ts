import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  DayAvailability,
  ErrorEnvelope,
  ManageView,
  MonthAvailability,
  PublicHold,
  PublicLocation,
  PublicReservationResult,
  Reservation,
  ReservationList,
  ReservationResult,
} from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B15 contract tests, one per endpoint, against the real API and
// database (acceptance 7: no frontend involved). Every answer — success and
// error — parses with its Zod schema, and its status is one the OpenAPI
// document declares for that operation.

const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
let ip = 0;

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = Object.keys(doc.paths[path]?.[method]?.responses ?? {});
  expect(declared, `${method} ${path} is in the OpenAPI document`).not.toEqual([]);
  expect(declared, `${method} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = (res.status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `${method} ${path} ${res.status}: ${JSON.stringify(res.body)}`).toBe(true);
}

const pub = () => {
  const from = `198.18.0.${(ip += 1)}`;
  return {
    get: (path: string) => request(app.getHttpServer()).get(path).set('X-Forwarded-For', from),
    post: (path: string, body: object) =>
      request(app.getHttpServer()).post(path).set('X-Forwarded-For', from).set(idempotency()).send(body),
  };
};

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'res-api-contract');
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await app?.close();
  await tdb?.stop();
});

const base = '/orgs/{orgId}/locations/{locationId}/reservations';

describe('staff reservation endpoints match the contract', () => {
  let made: Reservation;

  it('POST /reservations: 201, 422, 409, 400', async () => {
    const body = {
      date: '2026-09-24',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'table', id: r.s1.id },
    };
    const created = await r.admin.send('post', r.path('/reservations'), body, { headers: idempotency() });
    check(created, 'post', base, ReservationResult);
    made = ReservationResult.parse(created.body).reservation;
    check(
      await r.admin.send('post', r.path('/reservations'), { ...body, partySize: 0 }, { headers: idempotency() }),
      'post',
      base,
      ReservationResult,
    );
    check(
      await r.admin.send('post', r.path('/reservations'), body, { headers: idempotency() }),
      'post',
      base,
      ReservationResult,
    );
    check(await r.admin.send('post', r.path('/reservations'), body), 'post', base, ReservationResult);
  });

  it('GET /reservations and /reservations/{id}: 200, 422, 404', async () => {
    check(await r.admin.send('get', r.path('/reservations?businessDate=2026-09-24')), 'get', base, ReservationList);
    check(await r.admin.send('get', r.path('/reservations?businessDate=x')), 'get', base, ReservationList);
    check(await r.admin.send('get', r.path(`/reservations/${made.id}`)), 'get', `${base}/{reservationId}`, Reservation);
    check(await r.admin.send('get', r.path('/reservations/nope')), 'get', `${base}/{reservationId}`, Reservation);
  });

  it('PATCH /reservations/{id}: 200, 409', async () => {
    const path = r.path(`/reservations/${made.id}`);
    const ok = await r.admin.send(
      'patch',
      path,
      { version: made.version, patch: { note: 'Quiet table' } },
      { headers: idempotency() },
    );
    check(ok, 'patch', `${base}/{reservationId}`, ReservationResult);
    check(
      await r.admin.send('patch', path, { version: 1, patch: { note: 'x' } }, { headers: idempotency() }),
      'patch',
      `${base}/{reservationId}`,
      ReservationResult,
    );
  });

  it('POST /visit and /cancel: 200, 409, 422', async () => {
    const visit = r.path(`/reservations/${made.id}/visit`);
    check(
      await r.admin.send('post', visit, { visitStatus: 'arrived' }, { headers: idempotency() }),
      'post',
      `${base}/{reservationId}/visit`,
      Reservation,
    );
    check(
      await r.admin.send('post', visit, { visitStatus: 'gone' }, { headers: idempotency() }),
      'post',
      `${base}/{reservationId}/visit`,
      Reservation,
    );
    const cancel = r.path(`/reservations/${made.id}/cancel`);
    check(
      await r.admin.send('post', cancel, {}, { headers: idempotency() }),
      'post',
      `${base}/{reservationId}/cancel`,
      Reservation,
    );
    await r.admin.send('post', visit, { visitStatus: 'expected' }, { headers: idempotency() });
    check(
      await r.admin.send('post', cancel, {}, { headers: idempotency() }),
      'post',
      `${base}/{reservationId}/cancel`,
      Reservation,
    );
  });
});

describe('public endpoints match the contract', () => {
  const slug = '/public/book/pub-res-api-contract';
  let token = '';

  it('GET location, availability and month: 200, 404, 422', async () => {
    check(await pub().get(slug), 'get', '/public/book/{slug}', PublicLocation);
    check(await pub().get('/public/book/nowhere'), 'get', '/public/book/{slug}', PublicLocation);
    check(
      await pub().get(`${slug}/availability?date=2026-09-24&pax=2`),
      'get',
      '/public/book/{slug}/availability',
      DayAvailability,
    );
    check(
      await pub().get(`${slug}/availability?date=2026-09-24`),
      'get',
      '/public/book/{slug}/availability',
      DayAvailability,
    );
    check(
      await pub().get(`${slug}/availability/month?month=2026-10&pax=2`),
      'get',
      '/public/book/{slug}/availability/month',
      MonthAvailability,
    );
  });

  it('POST holds and reservations: 201, 422, 409', async () => {
    const guest = pub();
    const hold = await guest.post(`${slug}/holds`, { date: '2026-09-25', time: '19:00', partySize: 2 });
    check(hold, 'post', '/public/book/{slug}/holds', PublicHold);
    check(
      await guest.post(`${slug}/holds`, { date: '2026-09-25', time: '19:00', partySize: 2, seatId: r.k1.id }),
      'post',
      '/public/book/{slug}/holds',
      PublicHold,
    );
    const held = PublicHold.parse(hold.body);
    const booking = {
      holdId: held.id,
      date: held.date,
      time: held.time,
      partySize: 2,
      language: 'nl',
      guest: { name: 'C', email: 'c@example.nl', phone: '+31 6 1234 5678' },
    };
    const booked = await guest.post(`${slug}/reservations`, booking);
    check(booked, 'post', '/public/book/{slug}/reservations', PublicReservationResult);
    const url = PublicReservationResult.parse(booked.body).reservation.manageUrl;
    token = url.slice(url.lastIndexOf('/') + 1);
    check(
      await guest.post(`${slug}/reservations`, booking),
      'post',
      '/public/book/{slug}/reservations',
      PublicReservationResult,
    );
    check(
      await guest.post(`${slug}/reservations`, { ...booking, holdId: undefined, language: 'de' }),
      'post',
      '/public/book/{slug}/reservations',
      PublicReservationResult,
    );
  });

  it('GET /manage/{token} and POST /manage/{token}/cancel: 200, 404', async () => {
    check(await pub().get(`/manage/${token}`), 'get', '/manage/{token}', ManageView);
    check(await pub().get('/manage/AAAAAAAAAAAAAAAAAAAAAA'), 'get', '/manage/{token}', ManageView);
    check(await pub().post(`/manage/${token}/cancel`, {}), 'post', '/manage/{token}/cancel', ManageView);
    check(await pub().post('/manage/AAAAAAAAAAAAAAAAAAAAAA/cancel', {}), 'post', '/manage/{token}/cancel', ManageView);
    check(await pub().post(`/manage/${token}/cancel`, { reason: 'x' }), 'post', '/manage/{token}/cancel', ManageView);
  });
});

describe('status routes match the contract (block B17)', () => {
  it('POST /no-show, /restore and /confirm: 200, 409, 422', async () => {
    const make = async (extra: Record<string, unknown>) =>
      ReservationResult.parse(
        (
          await r.admin.send(
            'post',
            r.path('/reservations'),
            { date: '2026-10-01', time: '19:00', partySize: 2, channel: 'counter', ...extra },
            { headers: idempotency() },
          )
        ).body,
      ).reservation;
    const made = await make({ seat: { type: 'table', id: r.k1.id } });
    const noShow = `${base}/{reservationId}/no-show`;
    check(
      await r.admin.send('post', r.path(`/reservations/${made.id}/no-show`), {}, { headers: idempotency() }),
      'post',
      noShow,
      Reservation,
    );
    check(
      await r.admin.send(
        'post',
        r.path(`/reservations/${made.id}/no-show`),
        { version: 99 },
        { headers: idempotency() },
      ),
      'post',
      noShow,
      Reservation,
    );
    const restore = `${base}/{reservationId}/restore`;
    check(
      await r.admin.send('post', r.path(`/reservations/${made.id}/restore`), {}, { headers: idempotency() }),
      'post',
      restore,
      ReservationResult,
    );
    check(
      await r.admin.send('post', r.path(`/reservations/${made.id}/restore`), { x: 1 }, { headers: idempotency() }),
      'post',
      restore,
      ReservationResult,
    );
    const request = await make({
      seat: { type: 'zone', id: r.kamer.id },
      partySize: 4,
      bookingStatus: 'request',
      time: '20:00',
    });
    const confirm = `${base}/{reservationId}/confirm`;
    check(
      await r.admin.send(
        'post',
        r.path(`/reservations/${request.id}/confirm`),
        { seat: { type: 'table', id: r.s1.id } },
        { headers: idempotency() },
      ),
      'post',
      confirm,
      ReservationResult,
    );
    check(
      await r.admin.send(
        'post',
        r.path(`/reservations/${request.id}/confirm`),
        { seat: { type: 'table', id: r.k2.id } },
        { headers: idempotency() },
      ),
      'post',
      confirm,
      ReservationResult,
    );
  });
});
