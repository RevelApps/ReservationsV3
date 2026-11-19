import type { INestApplication } from '@nestjs/common';
import { autoCheckout, boundaryInstant, checkOutDueReservations, createDatabase } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import type { Reservation } from '../../src/modules/reservations/reservation-records';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B13 against a real database with the production wiring: the
// reservation lifecycle, its invariants, optimistic locking, the visit status,
// large-party requests, deposits, no-shows, restoring and auto-checkout.
// Translations of the prototype's `acc` (1–7, 11–15) and `tregr` cases are
// named after them.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
const staff = () => ({ actorType: 'staff' as const, actorId: r.adminId });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'reservations-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

/** A fresh Tuesday for every test, so no test sees another's bookings. */
let week = 0;
const tuesday = () => new Date(Date.UTC(2026, 8, 22 + 7 * week++)).toISOString().slice(0, 10);

async function refused(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

/** A wall-clock moment at the restaurant (Europe/Amsterdam) as an instant. */
const at = (date: string, time: string) => boundaryInstant(date, time, 'Europe/Amsterdam');

const create = (extra: Parameters<typeof booking>[0]) => r.reservations.create(r.scope, booking(extra), staff());

async function occupancy(reservationId: string): Promise<{ table_id: string; from: string; until: string }[]> {
  const { rows } = await owner.query(
    `SELECT o.table_id, lower(o.occupied) AS from, upper(o.occupied) AS until
       FROM table_occupancy o JOIN table_assignment a ON a.id = o.assignment_id
      WHERE a.reservation_id = $1 AND a.active ORDER BY o.table_id`,
    [reservationId],
  );
  return rows;
}

const auditCount = async (id: string, action: string) =>
  (await owner.query(`SELECT count(*)::int AS n FROM audit_event WHERE entity_id = $1 AND action = $2`, [id, action]))
    .rows[0].n as number;

describe('invariants (acceptance 1)', () => {
  it('a reservation without a table and without a zone is refused by the code and by the database', async () => {
    const code = await refused(
      r.reservations.create(
        r.scope,
        { ...booking({ date: tuesday() }), seatId: undefined, zoneId: undefined },
        staff(),
      ),
    );
    expect(code.details).toEqual([{ field: 'seatId', code: 'seat_or_zone' }]);
    const database = await owner
      .query(
        `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min, party_size, channel, source)
         VALUES ($1, $2, now(), current_date, 'Europe/Amsterdam', 90, 2, 'counter', 'phone')`,
        [r.scope.organisationId, r.scope.locationId],
      )
      .then(
        () => null,
        (e: { code?: string; column?: string }) => e,
      );
    expect(database).toMatchObject({ code: '23502', column: 'zone_id' });
  });

  it('the database refuses inconsistent statuses, visits and deposits', async () => {
    const made = await create({ date: tuesday(), seatId: r.k1.id });
    const tries: [string, string][] = [
      [`UPDATE reservation SET booking_status = 'request', visit_status = 'seated' WHERE id = $1`, '23514'],
      [`UPDATE reservation SET booking_status = 'no_show' WHERE id = $1`, '23514'],
      [`UPDATE reservation SET visit_status = 'done' WHERE id = $1`, '23514'],
      [`UPDATE reservation SET deposit_status = 'required' WHERE id = $1`, '23514'],
      [
        `UPDATE reservation SET deposit_status = 'required', deposit_required = true, deposit_amount = 10, deposit_currency = 'eur' WHERE id = $1`,
        '23514',
      ],
    ];
    for (const [statement, code] of tries) {
      const error = await owner.query(statement, [made.id]).then(
        () => null,
        (e: { code?: string }) => e,
      );
      expect(error?.code, statement).toBe(code);
    }
  });
});

describe('creating (RES-001)', () => {
  it('acc 1, 2: on a free table yes, on a taken table no; the new fields are stored', async () => {
    const date = tuesday();
    const made = await create({
      date,
      seatId: r.k1.id,
      language: 'en',
      occasion: 'Verjaardag',
      sourceDetail: 'google',
    });
    expect(made).toMatchObject({
      bookingStatus: 'confirmed',
      visitStatus: 'expected',
      seatId: r.k1.id,
      zoneId: r.kamer.id,
      language: 'en',
      occasion: 'Verjaardag',
      sourceDetail: 'google',
      deposit: { status: 'none', amount: null, currency: null },
      version: 1,
      date,
      time: '19:00',
    });
    expect((await refused(create({ date, seatId: r.k1.id, time: '19:30' }))).code).toBe('CAPACITY_CHANGED');
  });

  it('tregr "no double booking on a double click": the same request id returns the same reservation', async () => {
    const date = tuesday();
    const first = await create({ date, seatId: r.k2.id, requestId: 'widget-123' });
    const again = await create({ date, seatId: r.k2.id, requestId: 'widget-123' });
    expect(again.id).toBe(first.id);
    const { rows } = await owner.query(`SELECT count(*)::int AS n FROM reservation WHERE request_id = 'widget-123'`);
    expect(rows[0].n).toBe(1);
  });

  it('links an existing guest of the organisation; an unknown one is refused; so is an unknown type (B29)', async () => {
    const date = tuesday();
    const { rows } = await owner.query(
      `INSERT INTO guest (organisation_id, name) VALUES ($1, 'Anna Jansen') RETURNING id`,
      [r.scope.organisationId],
    );
    const linked = await create({ date, seatId: r.k1.id, guestId: rows[0].id });
    expect(linked.guestId).toBe(rows[0].id);
    const unknown = await refused(create({ date, seatId: r.k2.id, guestId: '00000000-0000-7000-8000-000000000001' }));
    expect(unknown.details).toEqual([{ field: 'guestId', code: 'unknown_guest' }]);
    const type = await refused(
      create({ date, seatId: r.k2.id, reservationTypeId: '00000000-0000-7000-8000-000000000002' }),
    );
    expect(type.details).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);
  });
});

describe('changing (RES-003; acceptance 2, 4)', () => {
  it('acc 3, 4: an existing reservation to a free table yes, to a taken table no; the table moves in the same transaction', async () => {
    const date = tuesday();
    const other = await create({ date, seatId: r.k2.id });
    const made = await create({ date, seatId: r.k1.id });
    const moved = await r.reservations.update(r.scope, made.id, { version: 1, seatId: r.duo.id }, staff());
    expect(moved).toMatchObject({ seatId: r.duo.id, zoneId: r.serre.id, version: 2 });
    expect((await occupancy(made.id)).map((o) => o.table_id)).toEqual([r.s1.id, r.s2.id].sort());
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM table_assignment WHERE reservation_id = $1 AND NOT active`,
      [made.id],
    );
    expect(rows[0].n).toBe(1);
    const taken = await refused(r.reservations.update(r.scope, made.id, { version: 2, seatId: r.k2.id }, staff()));
    expect(taken).toMatchObject({ code: 'CAPACITY_CHANGED', details: [{ field: 'seatId', code: 'overlap' }] });
    expect((await r.reservations.get(r.scope, made.id)).seatId).toBe(r.duo.id);
    expect(other.seatId).toBe(r.k2.id);
  });

  it('acc 5, 6, 7: a time onto a conflict, a party too large for the table, a closed day — refused, the reservation intact', async () => {
    const date = tuesday();
    await create({ date, seatId: r.k1.id, time: '21:00' });
    const made = await create({ date, seatId: r.k1.id, time: '17:00', durationMinutes: 90 });
    const before = await r.reservations.get(r.scope, made.id);
    const conflict = await refused(r.reservations.update(r.scope, made.id, { version: 1, time: '20:00' }, staff()));
    expect(conflict.details).toContainEqual({ field: 'seatId', code: 'overlap' });
    const big = await refused(r.reservations.update(r.scope, made.id, { version: 1, partySize: 6 }, staff()));
    expect(big.details).toContainEqual({ field: 'seatId', code: 'too-small' });
    const closedDay = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    await owner.query(
      `INSERT INTO service_exception (organisation_id, location_id, kind, date_from, date_to, applies_online, applies_counter, reason)
       VALUES ($1, $2, 'close', $3, $3, true, true, 'test')`,
      [r.scope.organisationId, r.scope.locationId, closedDay],
    );
    const closed = await refused(
      r.reservations.update(r.scope, made.id, { version: 1, date: closedDay, time: '19:00' }, staff()),
    );
    expect(closed.details).toContainEqual({ field: 'time', code: 'outside-service' });
    expect(await r.reservations.get(r.scope, made.id)).toEqual(before);
    expect(await occupancy(made.id)).toHaveLength(1);
  });

  it('acc 11–15: a valid drag and resize; a resize into the next stay (turn time included) is refused', async () => {
    const date = tuesday();
    // K2 at 17:00 for 90 minutes is occupied until 18:45 with 15 minutes turn time.
    const made = await create({ date, seatId: r.k2.id, time: '17:00', durationMinutes: 90 });
    await create({ date, seatId: r.k2.id, time: '19:00', durationMinutes: 60 });
    const shorter = await r.reservations.update(r.scope, made.id, { version: 1, durationMinutes: 75 }, staff());
    expect(shorter.durationMinutes).toBe(75);
    const longer = await refused(
      r.reservations.update(r.scope, made.id, { version: 2, durationMinutes: 110 }, staff()),
    );
    expect(longer.details).toContainEqual({ field: 'seatId', code: 'overlap' });
    // 17:00 + 105 minutes ends 18:45; plus turn time it touches 19:00 exactly: allowed.
    const touching = await r.reservations.update(r.scope, made.id, { version: 2, durationMinutes: 105 }, staff());
    expect(touching.version).toBe(3);
  });

  it('a stale version fails and changes nothing (acceptance 2)', async () => {
    const made = await create({ date: tuesday(), seatId: r.k1.id });
    await r.reservations.update(r.scope, made.id, { version: 1, occasion: 'Jubileum' }, staff());
    const stale = await refused(r.reservations.update(r.scope, made.id, { version: 1, partySize: 2 }, staff()));
    expect(stale.code).toBe('STALE_VERSION');
    expect(await r.reservations.get(r.scope, made.id)).toMatchObject({
      partySize: 4,
      version: 2,
      occasion: 'Jubileum',
    });
  });

  it('a change that does not touch capacity runs no check and keeps the table; it is audited as changed fields only', async () => {
    const made = await create({ date: tuesday(), seatId: r.k1.id });
    const before = await occupancy(made.id);
    const changed = await r.reservations.update(
      r.scope,
      made.id,
      { version: 1, deposit: { status: 'required', amount: '25.00', currency: 'EUR' }, language: 'en' },
      staff(),
    );
    expect(changed.deposit).toEqual({ status: 'required', amount: '25.00', currency: 'EUR' });
    expect(await occupancy(made.id)).toEqual(before);
    const { rows } = await owner.query(
      `SELECT before_json, after_json FROM audit_event WHERE entity_id = $1 AND action = 'reservation.update'`,
      [made.id],
    );
    expect(rows[0].after_json).toEqual({
      language: 'en',
      deposit: { status: 'required', amount: '25.00', currency: 'EUR' },
    });
  });

  it('a cancelled reservation cannot be changed', async () => {
    const made = await create({ date: tuesday(), seatId: r.k1.id });
    await r.reservations.cancel(r.scope, made.id, staff());
    const error = await refused(r.reservations.update(r.scope, made.id, { version: 2, partySize: 2 }, staff()));
    expect(error.code).toBe('INVALID_TRANSITION');
  });
});

describe('cancelling, no-show and restoring (RES-004, RES-005; acceptance 3)', () => {
  it('tregr: cancelling frees the table at once; cancelling again is a no-op with one audit record', async () => {
    const date = tuesday();
    const made = await create({ date, seatId: r.k1.id });
    const cancelled = await r.reservations.cancel(r.scope, made.id, staff());
    expect(cancelled).toMatchObject({ bookingStatus: 'cancelled', seatId: null, version: 2 });
    expect(cancelled.cancelledAt).not.toBeNull();
    const again = await r.reservations.cancel(r.scope, made.id, staff());
    expect(again.version).toBe(2);
    expect(await auditCount(made.id, 'reservation.cancel')).toBe(1);
    await create({ date, seatId: r.k1.id });
  });

  it('tregr: a no-show frees the table and records the fee per guest × party size; nothing is charged', async () => {
    await owner.query(
      `INSERT INTO location_reservation_settings (organisation_id, location_id, no_show_fee_per_guest, no_show_fee_currency)
       VALUES ($1, $2, 12.50, 'EUR')
       ON CONFLICT (location_id) DO UPDATE SET no_show_fee_per_guest = 12.50, no_show_fee_currency = 'EUR'`,
      [r.scope.organisationId, r.scope.locationId],
    );
    try {
      const date = tuesday();
      const made = await create({ date, seatId: r.k1.id, partySize: 3 });
      const noShow = await r.reservations.markNoShow(r.scope, made.id, staff(), { version: 1 });
      expect(noShow).toMatchObject({
        bookingStatus: 'no_show',
        seatId: null,
        noShowFee: { amount: '37.50', currency: 'EUR' },
      });
      const { rows } = await owner.query(
        `SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'reservation.no_show'`,
        [made.id],
      );
      expect(rows[0].after_json).toEqual({
        bookingStatus: 'no_show',
        noShowFee: { amount: '37.50', currency: 'EUR' },
        basis: '12.50 EUR per guest × 3',
      });
      await create({ date, seatId: r.k1.id });
    } finally {
      await owner.query(
        `UPDATE location_reservation_settings SET no_show_fee_per_guest = NULL, no_show_fee_currency = NULL WHERE location_id = $1`,
        [r.scope.locationId],
      );
    }
  });

  it('a guest who is seated cannot be cancelled or marked a no-show', async () => {
    const made = await create({ date: tuesday(), seatId: r.k1.id });
    await r.reservations.setVisit(r.scope, made.id, 'seated', staff());
    expect(await refused(r.reservations.cancel(r.scope, made.id, staff()))).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: [{ field: 'bookingStatus', code: 'visit-in-progress' }],
    });
    expect((await refused(r.reservations.markNoShow(r.scope, made.id, staff()))).code).toBe('INVALID_TRANSITION');
  });

  it('restoring gets the old table back after a full check, and clears the no-show fee', async () => {
    const made = await create({ date: tuesday(), seatId: r.k2.id });
    await r.reservations.markNoShow(r.scope, made.id, staff());
    const restored = await r.reservations.restore(r.scope, made.id, staff());
    expect(restored).toMatchObject({ bookingStatus: 'confirmed', seatId: r.k2.id, noShowAt: null, noShowFee: null });
    expect(await occupancy(made.id)).toHaveLength(1);
    expect(await auditCount(made.id, 'reservation.restore')).toBe(1);
  });

  it('restoring is refused, and the reservation stays cancelled, when its table was taken meanwhile', async () => {
    const date = tuesday();
    const made = await create({ date, seatId: r.k1.id });
    await r.reservations.cancel(r.scope, made.id, staff());
    await create({ date, seatId: r.k1.id, time: '19:30' });
    const error = await refused(r.reservations.restore(r.scope, made.id, staff()));
    expect(error).toMatchObject({ code: 'CAPACITY_CHANGED', details: [{ field: 'seatId', code: 'overlap' }] });
    expect((await r.reservations.get(r.scope, made.id)).bookingStatus).toBe('cancelled');
  });

  it('a no-show cannot become a cancellation, nor the other way round', async () => {
    const made = await create({ date: tuesday(), seatId: r.k1.id });
    await r.reservations.markNoShow(r.scope, made.id, staff());
    expect(await refused(r.reservations.cancel(r.scope, made.id, staff()))).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: [{ field: 'bookingStatus', code: 'no_show->cancelled' }],
    });
  });
});

describe('visit status (RES-006; acceptance 6)', () => {
  it('arrived, seated and done record their moments; done needs a confirmed booking', async () => {
    const date = tuesday();
    const made = await create({ date, seatId: r.k1.id });
    const arrived = await r.reservations.setVisit(r.scope, made.id, 'arrived', staff());
    expect(arrived.arrivedAt).toBe(clock.now().toISOString());
    const seated = await r.reservations.setVisit(r.scope, made.id, 'seated', staff());
    expect(seated).toMatchObject({ visitStatus: 'seated', bookingStatus: 'confirmed' });
    const request = await create({ date, zoneId: r.serre.id, partySize: 2, bookingStatus: 'request' });
    expect(await refused(r.reservations.setVisit(r.scope, request.id, 'arrived', staff()))).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: [{ field: 'visitStatus', code: 'visit-needs-confirmed' }],
    });
  });

  it('tregr "a finished visit frees the table": from the moment they left plus turn time; the planned stay stays', async () => {
    const date = tuesday();
    const made = await create({ date, seatId: r.s1.id, partySize: 2, time: '19:00', durationMinutes: 120 });
    await r.reservations.setVisit(r.scope, made.id, 'seated', staff());
    const shift = at(date, '20:00').getTime() - clock.now().getTime();
    clock.advance(shift);
    try {
      const done = await r.reservations.setVisit(r.scope, made.id, 'done', staff());
      expect(done).toMatchObject({
        visitStatus: 'done',
        leftAt: at(date, '20:00').toISOString(),
        durationMinutes: 120,
      });
      expect(await occupancy(made.id)).toEqual([
        { table_id: r.s1.id, from: at(date, '19:00'), until: at(date, '20:15') },
      ]);
      // Not free at 20:00 (turn time), free from 20:15.
      expect(
        (await refused(create({ date, seatId: r.s1.id, partySize: 2, time: '20:00', durationMinutes: 60 }))).code,
      ).toBe('CAPACITY_CHANGED');
      const next = await create({ date, seatId: r.s1.id, partySize: 2, time: '20:15', durationMinutes: 60 });
      // Acceptance 6: reopening the visit would take the table back — refused, nothing changes.
      const reopen = await refused(r.reservations.setVisit(r.scope, made.id, 'seated', staff()));
      expect(reopen).toMatchObject({ code: 'CAPACITY_CHANGED', details: [{ field: 'seatId', code: 'overlap' }] });
      expect((await r.reservations.get(r.scope, made.id)).visitStatus).toBe('done');
      // Once the table is free again, reopening restores the full stay.
      await r.reservations.cancel(r.scope, next.id, staff());
      const reopened = await r.reservations.setVisit(r.scope, made.id, 'seated', staff());
      expect(reopened.leftAt).toBeNull();
      expect((await occupancy(made.id))[0]!.until).toEqual(at(date, '21:15'));
    } finally {
      clock.advance(-shift);
    }
  });
});

describe('large-party requests (RES-014; acceptance 7)', () => {
  it('an online party above the online maximum is stored as a request with a zone and no table, and counts', async () => {
    const date = tuesday();
    // Test dates lie months ahead: open the online horizon (block B14) so only RES-014 is under test.
    await settings({ horizon_days: 730 });
    // Kamer: 8 seats, tables of 4. Twelve guests fit no table: the request skips that rule, not zone capacity.
    const big = await r.reservations
      .create(
        r.scope,
        booking({ date, channel: 'online', partySize: 12, zoneId: r.kamer.id, source: 'widget' }),
        staff(),
      )
      .catch((e: ApiError) => e);
    expect(big).toBeInstanceOf(ApiError);
    expect((big as ApiError).details).toContainEqual({ field: 'zoneId', code: 'zone-cap' });
    await settings({ online_max_party: 3 });
    try {
      const request = await r.reservations.create(
        r.scope,
        booking({ date, channel: 'online', partySize: 6, zoneId: r.kamer.id, source: 'widget' }),
        staff(),
      );
      expect(request).toMatchObject({ bookingStatus: 'request', seatId: null, zoneId: r.kamer.id });
      // It counts toward the zone: Kamer has 8 seats, 6 are requested.
      const full = await refused(create({ date, seatId: r.k1.id, partySize: 4 }));
      expect(full.details).toContainEqual({ field: 'seatId', code: 'zone-cap' });
      const withTable = await refused(
        r.reservations.create(r.scope, booking({ date, channel: 'online', partySize: 6, seatId: r.k2.id }), staff()),
      );
      expect(withTable.details).toEqual([{ field: 'seatId', code: 'group-request-without-table' }]);
      await settings({ group_requests_enabled: false });
      const off = await refused(
        r.reservations.create(r.scope, booking({ date, channel: 'online', partySize: 6, zoneId: r.serre.id }), staff()),
      );
      expect(off.details).toEqual([{ field: 'partySize', code: 'maxpax' }]);
    } finally {
      await settings({ online_max_party: 10, group_requests_enabled: true, horizon_days: 90 });
    }
  });

  it('the team confirms a request on a table with the full check', async () => {
    const date = tuesday();
    const request = await create({ date, zoneId: r.kamer.id, partySize: 4, bookingStatus: 'request' });
    const confirmed = await r.reservations.confirmRequest(r.scope, request.id, staff(), {
      seatId: r.k1.id,
      version: 1,
    });
    expect(confirmed).toMatchObject({ bookingStatus: 'confirmed', seatId: r.k1.id, version: 2 });
    expect(await auditCount(request.id, 'reservation.confirm')).toBe(1);
  });
});

describe('deposits (acceptance 8; decision B19)', () => {
  it('required or waived with an amount; an invalid amount or currency is refused', async () => {
    const date = tuesday();
    const required = await create({
      date,
      seatId: r.k1.id,
      deposit: { status: 'required', amount: 20, currency: 'EUR' },
    });
    expect(required.deposit).toEqual({ status: 'required', amount: '20.00', currency: 'EUR' });
    const waived = await r.reservations.update(
      r.scope,
      required.id,
      { version: 1, deposit: { status: 'waived', amount: '20.00', currency: 'EUR' } },
      staff(),
    );
    expect(waived.deposit.status).toBe('waived');
    const bad = await refused(
      create({ date, seatId: r.k2.id, deposit: { status: 'required', amount: '-5', currency: 'eu' } }),
    );
    expect(bad.details).toEqual([
      { field: 'deposit.amount', code: 'invalid' },
      { field: 'deposit.currency', code: 'invalid' },
    ]);
  });
});

describe('auto-checkout (RES-007; the job of block B09)', () => {
  it('checks out seated guests past their planned end plus the margin, once, with one audit event each', async () => {
    const current = (await r.admin.send('get', r.path('/service-settings'))).body;
    const { locationId: _l, ...body } = current;
    const saved = await r.admin.send(
      'put',
      r.path('/service-settings'),
      { ...body, autoCheckoutMinutes: 15 },
      {
        headers: idempotency(),
      },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const date = tuesday();
    const due = await create({ date, seatId: r.k1.id, time: '17:00', durationMinutes: 90 });
    const later = await create({ date, seatId: r.k2.id, time: '18:30', durationMinutes: 90 });
    await r.reservations.setVisit(r.scope, due.id, 'seated', staff());
    await r.reservations.setVisit(r.scope, later.id, 'seated', staff());
    const db = createDatabase(tdb.appUrl, { maxConnections: 1 });
    const logger = createLogger({ service: 'test', level: 'silent' });
    try {
      // 17:00 + 90 minutes = 18:30; plus 15 minutes margin.
      const now = at(date, '18:45');
      const [line] = (await autoCheckout(db, now, logger, checkOutDueReservations)).filter(
        (l) => l.locationId === r.scope.locationId,
      );
      // Seated guests of earlier tests are due as well; this test follows its own two.
      expect(line!.checkedOut).toBeGreaterThanOrEqual(1);
      const checkedOut: Reservation = await r.reservations.get(r.scope, due.id);
      expect(checkedOut).toMatchObject({ visitStatus: 'done', leftAt: at(date, '18:30').toISOString(), version: 3 });
      expect((await r.reservations.get(r.scope, later.id)).visitStatus).toBe('seated');
      const [again] = (await autoCheckout(db, now, logger, checkOutDueReservations)).filter(
        (l) => l.locationId === r.scope.locationId,
      );
      expect(again!.checkedOut).toBe(0);
      expect(await auditCount(due.id, 'reservation.auto_checkout')).toBe(1);
      // Leaving at the planned end leaves the occupancy as it was.
      expect((await occupancy(due.id))[0]!.until).toEqual(at(date, '18:45'));
    } finally {
      await db.destroy();
    }
  });

  it('across midnight: a late-service guest is checked out once, with one audit event (block B26; RES-007)', async () => {
    const current = (await r.admin.send('get', r.path('/service-settings'))).body;
    const { locationId: _l, ...body } = current;
    expect(
      (
        await r.admin.send(
          'put',
          r.path('/service-settings'),
          { ...body, autoCheckoutMinutes: 15 },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(200);
    const date = tuesday();
    const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    // 23:30 in the late service (21:30–01:00) for 60 minutes: planned end 00:30 the next day.
    const late = await create({ date, seatId: r.k1.id, time: '23:30', durationMinutes: 60 });
    await r.reservations.setVisit(r.scope, late.id, 'seated', staff());
    const db = createDatabase(tdb.appUrl, { maxConnections: 1 });
    const logger = createLogger({ service: 'test', level: 'silent' });
    const mine = async (now: Date) => {
      await autoCheckout(db, now, logger, checkOutDueReservations);
      return r.reservations.get(r.scope, late.id);
    };
    try {
      // Before the margin has passed (00:44): still seated.
      expect((await mine(at(next, '00:44'))).visitStatus).toBe('seated');
      // 00:45 the next calendar day: checked out at the planned end.
      const done: Reservation = await mine(at(next, '00:45'));
      expect(done).toMatchObject({ visitStatus: 'done', leftAt: at(next, '00:30').toISOString(), version: 3 });
      expect(done.date).toBe(date); // the business date stays the evening's
      // A later run changes nothing more.
      expect((await mine(at(next, '01:30'))).version).toBe(3);
      expect(await auditCount(late.id, 'reservation.auto_checkout')).toBe(1);
    } finally {
      await db.destroy();
    }
  });
});

describe('a table taken out of service (block B26; OPT-012)', () => {
  it('a block over a booked table moves nothing; a new booking on it is refused as blocked', async () => {
    const date = tuesday();
    const booked = await create({ date, seatId: r.k2.id, time: '19:00', durationMinutes: 90 });
    const before = await r.reservations.get(r.scope, booked.id);
    const block = await r.admin.send(
      'post',
      r.path('/table-blocks'),
      { tableId: r.k2.id, from: { date, time: '18:00' }, until: { date, time: '22:00' }, reason: 'maintenance' },
      { headers: idempotency() },
    );
    expect(block.status, JSON.stringify(block.body)).toBe(201);
    // The reservation keeps its table, assignment and version (no silent change).
    const after = await r.reservations.get(r.scope, booked.id);
    expect(after).toMatchObject({ seatId: r.k2.id, version: before.version });
    expect(after.assignment).toEqual(before.assignment);
    expect(await auditCount(booked.id, 'reservation.update')).toBe(0);
    // The blocked table is no longer a valid seat.
    const refusal = await refused(create({ date, seatId: r.k2.id, time: '20:00', durationMinutes: 60 }));
    expect(refusal.code).toBe('VALIDATION_FAILED');
    expect(refusal.details).toContainEqual({ field: 'seatId', code: 'blocked' });
  });
});

describe('audit and the correlation id', () => {
  it('every lifecycle action writes its own event without personal data', async () => {
    const { rows } = await owner.query(
      `SELECT DISTINCT action FROM audit_event WHERE action LIKE 'reservation.%' ORDER BY action`,
    );
    expect(rows.map((row: { action: string }) => row.action)).toEqual([
      'reservation.auto_checkout',
      'reservation.cancel',
      'reservation.confirm',
      'reservation.create',
      'reservation.no_show',
      'reservation.restore',
      'reservation.update',
      'reservation.visit',
    ]);
    const leaked = await owner.query(
      `SELECT count(*)::int AS n FROM audit_event WHERE action LIKE 'reservation.%'
         AND (coalesce(after_json::text, '') ILIKE '%Verjaardag%' OR coalesce(after_json::text, '') ILIKE '%Jansen%')`,
    );
    expect(leaked.rows[0].n).toBe(0);
  });
});

async function settings(columns: Record<string, unknown>) {
  const names = Object.keys(columns);
  await owner.query(
    `INSERT INTO location_reservation_settings (organisation_id, location_id, ${names.join(', ')})
     VALUES ($1, $2, ${names.map((_, i) => `$${i + 3}`).join(', ')})
     ON CONFLICT (location_id) DO UPDATE SET ${names.map((n, i) => `${n} = $${i + 3}`).join(', ')}`,
    [r.scope.organisationId, r.scope.locationId, ...Object.values(columns)],
  );
}
