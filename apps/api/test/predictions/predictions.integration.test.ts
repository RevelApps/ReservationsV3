import type { INestApplication } from '@nestjs/common';
import { DayAvailability, OptimizerKpis, Predictions } from '@guestit/contracts';
import { addDays } from '@guestit/backend';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from '../support/auth-client';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { book, reload, tableSeat } from '../optimizer/optimizer-setup';
import { insertHistory } from './prediction-history';

// Block B21b — predictions and optimizer KPIs (PRED-001..005, OPT-010;
// registers DR-21, DR-88 c, DR-89), over HTTP on the real database.
// Predictions are advisory: a booking records them, nothing ever changes
// because of them (acceptance 4). Without history the configured duration
// (acceptance 3). The restaurant (capacity-setup.ts): K1, K2 (4 seats), S1,
// S2 (2), dinner 17:00–22:00 every day, stay 90 and turn 15 minutes. The
// clock stands on Thursday 24 September 2026, 19:32 local.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const TODAY = '2026-09-24';
const MONDAY = '2026-09-28';
const MINUTE = 60_000;

const predictions = async (date: string, kind?: string) => {
  const res = await r.admin.send('get', r.path(`/predictions?date=${date}${kind ? `&kind=${kind}` : ''}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Predictions.parse(res.body);
};
const kpis = async (from: string, to: string) => {
  const res = await r.admin.send('get', r.path(`/reports/optimizer?from=${from}&to=${to}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return OptimizerKpis.parse(res.body);
};
const recorded = async (reservationId: string) =>
  (
    await owner.query<{
      id: string;
      kind: string;
      value: string;
      source: string;
      party_size: number;
      model_version: string;
    }>(
      `SELECT id, kind, value, source, party_size, model_version FROM prediction WHERE subject_id = $1 ORDER BY created_at, kind`,
      [reservationId],
    )
  ).rows;
const publicDay = (date: string, pax: number) =>
  request(app.getHttpServer())
    .get(`/public/book/pub-pred-a/availability?date=${date}&pax=${pax}`)
    .set('X-Forwarded-For', '198.51.100.77');

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'pred-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('without history (acceptance 3)', () => {
  it('a booking records the configured duration as its predicted stay, and no probabilities', async () => {
    const res = await book(r, { date: MONDAY, time: '19:00', seat: tableSeat(r.s1) });
    const rows = await recorded(res.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'duration', source: 'default', party_size: 2, model_version: 'baseline-1' });
    expect(Number(rows[0]!.value)).toBe(res.durationMinutes);
    // The decision log of the table assignment names the prediction (block B20 fields).
    const decision = await owner.query<{ predicted_duration_min: number; prediction_ids: string[] }>(
      `SELECT predicted_duration_min, prediction_ids FROM optimizer_decision WHERE reservation_id = $1`,
      [res.id],
    );
    expect(decision.rows[0]).toEqual({ predicted_duration_min: res.durationMinutes, prediction_ids: [rows[0]!.id] });

    const day = await predictions(MONDAY);
    expect(day.reservations).toEqual([
      {
        reservationId: res.id,
        partySize: 2,
        duration: { minutes: res.durationMinutes, source: 'default', samples: 0, plannedMinutes: res.durationMinutes },
        noShow: { probability: null, source: 'default' },
        cancellation: { probability: null, source: 'default' },
      },
    ]);
    expect(day.expected).toEqual({ reservations: 1, noShows: null, cancellations: null });
    expect(day.demand).toEqual([]);
  });

  it('a change of party size records a new prediction; a change of note does not', async () => {
    const res = await book(r, { date: MONDAY, time: '20:00', seat: tableSeat(r.k1) });
    const note = await r.admin.send(
      'patch',
      r.path(`/reservations/${res.id}`),
      { version: res.version, patch: { note: 'Raam' } },
      { headers: idempotency() },
    );
    expect(note.status, JSON.stringify(note.body)).toBe(200);
    expect(await recorded(res.id)).toHaveLength(1);
    const party = await r.admin.send(
      'patch',
      r.path(`/reservations/${res.id}`),
      { version: note.body.reservation.version, patch: { partySize: 3 } },
      { headers: idempotency() },
    );
    expect(party.status, JSON.stringify(party.body)).toBe(200);
    const rows = await recorded(res.id);
    expect(rows.map((row) => row.party_size)).toEqual([2, 3]);
  });
});

describe('with history: baselines (PRED-001..004)', () => {
  let before: DayAvailability;

  beforeAll(async () => {
    before = DayAvailability.parse(
      (await r.admin.send('get', r.path(`/availability?date=${TODAY}&pax=2&channel=counter`))).body,
    );
    // Twelve earlier Thursdays: two couples each (stays of 90 and 110 minutes: median 100), and on four of
    // them a no-show and a cancellation — far more no-shows than usual.
    const thursdays = Array.from({ length: 12 }, (_, i) => addDays(TODAY, -7 * (i + 1)));
    await insertHistory(owner, r.scope, [
      ...thursdays.flatMap((date) => [
        { date, time: '19:00', partySize: 2, stayMinutes: 90 },
        { date, time: '19:15', partySize: 2, stayMinutes: 110 },
      ]),
      ...thursdays.slice(0, 4).flatMap((date) => [
        { date, time: '19:30', partySize: 4, status: 'no_show' as const },
        { date, time: '20:00', partySize: 2, status: 'cancelled' as const },
      ]),
    ]);
  });

  it('the expected stay is the median of the service and party band; the booking keeps its own duration', async () => {
    const res = await book(r, { date: TODAY, time: '20:30', seat: tableSeat(r.s2) });
    const day = await predictions(TODAY);
    const mine = day.reservations.find((p) => p.reservationId === res.id)!;
    expect(mine.duration).toEqual({ minutes: 100, source: 'baseline', samples: 24, plannedMinutes: 90 });
    expect(day.baseline.durations).toEqual([
      { serviceId: r.dinnerIds[4], name: 'Diner', band: '1-2', minutes: 100, samples: 24 },
    ]);
    // 32 settled bookings (24 visits, 4 no-shows, 4 cancellations): the report's definitions.
    expect(day.baseline.noShow.rate).toBeCloseTo(4 / 32, 4);
    expect(day.baseline.cancellation).toEqual({ rate: 0.125, booked: 32 });
    expect(mine.noShow).toEqual({ probability: 0.125, source: 'baseline' });
    // Acceptance 4: the prediction never changes the booking.
    expect((await reload(r, res.id)).durationMinutes).toBe(90);
  });

  it('a no-show prediction never changes a confirmed reservation or adds capacity (acceptance 4; DR-21)', async () => {
    const after = DayAvailability.parse(
      (await r.admin.send('get', r.path(`/availability?date=${TODAY}&pax=2&channel=counter`))).body,
    );
    const free = (day: DayAvailability) => day.slots.filter((slot) => slot.time >= '21:00').map((slot) => slot.time);
    // Only the booking made in the previous test took time away; the history added nothing back.
    expect(free(after).every((time) => free(before).includes(time))).toBe(true);
    const list = await r.admin.send('get', r.path(`/reservations?businessDate=${TODAY}`));
    expect(list.body.items.every((item: { bookingStatus: string }) => item.bookingStatus === 'confirmed')).toBe(true);
  });

  it('demand: expected guests per 30-minute slot of the weekday; kind=demand answers only that', async () => {
    const day = await predictions(TODAY, 'demand');
    expect(day.reservations).toEqual([]);
    // The last 8 Thursdays: 2 + 2 guests at 19:00–19:30 every week; 4 no-show guests at 19:30 on 4 of them.
    expect(day.demand).toEqual([
      { time: '19:00', guests: 4 },
      { time: '19:30', guests: 2 },
    ]);
  });

  it('a later booking records the baseline (the cache refreshes after 10 minutes)', async () => {
    clock.advance(11 * MINUTE);
    const res = await book(r, { date: TODAY, time: '21:00', seat: tableSeat(r.k2) });
    const rows = await recorded(res.id);
    expect(rows.map((row) => [row.kind, row.source])).toEqual([
      ['cancellation', 'baseline'],
      ['duration', 'baseline'],
      ['no_show', 'baseline'],
    ]);
    expect(Number(rows.find((row) => row.kind === 'duration')!.value)).toBe(100);
  });
});

describe('optimizer KPIs and calibration (OPT-010, PRED-005)', () => {
  it('stays, demand and calibration over the period; no RevPASH (acceptance 2)', async () => {
    // A booking with a prediction recorded before its arrival, then a no-show after it.
    const late = await book(r, { date: TODAY, time: '21:30', seat: tableSeat(r.s1) });
    clock.advance(2 * 60 * MINUTE);
    const marked = await r.admin.send(
      'post',
      r.path(`/reservations/${late.id}/no-show`),
      { version: late.version },
      { headers: idempotency() },
    );
    expect(marked.status, JSON.stringify(marked.body)).toBe(200);

    // Rejected demand: an online request that finds a time, and one (6 guests, no table that size) that does not.
    expect((await publicDay(MONDAY, 2)).status).toBe(200);
    const full = await publicDay(MONDAY, 6);
    expect(full.status, JSON.stringify(full.body)).toBe(200);
    expect(DayAvailability.parse(full.body)).toMatchObject({ status: 'full', slots: [] });

    const result = await kpis(addDays(TODAY, -90), MONDAY);
    expect(result.rejectedDemand.of).toBe(2);
    expect(result.rejectedDemand).toEqual({ count: 1, of: 2, rate: 0.5 });
    expect(result.turnEfficiency.stays).toBe(24);
    expect(result.turnEfficiency.ratio).toBeCloseTo(2400 / 2160, 3);
    // Two settled bookings had a no-show prediction recorded before their arrival (21:00 came, 21:30 did not);
    // both predicted 12.5 %, so both are in the 10–20 % bucket, where half became a no-show.
    expect(result.noShowCalibration.predictions).toBe(2);
    const bucket = result.noShowCalibration.buckets.find((b) => b.predictions > 0)!;
    expect(bucket).toEqual({ from: 0.1, to: 0.2, predictions: 2, predicted: 0.125, actual: 0.5 });
    expect(result.modelVersions).toEqual(['baseline-1']);
    expect(result.capacityUtilization.availableSeatHours).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toMatch(/revpash|revenue|spend/i);
  });

  it('acceptance, overrides and capacity unlocked are counted from the decision log', async () => {
    const before = await kpis(MONDAY, MONDAY);
    // Two Monday bookings: staff put A on K1 (4 seats) and B on K2 (4 seats).
    const a = await book(r, { date: MONDAY, time: '17:00', seat: tableSeat(r.k1) });
    const b = await book(r, { date: MONDAY, time: '17:15', partySize: 3, seat: tableSeat(r.k2) });
    const decision = (reservationId: string, minutes: number, fields: string, values: string) =>
      owner.query(
        `INSERT INTO optimizer_decision (organisation_id, location_id, occurred_at, trigger, reservation_id,
                                         reservation_version, actor_type, ${fields})
         VALUES ($1, $2, now() + make_interval(mins => $4), 'manual', $3, 1, 'staff', ${values})`,
        [r.scope.organisationId, r.scope.locationId, reservationId, minutes],
      );
    // An applied suggestion moves A from K1 to S1 (2 seats): 2 seats freed.
    await decision(
      a.id,
      10,
      'kind, origin, assignment_id, seat_json',
      `'assignment', 'optimizer', gen_random_uuid(), jsonb_build_object('type', 'table', 'id', '${r.s1.id}', 'label', 'S1')`,
    );
    // A suggestion moving B up to the S1+S2 combination (4 seats): applied, but frees nothing.
    await decision(
      b.id,
      10,
      'kind, origin, assignment_id, seat_json',
      `'assignment', 'optimizer', gen_random_uuid(), jsonb_build_object('type', 'combination', 'id', '${r.duo.id}', 'label', 'S1+S2')`,
    );
    // Staff chose another table than the engine's first choice for B.
    await decision(
      b.id,
      20,
      'kind, origin, assignment_id, seat_json, staff_override',
      `'assignment', 'staff', gen_random_uuid(), jsonb_build_object('type', 'table', 'id', '${r.k2.id}', 'label', 'K2'), true`,
    );
    // Two moves ignored at once.
    await decision(
      a.id,
      30,
      'kind, plan_id, optimizer_version, moves_json',
      `'ignored', gen_random_uuid(), 'b19.1', '[{"reservationId": "x", "reservationVersion": 1, "toSeatId": "y"}, {"reservationId": "z", "reservationVersion": 1, "toSeatId": "w"}]'::jsonb`,
    );
    const after = await kpis(MONDAY, MONDAY);
    expect(after.acceptance.count - before.acceptance.count).toBe(2);
    expect(after.acceptance.of - before.acceptance.of).toBe(4);
    // Staff assignments: the two bookings and the override. The bookings count as overrides too when the
    // engine's first choice was another table, as the decision log records.
    const booked = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM optimizer_decision
        WHERE reservation_id = ANY($1::uuid[]) AND origin = 'staff' AND staff_override AND trigger = 'booking'`,
      [[a.id, b.id]],
    );
    expect(after.overrides.of - before.overrides.of).toBe(3);
    expect(after.overrides.count - before.overrides.count).toBe(1 + booked.rows[0]!.n);
    expect(after.capacityUnlocked.seats - before.capacityUnlocked.seats).toBe(2);
    expect(after.capacityUnlocked.moves - before.capacityUnlocked.moves).toBe(2);
  });

  it('a period of more than 366 days or a bad date answers 422', async () => {
    const long = await r.admin.send('get', r.path(`/reports/optimizer?from=2025-01-01&to=2026-09-24`));
    expect(long.status).toBe(422);
    const bad = await r.admin.send('get', r.path('/predictions?date=24-09-2026'));
    expect(bad.status).toBe(422);
    expect(errorOf(bad).code).toBe('VALIDATION_FAILED');
    const kind = await r.admin.send('get', r.path(`/predictions?date=${TODAY}&kind=revenue`));
    expect(kind.status).toBe(422);
  });
});
