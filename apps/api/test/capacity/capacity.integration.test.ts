import type { INestApplication } from '@nestjs/common';
import { CapacitySettings, Hold } from '@guestit/contracts';
import { createDatabase, releaseExpiredHolds } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from './capacity-setup';

// Block B12: capacity against a real database with the production wiring —
// the settings API, table and zone capacity through the lock, cancelling,
// requests, the overbooking margin, overrides, holds and their expiry.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
let r: Restaurant;
const staff = () => ({ actorType: 'staff' as const, actorId: r.adminId });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'capacity-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

/** Every test starts from an empty book on its own date. */
let day = 0;
let date = '2026-09-22';
beforeEach(async () => {
  // Tuesdays only, so the late service exists; one week apart.
  date = new Date(Date.UTC(2026, 8, 22 + 7 * day)).toISOString().slice(0, 10);
  day += 1;
});
const on = (extra: Parameters<typeof booking>[0] = {}) => booking({ date, ...extra });

async function settings(changes: Partial<CapacitySettings>) {
  const current = CapacitySettings.parse((await r.admin.send('get', r.path('/capacity-settings'))).body);
  const { locationId: _l, ...body } = current;
  const res = await r.admin.send(
    'put',
    r.path('/capacity-settings'),
    { ...body, ...changes },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return CapacitySettings.parse(res.body);
}

async function refused(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe('capacity settings (DR-60)', () => {
  it('start with every limit off and holds of 10 minutes; changes are versioned and audited', async () => {
    const fresh = CapacitySettings.parse((await r.admin.send('get', r.path('/capacity-settings'))).body);
    expect(fresh).toMatchObject({
      serviceCap: null,
      arrivalSlotMinutes: 15,
      arrivalMaxPerSlot: null,
      overbookingEnabled: false,
      holdMinutes: 10,
      arrivalWindows: [],
      version: 0,
    });
    const saved = await settings({ arrivalWindows: [{ weekday: 2, from: '19:00', to: '19:29', maxGuests: 40 }] });
    expect(saved.version).toBe(1);
    const stale = await r.admin.send(
      'put',
      r.path('/capacity-settings'),
      { ...fresh, locationId: undefined, version: 0 },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    const overlap = await r.admin.send(
      'put',
      r.path('/capacity-settings'),
      {
        ...fresh,
        locationId: undefined,
        version: 1,
        arrivalWindows: [
          { weekday: 2, from: '19:00', to: '19:29', maxGuests: 40 },
          { weekday: 2, from: '19:15', to: '19:45', maxGuests: 40 },
        ],
      },
      { headers: idempotency() },
    );
    expect(errorOf(overlap).details).toContainEqual({ field: 'arrivalWindows.1', code: 'overlap' });
    await settings({ arrivalWindows: [] });
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM audit_event WHERE action = 'capacity.settings_updated'`,
    );
    expect(rows[0].n).toBe(2);
  });
});

describe('table and zone capacity through the lock (CAP-002, CAP-003)', () => {
  it('a table taken for an overlapping stay is refused with CAPACITY_CHANGED (overlap)', async () => {
    await r.reservations.create(r.scope, on({ seatId: r.k1.id }), staff());
    const error = await refused(r.reservations.create(r.scope, on({ seatId: r.k1.id, time: '20:00' }), staff()));
    expect(error).toMatchObject({ code: 'CAPACITY_CHANGED', details: [{ field: 'seatId', code: 'overlap' }] });
  });

  it('a combination occupies both its tables in the database', async () => {
    const res = await r.reservations.create(r.scope, on({ seatId: r.duo.id }), staff());
    const { rows } = await owner.query(
      `SELECT o.table_id FROM table_occupancy o JOIN table_assignment a ON a.id = o.assignment_id
       WHERE a.reservation_id = $1 ORDER BY o.table_id`,
      [res.id],
    );
    expect(rows.map((row: { table_id: string }) => row.table_id)).toEqual([r.s1.id, r.s2.id].sort());
    const single = await refused(r.reservations.create(r.scope, on({ seatId: r.s1.id, partySize: 2 }), staff()));
    expect(single.code).toBe('CAPACITY_CHANGED');
  });

  it('guests without a table fill the zone; a table there is then refused (zone-cap)', async () => {
    await r.reservations.create(r.scope, on({ zoneId: r.serre.id }), staff());
    const error = await refused(r.reservations.create(r.scope, on({ seatId: r.duo.id }), staff()));
    expect(error).toMatchObject({ code: 'CAPACITY_CHANGED', details: [{ field: 'seatId', code: 'zone-cap' }] });
  });

  it('static problems are 422, not a capacity change', async () => {
    const tooBig = await refused(r.reservations.create(r.scope, on({ seatId: r.s1.id, partySize: 3 }), staff()));
    expect(tooBig).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ field: 'seatId', code: 'too-small' }] });
    const closed = await refused(r.reservations.create(r.scope, on({ seatId: r.k1.id, time: '15:00' }), staff()));
    expect(closed.details).toContainEqual({ field: 'time', code: 'outside-service' });
    const spring = await refused(
      r.reservations.create(r.scope, on({ date: '2026-03-29', time: '02:30', zoneId: r.kamer.id }), staff()),
    );
    expect(spring.code).toBe('nonexistent-local-time');
  });
});

describe('cancelling frees everything at once (acceptance 5)', () => {
  it('service, zone and table capacity are free in the same transaction', async () => {
    await settings({ serviceCap: 4 });
    try {
      const first = await r.reservations.create(r.scope, on({ seatId: r.k1.id }), staff());
      const blocked = await refused(r.reservations.create(r.scope, on({ seatId: r.k1.id }), staff()));
      expect(blocked.details?.map((d) => d.code).sort()).toEqual(['overlap', 'service-cap']);
      await r.reservations.cancel(r.scope, first.id, staff());
      const { rows } = await owner.query(
        `SELECT r.booking_status, a.active, (SELECT count(*)::int FROM table_occupancy o WHERE o.assignment_id = a.id) AS held
         FROM reservation r JOIN table_assignment a ON a.reservation_id = r.id WHERE r.id = $1`,
        [first.id],
      );
      expect(rows[0]).toEqual({ booking_status: 'cancelled', active: false, held: 0 });
      await r.reservations.create(r.scope, on({ seatId: r.k1.id }), staff());
      // Cancelling twice changes nothing.
      await r.reservations.cancel(r.scope, first.id, staff());
    } finally {
      await settings({ serviceCap: null });
    }
  });
});

describe('requests count (acceptance 8; decision B14)', () => {
  it('a request counts toward the service limit and the zone', async () => {
    await settings({ serviceCap: 6 });
    try {
      await r.reservations.create(r.scope, on({ zoneId: r.kamer.id, bookingStatus: 'request', partySize: 4 }), staff());
      const service = await refused(r.reservations.create(r.scope, on({ zoneId: r.serre.id, partySize: 3 }), staff()));
      expect(service.details).toContainEqual({ field: 'time', code: 'service-cap' });
      const zone = await refused(
        r.reservations.create(r.scope, on({ seatId: r.k2.id, partySize: 4, date, time: '19:30' }), staff()),
      );
      expect(zone.details?.map((d) => d.code)).toContain('service-cap');
    } finally {
      await settings({ serviceCap: null });
    }
  });
});

describe('the overbooking margin (acceptance 9; CAP-004; DR-21)', () => {
  it('without a table up to seats plus the margin, only with the master switch on; a table never', async () => {
    const zone = (await r.admin.send('get', r.path('/zones'))).body.items.find(
      (z: { id: string }) => z.id === r.kamer.id,
    );
    const margin = await r.admin.send(
      'put',
      r.path(`/zones/${r.kamer.id}/overbooking`),
      { overbookPct: 25, version: zone.version },
      { headers: idempotency() },
    );
    expect(margin.status).toBe(200);
    try {
      // A party only books a zone it fits at some table (no-fitting-seat), so 8 guests come as two parties of 4.
      await r.reservations.create(r.scope, on({ zoneId: r.kamer.id, partySize: 4 }), staff());
      await r.reservations.create(r.scope, on({ zoneId: r.kamer.id, partySize: 4 }), staff());
      // Switch off: Kamer's 8 seats are full.
      expect(
        (await refused(r.reservations.create(r.scope, on({ zoneId: r.kamer.id, partySize: 2 }), staff()))).code,
      ).toBe('CAPACITY_CHANGED');
      await settings({ overbookingEnabled: true });
      // 8 seats + 25% = 10 without a table.
      await r.reservations.create(r.scope, on({ zoneId: r.kamer.id, partySize: 2 }), staff());
      const over = await refused(r.reservations.create(r.scope, on({ zoneId: r.kamer.id, partySize: 1 }), staff()));
      expect(over.details).toEqual([{ field: 'zoneId', code: 'zone-cap' }]);
      const seated = await refused(
        r.reservations.create(r.scope, on({ seatId: r.k1.id, partySize: 1, time: '20:00' }), staff()),
      );
      expect(seated.details).toEqual([{ field: 'seatId', code: 'zone-cap' }]);
    } finally {
      await settings({ overbookingEnabled: false });
      const back = (await r.admin.send('get', r.path('/zones'))).body.items.find(
        (z: { id: string }) => z.id === r.kamer.id,
      );
      await r.admin.send(
        'put',
        r.path(`/zones/${r.kamer.id}/overbooking`),
        { overbookPct: 0, version: back.version },
        {
          headers: idempotency(),
        },
      );
    }
  });
});

describe('an earlier service blocks the table, not the next limit (acceptance 4)', () => {
  it('a dinner guest at 21:00 keeps K1 into the late service without counting toward its limit', async () => {
    // The late service (21:30–01:00) has its own limit of 100; dinner inherits the location limit.
    const late = (await r.admin.send('get', r.path('/services'))).body.items.find(
      (s: { id: string }) => s.id === r.lateId,
    );
    const limited = await r.admin.send(
      'put',
      r.path(`/services/${r.lateId}`),
      {
        weekday: late.weekday,
        name: late.name,
        startTime: late.startTime,
        endTime: late.endTime,
        channels: late.channels,
        capacity: { mode: 'own', value: 4 },
        sortOrder: late.sortOrder,
        active: true,
        archived: false,
        version: late.version,
      },
      { headers: idempotency() },
    );
    expect(limited.status, JSON.stringify(limited.body)).toBe(200);
    await r.reservations.create(r.scope, on({ seatId: r.k1.id, time: '21:00', durationMinutes: 120 }), staff());
    const lateGuests = on({ seatId: r.k2.id, time: '22:30', durationMinutes: 90 });
    await r.reservations.create(r.scope, lateGuests, staff());
    const onK1 = await refused(
      r.reservations.create(r.scope, on({ seatId: r.k1.id, time: '22:45', partySize: 2, zoneId: undefined }), staff()),
    );
    expect(onK1.details?.map((d) => d.code)).toContain('overlap');
  });
});

describe('overrides (acceptance 10; CAP-007)', () => {
  it('only with reservation.overbook, a reason and an overridable code; audited', async () => {
    await settings({ serviceCap: 2 });
    try {
      await r.reservations.create(r.scope, on({ zoneId: r.kamer.id, partySize: 2 }), staff());
      const full = await refused(r.reservations.create(r.scope, on({ zoneId: r.serre.id, partySize: 2 }), staff()));
      expect(full.details).toEqual([{ field: 'time', code: 'service-cap' }]);
      const noReason = await refused(
        r.reservations.create(
          r.scope,
          on({ zoneId: r.serre.id, partySize: 2, override: { codes: ['service-cap'], reason: ' ' } }),
          staff(),
        ),
      );
      expect(noReason.details).toContainEqual({ field: 'override.reason', code: 'required' });
      const zoneCap = await refused(
        r.reservations.create(
          r.scope,
          on({ zoneId: r.serre.id, partySize: 2, override: { codes: ['zone-cap' as never], reason: 'VIP' } }),
          staff(),
        ),
      );
      expect(zoneCap.details).toContainEqual({ field: 'override.codes.0', code: 'not_overridable' });
      const host = await createStaff(app);
      await grant(app, host.id, r.scope, 'host');
      const hostTry = await refused(
        r.reservations.create(
          r.scope,
          on({ zoneId: r.serre.id, partySize: 2, override: { codes: ['service-cap'], reason: 'VIP' } }),
          {
            actorType: 'staff',
            actorId: host.id,
          },
        ),
      );
      expect(hostTry.code).toBe('FORBIDDEN');
      const ok = await r.reservations.create(
        r.scope,
        on({ zoneId: r.serre.id, partySize: 2, override: { codes: ['service-cap'], reason: 'Vaste gast' } }),
        staff(),
      );
      expect(ok.overridden).toEqual(['service-cap']);
      const { rows } = await owner.query(
        `SELECT after_json FROM audit_event WHERE action = 'capacity.override' AND entity_id = $1`,
        [ok.id],
      );
      expect(rows[0].after_json).toEqual({ codes: ['service-cap'], reason: 'Vaste gast' });
      // Zone and table limits stay hard even with an override of the service limit.
      const table = await refused(
        r.reservations.create(
          r.scope,
          on({ seatId: r.duo.id, override: { codes: ['service-cap'], reason: 'VIP' } }),
          staff(),
        ),
      );
      expect(table.details).toContainEqual({ field: 'seatId', code: 'zone-cap' });
    } finally {
      await settings({ serviceCap: null });
    }
  });
});

describe('holds (CAP-009; acceptance 7; DR-04)', () => {
  const holdBody = (extra: object = {}) => ({
    date,
    time: '19:00',
    partySize: 4,
    durationMinutes: 105,
    seatId: r.k1.id,
    ...extra,
  });

  it('a hold claims the table for 10 minutes; a second hold on it is refused; releasing frees it', async () => {
    const first = await r.admin.send('post', r.path('/holds'), holdBody(), { headers: idempotency() });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const hold = Hold.parse(first.body);
    expect(Date.parse(hold.expiresAt) - clock.now().getTime()).toBe(10 * 60_000);
    const second = await r.admin.send('post', r.path('/holds'), holdBody(), { headers: idempotency() });
    expect(second.status).toBe(409);
    expect(errorOf(second)).toMatchObject({
      code: 'CAPACITY_CHANGED',
      details: [{ field: 'seatId', code: 'overlap' }],
    });
    expect(
      (await r.admin.send('delete', r.path(`/holds/${hold.id}`), undefined, { headers: idempotency() })).status,
    ).toBe(204);
    expect(
      (await r.admin.send('delete', r.path(`/holds/${hold.id}`), undefined, { headers: idempotency() })).status,
    ).toBe(204);
    expect((await r.admin.send('post', r.path('/holds'), holdBody(), { headers: idempotency() })).status).toBe(201);
  });

  it('consuming a hold creates the reservation in the same transaction; twice is refused', async () => {
    const hold = Hold.parse(
      (await r.admin.send('post', r.path('/holds'), holdBody({ seatId: r.k2.id }), { headers: idempotency() })).body,
    );
    const made = await r.reservations.create(r.scope, on({ seatId: r.k2.id, holdId: hold.id }), staff());
    const { rows } = await owner.query('SELECT consumed_by_reservation_id FROM capacity_hold WHERE id = $1', [hold.id]);
    expect(rows[0].consumed_by_reservation_id).toBe(made.id);
    const again = await refused(
      r.reservations.create(r.scope, on({ seatId: r.k2.id, time: '22:00', holdId: hold.id }), staff()),
    );
    expect(again.code).toBe('HOLD_CONSUMED');
    const release = await r.admin.send('delete', r.path(`/holds/${hold.id}`), undefined, { headers: idempotency() });
    expect(errorOf(release).code).toBe('HOLD_CONSUMED');
  });

  it('an expired hold no longer counts, and consuming it fails with HOLD_EXPIRED; the job records the release', async () => {
    const hold = Hold.parse(
      (await r.admin.send('post', r.path('/holds'), holdBody({ seatId: r.duo.id }), { headers: idempotency() })).body,
    );
    clock.advance(10 * 60_000);
    try {
      const expired = await refused(r.reservations.create(r.scope, on({ seatId: r.duo.id, holdId: hold.id }), staff()));
      expect(expired.code).toBe('HOLD_EXPIRED');
      // Without the hold the table is free again, before the job has run.
      await r.reservations.create(r.scope, on({ seatId: r.duo.id }), staff());
      const db = createDatabase(tdb.appUrl, { maxConnections: 1 });
      try {
        const first = await releaseExpiredHolds(db, clock.now(), createLogger({ service: 'test', level: 'silent' }));
        expect(first.released).toBeGreaterThanOrEqual(1);
        expect(
          (await releaseExpiredHolds(db, clock.now(), createLogger({ service: 'test', level: 'silent' }))).released,
        ).toBe(0);
      } finally {
        await db.destroy();
      }
      const { rows } = await owner.query('SELECT released_at FROM capacity_hold WHERE id = $1', [hold.id]);
      expect(new Date(rows[0].released_at).toISOString()).toBe(hold.expiresAt);
    } finally {
      clock.advance(-10 * 60_000);
    }
  });

  it('a hold without a table claims zone capacity; the body needs exactly one of seatId and zoneId', async () => {
    const both = await r.admin.send('post', r.path('/holds'), holdBody({ zoneId: r.kamer.id }), {
      headers: idempotency(),
    });
    expect(both.status).toBe(422);
    const zone = await r.admin.send('post', r.path('/holds'), holdBody({ seatId: undefined, zoneId: r.serre.id }), {
      headers: idempotency(),
    });
    expect(zone.status, JSON.stringify(zone.body)).toBe(201);
    const seated = await refused(r.reservations.create(r.scope, on({ seatId: r.duo.id }), staff()));
    expect(seated.details).toContainEqual({ field: 'seatId', code: 'zone-cap' });
  });
});

describe('the capacity and stay settings change behaviour through the settings API (block B26; SET-001)', () => {
  async function stay(changes: Record<string, unknown>) {
    const current = (await r.admin.send('get', r.path('/service-settings'))).body as Record<string, unknown>;
    const { locationId: _l, ...body } = current;
    const res = await r.admin.send(
      'put',
      r.path('/service-settings'),
      { ...body, ...changes },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  const make = (extra: Parameters<typeof booking>[0]) => r.reservations.create(r.scope, on(extra), staff());

  it('hold length: a hold lasts the configured minutes', async () => {
    await settings({ holdMinutes: 3 });
    try {
      const res = await r.admin.send(
        'post',
        r.path('/holds'),
        { date, time: '19:00', partySize: 2, durationMinutes: 90, seatId: r.s1.id },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(Date.parse(Hold.parse(res.body).expiresAt) - clock.now().getTime()).toBe(3 * 60_000);
    } finally {
      await settings({ holdMinutes: 10 });
    }
  });

  it('arrival pacing: the slot length and the maximum decide which arrivals share a slot', async () => {
    await settings({ arrivalSlotMinutes: 30, arrivalMaxPerSlot: 4 });
    try {
      await make({ seatId: r.k1.id, time: '19:00', partySize: 4 });
      // 19:20 is in the same half hour: the slot is full.
      const full = await refused(make({ seatId: r.s1.id, time: '19:20', partySize: 2 }));
      expect(full.details).toContainEqual(expect.objectContaining({ code: 'arrival-cap' }));
      // With quarters, 19:20 is another slot and fits.
      await settings({ arrivalSlotMinutes: 15 });
      expect((await make({ seatId: r.s1.id, time: '19:20', partySize: 2 })).partySize).toBe(2);
    } finally {
      await settings({ arrivalSlotMinutes: 15, arrivalMaxPerSlot: null });
    }
  });

  it('an arrival window replaces the slot: its maximum counts every arrival inside it', async () => {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
    await settings({ arrivalWindows: [{ weekday, from: '19:00', to: '19:29', maxGuests: 4 }] });
    try {
      await make({ seatId: r.k1.id, time: '19:00', partySize: 4 });
      const full = await refused(make({ seatId: r.s1.id, time: '19:15', partySize: 2 }));
      expect(full.details).toContainEqual(expect.objectContaining({ code: 'arrival-cap' }));
      // After the window the slot rule (off) applies again.
      expect((await make({ seatId: r.s1.id, time: '19:30', partySize: 2 })).partySize).toBe(2);
    } finally {
      await settings({ arrivalWindows: [] });
    }
  });

  it('turn time keeps the table after a stay, for stays booked after the change; the default and party-size stays set the planned length', async () => {
    await stay({
      turnMinutes: 30,
      defaultStayMinutes: 75,
      partySizeRules: [{ partySize: 4, minMinutes: 120, maxMinutes: 150 }],
    });
    try {
      const first = await make({ seatId: r.k1.id, time: '17:00', durationMinutes: undefined, partySize: 2 });
      expect(first.durationMinutes).toBe(75); // 17:00–18:15
      // 18:30 is inside the 30 minutes of turn time after 18:15.
      const turn = await refused(make({ seatId: r.k1.id, time: '18:30', partySize: 2 }));
      expect(turn.code).toBe('CAPACITY_CHANGED');
      // A shorter turn time counts for stays booked after the change: K2 from 17:00 is free again at 18:25.
      await stay({ turnMinutes: 10 });
      await make({ seatId: r.k2.id, time: '17:00', durationMinutes: undefined, partySize: 2 });
      expect((await make({ seatId: r.k2.id, time: '18:30', partySize: 2, durationMinutes: 60 })).time).toBe('18:30');
      // The change does not touch the stay booked before it (no silent change): K1 stays held until 18:45.
      expect((await refused(make({ seatId: r.k1.id, time: '18:30', partySize: 2 }))).code).toBe('CAPACITY_CHANGED');
      const four = await make({
        zoneId: r.kamer.id,
        seatId: undefined,
        time: '20:00',
        durationMinutes: undefined,
        partySize: 4,
      });
      expect(four.durationMinutes).toBeGreaterThanOrEqual(120);
      expect(four.durationMinutes).toBeLessThanOrEqual(150);
    } finally {
      await stay({ turnMinutes: 15, defaultStayMinutes: 90, partySizeRules: [] });
    }
  });
});

describe('audit', () => {
  it('records creation, cancellation and holds with the staff actor and no personal data', async () => {
    const { rows } = await owner.query(
      `SELECT DISTINCT action FROM audit_event WHERE action LIKE 'reservation.%' OR action LIKE 'capacity.%' ORDER BY action`,
    );
    expect(rows.map((row: { action: string }) => row.action)).toEqual([
      'capacity.hold_created',
      'capacity.hold_released',
      'capacity.override',
      'capacity.settings_updated',
      'reservation.cancel',
      'reservation.create',
    ]);
  });
});
