import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  Reservation,
  ReservationResult,
  ReservationType,
  Table,
  Zone,
  ZoneList,
  ZoneRemovalImpact,
  ZoneRemovalResult,
  ZoneRemovalUndoResult,
} from '@guestit/contracts';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-013 — zone management (register DR-137, DR-140, DR-153) against a real
// database: the order of the zones; removing a zone archives it with its
// tables and combinations and relocates every upcoming reservation in one
// transaction — to the engine's best table elsewhere, or with the same time
// and party size into "To assign" — never cancelling one; past, cancelled and
// arrived reservations keep the zone; the undo restores what is still free.
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00, zones
// Kamer (K1 4, K2 4) and Serre (S1 2, S2 2, S1+S2 4), Europe/Amsterdam. The
// clock stands on Thursday 24 September 2026, 12:00; bookings on Tuesday
// 29 September.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const TUE = '2026-09-29';
const MINUTE = 60_000;

const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

function client(r: Restaurant) {
  const send = (method: 'get' | 'post' | 'put' | 'patch', path: string, payload?: object) =>
    method === 'get'
      ? r.admin.send('get', r.path(path))
      : r.admin.send(method, r.path(path), payload ?? {}, { headers: idempotency() });
  const book = async (body: Record<string, unknown>): Promise<Reservation> => {
    const res = await send('post', '/reservations', {
      date: TUE,
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return ReservationResult.parse(res.body).reservation;
  };
  const reload = async (id: string) => Reservation.parse((await send('get', `/reservations/${id}`)).body);
  const zones = async () => ZoneList.parse((await send('get', '/zones?includeArchived=true')).body).items;
  const zone = async (id: string) => (await zones()).find((z) => z.id === id)!;
  const remove = async (target: Zone) => send('post', `/zones/${target.id}/removal`, { version: target.version });
  return { send, book, reload, zones, zone, remove };
}

let n = 0;
const fresh = async () => {
  const r = await restaurant(app, `zr-${(n += 1)}`);
  return { r, ...client(r) };
};

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the order of the zones (item 2, AC-1)', () => {
  it('puts every live zone in a new order, audited; every list follows it', async () => {
    const { r, send } = await fresh();
    const res = await send('put', '/zones/order', { ids: [r.serre.id, r.kamer.id] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ZoneList.parse(res.body).items.map((z) => z.name)).toEqual(['Serre', 'Kamer']);
    const listed = ZoneList.parse((await send('get', '/zones')).body).items;
    expect(listed.map((z) => z.id)).toEqual([r.serre.id, r.kamer.id]);
    const { rows } = await owner.query<{ before: { order: string[] }; after: { order: string[] } }>(
      `SELECT before_json AS before, after_json AS after FROM audit_event
        WHERE action = 'floor.zones_reordered' AND entity_id = $1`,
      [r.scope.locationId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.before.order).toEqual([r.kamer.id, r.serre.id]);
    expect(rows[0]!.after.order).toEqual([r.serre.id, r.kamer.id]);
  });

  it('refuses a list that misses a zone, names one twice or names a foreign one', async () => {
    const { r, send } = await fresh();
    const other = await fresh();
    for (const ids of [[r.kamer.id], [r.kamer.id, r.kamer.id], [r.kamer.id, other.r.serre.id]]) {
      const res = await send('put', '/zones/order', { ids });
      expect(res.status).toBe(422);
      expect(err(res).details).toEqual([{ field: 'ids', code: 'every_zone_once' }]);
    }
  });
});

describe('removing a zone (items 3–6)', () => {
  it('shows what it touches before anything changes', async () => {
    const { r, send, book } = await fresh();
    await book({ seat: { type: 'table', id: r.s1.id } });
    await book({ seat: { type: 'zone', id: r.serre.id }, time: '20:00' });
    await book({ seat: { type: 'table', id: r.k1.id } });
    const res = await send('get', `/zones/${r.serre.id}/removal`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ZoneRemovalImpact.parse(res.body)).toEqual({
      zoneId: r.serre.id,
      tables: 2,
      combinations: 1,
      reservations: 2,
      lastZone: false,
      undoMinutes: 15,
    });
  });

  it('archives the zone with its floor and relocates: a free table elsewhere, otherwise "To assign" (AC-2, AC-3)', async () => {
    const { r, book, reload, zone, remove } = await fresh();
    // K1 is taken at 19:00, K2 is free: one Serre guest gets K2, the other has no table left.
    await book({ seat: { type: 'table', id: r.k1.id }, partySize: 4 });
    const a = await book({ seat: { type: 'table', id: r.s1.id } });
    const b = await book({ seat: { type: 'table', id: r.s2.id } });
    const noTable = await book({ seat: { type: 'zone', id: r.serre.id }, time: '21:00' });

    const res = await remove(await zone(r.serre.id));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const result = ZoneRemovalResult.parse(res.body);
    expect(result).toMatchObject({ zoneId: r.serre.id, moved: 1, toAssign: 2 });
    expect(new Date(result.undoUntil).getTime()).toBe(clock.now().getTime() + 15 * MINUTE);

    const after = await Promise.all([a, b, noTable].map((x) => reload(x.id)));
    // Nothing is cancelled; time and party size stay; every one is in Kamer now.
    for (const [index, x] of after.entries()) {
      const before = [a, b, noTable][index]!;
      expect(x.bookingStatus).toBe('confirmed');
      expect([x.date, x.time, x.partySize]).toEqual([before.date, before.time, before.partySize]);
      expect(x.zoneId).toBe(r.kamer.id);
    }
    expect(after[0]!.seatId).toBe(r.k2.id);
    expect(after[1]!.seatId).toBeNull();
    expect(after[2]!.seatId).toBeNull();

    // Archived, not deleted (DR-56, DR-57).
    expect((await zone(r.serre.id)).archived).toBe(true);
    const { rows: floor } = await owner.query<{ archived: boolean }>(
      `SELECT archived_at IS NOT NULL AS archived FROM floor_table WHERE zone_id = $1
       UNION ALL SELECT archived_at IS NOT NULL FROM table_combination WHERE zone_id = $1`,
      [r.serre.id],
    );
    expect(floor.map((row) => row.archived)).toEqual([true, true, true]);

    // One audit entry per relocated reservation, with the reason (FEAT-016 shows it).
    const { rows } = await owner.query<{ entity: string; before: object; after: { basis: string } }>(
      `SELECT entity_id AS entity, before_json AS before, after_json AS after FROM audit_event
        WHERE action = 'reservation.relocated' AND location_id = $1 ORDER BY occurred_at, entity_id`,
      [r.scope.locationId],
    );
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.after.basis === 'zone_removed')).toBe(true);
    expect(rows.find((row) => row.entity === a.id)!.before).toEqual({ seatId: r.s1.id, zoneId: r.serre.id });
    const { rows: removed } = await owner.query(
      `SELECT 1 FROM audit_event WHERE action = 'floor.zone_removed' AND entity_id = $1`,
      [r.serre.id],
    );
    expect(removed).toHaveLength(1);
  });

  it('respects the type’s zones (FEAT-020): the guest goes to an allowed zone, not the first free one', async () => {
    const { r, send, book, reload, zone, remove } = await fresh();
    const terras = Zone.parse((await send('post', '/zones', { name: 'Terras', sortOrder: 2 })).body);
    const t1 = Table.parse((await send('post', '/tables', { zoneId: terras.id, label: 'T1', seats: 2 })).body);
    const typeRes = await send('post', '/reservation-types', {
      name: 'Buiten',
      colour: '#a8761f',
      active: true,
      availability: { zoneIds: [r.serre.id, terras.id], days: [] },
    });
    expect(typeRes.status, JSON.stringify(typeRes.body)).toBe(201);
    const type = ReservationType.parse(typeRes.body);
    const guest = await book({ seat: { type: 'table', id: r.s1.id }, reservationTypeId: type.id });

    expect((await remove(await zone(r.serre.id))).status).toBe(200);
    const moved = await reload(guest.id);
    expect(moved.seatId).toBe(t1.id);
    expect(moved.zoneId).toBe(terras.id);
  });

  it('relocates a locked table too and says so in the audit (DR-137)', async () => {
    const { r, send, book, reload, zone, remove } = await fresh();
    const guest = await book({ seat: { type: 'table', id: r.s1.id } });
    const current = await reload(guest.id);
    const lock = await send('post', `/assignments/${current.assignment!.id}/lock`, { version: current.version });
    expect(lock.status, JSON.stringify(lock.body)).toBe(200);

    expect((await remove(await zone(r.serre.id))).status).toBe(200);
    const moved = await reload(guest.id);
    expect(moved.zoneId).toBe(r.kamer.id);
    expect(moved.seatId).not.toBeNull();
    const { rows } = await owner.query<{ before: { locked?: boolean } }>(
      `SELECT before_json AS before FROM audit_event WHERE action = 'reservation.relocated' AND entity_id = $1`,
      [guest.id],
    );
    expect(rows[0]!.before.locked).toBe(true);
  });

  it('leaves past and cancelled reservations in the zone (item 6)', async () => {
    const { r, send, book, reload, zone, remove } = await fresh();
    const today = await book({ date: '2026-09-24', time: '17:30', seat: { type: 'table', id: r.s1.id } });
    const cancelled = await book({ seat: { type: 'table', id: r.s2.id } });
    const c = await reload(cancelled.id);
    expect((await send('post', `/reservations/${c.id}/cancel`, { version: c.version })).status).toBeLessThan(300);
    const later = await book({ date: '2026-09-25', seat: { type: 'table', id: r.s1.id } });
    // The evening of the 24th is over by the 25th, 12:00.
    clock.advance(24 * 60 * MINUTE);
    try {
      expect((await remove(await zone(r.serre.id))).status).toBe(200);
    } finally {
      clock.advance(-24 * 60 * MINUTE);
    }
    expect((await reload(today.id)).zoneId).toBe(r.serre.id);
    expect((await reload(cancelled.id)).zoneId).toBe(r.serre.id);
    expect((await reload(later.id)).zoneId).toBe(r.kamer.id);
  });

  it('refuses the last zone, a stale version and staff without settings.modify (AC-6)', async () => {
    const { r, send, zone, remove } = await fresh();
    const stale = await send('post', `/zones/${r.serre.id}/removal`, { version: 99 });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
    expect((await zone(r.serre.id)).archived).toBe(false);

    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    const refused = await floor.send(
      'post',
      r.path(`/zones/${r.serre.id}/removal`),
      { version: 1 },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(403);

    expect((await remove(await zone(r.serre.id))).status).toBe(200);
    const impact = ZoneRemovalImpact.parse((await send('get', `/zones/${r.kamer.id}/removal`)).body);
    expect(impact.lastZone).toBe(true);
    const last = await remove(await zone(r.kamer.id));
    expect(last.status).toBe(409);
    expect(err(last).code).toBe('LAST_ZONE');
  });

  it('is one transaction: a removal that fails changes nothing (AC-5)', async () => {
    const { r, book, reload, zone, remove } = await fresh();
    const guest = await book({ seat: { type: 'table', id: r.s1.id } });
    // A broken undo record makes the last write fail, after the archive and the relocation.
    await owner.query(
      `ALTER TABLE zone_removal ADD CONSTRAINT zone_removal_test_fail CHECK (zone_id <> '${r.serre.id}'::uuid) NOT VALID`,
    );
    try {
      expect((await remove(await zone(r.serre.id))).status).toBe(500);
    } finally {
      await owner.query('ALTER TABLE zone_removal DROP CONSTRAINT zone_removal_test_fail');
    }
    expect((await zone(r.serre.id)).archived).toBe(false);
    const same = await reload(guest.id);
    expect([same.zoneId, same.seatId]).toEqual([r.serre.id, r.s1.id]);
  });
});

describe('undo (item 7, AC-4; DR-140)', () => {
  it('restores the zone, its floor and every reservation exactly, the lock included', async () => {
    const { r, send, book, reload, zone, remove } = await fresh();
    const a = await book({ seat: { type: 'table', id: r.s1.id } });
    const duo = await book({ seat: { type: 'table', id: r.duo.id }, partySize: 4, time: '21:00' });
    const noTable = await book({ seat: { type: 'zone', id: r.serre.id }, time: '17:00' });
    const current = await reload(a.id);
    await send('post', `/assignments/${current.assignment!.id}/lock`, { version: current.version });
    const before = await Promise.all([a, duo, noTable].map((x) => reload(x.id)));

    const removal = ZoneRemovalResult.parse((await remove(await zone(r.serre.id))).body);
    const res = await send('post', `/zone-removals/${removal.removalId}/undo`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ZoneRemovalUndoResult.parse(res.body)).toEqual({ zoneId: r.serre.id, restored: 3, notRestored: 0 });

    expect((await zone(r.serre.id)).archived).toBe(false);
    const after = await Promise.all([a, duo, noTable].map((x) => reload(x.id)));
    for (const [index, x] of after.entries()) {
      const was = before[index]!;
      expect([x.zoneId, x.seatId, x.date, x.time, x.partySize]).toEqual([
        was.zoneId,
        was.seatId,
        was.date,
        was.time,
        was.partySize,
      ]);
    }
    expect(after[0]!.assignment!.locked).toBe(true);
    const { rows } = await owner.query(
      `SELECT 1 FROM audit_event WHERE action = 'reservation.relocated' AND after_json ->> 'basis' = 'zone_restored'
          AND location_id = $1`,
      [r.scope.locationId],
    );
    expect(rows).toHaveLength(3);

    const twice = await send('post', `/zone-removals/${removal.removalId}/undo`);
    expect(twice.status).toBe(409);
    expect(err(twice).code).toBe('ALREADY_UNDONE');
  });

  it('leaves a reservation changed since where it is and counts it', async () => {
    const { r, send, book, reload, zone, remove } = await fresh();
    const a = await book({ seat: { type: 'table', id: r.s1.id } });
    const b = await book({ seat: { type: 'table', id: r.s2.id }, time: '20:00' });
    const removal = ZoneRemovalResult.parse((await remove(await zone(r.serre.id))).body);
    const moved = await reload(b.id);
    const changed = await send('patch', `/reservations/${b.id}`, {
      version: moved.version,
      patch: { occasion: 'Birthday' },
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);

    const res = await send('post', `/zone-removals/${removal.removalId}/undo`);
    expect(ZoneRemovalUndoResult.parse(res.body)).toEqual({ zoneId: r.serre.id, restored: 1, notRestored: 1 });
    expect((await reload(a.id)).seatId).toBe(r.s1.id);
    const stays = await reload(b.id);
    expect([stays.zoneId, stays.seatId]).toEqual([moved.zoneId, moved.seatId]);
  });

  it('is refused after the undo period, and from another location', async () => {
    const { r, send, zone, remove } = await fresh();
    const other = await fresh();
    const removal = ZoneRemovalResult.parse((await remove(await zone(r.serre.id))).body);
    const foreign = await other.send('post', `/zone-removals/${removal.removalId}/undo`);
    expect(foreign.status).toBe(404);
    clock.advance(16 * MINUTE);
    try {
      const late = await send('post', `/zone-removals/${removal.removalId}/undo`);
      expect(late.status).toBe(409);
      expect(err(late).code).toBe('UNDO_EXPIRED');
    } finally {
      clock.advance(-16 * MINUTE);
    }
  });
});
