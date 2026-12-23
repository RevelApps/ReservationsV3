import type { INestApplication } from '@nestjs/common';
import { Reservation, ReservationResult } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// DR-202: staff work with the simple panel. What is under "Advanced", and
// Management, is for who manages the location — on the server too, so a direct
// request gives a host nothing the screen does not offer.

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
type Client = Restaurant['admin'];
let host: Client;
let manager: Client;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
const ANY = '01a00000-0000-7000-8000-000000000000';

const as = async (role: 'host' | 'location_manager') => {
  const user = await createStaff(app);
  await grant(app, user.id, r.scope, role);
  return signIn(app, user.email);
};
const send = (who: Client, method: 'post' | 'patch' | 'put' | 'delete', path: string, body: object = {}) =>
  who.send(method, r.path(path), body, { headers: idempotency() });
const booking = (date: string, extra: object = {}) => ({
  date,
  time: '19:00',
  partySize: 2,
  channel: 'counter',
  seat: { type: 'table', id: r.k1.id },
  ...extra,
});

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'res-advanced-sec');
  host = await as('host');
  manager = await as('location_manager');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('advanced reservation options (DR-202)', () => {
  it('a host books, changes and cancels as the simple screens do', async () => {
    const made = await send(host, 'post', '/reservations', booking('2026-09-24', { language: 'nl', note: 'Raam' }));
    expect(made.status).toBe(201);
    const { id, version } = ReservationResult.parse(made.body).reservation;
    const patch = { partySize: 3, time: '19:30', note: 'Allergie: noten', durationMinutes: 90 };
    const changed = await send(host, 'patch', `/reservations/${id}`, { version, patch });
    expect(changed.status).toBe(200);
    const now = ReservationResult.parse(changed.body).reservation;
    expect(now).toMatchObject({ partySize: 3, time: '19:30', note: 'Allergie: noten' });
    expect((await send(host, 'post', `/reservations/${id}/cancel`, { version: now.version })).status).toBe(200);
  });

  it('a host may not send an advanced field, a manager may; nothing changes for the host', async () => {
    const made = await send(
      manager,
      'post',
      '/reservations',
      booking('2026-09-25', { tags: [], occasion: 'Jubileum' }),
    );
    expect(made.status).toBe(201);
    const { id, version } = ReservationResult.parse(made.body).reservation;
    const fields: Record<string, unknown> = {
      occasion: 'Verjaardag',
      tags: [],
      offerId: null,
      invoiceDetails: { name: 'Firma' },
      requiredAttributes: [],
      preferredAttributes: [],
    };
    for (const [field, value] of Object.entries(fields)) {
      const create = await send(host, 'post', '/reservations', booking('2026-09-26', { [field]: value }));
      expect([field, create.status]).toEqual([field, 403]);
    }
    const changes = {
      ...fields,
      language: 'de',
      reservationTypeId: null,
      guestId: null,
      guest: null,
      sourceDetail: 'x',
    };
    for (const [field, value] of Object.entries(changes)) {
      const change = await send(host, 'patch', `/reservations/${id}`, { version, patch: { [field]: value } });
      expect([field, change.status]).toEqual([field, 403]);
    }
    const still = Reservation.parse((await host.send('get', r.path(`/reservations/${id}`))).body);
    expect(still).toMatchObject({ version, occasion: 'Jubileum' });
    const done = await send(manager, 'patch', `/reservations/${id}`, { version, patch: { occasion: 'Verjaardag' } });
    expect(done.status).toBe(200);
  });

  it('the advanced actions are refused to a host before anything is looked up', async () => {
    const actions: ['post' | 'delete', string][] = [
      ['post', `/reservations/${ANY}/option`],
      ['post', `/reservations/${ANY}/delete`],
      ['post', `/reservations/${ANY}/restore`],
      ['post', `/reservations/${ANY}/resend-confirmation`],
      ['post', `/reservations/${ANY}/proposal`],
      ['post', `/reservations/${ANY}/agreements`],
      ['post', `/reservations/${ANY}/agreements/${ANY}/use`],
      ['post', `/reservations/${ANY}/agreements/${ANY}/remove`],
      ['post', `/reservations/${ANY}/attachments`],
      ['delete', `/attachments/${ANY}`],
      ['post', `/assignments/${ANY}/lock`],
      ['post', `/assignments/${ANY}/unlock`],
    ];
    for (const [method, path] of actions) {
      expect([path, (await send(host, method, path)).status]).toEqual([path, 403]);
      expect([path, (await send(manager, method, path)).status]).not.toEqual([path, 403]);
    }
  });

  it('Management is closed to a host and open to a manager', async () => {
    const reads = ['/settings', '/zones', '/tables', '/capacity-settings', '/notification-templates', '/staff'];
    reads.push('/widget-design', '/widget-embed', '/table-combinations', '/optimizer/config');
    for (const path of reads) {
      expect([path, (await host.send('get', r.path(path))).status]).toEqual([path, 403]);
      expect([path, (await manager.send('get', r.path(path))).status]).toEqual([path, 200]);
    }
    const writes: ['post' | 'put', string][] = [
      ['put', '/settings'],
      ['put', '/capacity-settings'],
      ['put', '/widget-design/draft'],
      ['post', '/zones'],
      ['post', '/tables'],
      ['post', '/tags'],
      ['post', '/phases'],
      ['post', '/reservation-types'],
    ];
    for (const [method, path] of writes) {
      expect([path, (await send(host, method, path)).status]).toEqual([path, 403]);
      expect([path, (await send(manager, method, path)).status]).toEqual([path, 422]);
    }
  });
});
