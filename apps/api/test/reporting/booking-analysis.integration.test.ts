import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { BookingAnalysis, DayAvailability, PublicLocation } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

/**
 * FEAT-039 § 5 (DR-199): the brief's eight attempts A–H through the real routes, against a real database.
 * The widget's steps go to attempt-events; the searches and bookings carry the attempt in headers.
 * Restaurant A measures; restaurant B does not, and must see none of A's figures.
 *
 * Wednesday 13 January 2027, Amsterdam; the clock stands at 23:30 local time, after dinner (17:00–22:00), so a
 * search for today finds no time at all (attempt E). The other attempts search for Thursday the 14th.
 */
const clock = new FakeClock(new Date('2027-01-13T22:30:00Z'));
const TODAY = '2027-01-13';
const TOMORROW = '2027-01-14';
let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
let ips = 0;

function guest() {
  const ip = `198.51.100.${(ips += 1)}`;
  const server = () => request(app.getHttpServer());
  return {
    get: (path: string, headers: Record<string, string> = {}) =>
      server().get(path).set('X-Forwarded-For', ip).set(headers),
    post: (path: string, body: object, headers: Record<string, string> = {}) =>
      server().post(path).set('X-Forwarded-For', ip).set(idempotency()).set(headers).send(body),
  };
}

/** One widget attempt, as the page would run it. */
function attempt(slug: string) {
  const id = randomUUID();
  const client = guest();
  let query: string | null = null;
  const step = async (kind: string, extra: object = {}) => {
    const res = await client.post(`/public/book/${slug}/attempt-events`, {
      eventId: randomUUID(),
      attemptId: id,
      queryId: query,
      kind,
      device: 'mobile',
      surface: 'page',
      ...extra,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
  };
  const headers = () => ({ 'X-Booking-Attempt': id, 'X-Booking-Query': query ?? '', 'X-Booking-Device': 'mobile' });
  return {
    id,
    step,
    /** States a wish for two at `wish` on `date`, and searches. */
    async search(date: string, wish: string | null, type?: string) {
      query = randomUUID();
      await step('preference_selected', {
        date,
        partySize: 2,
        preference: wish ? 'explicit' : 'unknown',
        desiredTime: wish,
      });
      const res = await client.get(
        `/public/book/${slug}/availability?date=${date}&pax=2${type ? `&type=${type}` : ''}`,
        headers(),
      );
      return res;
    },
    async book(date: string, time: string, idempotencyKey?: string) {
      await step('offer_viewed', { offeredTimes: [time] });
      await step('slot_selected', { chosenTime: time });
      await step('form_started');
      await step('booking_submitted');
      const extra: Record<string, string> = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {};
      return client.post(
        `/public/book/${slug}/reservations`,
        {
          date,
          time,
          partySize: 2,
          language: 'nl',
          guest: { name: 'Proef', email: `proef-${id}@example.nl`, phone: '+31 6 1234 5678' },
        },
        { ...headers(), ...extra },
      );
    },
  };
}

const report = async (r: Restaurant, suffix = '') => {
  const res = await r.admin.send('get', r.path(`/reports/booking-analysis?from=${TODAY}&to=${TODAY}${suffix}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return BookingAnalysis.parse(res.body);
};

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'analysis-a');
  b = await restaurant(app, 'analysis-b');
  process.env.BOOKING_ANALYSIS_LOCATIONS = a.scope.locationId;
}, 180_000);

afterAll(async () => {
  delete process.env.BOOKING_ANALYSIS_LOCATIONS;
  await app?.close();
  await tdb?.stop();
});

describe('booking analysis through the real routes (FEAT-039 § 5)', () => {
  it('before anything is measured: "ready for the baseline" with empty figures; another location is off', async () => {
    expect((await report(a)).status).toBe('ready');
    expect((await report(b)).status).toBe('off');
    expect(PublicLocation.parse((await guest().get('/public/book/pub-analysis-a')).body).measureAttempts).toBe(true);
    expect(PublicLocation.parse((await guest().get('/public/book/pub-analysis-b')).body).measureAttempts).toBe(false);
  });

  it("records the eight attempts A–H and gives the brief's figures", async () => {
    const slug = 'pub-analysis-a';
    // A: opens only.
    await attempt(slug).step('widget_opened');
    // B: books the wish; the same booking request reaches the server twice (one Idempotency-Key).
    const B = attempt(slug);
    await B.step('widget_opened');
    const offeredB = DayAvailability.parse((await B.search(TOMORROW, '19:00')).body);
    expect(offeredB.slots.map((slot) => slot.time)).toContain('19:00');
    const key = randomUUID();
    expect((await B.book(TOMORROW, '19:00', key)).status).toBe(201);
    expect((await B.book(TOMORROW, '19:00', key)).status).toBe(201);
    // C: books the wish.
    const C = attempt(slug);
    await C.step('widget_opened');
    await C.search(TOMORROW, '19:30');
    expect((await C.book(TOMORROW, '19:30')).status).toBe(201);
    // D: wishes 16:00, before dinner opens; only alternatives; books 17:00.
    const D = attempt(slug);
    await D.step('widget_opened');
    await D.search(TOMORROW, '16:00');
    expect((await D.book(TOMORROW, '17:00')).status).toBe(201);
    // E: searches today after dinner: no offer at all; tries again and stops.
    const E = attempt(slug);
    await E.step('widget_opened');
    expect(DayAvailability.parse((await E.search(TODAY, '19:00')).body).slots).toEqual([]);
    await E.search(TODAY, '19:00');
    // F: sees the wish and stops before the form.
    const F = attempt(slug);
    await F.step('widget_opened');
    await F.search(TOMORROW, '20:00');
    await F.step('offer_viewed', { offeredTimes: ['20:00'] });
    // G: chooses the wish, starts the form and stops.
    const G = attempt(slug);
    await G.step('widget_opened');
    await G.search(TOMORROW, '20:00');
    await G.step('offer_viewed', { offeredTimes: ['20:00'] });
    await G.step('slot_selected', { chosenTime: '20:00' });
    await G.step('form_started');
    // H: the search fails on the server (an unknown reservation type): no valid answer.
    const H = attempt(slug);
    await H.step('widget_opened');
    expect((await H.search(TOMORROW, '19:00', randomUUID())).status).toBeGreaterThanOrEqual(400);
    await H.step('technical_error', { errorCode: 'availability' });

    // The database stamps created_at with its own clock; align it with the test's clock, as in production.
    const owner = new Client({ connectionString: tdb.migrationUrl });
    await owner.connect();
    await owner.query('UPDATE reservation SET created_at = $1 WHERE location_id = $2', [
      clock.now(),
      a.scope.locationId,
    ]);
    await owner.end();
    clock.advance(60 * 60_000);
    const result = await report(a);
    expect(result.status).toBe('measuring');
    expect(result.funnel).toMatchObject({
      opened: 8,
      searched: 7,
      answered: 6,
      formStarted: 4,
      confirmed: 3,
      guests: 6,
      technicalErrors: 1,
      open: 0,
    });
    expect(result.funnel.fromOpened).toEqual({ numerator: 3, denominator: 8, share: 0.375 });
    expect([result.funnel.fromSearched.numerator, result.funnel.fromSearched.denominator]).toEqual([3, 7]);
    const outcome = Object.fromEntries(result.availability.outcomes.map((o) => [o.outcome, o.attempts]));
    expect(outcome).toEqual({ preference_available: 4, alternative_only: 1, no_offer: 1, unknown_with_offer: 0 });
    expect(result.headline.noConfirmationShare).toEqual({ numerator: 1, denominator: 2, share: 0.5 });
    expect(result.headline.bookedAlternative).toBe(1);
    // Three widget bookings in the reservations table, each linked to exactly one attempt; B's repeat once.
    expect(result.quality.linkedBookings).toEqual({ numerator: 3, denominator: 3, share: 1 });
  });

  it('what is left on the table: a date past the booking horizon, through the real routes; the guest sees the same answer', async () => {
    const W = attempt('pub-analysis-a');
    await W.step('widget_opened');
    // Two years ahead: past the online horizon, so the online channel offers nothing there.
    const res = await W.search('2029-01-17', null);
    expect(res.status).toBe(200);
    expect(DayAvailability.parse(res.body).slots).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain('withheld');
    // Close the attempt: its steps an hour earlier (more than 30 minutes quiet), still on the same local date.
    const owner = new Client({ connectionString: tdb.migrationUrl });
    await owner.connect();
    const rows = await owner.query(
      "SELECT withheld FROM booking_attempt_event WHERE attempt_id = $1 AND kind = 'availability_returned'",
      [W.id],
    );
    await owner.query(
      "UPDATE booking_attempt_event SET occurred_at = occurred_at - interval '1 hour' WHERE attempt_id = $1",
      [W.id],
    );
    await owner.end();
    const times = (rows.rows[0] as { withheld: Record<string, number> }).withheld.booking_window ?? 0;
    expect(times).toBeGreaterThan(0);
    expect(Object.keys((rows.rows[0] as { withheld: Record<string, number> }).withheld)).toEqual(['booking_window']);
    const { missed } = await report(a);
    expect(missed.byReason.find((row) => row.reason === 'booking_window')).toEqual({
      reason: 'booking_window',
      attempts: 1,
      guests: 2,
    });
    expect(missed.withheld.find((row) => row.reason === 'booking_window')).toEqual({
      reason: 'booking_window',
      searches: 1,
      times,
    });
  });

  it("keeps locations apart: B sees none of A's attempts and cannot read A's analysis", async () => {
    const own = await report(b);
    expect(own.quality.attempts).toBe(0);
    const foreign = await b.admin.send('get', a.path(`/reports/booking-analysis?from=${TODAY}&to=${TODAY}`));
    expect(foreign.status).toBe(404);
  });

  it('a location that does not measure books exactly as before, attempt headers or not', async () => {
    const X = attempt('pub-analysis-b');
    await X.step('widget_opened');
    await X.search(TOMORROW, '19:00');
    expect((await X.book(TOMORROW, '19:00')).status).toBe(201);
    expect((await report(b)).quality.attempts).toBe(0);
  });

  it('a filter on the party size leaves out attempts without one, and says how many', async () => {
    const result = await report(a, '&partySize=2');
    expect(result.excludedUnknown).toBe(2);
    // The six of A–H and the attempt past the horizon (party of two).
    expect(result.funnel.opened).toBe(7);
  });
});
