import type { INestApplication } from '@nestjs/common';
import { ReservationResult, Service, ServiceList } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// DR-191 (A): the zones of a service, against the real api and database, in
// the order the lead asked for: public availability, holds, recommendations,
// staff moves (with the override), then existing bookings, "no zones = every
// zone", archiving and tenant isolation. The optimizer and the waiting list
// call the same engine (service-zone.test.ts covers the engine itself).
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00, zone
// Kamer (K1, K2: 4 seats) and zone Serre (S1, S2: 2 seats, S1+S2: 4).
// The clock stands on Sunday 20 September 2026, 12:00 in Amsterdam.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
const SLUG = 'pub-svc-zone';
const WED = '2026-09-23';
const THU = '2026-09-24';
const FRI = '2026-09-25';
let ips = 0;

const publicSend = (method: 'get' | 'post', path: string, body?: object) => {
  const server = request(app.getHttpServer());
  const req = (method === 'get' ? server.get(path) : server.post(path)).set(
    'X-Forwarded-For',
    `198.51.100.${(ips += 1)}`,
  );
  return body ? req.set(idempotency()).send(body) : req;
};

async function service(id: string): Promise<Service> {
  const res = await r.admin.send('get', r.path('/services?includeArchived=true'));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ServiceList.parse(res.body).items.find((item) => item.id === id)!;
}

/** Saves a service as the settings screen does (the full body), with or without zones. */
async function saveService(id: string, zoneIds: string[] | undefined, expected = 200) {
  const s = await service(id);
  const res = await r.admin.send(
    'put',
    r.path(`/services/${id}`),
    {
      weekday: s.weekday,
      name: s.name,
      startTime: s.startTime,
      endTime: s.endTime,
      channels: s.channels,
      capacity: s.capacity,
      sortOrder: s.sortOrder,
      active: s.active,
      archived: s.archived,
      version: s.version,
      ...(zoneIds ? { zoneIds } : {}),
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(expected);
  return res;
}

const staffBook = (date: string, time: string, partySize: number, seat: object, extra: object = {}) =>
  r.admin.send(
    'post',
    r.path('/reservations'),
    { date, time, partySize, channel: 'counter', seat, guest: { name: 'Gast' }, language: 'nl', ...extra },
    { headers: idempotency() },
  );

const offered = async (date: string, pax: number) => {
  const res = await publicSend('get', `/public/book/${SLUG}/availability?date=${date}&pax=${pax}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body.slots as { time: string }[]).map((slot) => slot.time);
};

async function holdZone(date: string, time: string, partySize: number): Promise<string> {
  const res = await publicSend('post', `/public/book/${SLUG}/holds`, { date, time, partySize });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const { rows } = await owner.query<{ zone: string }>(
    `SELECT coalesce(t.zone_id, c.zone_id) AS zone FROM capacity_hold h
       LEFT JOIN floor_table t ON t.id = h.table_id LEFT JOIN table_combination c ON c.id = h.combination_id
      WHERE h.id = $1`,
    [res.body.id],
  );
  return rows[0]!.zone;
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'svc-zone');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('DR-191 (A): the zones of a service', () => {
  it('a service has no zones until linked; linking is saved, audited, and checked against the location', async () => {
    expect((await service(r.dinnerIds[3]!)).zoneIds).toEqual([]);
    const saved = Service.parse((await saveService(r.dinnerIds[3]!, [r.serre.id])).body);
    expect(saved.zoneIds).toEqual([r.serre.id]);
    const { rows } = await owner.query<{ after: unknown }>(
      `SELECT after_json->'zoneIds' AS after FROM audit_event WHERE entity_id = $1 AND action = 'service.updated'`,
      [r.dinnerIds[3]],
    );
    expect(rows).toEqual([{ after: [r.serre.id] }]);
    // A full save without the field keeps the zones.
    expect(Service.parse((await saveService(r.dinnerIds[3]!, undefined)).body).zoneIds).toEqual([r.serre.id]);
    const unknown = await saveService(r.dinnerIds[3]!, ['0192f0a0-0000-7000-8000-00000000dead'], 422);
    expect(unknown.body.error.details).toEqual([{ field: 'zoneIds.0', code: 'unknown' }]);
  });

  it('public availability offers a time only while a linked zone has room', async () => {
    expect(await offered(WED, 4)).toContain('19:00');
    // Serre's only seat for four is taken at 19:00; Kamer is free but not linked to Wednesday's dinner.
    const taken = await staffBook(WED, '19:00', 4, { type: 'combination', id: r.duo.id });
    expect(taken.status, JSON.stringify(taken.body)).toBe(201);
    expect(await offered(WED, 4)).not.toContain('19:00');
  });

  it('an online hold gets a table in a linked zone, never the smaller choice elsewhere', async () => {
    // Without the link K1 (a single table) would come before S1+S2.
    expect(await holdZone(WED, '17:00', 4)).toBe(r.serre.id);
  });

  it('the staff seat list for a new booking shows only linked zones', async () => {
    const res = await r.admin.send(
      'post',
      r.path('/assignments/feasible-draft'),
      { date: WED, time: '21:00', partySize: 2 },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const zones = new Set(JSON.stringify(res.body).match(/"zoneId":"[^"]+"/g));
    expect([...zones]).toEqual([`"zoneId":"${r.serre.id}"`]);
  });

  it('staff can still seat a guest in another zone, as an override with a reason, audited', async () => {
    const refused = await staffBook(WED, '20:30', 2, { type: 'table', id: r.k1.id });
    expect(refused.status).toBe(422);
    expect(refused.body.error.details).toEqual([{ field: 'seatId', code: 'service-zone' }]);
    const overridden = await staffBook(
      WED,
      '20:30',
      2,
      { type: 'table', id: r.k1.id },
      { override: { codes: ['service-zone'], reason: 'De gast wil binnen zitten' } },
    );
    expect(overridden.status, JSON.stringify(overridden.body)).toBe(201);
    const result = ReservationResult.parse(overridden.body);
    expect(result.overridden).toEqual(['service-zone']);
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_event
        WHERE entity_id = $1 AND after_json::text LIKE '%service-zone%' AND after_json::text LIKE '%binnen zitten%'`,
      [result.reservation.id],
    );
    expect(rows[0]!.n).toBeGreaterThanOrEqual(1);
  });

  it('linking later never moves or blocks an existing booking; a move to an unlinked zone is refused', async () => {
    const before = await staffBook(THU, '19:00', 2, { type: 'table', id: r.k1.id });
    expect(before.status).toBe(201);
    const booked = ReservationResult.parse(before.body).reservation;
    await saveService(r.dinnerIds[4]!, [r.serre.id]);
    // A change that moves nothing keeps K1 without an override.
    const changed = await r.admin.send(
      'patch',
      r.path(`/reservations/${booked.id}`),
      { version: booked.version, patch: { partySize: 3, note: 'Verjaardag' } },
      { headers: idempotency() },
    );
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    const after = ReservationResult.parse(changed.body).reservation;
    expect(after.seatId).toBe(r.k1.id);
    // Moving it to K2, another table outside the linked zones, needs the override.
    const moved = await r.admin.send(
      'patch',
      r.path(`/reservations/${booked.id}`),
      { version: after.version, patch: { seat: { type: 'table', id: r.k2.id } } },
      { headers: idempotency() },
    );
    expect(moved.status).toBe(422);
    expect(moved.body.error.details).toEqual([{ field: 'seatId', code: 'service-zone' }]);
  });

  // Review round 2: a booking without a table, in Serre on Thursday (Thursday's dinner is linked to Serre only).
  async function unseated(time: string) {
    const res = await staffBook(THU, time, 2, { type: 'zone', id: r.serre.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return ReservationResult.parse(res.body).reservation;
  }

  it('the seat list of an existing booking shows only linked zones', async () => {
    const booking = await unseated('21:00');
    const res = await r.admin.send(
      'post',
      r.path('/assignments/feasible'),
      { reservationId: booking.id },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const zones = new Set(JSON.stringify(res.body).match(/"zoneId":"[^"]+"/g));
    expect([...zones]).toEqual([`"zoneId":"${r.serre.id}"`]);
  });

  it('a booking without a table moved to an unlinked zone is refused, also with a new party size', async () => {
    const booking = await unseated('21:30');
    const move = (patch: object) =>
      r.admin.send(
        'patch',
        r.path(`/reservations/${booking.id}`),
        { version: booking.version, patch },
        { headers: idempotency() },
      );
    for (const patch of [
      { seat: { type: 'zone', id: r.kamer.id }, partySize: 3 },
      { seat: { type: 'zone', id: r.kamer.id } },
    ]) {
      const refused = await move(patch);
      expect(refused.status, JSON.stringify(refused.body)).toBe(422);
      expect(JSON.stringify(refused.body.error.details)).toContain('service-zone');
    }
    const overridden = await move({
      seat: { type: 'zone', id: r.kamer.id },
      partySize: 3,
      override: { codes: ['service-zone'], reason: 'De gast wil binnen zitten' },
    });
    expect(overridden.status, JSON.stringify(overridden.body)).toBe(200);
    const after = ReservationResult.parse(overridden.body);
    expect(after.reservation.zoneId).toBe(r.kamer.id);
    expect(after.reservation.partySize).toBe(3);
    expect(after.overridden).toEqual(['service-zone']);
  });

  it('a service without zones uses every zone, as before', async () => {
    expect(await holdZone(FRI, '19:00', 4)).toBe(r.kamer.id);
  });

  it('archiving a linked zone keeps the link (the set never widens to every zone); it cannot be newly linked', async () => {
    const zones = await r.admin.send('get', r.path('/zones'));
    const serre = zones.body.items.find((zone: { id: string }) => zone.id === r.serre.id);
    const archived = await r.admin.send(
      'put',
      r.path(`/zones/${r.serre.id}`),
      { name: serre.name, archived: true, version: serre.version },
      { headers: idempotency() },
    );
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect((await service(r.dinnerIds[3]!)).zoneIds).toEqual([r.serre.id]);
    // Kept on a save of that service; refused as a new link elsewhere.
    expect(Service.parse((await saveService(r.dinnerIds[3]!, [r.serre.id])).body).zoneIds).toEqual([r.serre.id]);
    const fresh = await saveService(r.dinnerIds[5]!, [r.serre.id], 422);
    expect(fresh.body.error.details).toEqual([{ field: 'zoneIds.0', code: 'zone_archived' }]);
  });

  it('another organisation can neither link these zones nor read the links', async () => {
    const other = await restaurant(app, 'svc-zone-b');
    const list = ServiceList.parse((await other.admin.send('get', other.path('/services'))).body);
    const theirs = list.items[0]!;
    const res = await other.admin.send(
      'put',
      other.path(`/services/${theirs.id}`),
      {
        weekday: theirs.weekday,
        name: theirs.name,
        startTime: theirs.startTime,
        endTime: theirs.endTime,
        channels: theirs.channels,
        capacity: theirs.capacity,
        sortOrder: theirs.sortOrder,
        active: theirs.active,
        archived: theirs.archived,
        version: theirs.version,
        zoneIds: [r.kamer.id],
      },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual([{ field: 'zoneIds.0', code: 'unknown' }]);
    const asApp = new Client({ connectionString: tdb.appUrl });
    await asApp.connect();
    const count = async (organisationId: string) => {
      await asApp.query('BEGIN');
      await asApp.query("SELECT set_config('app.organisation_id', $1, true)", [organisationId]);
      await asApp.query("SELECT set_config('app.location_id', '', true)");
      const { rows } = await asApp.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM service_zone WHERE location_id = $1',
        [r.scope.locationId],
      );
      await asApp.query('COMMIT');
      return rows[0]!.n;
    };
    try {
      expect(await count(r.scope.organisationId)).toBe(2);
      expect(await count(other.scope.organisationId)).toBe(0);
    } finally {
      await asApp.end();
    }
  });
});
