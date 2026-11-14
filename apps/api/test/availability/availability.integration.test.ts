import type { INestApplication } from '@nestjs/common';
import { DayAvailability, MonthAvailability } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { AvailabilityService } from '../../src/modules/availability/availability.service';
import { errorOf } from '../support/auth-client';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B14 against a real database with the production wiring: day and month
// availability through the routes, the day status, the online booking window,
// requests and holds counting as taken, the cache answering the new situation
// after every mutation (acceptance 1, 3, 4, 5). Translations of the
// prototype's `e2e_kalender` and `t_widget8` are named after them.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day, a late
// service on Tuesday 21:30–01:00; Kamer K1, K2 (4 seats each); Serre S1, S2
// (2 each) and S1+S2 (4); Europe/Amsterdam; arrival slot 15 minutes.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let availability: AvailabilityService;
const START = new Date('2026-09-20T10:00:00.000Z'); // Sunday 20 September, 12:00 in Amsterdam
const clock = new FakeClock(START);
const staff = () => ({ actorType: 'staff' as const, actorId: r.adminId });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'availability-a');
  availability = app.get(AvailabilityService);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function day(date: string, pax: number, channel = 'online', target = r): Promise<DayAvailability> {
  const res = await target.admin.send('get', target.path(`/availability?date=${date}&pax=${pax}&channel=${channel}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return DayAvailability.parse(res.body);
}

async function month(value: string, pax: number, channel = 'online', target = r): Promise<MonthAvailability> {
  const res = await target.admin.send(
    'get',
    target.path(`/availability/month?month=${value}&pax=${pax}&channel=${channel}`),
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return MonthAvailability.parse(res.body);
}

const times = (result: DayAvailability) => result.slots.map((slot) => slot.time);
const statusOf = (result: MonthAvailability) => Object.fromEntries(result.days.map((d) => [d.date, d.status]));

async function settings(columns: Record<string, unknown>, target = r) {
  const names = Object.keys(columns);
  await owner.query(
    `INSERT INTO location_reservation_settings (organisation_id, location_id, ${names.join(', ')})
     VALUES ($1, $2, ${names.map((_, i) => `$${i + 3}`).join(', ')})
     ON CONFLICT (location_id) DO UPDATE SET ${names.map((n, i) => `${n} = $${i + 3}`).join(', ')}`,
    [target.scope.organisationId, target.scope.locationId, ...Object.values(columns)],
  );
}

async function refused(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe('the routes and their contract (acceptance 5)', () => {
  it('a day: status, how the party books and every time, marked indicative, without guest data', async () => {
    const result = await day('2026-09-22', 2);
    expect(result).toMatchObject({
      locationId: r.scope.locationId,
      date: '2026-09-22',
      status: 'bookable',
      partyRoute: 'book',
      indicative: true,
    });
    // Dinner 17:00–22:00 and the late service from 21:30, every 15 minutes.
    expect(times(result)[0]).toBe('17:00');
    expect(times(result)).toContain('22:00');
    expect(times(result).at(-1)).toBe('23:45');
    expect(result.slots[0]).toEqual({
      time: '17:00',
      occurrence: null,
      startAt: '2026-09-22T15:00:00.000Z',
      durationMinutes: 90,
      shortened: false,
      route: 'book',
    });
    expect(JSON.stringify(result)).not.toMatch(/guest|name|phone|email/i);
  });

  it('invalid queries are refused with 422', async () => {
    for (const query of [
      '?date=2026-09-22&pax=0&channel=online',
      '?date=2026-09-22&pax=2',
      '?date=22-09-2026&pax=2&channel=online',
      '?date=2026-09-22&pax=2&channel=phone',
      '?date=2026-09-22&pax=2&channel=online&locationId=x',
    ]) {
      const res = await r.admin.send('get', r.path(`/availability${query}`));
      expect(errorOf(res).code, query).toBe('VALIDATION_FAILED');
    }
    expect(
      errorOf(await r.admin.send('get', r.path('/availability/month?month=2026-13&pax=2&channel=online'))).code,
    ).toBe('VALIDATION_FAILED');
  });
});

describe('the calendar (acceptance 1; e2e_kalender)', () => {
  it('every date from today to the horizon is bookable; before and after it are outside', async () => {
    const statuses = Object.assign(
      {},
      ...(await Promise.all(['2026-09', '2026-10', '2026-11', '2026-12'].map((m) => month(m, 2)))).map(statusOf),
    ) as Record<string, string>;
    const september = await month('2026-09', 2);
    expect(september).toMatchObject({ today: '2026-09-20', horizonEnd: '2026-12-19', partyRoute: 'book' });
    for (const [date, status] of Object.entries(statuses)) {
      const expected = date < '2026-09-20' || date > '2026-12-19' ? 'outside' : 'bookable';
      expect(status, date).toBe(expected);
    }
    // 66 days ahead (e2e_kalender "meer dan zestig dagen vooruit"): bookable with times.
    expect(statuses['2026-11-25']).toBe('bookable');
    expect((await day('2026-11-25', 2)).slots.length).toBeGreaterThan(0);
    // The last allowed date and the first forbidden one.
    expect((await day('2026-12-19', 2)).status).toBe('bookable');
    expect(await day('2026-12-20', 2)).toMatchObject({ status: 'outside', slots: [] });
  });

  it('the counter has no horizon; a past date is outside for every channel', async () => {
    expect(statusOf(await month('2027-06', 2, 'counter'))['2027-06-01']).toBe('bookable');
    expect((await month('2027-06', 2, 'counter')).horizonEnd).toBeNull();
    expect((await day('2026-09-19', 2, 'counter')).status).toBe('outside');
  });

  it('a wider horizon reaches across the year boundary (e2e_kalender "jaarwisseling", horizon 120)', async () => {
    await settings({ horizon_days: 120 });
    try {
      const january = await month('2027-01', 2);
      expect(january.horizonEnd).toBe('2027-01-18');
      expect(statusOf(january)['2027-01-12']).toBe('bookable');
      expect(statusOf(january)['2027-01-19']).toBe('outside');
    } finally {
      await settings({ horizon_days: 90 });
    }
  });

  it('a long closure is closed every day; the day after it is bookable again (e2e_kalender "lange sluiting")', async () => {
    const closing = await restaurant(app, 'availability-closure');
    const res = await closing.admin.send(
      'post',
      closing.path('/service-exceptions'),
      {
        kind: 'close',
        dateFrom: '2026-10-01',
        dateTo: '2026-11-15',
        online: true,
        counter: true,
        reason: 'Verbouwing',
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const october = statusOf(await month('2026-10', 2, 'online', closing));
    expect(Object.keys(october)).toHaveLength(31);
    expect(new Set(Object.values(october))).toEqual(new Set(['closed']));
    expect(statusOf(await month('2026-11', 2, 'online', closing))['2026-11-17']).toBe('bookable');
  });

  it('a party no table fits sees full, not closed (e2e_kalender "16 gasten", requests off)', async () => {
    await settings({ group_requests_enabled: false });
    try {
      const result = await month('2026-10', 16);
      expect(result.partyRoute).toBe('too-large');
      expect(new Set(Object.values(statusOf(result)))).toEqual(new Set(['full']));
      // Within the online maximum, but no table seats 6 either: full.
      expect((await day('2026-10-06', 6)).status).toBe('full');
    } finally {
      await settings({ group_requests_enabled: true });
    }
  });
});

describe('large-party requests (RES-014; t_widget8 "boekingsaanvraag in de widget")', () => {
  it('above the online maximum the times are request times; booking one stores a request', async () => {
    await settings({ online_max_party: 6 });
    try {
      const result = await day('2026-10-13', 8);
      expect(result.partyRoute).toBe('request');
      expect(result.slots.every((slot) => slot.route === 'request')).toBe(true);
      const slot = result.slots.find((s) => s.time === '19:00')!;
      const made = await r.reservations.create(
        r.scope,
        booking({
          date: '2026-10-13',
          time: slot.time,
          partySize: 8,
          channel: 'online',
          zoneId: r.kamer.id,
          source: 'widget',
        }),
        staff(),
      );
      expect(made).toMatchObject({ bookingStatus: 'request', seatId: null });
      // The request fills Kamer (8 seats): no second one fits there, and Serre seats only 4.
      expect(times(await day('2026-10-13', 8))).not.toContain('19:00');
    } finally {
      await settings({ online_max_party: 10 });
    }
  });
});

describe('what counts as taken (decision B14, T11; acceptance 4)', () => {
  const fill = async (date: string, time: string) => {
    for (const seatId of [r.k1.id, r.k2.id, r.duo.id]) {
      await r.reservations.create(r.scope, booking({ date, time, seatId, partySize: 4 }), staff());
    }
  };

  it('a request without a table takes zone capacity', async () => {
    const date = '2026-10-20';
    // A request for 4 in Kamer and K1 taken: Kamer (8 seats) is full although K2 is free.
    await r.reservations.create(
      r.scope,
      booking({ date, time: '19:00', zoneId: r.kamer.id, partySize: 4, bookingStatus: 'request' }),
      staff(),
    );
    await r.reservations.create(r.scope, booking({ date, time: '19:00', seatId: r.k1.id, partySize: 4 }), staff());
    expect(times(await day(date, 4, 'counter'))).toContain('19:00'); // the combination S1+S2 is still free
    await r.reservations.create(r.scope, booking({ date, time: '19:00', seatId: r.duo.id, partySize: 4 }), staff());
    expect(times(await day(date, 4, 'counter'))).not.toContain('19:00');
    const { rows } = await owner.query(
      `SELECT id FROM reservation WHERE location_id = $1 AND business_date = $2 AND booking_status = 'request'`,
      [r.scope.locationId, date],
    );
    await r.reservations.cancel(r.scope, rows[0].id, staff());
    expect(times(await day(date, 4, 'counter'))).toContain('19:00'); // K2 again, now the zone has room
  });

  it('an active hold removes the time from other guests; once it expires the time returns', async () => {
    const date = '2026-10-27';
    const holds = [];
    for (const seatId of [r.k1.id, r.k2.id, r.duo.id]) {
      holds.push(
        await r.capacity.createHold(
          r.scope,
          { date, time: '19:00', partySize: 4, seatId, channel: 'counter', durationMinutes: 105 },
          staff(),
        ),
      );
    }
    expect(times(await day(date, 4, 'counter'))).not.toContain('19:00');
    clock.advance(11 * 60_000); // the hold lasts 10 minutes
    try {
      expect(times(await day(date, 4, 'counter'))).toContain('19:00');
    } finally {
      clock.advance(-11 * 60_000);
    }
    expect(holds).toHaveLength(3);
  });

  it('a cancellation gives the time back', async () => {
    const date = '2026-11-03';
    await fill(date, '19:00');
    expect(times(await day(date, 4, 'counter'))).not.toContain('19:00');
    const { rows } = await owner.query(
      `SELECT id FROM reservation WHERE location_id = $1 AND business_date = $2 LIMIT 1`,
      [r.scope.locationId, date],
    );
    await r.reservations.cancel(r.scope, rows[0].id, staff());
    expect(times(await day(date, 4, 'counter'))).toContain('19:00');
  });
});

describe('the cache (acceptance 3)', () => {
  it('answers from the cache while nothing changed, and the new situation right after a mutation', async () => {
    const query = { date: '2026-11-10', pax: 4, channel: 'counter' as const };
    const first = await availability.day(r.scope, query);
    expect(await availability.day(r.scope, query)).toBe(first);
    await r.reservations.create(r.scope, booking({ date: '2026-11-10', time: '19:00', seatId: r.k1.id }), staff());
    const second = await availability.day(r.scope, query);
    expect(second).not.toBe(first);
    expect(await availability.day(r.scope, query)).toBe(second);
  });

  it('a settings change and a floor change are seen at once', async () => {
    const date = '2026-11-19'; // a Thursday: only dinner (no late tail after midnight), whose limit inherits the setting
    expect((await day(date, 2, 'counter')).status).toBe('bookable');
    const current = (await r.admin.send('get', r.path('/capacity-settings'))).body;
    const { locationId: _l, ...body } = current;
    const put = (serviceCap: number | null, version: number) =>
      r.admin.send('put', r.path('/capacity-settings'), { ...body, serviceCap, version }, { headers: idempotency() });
    const saved = await put(1, current.version);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    try {
      expect((await day(date, 2, 'counter')).status).toBe('full');
    } finally {
      expect((await put(null, saved.body.version)).status).toBe(200);
    }
    expect((await day(date, 2, 'counter')).status).toBe('bookable');
    // Taking every table offline closes the online offer (the floor is part of the fingerprint).
    await owner.query(`UPDATE floor_table SET online_bookable = false, version = version + 1 WHERE location_id = $1`, [
      r.scope.locationId,
    ]);
    try {
      expect((await day(date, 2, 'online')).status).toBe('full');
    } finally {
      await owner.query(`UPDATE floor_table SET online_bookable = true, version = version + 1 WHERE location_id = $1`, [
        r.scope.locationId,
      ]);
    }
    expect((await day(date, 2, 'online')).status).toBe('bookable');
  });
});

describe('the online booking window (register DR-65)', () => {
  it('the lead time removes times too close to now, online only, and the write path refuses them too', async () => {
    const date = '2026-09-22';
    const shift = new Date('2026-09-22T15:30:00.000Z').getTime() - clock.now().getTime(); // 17:30 in Amsterdam
    clock.advance(shift);
    try {
      expect(times(await day(date, 2))[0]).toBe('18:30');
      expect(times(await day(date, 2, 'counter'))[0]).toBe('17:00');
      const online = await refused(
        r.reservations.create(
          r.scope,
          booking({ date, time: '18:15', channel: 'online', seatId: r.s1.id, partySize: 2 }),
          staff(),
        ),
      );
      expect(online.details).toEqual([{ field: 'time', code: 'lead' }]);
      const hold = await refused(
        r.capacity.createHold(
          r.scope,
          { date, time: '18:15', partySize: 2, seatId: r.s1.id, channel: 'online' },
          staff(),
        ),
      );
      expect(hold.details).toEqual([{ field: 'time', code: 'lead' }]);
      const counter = await r.reservations.create(
        r.scope,
        booking({ date, time: '18:15', channel: 'counter', seatId: r.s1.id, partySize: 2 }),
        staff(),
      );
      expect(counter.bookingStatus).toBe('confirmed');
    } finally {
      clock.advance(-shift);
    }
  });

  it('online beyond the horizon is refused by the write path; staff changes are not limited', async () => {
    const far = await refused(
      r.reservations.create(
        r.scope,
        booking({ date: '2026-12-22', channel: 'online', seatId: r.s2.id, partySize: 2 }),
        staff(),
      ),
    );
    expect(far.details).toEqual([{ field: 'date', code: 'horizon' }]);
    const made = await r.reservations.create(
      r.scope,
      booking({ date: '2026-12-15', channel: 'online', seatId: r.s2.id, partySize: 2 }),
      staff(),
    );
    const moved = await r.reservations.update(r.scope, made.id, { version: 1, date: '2026-12-29' }, staff());
    expect(moved.date).toBe('2026-12-29');
  });
});
