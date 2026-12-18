import type { INestApplication } from '@nestjs/common';
import { Reservation, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// DR-191 (NM) — a booking staff re-enter from another system: the guest
// already has its confirmation there. With `notifyGuest: false` nothing is
// planned for the guest at creation (no confirmation, request_received or
// reminder); the choice is kept on the reservation (`transferred`) and in the
// audit; the resend still works; the public request refuses the field.
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00,
// Europe/Amsterdam. The clock stands on Thursday 24 September 2026, 12:00.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
let seq = 0;

const send = (method: 'get' | 'post' | 'patch', path: string, payload?: object) =>
  method === 'get' ? r.admin.send('get', path) : r.admin.send(method, path, payload ?? {}, { headers: idempotency() });

async function book(body: Record<string, unknown>): Promise<Reservation> {
  const res = await send('post', r.path('/reservations'), {
    date: '2026-09-29',
    time: '19:00',
    partySize: 2,
    channel: 'counter',
    source: 'phone',
    seat: { type: 'zone', id: r.kamer.id },
    guest: { name: 'Sanne de Vries', email: `gast${(seq += 1)}@example.nl` },
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

async function templates(reservationId: string): Promise<string[]> {
  const { rows } = await owner.query<{ template: string }>(
    `SELECT template FROM notification WHERE reservation_id = $1 AND channel = 'email' AND status = 'queued' ORDER BY template`,
    [reservationId],
  );
  return rows.map((row) => row.template);
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'nm-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('a staff booking without guest mail (DR-191 NM)', () => {
  it('left out or true: the confirmation and the reminder are planned as before', async () => {
    const plain = await book({});
    expect(plain.transferred).toBe(false);
    const planned = await templates(plain.id);
    expect(planned).toContain('confirmation');
    expect(planned).toContain('reminder');
    const explicit = await book({ notifyGuest: true, time: '19:30' });
    expect(explicit.transferred).toBe(false);
    expect(await templates(explicit.id)).toEqual(planned);
  });

  it('false: nothing is queued — no confirmation, no reminder — and the reservation and the audit say so', async () => {
    const quiet = await book({ notifyGuest: false, time: '20:00' });
    expect(quiet.transferred).toBe(true);
    expect(await templates(quiet.id)).toEqual([]);
    const stored = Reservation.parse((await send('get', r.path(`/reservations/${quiet.id}`))).body);
    expect(stored.transferred).toBe(true);
    const { rows } = await owner.query<{ after: { transferred: boolean } }>(
      `SELECT after_json AS after FROM audit_event WHERE action = 'reservation.create' AND entity_id = $1`,
      [quiet.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.after.transferred).toBe(true);
  });

  it('false on a request: no request_received either', async () => {
    const request = await book({ notifyGuest: false, bookingStatus: 'request', time: '20:30' });
    expect(request.bookingStatus).toBe('request');
    expect(await templates(request.id)).toEqual([]);
  });

  it('the resend still sends the confirmation on purpose', async () => {
    const quiet = await book({ notifyGuest: false, time: '21:00' });
    const res = await send('post', r.path(`/reservations/${quiet.id}/resend-confirmation`));
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    expect(await templates(quiet.id)).toContain('confirmation');
  });

  it('a later staff change follows the normal rules (recorded as it is today: the reminder is planned then)', async () => {
    const quiet = await book({ notifyGuest: false, time: '17:30', date: '2026-09-30' });
    expect(await templates(quiet.id)).toEqual([]);
    const moved = await send('patch', r.path(`/reservations/${quiet.id}`), {
      version: quiet.version,
      patch: { time: '18:00' },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const after = await templates(quiet.id);
    // The `changed` intent plans the reminder (and the change mail when the location sends it).
    expect(after).toContain('reminder');
  });

  it('the public booking request refuses the field', async () => {
    const res = await request(app.getHttpServer())
      .post('/public/book/pub-nm-a/reservations')
      .set('X-Forwarded-For', '198.51.100.7')
      .set(idempotency())
      .send({
        date: '2026-10-02',
        time: '19:00',
        partySize: 2,
        language: 'nl',
        guest: { name: 'Sanne de Vries', email: 'publiek@example.nl', phone: '+31 6 1234 5678' },
        notifyGuest: false,
      });
    expect(res.status).toBe(422);
  });
});
