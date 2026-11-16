import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B15 acceptance 1 through the HTTP API: concurrent requests for the
// last seat produce exactly one reservation; every other request gets a clean
// 409 CAPACITY_CHANGED — staff and public alike — and the database never holds
// more than the seat allows. Also: the same Idempotency-Key sent twice at once
// never creates two reservations.

const WRITERS = 8;
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, maxConnections: 16 });
  r = await restaurant(app, 'res-api-race');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function live(date: string): Promise<number> {
  const { rows } = await owner.query<{ n: string }>(
    `SELECT count(*) AS n FROM reservation WHERE location_id = $1 AND business_date = $2
       AND booking_status IN ('confirmed', 'request')`,
    [r.scope.locationId, date],
  );
  return Number(rows[0]!.n);
}

describe('the last seat (acceptance 1)', () => {
  it('two staff requests for the last table: one 201, one 409 CAPACITY_CHANGED', async () => {
    const attempt = () =>
      r.admin.send(
        'post',
        r.path('/reservations'),
        { date: '2026-09-24', time: '19:00', partySize: 4, channel: 'counter', seat: { type: 'table', id: r.k1.id } },
        { headers: idempotency() },
      );
    const results = await Promise.all([attempt(), attempt()]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    const refused = results.find((res) => res.status === 409)!;
    expect(ErrorEnvelope.parse(refused.body).error.code).toBe('CAPACITY_CHANGED');
    expect(await live('2026-09-24')).toBe(1);
  });

  it(`${WRITERS} public bookings for a restaurant with room for 4 parties of two: exactly 4 win`, async () => {
    // Party of 2 online: S1, S2, K1, K2 (the combination only when no single table fits).
    const attempt = (i: number) =>
      request(app.getHttpServer())
        .post('/public/book/pub-res-api-race/reservations')
        .set('X-Forwarded-For', `192.0.2.${i + 1}`)
        .set('Idempotency-Key', `race-public-${i}-${Date.now()}`)
        .send({
          date: '2026-09-25',
          time: '19:00',
          partySize: 2,
          language: 'nl',
          guest: { name: `Racer ${i}`, email: `racer${i}@example.nl`, phone: '+31 6 1234 5678' },
        });
    const results = await Promise.all(Array.from({ length: WRITERS }, (_, i) => attempt(i)));
    const statuses = results.map((res) => res.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(4);
    for (const res of results.filter((x) => x.status !== 201)) {
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('CAPACITY_CHANGED');
    }
    expect(await live('2026-09-25')).toBe(4);
  });

  it('the same Idempotency-Key twice at once: one reservation; the other is a replay or IDEMPOTENCY_IN_PROGRESS', async () => {
    const headers = idempotency();
    const body = {
      date: '2026-09-26',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'table', id: r.s1.id },
    };
    const results = await Promise.all([
      r.admin.send('post', r.path('/reservations'), body, { headers }),
      r.admin.send('post', r.path('/reservations'), body, { headers }),
    ]);
    for (const res of results) {
      if (res.status !== 201) {
        expect(res.status).toBe(409);
        expect(ErrorEnvelope.parse(res.body).error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
      }
    }
    expect(results.some((res) => res.status === 201)).toBe(true);
    expect(await live('2026-09-26')).toBe(1);
  });
});
