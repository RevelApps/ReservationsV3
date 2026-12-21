import type { INestApplication } from '@nestjs/common';
import { PosConnection, PosEventList, PosEventResult, Reservation } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from '../support/auth-client';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { deliver, issueSecret, posEnv, posRestaurant, type PosRestaurant, setWalkIns, walkIn } from './pos-setup';

// Block B35 — POS walk-in import against the real database (POS-001;
// FEAT-008 v2.0 V1 scope; registers DR-03, DR-99). A connected POS posts
// signed walk-in events; each becomes at most one local walk-in through the
// walk-in service. The restaurant of capacity-setup.ts: K1, K2 (4 seats),
// S1, S2 (2) and S1+S2 (4); dinner 17:00–22:00 every day, Europe/Amsterdam.
// The clock stands on Thursday 24 September 2026, 19:32 local (17:32Z).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let p: PosRestaurant;
let restoreEnv: () => void;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));

const post = (event: unknown) => deliver(app, clock, p.connection.id, p.secret, event);
const result = (res: { status: number; body: unknown }) => {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return PosEventResult.parse(res.body);
};
const reservation = async (id: string) => {
  const res = await p.manager.send('get', p.r.path(`/reservations/${id}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Reservation.parse(res.body);
};
const countByRequest = async (eventId: string) =>
  (
    await owner.query<{ n: number }>('SELECT count(*)::int AS n FROM reservation WHERE request_id = $1', [
      `pos:${p.connection.id}:${eventId}`,
    ])
  ).rows[0]!.n;

beforeAll(async () => {
  restoreEnv = posEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  p = await posRestaurant(app, owner, 'pos-a');
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('a walk-in on a named table (DR-99 c, e)', () => {
  it('seats it on the free table: source walkin · pos, arrival at the event time rounded to the slot, by the system', async () => {
    const event = walkIn(clock, { partySize: 3, tableRef: ' k1 ' }, 10);
    const res = result(await post(event));
    expect(res).toMatchObject({ eventId: event.eventId, status: 'seated', reason: null, code: null });
    const walk = await reservation(res.reservationId!);
    expect(walk).toMatchObject({
      source: 'walkin',
      sourceDetail: 'pos',
      channel: 'counter',
      partySize: 3,
      seatId: p.r.k1.id,
      visitStatus: 'seated',
      date: '2026-09-24',
      // 19:22 local, rounded down to the 15-minute arrival slot.
      time: '19:15',
    });
    expect(walk.guest).toBeNull();
    const audit = await owner.query<{ actor_type: string }>(
      `SELECT actor_type FROM audit_event WHERE entity_id = $1 AND action = 'reservation.create'`,
      [walk.id],
    );
    expect(audit.rows).toEqual([{ actor_type: 'system' }]);
  });

  it('a repeated delivery returns the first result and creates nothing more', async () => {
    const event = walkIn(clock, { tableRef: 'K2' });
    const first = result(await post(event));
    const again = result(await post(event));
    expect(again).toEqual(first);
    // Another body under the same event id still answers with the first result.
    expect(result(await post({ ...event, partySize: 4 }))).toEqual(first);
    expect(await countByRequest(event.eventId)).toBe(1);
  });

  it('a taken table leaves the walk-in unassigned for staff; the party already there is not moved', async () => {
    const event = walkIn(clock, { partySize: 2, tableRef: 'K1' });
    const res = result(await post(event));
    expect(res).toMatchObject({ status: 'unassigned', reason: 'table_taken' });
    const walk = await reservation(res.reservationId!);
    // It waits in K1's zone without a table (DR-99 interpretation).
    expect(walk).toMatchObject({
      seatId: null,
      zoneId: p.r.kamer.id,
      source: 'walkin',
      sourceDetail: 'pos',
      bookingStatus: 'confirmed',
    });
    const onK1 = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM table_assignment a JOIN reservation r ON r.id = a.reservation_id
       WHERE a.table_id = $1 AND r.request_id LIKE 'pos:%'`,
      [p.r.k1.id],
    );
    expect(onK1.rows[0]!.n).toBe(1);
  });

  it('an unknown table, or none, is unassigned with its reason', async () => {
    expect(result(await post(walkIn(clock, { tableRef: 'Bar 9' })))).toMatchObject({
      status: 'unassigned',
      reason: 'table_unknown',
    });
    expect(result(await post(walkIn(clock)))).toMatchObject({ status: 'unassigned', reason: 'no_table' });
  });
});

describe('nothing is created when the event cannot become a walk-in', () => {
  it('capacity refuses: refused with the code, nothing created (DR-99 d)', async () => {
    const event = walkIn(clock, { partySize: 9 });
    const res = result(await post(event));
    expect(res).toMatchObject({ status: 'refused', reason: 'capacity', reservationId: null });
    expect(res.code).toEqual(expect.any(String));
    expect(await countByRequest(event.eventId)).toBe(0);
  });

  it('more than two hours old or more than five minutes ahead is rejected (DR-99 e)', async () => {
    expect(result(await post(walkIn(clock, {}, 121)))).toMatchObject({ status: 'rejected', reason: 'too_old' });
    expect(result(await post(walkIn(clock, {}, -6)))).toMatchObject({ status: 'rejected', reason: 'in_future' });
    expect(result(await post(walkIn(clock, {}, 120)))).toMatchObject({ status: 'unassigned' });
  });

  it('an invalid event with an id is rejected with field codes; without a usable id it is 422', async () => {
    const res = result(await post(walkIn(clock, { partySize: 0, type: 'order' })));
    expect(res).toMatchObject({ status: 'rejected', reason: 'invalid', reservationId: null });
    const [row] = (
      await owner.query<{ issues: { field: string }[] }>('SELECT issues FROM pos_event WHERE external_event_id = $1', [
        res.eventId,
      ])
    ).rows;
    expect(row!.issues.map((i) => i.field).sort()).toEqual(['partySize', 'type']);
    const noId = await post({ type: 'walk_in', partySize: 2 });
    expect(noId.status).toBe(422);
  });

  it('walk-ins switched off for the location: rejected', async () => {
    await setWalkIns(owner, p.r.scope, false);
    try {
      expect(result(await post(walkIn(clock)))).toMatchObject({ status: 'rejected', reason: 'walkins_off' });
    } finally {
      await setWalkIns(owner, p.r.scope, true);
    }
  });

  it('no guest data is kept: unknown fields are dropped, nothing but the walk-in facts is stored', async () => {
    // A restaurant of its own: the walk-ins above fill this one's floor.
    const fresh = await posRestaurant(app, owner, 'pos-guest');
    const res = result(
      await deliver(
        app,
        clock,
        fresh.connection.id,
        fresh.secret,
        walkIn(clock, { guestName: 'Jan Jansen', phone: '0612345678' }),
      ),
    );
    expect(res.status).toBe('unassigned');
    const read = await fresh.manager.send('get', fresh.r.path(`/reservations/${res.reservationId}`));
    expect(Reservation.parse(read.body).guest).toBeNull();
    const stored = await owner.query('SELECT * FROM pos_event WHERE external_event_id = $1', [res.eventId]);
    expect(JSON.stringify(stored.rows)).not.toMatch(/Jansen|0612345678/);
  });
});

describe('the event log and the connection', () => {
  it('lists the events newest first with what became of them', async () => {
    const res = await p.manager.send('get', p.r.path('/pos-events'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { items } = PosEventList.parse(res.body);
    expect(items.length).toBeGreaterThan(5);
    const times = items.map((i) => i.receivedAt);
    expect([...times].sort().reverse()).toEqual(times);
    const seated = items.find((i) => i.status === 'seated' && i.seatLabel === 'K1');
    expect(seated).toMatchObject({ provider: 'Kassa Test', partySize: 3, tableRef: 'k1' });
    expect(items.some((i) => i.status === 'refused' && i.reason === 'capacity')).toBe(true);
  });

  it('the connection is active, shows when the secret was issued and the last event, never the secret', async () => {
    const res = await p.manager.send('get', p.r.path('/pos-connections'));
    const connection = PosConnection.parse((res.body as { items: unknown[] }).items[0]);
    expect(connection).toMatchObject({ status: 'active', mode: 'self_service' });
    expect(connection.secretIssuedAt).not.toBeNull();
    expect(connection.lastEventAt).not.toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(p.secret);
    const stored = await owner.query<{ secret_ciphertext: string }>(
      'SELECT secret_ciphertext FROM pos_connection WHERE id = $1',
      [p.connection.id],
    );
    expect(stored.rows[0]!.secret_ciphertext).not.toContain(p.secret);
  });

  it('a new secret replaces the old one at once (rotation, audited); a stale version is refused', async () => {
    const other = await posRestaurant(app, owner, 'pos-rotate');
    const stale = await other.manager.send(
      'post',
      other.r.path(`/pos-connections/${other.connection.id}/secret`),
      { version: 1 },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    const rotated = await issueSecret(other.manager, other.r, other.connection);
    expect(rotated.secret).not.toBe(other.secret);
    expect(rotated.endpoint).toBe(`/api/integrations/pos/${other.connection.id}/events`);
    const old = await deliver(app, clock, other.connection.id, other.secret, walkIn(clock));
    expect(old.status).toBe(401);
    const fresh = await deliver(app, clock, other.connection.id, rotated.secret, walkIn(clock));
    expect(fresh.status).toBe(200);
    // The fake clock stands still, so both events carry the same occurred_at; the id (UUID v7 from the database's
    // own clock) keeps them in the order they were written.
    const audit = await owner.query<{ action: string; after_json: unknown }>(
      `SELECT action, after_json FROM audit_event WHERE entity_id = $1 AND action LIKE 'integration.pos_secret_%'
       ORDER BY occurred_at, id`,
      [other.connection.id],
    );
    expect(audit.rows.map((row) => row.action)).toEqual([
      'integration.pos_secret_issued',
      'integration.pos_secret_rotated',
    ]);
    expect(JSON.stringify(audit.rows)).not.toContain(rotated.secret);
  });

  it('removing the connection drops its secret: its events are no longer accepted', async () => {
    const gone = await posRestaurant(app, owner, 'pos-remove');
    const current = PosConnection.parse(
      (await gone.manager.send('get', gone.r.path('/pos-connections'))).body.items[0],
    );
    const removed = await gone.manager.send('delete', gone.r.path(`/pos-connections/${current.id}`), undefined, {
      headers: idempotency(),
    });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(PosConnection.parse(removed.body)).toMatchObject({ status: 'removed', secretIssuedAt: null });
    const stored = await owner.query('SELECT secret_ciphertext FROM pos_connection WHERE id = $1', [current.id]);
    expect(stored.rows[0]).toEqual({ secret_ciphertext: null });
    expect((await deliver(app, clock, current.id, gone.secret, walkIn(clock))).status).toBe(404);
  });

  it('staff cannot mark a reservation as imported from the POS (422 reserved)', async () => {
    const res = await p.manager.send(
      'post',
      p.r.path('/reservations'),
      {
        date: '2026-09-28',
        time: '19:00',
        partySize: 2,
        channel: 'counter',
        source: 'walkin',
        sourceDetail: 'pos',
        seat: { type: 'zone', id: p.r.kamer.id },
      },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toContainEqual(expect.objectContaining({ field: 'sourceDetail', code: 'reserved' }));
  });
});
