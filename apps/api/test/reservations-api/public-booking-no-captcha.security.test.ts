import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant } from '../capacity/capacity-setup';

// DR-201: without a captcha provider (the default of startTestApp, as on a
// server without CAPTCHA_PROVIDER) nobody can answer a challenge, so bookings
// are not challenged; the hard limits per address still refuse a flood.

let tdb: TestDatabase;
let app: INestApplication;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));

const post = (path: string, body: object, ip: string) => {
  let req = request(app.getHttpServer()).post(path).set('X-Forwarded-For', ip);
  for (const [name, value] of Object.entries(idempotency())) req = req.set(name, value);
  return req.send(body);
};
const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}`;

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  await restaurant(app, 'pubnocap');
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await app?.close();
  await tdb?.stop();
});

describe('bookings without a captcha provider (DR-201)', () => {
  it('six guests on one network book one after the other', async () => {
    for (let n = 1; n <= 6; n += 1) {
      const slot = { date: day(n), time: '19:00', partySize: 2 };
      const held = await post('/public/book/pub-pubnocap/holds', slot, '203.0.113.7');
      expect(held.status, `hold ${n}: ${JSON.stringify(held.body)}`).toBe(201);
      const booked = await post(
        '/public/book/pub-pubnocap/reservations',
        {
          ...slot,
          holdId: held.body.id,
          language: 'nl',
          guest: { name: `Guest ${n}`, email: `guest${n}@example.nl`, phone: '+31 6 1234 5678' },
        },
        '203.0.113.7',
      );
      expect(booked.status, `booking ${n}: ${JSON.stringify(booked.body)}`).toBe(201);
    }
  });

  it('a flood from one address still meets the hard limit; another address does not', async () => {
    const slot = { date: day(20), time: '19:00', partySize: 2 };
    for (let n = 1; n <= 30; n += 1) {
      const held = await post('/public/book/pub-pubnocap/holds', slot, '203.0.113.8');
      expect([403, 429], `attempt ${n}`).not.toContain(held.status);
    }
    const last = await post('/public/book/pub-pubnocap/holds', slot, '203.0.113.8');
    expect(last.status).toBe(429);
    expect(ErrorEnvelope.parse(last.body).error.code).toBe('RATE_LIMITED');
    const other = await post('/public/book/pub-pubnocap/holds', { ...slot, date: day(21) }, '203.0.113.9');
    expect(other.status).toBe(201);
  });
});
