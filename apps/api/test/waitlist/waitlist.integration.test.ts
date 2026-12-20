import type { INestApplication } from '@nestjs/common';
import { Reservation, ReservationResult, WaitlistEntry, WaitlistList, WaitlistResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B17 — the waitlist (RES-009; register DR-68), translated from the
// prototype's acc §19–21: put a guest on the list, offer a table (the server
// chooses the smallest free one now), the answer (accepted seats the guest
// at once; a table taken meanwhile is re-validated — another table or the
// offer lapses), convert to a reservation, remove. Every booking goes through
// the reservation write path; the entry changes in the same transaction.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day; Kamer K1,
// K2 (4 seats); Serre S1, S2 (2) and S1+S2 (4); Europe/Amsterdam. The clock
// starts on Thursday 24 September 2026 at 19:32 local time (17:32Z); each
// scenario moves on a day so tables are free again.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
let today = '2026-09-24';

function nextDay(): string {
  clock.advance(24 * 60 * 60_000);
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  today = next.toISOString().slice(0, 10);
  return today;
}

const send = (method: 'get' | 'post' | 'patch', path: string, payload?: object, who = r.admin) =>
  method === 'get'
    ? who.send('get', r.path(path))
    : who.send(method, r.path(path), payload ?? {}, { headers: idempotency() });

async function add(payload: Record<string, unknown> = {}): Promise<WaitlistEntry> {
  const res = await send('post', '/waitlist', {
    name: 'Wachtende Gast',
    phone: '06 12345678',
    partySize: 2,
    ...payload,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return WaitlistEntry.parse(res.body);
}

async function bookTable(seatId: string, time = '19:30', partySize = 2): Promise<Reservation> {
  const res = await send('post', '/reservations', {
    date: today,
    time,
    partySize,
    channel: 'counter',
    seat: { type: 'table', id: seatId },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

async function settings(fields: {
  quoted?: number | null;
  answer?: number;
  enabled?: boolean;
  maxParties?: number | null;
}): Promise<void> {
  await owner.query(
    `INSERT INTO location_reservation_settings (organisation_id, location_id, waitlist_enabled, waitlist_quoted_minutes,
       waitlist_answer_minutes, waitlist_max_parties)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (location_id) DO UPDATE SET waitlist_enabled = EXCLUDED.waitlist_enabled,
       waitlist_quoted_minutes = EXCLUDED.waitlist_quoted_minutes,
       waitlist_answer_minutes = EXCLUDED.waitlist_answer_minutes,
       waitlist_max_parties = EXCLUDED.waitlist_max_parties`,
    [
      r.scope.organisationId,
      r.scope.locationId,
      fields.enabled ?? true,
      fields.quoted ?? null,
      fields.answer ?? 15,
      fields.maxParties ?? null,
    ],
  );
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'waitlist-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('putting a guest on the list (acc §19)', () => {
  it('defaults: today, wanted time now plus half an hour, no quoted wait, phone in E.164; audit without name or phone', async () => {
    const entry = await add();
    expect(entry).toMatchObject({
      businessDate: today,
      name: 'Wachtende Gast',
      phone: '+31612345678',
      partySize: 2,
      wantedTime: '20:02',
      quotedMinutes: null,
      priority: 'normal',
      status: 'waiting',
      offer: null,
      version: 1,
    });
    const { rows } = await owner.query<{ after_json: unknown }>(
      `SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'waitlist.create'`,
      [entry.id],
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0]!.after_json)).not.toMatch(/Wachtende|612345678/);
  });

  it('a quoted wait from the settings sets the wanted time; a waitlist that is off refuses', async () => {
    await settings({ quoted: 15 });
    try {
      expect(await add()).toMatchObject({ quotedMinutes: 15, wantedTime: '19:47' });
      await settings({ enabled: false });
      const off = await send('post', '/waitlist', { name: 'X', partySize: 2 });
      expect(off.status).toBe(422);
      expect(errorOf(off).details).toEqual([{ field: 'waitlist', code: 'off' }]);
    } finally {
      await settings({});
    }
  });

  it('an invalid phone is refused; changes need the current version', async () => {
    const bad = await send('post', '/waitlist', { name: 'X', phone: '0000000000', partySize: 2 });
    expect(bad.status).toBe(422);
    expect(errorOf(bad).details).toEqual([{ field: 'phone', code: 'invalid_phone' }]);
    const entry = await add({ phone: undefined });
    const changed = await send('patch', `/waitlist/${entry.id}`, {
      version: 1,
      patch: { phone: '0612345679', priority: 'high', partySize: 3 },
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(WaitlistEntry.parse(changed.body)).toMatchObject({ phone: '+31612345679', priority: 'high', version: 2 });
    const stale = await send('patch', `/waitlist/${entry.id}`, { version: 1, patch: { partySize: 4 } });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
  });

  it('the list shows open entries of the date: priority first, then who waits longest', async () => {
    const day = nextDay();
    const first = await add({ name: 'Eerste' });
    const second = await add({ name: 'Tweede' });
    const vip = await add({ name: 'Voorrang', priority: 'high' });
    const gone = await add({ name: 'Weg' });
    await send('post', `/waitlist/${gone.id}/remove`);
    const list = WaitlistList.parse((await send('get', `/waitlist?businessDate=${day}`)).body);
    expect(list.items.map((entry) => entry.id)).toEqual([vip.id, first.id, second.id]);
  });

  it('ZC item 7: a maximum of open entries per date refuses the next one (409 WAITLIST_FULL); a removal frees a place', async () => {
    const day = nextDay();
    await settings({ maxParties: 2 });
    try {
      await add({ name: 'Eerste' });
      const second = await add({ name: 'Tweede' });
      const full = await send('post', '/waitlist', { name: 'Derde', partySize: 2 });
      expect(full.status, JSON.stringify(full.body)).toBe(409);
      expect(errorOf(full).code).toBe('WAITLIST_FULL');
      // Another date keeps its own count (a date the clock never reaches in this file).
      expect(await add({ name: 'Later', businessDate: '2026-12-31' })).toMatchObject({ businessDate: '2026-12-31' });
      // Removed (like seated and booked) entries no longer count.
      await send('post', `/waitlist/${second.id}/remove`);
      expect(await add({ name: 'Derde' })).toMatchObject({ businessDate: day, status: 'waiting' });
      const list = WaitlistList.parse((await send('get', `/waitlist?businessDate=${day}`)).body);
      expect(list.items).toHaveLength(2);
    } finally {
      await settings({});
    }
  });
});

describe('the waitlist maximum (ZC item 7)', () => {
  it('an offered entry still counts; editing an entry at the limit is allowed; lowering the limit removes nobody', async () => {
    const day = nextDay();
    await settings({ maxParties: 2 });
    try {
      const first = await add({ name: 'Eerste' });
      const offered = await send('post', `/waitlist/${first.id}/offer`, { version: 1 });
      expect(offered.status, JSON.stringify(offered.body)).toBe(200);
      expect(WaitlistEntry.parse(offered.body).status).toBe('offered');
      const second = await add({ name: 'Tweede' });
      const full = await send('post', '/waitlist', { name: 'Derde', partySize: 2 });
      expect(full.status, JSON.stringify(full.body)).toBe(409);
      expect(errorOf(full).code).toBe('WAITLIST_FULL');
      // Editing never counts.
      const edited = await send('patch', `/waitlist/${second.id}`, { version: 1, patch: { partySize: 4 } });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      // A lower limit removes nobody; it only refuses the next add.
      await settings({ maxParties: 1 });
      const list = WaitlistList.parse((await send('get', `/waitlist?businessDate=${day}`)).body);
      expect(list.items.map((entry) => entry.id).sort()).toEqual([first.id, second.id].sort());
      const still = await send('post', '/waitlist', { name: 'Derde', partySize: 2 });
      expect(errorOf(still).code).toBe('WAITLIST_FULL');
      // No limit: the add goes through.
      await settings({ maxParties: null });
      expect(await add({ name: 'Derde' })).toMatchObject({ businessDate: day, status: 'waiting' });
    } finally {
      await settings({});
    }
  });
});

describe('offering a table (acc §20)', () => {
  it('needs a phone; the server offers the smallest free table now, with the answer deadline', async () => {
    nextDay();
    const silent = await add({ phone: undefined });
    const noPhone = await send('post', `/waitlist/${silent.id}/offer`);
    expect(noPhone.status).toBe(422);
    expect(errorOf(noPhone).details).toEqual([{ field: 'phone', code: 'required' }]);
    const entry = await add();
    const res = await send('post', `/waitlist/${entry.id}/offer`, { version: 1 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const offered = WaitlistEntry.parse(res.body);
    expect(offered).toMatchObject({ status: 'offered', version: 2 });
    expect(offered.offer).toMatchObject({ seatId: r.s1.id, expired: false });
    expect(new Date(offered.offer!.expiresAt).getTime() - clock.now().getTime()).toBe(15 * 60_000);
    // An offer books nothing: S1 is still free.
    await bookTable(r.s1.id);
  });

  it('the answer time follows the setting: 5 minutes instead of 15 (block B26; SET-001)', async () => {
    nextDay();
    await settings({ answer: 5 });
    try {
      const entry = await add();
      const offered = WaitlistEntry.parse((await send('post', `/waitlist/${entry.id}/offer`, { version: 1 })).body);
      expect(new Date(offered.offer!.expiresAt).getTime() - clock.now().getTime()).toBe(5 * 60_000);
    } finally {
      await settings({ answer: 15 });
    }
  });

  it('staff may name the table; a zone is not an offer; the deadline passing shows as expired', async () => {
    nextDay();
    const entry = await add();
    const zone = await send('post', `/waitlist/${entry.id}/offer`, { seat: { type: 'zone', id: r.kamer.id } });
    expect(zone.status).toBe(422);
    const named = WaitlistEntry.parse(
      (await send('post', `/waitlist/${entry.id}/offer`, { seat: { type: 'table', id: r.k1.id } })).body,
    );
    expect(named.offer!.seatId).toBe(r.k1.id);
    clock.advance(16 * 60_000);
    try {
      const listed = WaitlistList.parse((await send('get', `/waitlist?businessDate=${today}`)).body);
      expect(listed.items.find((item) => item.id === entry.id)!.offer!.expired).toBe(true);
      const expired = WaitlistResult.parse(
        (await send('post', `/waitlist/${entry.id}/answer`, { answer: 'expired' })).body,
      );
      expect(expired).toMatchObject({
        outcome: 'expired',
        reservation: null,
        entry: { status: 'waiting', offer: null },
      });
    } finally {
      clock.advance(-16 * 60_000);
    }
  });

  it('nothing free now: the offer is refused and the guest stays on the list', async () => {
    nextDay();
    for (const table of [r.k1, r.k2, r.s1, r.s2]) await bookTable(table.id);
    const entry = await add();
    const res = await send('post', `/waitlist/${entry.id}/offer`);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('CAPACITY_CHANGED');
    const listed = WaitlistList.parse((await send('get', `/waitlist?businessDate=${today}`)).body);
    expect(listed.items.find((item) => item.id === entry.id)).toMatchObject({ status: 'waiting', version: 1 });
  });
});

describe('the answer (acc §21)', () => {
  it('accepted: a confirmed reservation now on the offered table, the guest seated; the entry closes', async () => {
    nextDay();
    const entry = await add();
    await send('post', `/waitlist/${entry.id}/offer`);
    const res = await send('post', `/waitlist/${entry.id}/answer`, { answer: 'accepted' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const result = WaitlistResult.parse(res.body);
    expect(result.outcome).toBe('seated');
    expect(result.reservation).toMatchObject({
      date: today,
      time: '19:30',
      partySize: 2,
      seatId: r.s1.id,
      bookingStatus: 'confirmed',
      visitStatus: 'seated',
      channel: 'counter',
      source: 'walkin',
      sourceDetail: 'waitlist',
      guest: { name: 'Wachtende Gast', phone: '+31612345678' },
    });
    expect(result.reservation!.arrivedAt).toBe(clock.now().toISOString());
    expect(result.entry).toMatchObject({ status: 'seated', reservationId: result.reservation!.id, offer: null });
    expect(result.entry.closedAt).not.toBeNull();
    const again = await send('post', `/waitlist/${entry.id}/answer`, { answer: 'accepted' });
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('INVALID_TRANSITION');
  });

  it('the offered table was taken meanwhile: seated at another table (moved)', async () => {
    nextDay();
    const entry = await add();
    await send('post', `/waitlist/${entry.id}/offer`);
    await bookTable(r.s1.id);
    const result = WaitlistResult.parse(
      (await send('post', `/waitlist/${entry.id}/answer`, { answer: 'accepted' })).body,
    );
    expect(result.outcome).toBe('moved');
    expect(result.reservation).toMatchObject({ seatId: r.s2.id, visitStatus: 'seated' });
  });

  it('everything was taken meanwhile: the offer lapses, nothing is booked, the guest stays on the list', async () => {
    nextDay();
    const entry = await add();
    await send('post', `/waitlist/${entry.id}/offer`);
    for (const table of [r.k1, r.k2, r.s1, r.s2]) await bookTable(table.id);
    const before = await owner.query<{ n: string }>(
      'SELECT count(*) AS n FROM reservation WHERE location_id = $1 AND business_date = $2',
      [r.scope.locationId, today],
    );
    const guestsBefore = await owner.query('SELECT id FROM guest WHERE organisation_id = $1', [r.scope.organisationId]);
    const result = WaitlistResult.parse(
      (await send('post', `/waitlist/${entry.id}/answer`, { answer: 'accepted' })).body,
    );
    expect(result).toMatchObject({ outcome: 'lapsed', reservation: null, entry: { status: 'waiting', offer: null } });
    const after = await owner.query<{ n: string }>(
      'SELECT count(*) AS n FROM reservation WHERE location_id = $1 AND business_date = $2',
      [r.scope.locationId, today],
    );
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
    // No guest profile was created or touched for the failed booking either.
    const guestsAfter = await owner.query('SELECT id FROM guest WHERE organisation_id = $1', [r.scope.organisationId]);
    expect(guestsAfter.rows).toEqual(guestsBefore.rows);
  });

  it('declined: the offer is withdrawn; an answer without an offer is refused', async () => {
    nextDay();
    const entry = await add();
    const none = await send('post', `/waitlist/${entry.id}/answer`, { answer: 'declined' });
    expect(none.status).toBe(409);
    expect(errorOf(none).details).toEqual([{ field: 'status', code: 'no-offer' }]);
    await send('post', `/waitlist/${entry.id}/offer`);
    const declined = WaitlistResult.parse(
      (await send('post', `/waitlist/${entry.id}/answer`, { answer: 'declined' })).body,
    );
    expect(declined).toMatchObject({ outcome: 'declined', entry: { status: 'waiting', offer: null } });
  });
});

describe('convert and remove', () => {
  it('convert books a reservation at the wanted time with a table the server chooses (acc §19)', async () => {
    nextDay();
    const entry = await add({ wantedTime: '21:00', partySize: 3 });
    const res = await send('post', `/waitlist/${entry.id}/convert`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const result = WaitlistResult.parse(res.body);
    expect(result.outcome).toBe('booked');
    expect(result.reservation).toMatchObject({
      date: today,
      time: '21:00',
      partySize: 3,
      seatId: r.k1.id,
      visitStatus: 'expected',
      source: 'manual',
      sourceDetail: 'waitlist',
    });
    expect(result.entry).toMatchObject({ status: 'booked', reservationId: result.reservation!.id });
  });

  it('a refused conversion changes nothing: the entry stays open', async () => {
    nextDay();
    const entry = await add({ wantedTime: '15:00' });
    const res = await send('post', `/waitlist/${entry.id}/convert`);
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toContainEqual(expect.objectContaining({ code: 'outside-service' }));
    const listed = WaitlistList.parse((await send('get', `/waitlist?businessDate=${today}`)).body);
    expect(listed.items.find((item) => item.id === entry.id)).toMatchObject({ status: 'waiting', version: 1 });
  });

  it('removing twice is one removal; a removed entry cannot be offered; nothing is deleted', async () => {
    const entry = await add();
    const first = await send('post', `/waitlist/${entry.id}/remove`);
    expect(WaitlistEntry.parse(first.body)).toMatchObject({ status: 'removed', version: 2 });
    const second = await send('post', `/waitlist/${entry.id}/remove`);
    expect(second.status).toBe(200);
    expect(second.body.version).toBe(2);
    const offer = await send('post', `/waitlist/${entry.id}/offer`);
    expect(offer.status).toBe(409);
    expect((await owner.query('SELECT 1 FROM waitlist_entry WHERE id = $1', [entry.id])).rows).toHaveLength(1);
  });
});

describe('permissions and scope', () => {
  it('floor staff and read-only users may read the list, not change it; another tenant gets 404', async () => {
    const entry = await add();
    for (const role of ['floor_staff', 'read_only'] as const) {
      const user = await createStaff(app);
      await grant(app, user.id, r.scope, role);
      const who = await signIn(app, user.email);
      expect((await send('get', `/waitlist?businessDate=${today}`, undefined, who)).status, role).toBe(200);
      expect((await send('post', '/waitlist', { name: 'X', partySize: 2 }, who)).status, role).toBe(403);
      expect((await send('post', `/waitlist/${entry.id}/offer`, {}, who)).status, role).toBe(403);
      expect((await send('post', `/waitlist/${entry.id}/remove`, {}, who)).status, role).toBe(403);
    }
    const other = await restaurant(app, 'waitlist-b');
    for (const action of ['offer', 'answer', 'convert', 'remove']) {
      const res = await other.admin.send(
        'post',
        other.path(`/waitlist/${entry.id}/${action}`),
        action === 'answer' ? { answer: 'declined' } : {},
        {
          headers: idempotency(),
        },
      );
      expect(res.status, action).toBe(404);
    }
    const foreignList = await other.admin.send('get', other.path(`/waitlist?businessDate=${today}`));
    expect(foreignList.body.items).toEqual([]);
  });
});
