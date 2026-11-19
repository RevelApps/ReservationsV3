import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, PublicHold, PublicReservationResult } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { CAPTCHA_PASS, FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B15 security: the abuse protection of the public routes (decision
// B10, acceptance 6) — an ordinary booking never meets a captcha; a burst
// from one source is challenged and then rate limited; token guessing on the
// manage route is limited — the manage token never appears in logs or the
// idempotency store, and the public routes reach only their own tenant.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
const logs: string[] = [];
const captcha = new TestCaptcha();
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
let ips = 0;
const freshIp = () => `203.0.113.${(ips += 1)}`;
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

function client(ip = freshIp()) {
  return {
    get: (path: string) => request(app.getHttpServer()).get(path).set('X-Forwarded-For', ip),
    post: (path: string, body: object, headers: Record<string, string> = {}) => {
      let req = request(app.getHttpServer()).post(path).set('X-Forwarded-For', ip);
      for (const [name, value] of Object.entries({ ...idempotency(), ...headers })) req = req.set(name, value);
      return req.send(body);
    },
  };
}

const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}`;

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha, logs });
  a = await restaurant(app, 'pubsec-a');
  b = await restaurant(app, 'pubsec-b');
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await app?.close();
  await tdb?.stop();
});

describe('abuse protection (acceptance 6)', () => {
  it('an ordinary booking (a hold and a reservation) needs no captcha and no session', async () => {
    const guest = client();
    const hold = await guest.post('/public/book/pub-pubsec-a/holds', { date: day(1), time: '19:00', partySize: 2 });
    expect(hold.status, JSON.stringify(hold.body)).toBe(201);
    const held = PublicHold.parse(hold.body);
    const booked = await guest.post('/public/book/pub-pubsec-a/reservations', {
      holdId: held.id,
      date: held.date,
      time: held.time,
      partySize: 2,
      language: 'en',
      guest: { name: 'Ordinary', email: 'ordinary@example.nl', phone: '+31 6 1234 5678' },
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    expect(captcha.seen).toEqual([]);
  });

  it('a burst from one source is challenged, then rate limited; another source is unaffected', async () => {
    const burst = client();
    const hold = (n: number, headers: Record<string, string> = {}) =>
      burst.post('/public/book/pub-pubsec-a/holds', { date: day(n), time: '18:00', partySize: 2 }, headers);
    for (let n = 1; n <= 5; n += 1) expect((await hold(n)).status, `hold ${n}`).toBe(201);
    const challenged = await hold(6);
    expect(challenged.status).toBe(403);
    expect(err(challenged).code).toBe('CAPTCHA_REQUIRED');
    const wrong = await hold(6, { 'X-Captcha-Token': 'not-it' });
    expect(wrong.status).toBe(403);
    const answered = await hold(6, { 'X-Captcha-Token': CAPTCHA_PASS });
    expect(answered.status, JSON.stringify(answered.body)).toBe(201);
    // 8 attempts so far; the per-IP limit for holds is 30 in ten minutes.
    for (let n = 9; n <= 30; n += 1) {
      expect((await hold(n % 28 || 28, { 'X-Captcha-Token': CAPTCHA_PASS })).status, `attempt ${n}`).not.toBe(429);
    }
    const limited = await hold(29, { 'X-Captcha-Token': CAPTCHA_PASS });
    expect(limited.status).toBe(429);
    expect(err(limited).code).toBe('RATE_LIMITED');
    expect(limited.headers['retry-after']).toBe('600');

    const other = await client().post('/public/book/pub-pubsec-a/holds', { date: day(7), time: '20:00', partySize: 2 });
    expect(other.status).toBe(201);

    // Ten minutes later the window has moved on.
    clock.advance(10 * 60_000 + 1);
    expect((await hold(29)).status).toBe(201);
  });

  it('guessing manage tokens is rate limited per IP', async () => {
    const guesser = client();
    let last = 0;
    for (let i = 0; i < 61; i += 1) {
      last = (await guesser.get(`/manage/${'A'.repeat(21)}${String.fromCharCode(65 + (i % 26))}`)).status;
      if (i < 60) expect(last, `guess ${i}`).toBe(404);
    }
    expect(last).toBe(429);
  });

  it('availability queries are rate limited per IP (block B26; T14): 300 in ten minutes, then 429', async () => {
    const reader = client();
    const other = client();
    for (let i = 0; i < 300; i += 1) {
      const res = await reader.get(`/public/book/pub-pubsec-a/availability?date=${day(20)}&pax=2`);
      expect(res.status, `query ${i}`).toBe(200);
    }
    expect((await reader.get(`/public/book/pub-pubsec-a/availability?date=${day(20)}&pax=2`)).status).toBe(429);
    // Another source is unaffected.
    expect((await other.get(`/public/book/pub-pubsec-a/availability?date=${day(20)}&pax=2`)).status).toBe(200);
  });
});

describe('secrets and tenants', () => {
  it('the manage token never appears in the logs; its path is logged as /manage/:token', async () => {
    const guest = client();
    const booked = PublicReservationResult.parse(
      (
        await guest.post('/public/book/pub-pubsec-a/reservations', {
          date: day(12),
          time: '19:00',
          partySize: 2,
          language: 'nl',
          guest: { name: 'Secret Keeper', email: 'secret@example.nl', phone: '+31 6 1234 5678' },
        })
      ).body,
    ).reservation;
    const token = booked.manageUrl.slice(booked.manageUrl.lastIndexOf('/') + 1);
    expect((await guest.get(`/manage/${token}`)).status).toBe(200);
    expect((await guest.post(`/manage/${token}/cancel`, {})).status).toBe(200);
    const all = logs.join('\n');
    expect(all).not.toContain(token);
    expect(all).toContain('/manage/:token');
    expect(all).not.toContain('secret@example.nl');
  });

  it('a public page reaches only its own location: another location’s hold is unknown there', async () => {
    const guest = client();
    const held = PublicHold.parse(
      (await guest.post('/public/book/pub-pubsec-a/holds', { date: day(14), time: '19:00', partySize: 2 })).body,
    );
    const elsewhere = await guest.post('/public/book/pub-pubsec-b/reservations', {
      holdId: held.id,
      date: held.date,
      time: held.time,
      partySize: 2,
      language: 'nl',
      guest: { name: 'Wrong Door', email: 'wrong@example.nl', phone: '+31 6 1234 5678' },
    });
    expect(elsewhere.status).toBe(422);
    expect(err(elsewhere).details).toEqual([{ field: 'holdId', code: 'unknown_hold' }]);
    const list = await b.admin.send('get', b.path(`/reservations?businessDate=${day(14)}`));
    expect(list.body.items).toEqual([]);
  });

  it('public routes carry no session; staff routes still need one', async () => {
    const res = await client().get(a.path('/reservations?businessDate=2026-10-01'));
    expect(res.status).toBe(401);
    const noKey = await request(app.getHttpServer())
      .post('/public/book/pub-pubsec-a/holds')
      .set('X-Forwarded-For', freshIp())
      .send({ date: day(15), time: '19:00', partySize: 2 });
    expect(noKey.status).toBe(400);
    expect(err(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
});
