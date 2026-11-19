import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { guestClient, publicBooking, publishedExperience } from './experiences-setup';

// Block B32 — the last place of a Booking Experience under real concurrency
// (FEAT-007 P6, § 10; ADR 0008). Bookings for one date also meet on the
// capacity lock; bookings for different dates take different capacity locks,
// so only the experience row lock keeps the campaign cap — that race is the
// one that proves it. Every refusal is 409 EXPERIENCE_UNAVAILABLE
// `cap_reached` and books nothing.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

const live = async (experienceId: string) =>
  (
    await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM reservation_experience x JOIN reservation r ON r.id = x.reservation_id
        WHERE x.experience_id = $1 AND x.status = 'active' AND r.booking_status IN ('confirmed', 'request')`,
      [experienceId],
    )
  ).rows[0]!.n;

function expectCapRefusals(results: { status: number; body: unknown }[], winners: number) {
  expect(results.filter((res) => res.status === 201)).toHaveLength(winners);
  for (const res of results.filter((x) => x.status !== 201)) {
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(ErrorEnvelope.parse(res.body).error).toMatchObject({
      code: 'EXPERIENCE_UNAVAILABLE',
      details: [{ field: 'experience', code: 'cap_reached' }],
    });
  }
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'exp-race');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the last place (P6; acceptance 8)', () => {
  it('five guests at once for a daily cap of two on one date: exactly two get it', async () => {
    const x = await publishedExperience(r, { name: 'Daglimiet', dailyCap: 2 });
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        guestClient(app).post(
          '/public/book/pub-exp-race/reservations',
          publicBooking({ date: '2026-10-02', experience: { id: x.id, originalTime: '19:30' } }),
        ),
      ),
    );
    expectCapRefusals(results, 2);
    expect(await live(x.id)).toBe(2);
  });

  it('six guests at once on six dates for a campaign cap of three: exactly three get it', async () => {
    const x = await publishedExperience(r, { name: 'Campagne', totalCap: 3, fixedTimes: ['17:00'] });
    const dates = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10'];
    const results = await Promise.all(
      dates.map((date) =>
        guestClient(app).post(
          '/public/book/pub-exp-race/reservations',
          publicBooking({ date, time: '17:00', experience: { id: x.id, originalTime: '19:30' } }),
        ),
      ),
    );
    expectCapRefusals(results, 3);
    expect(await live(x.id)).toBe(3);
    // A refused booking left no reservation behind.
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM reservation WHERE location_id = $1 AND business_date = ANY($2::date[])`,
      [r.scope.locationId, dates],
    );
    expect(rows[0]!.n).toBe(3);
  });
});
