import type { INestApplication } from '@nestjs/common';
import {
  ConversationList,
  ConversationThread,
  ErrorEnvelope,
  MessagingWebhookResult,
  ReservationResult,
} from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, FakeSmsTransport, startTestWorker } from '../support/test-worker';
import { messagingEnv, reply, setSms, webhook } from '../messaging/messaging-setup';

// FEAT-017, FEAT-014 item 7 — Messages (register DR-145, DR-155) against the
// real api, worker and database with the simulated SMS provider: a guest's
// text that is not an opt-out lands in their conversation at the location of
// their latest reservation (once per provider event); staff read it and
// reply; the reply goes out through the one notification sender to the
// number the guest used (AC-6: in the conversation and in the outbound queue);
// SMS switched off or an opted-out guest blocks the reply; floor staff may
// read but not reply; another location sees nothing.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let other: Restaurant;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let restoreEnv: () => void;
const sms = new FakeSmsTransport();
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
let seq = 0;
const phone = () => `+3162${String(3000000 + (seq += 1)).padStart(7, '0')}`;
const err = (body: unknown) => ErrorEnvelope.parse(body).error;

async function bookGuest(target: Restaurant, number: string, name: string, date = '2026-09-29') {
  const res = await target.admin.send(
    'post',
    target.path('/reservations'),
    {
      date,
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: target.kamer.id },
      guest: { name, phone: number },
      language: 'nl',
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

const text = async (from: string, body: string) => {
  clock.advance(1000);
  const res = await webhook(app, clock, reply(clock, from, body));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return MessagingWebhookResult.parse(res.body);
};
const conversations = async (target = r) =>
  ConversationList.parse((await target.admin.send('get', target.path('/messages'))).body);
const guestOf = async (reservationId: string) =>
  (await owner.query<{ guest_id: string }>('SELECT guest_id FROM reservation WHERE id = $1', [reservationId])).rows[0]!
    .guest_id;

beforeAll(async () => {
  restoreEnv = messagingEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'msg-a');
  other = await restaurant(app, 'msg-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  await setSms(owner, r.scope.locationId, true);
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now(), sms });
}, 180_000);

afterAll(async () => {
  await worker?.stop();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('a guest’s text', () => {
  it('lands in the conversation at the location of the latest reservation, once per event', async () => {
    const number = phone();
    const booked = await bookGuest(r, number, 'Tessa Tekst');
    const event = reply(clock, number, 'Kunnen we een kinderstoel krijgen?');
    const first = MessagingWebhookResult.parse((await webhook(app, clock, event)).body);
    expect(first.outcome).toBe('applied');
    const again = MessagingWebhookResult.parse((await webhook(app, clock, event)).body);
    expect(again.outcome).toBe('duplicate');

    const list = await conversations();
    const guestId = await guestOf(booked.id);
    const mine = list.items.find((c) => c.guestId === guestId)!;
    expect(mine).toMatchObject({ name: 'Tessa Tekst', channel: 'sms', unread: 1 });
    expect(mine.address).not.toContain(number.slice(-6));
    expect(mine.last).toMatchObject({
      direction: 'in',
      body: 'Kunnen we een kinderstoel krijgen?',
      status: 'received',
    });
    expect(list.unread).toBeGreaterThanOrEqual(1);
    // The other location sees nothing.
    expect((await conversations(other)).items).toEqual([]);
  });

  it('is ignored without a reservation in the organisation; an opt-out word stays a consent change', async () => {
    expect(await text('+31699999999', 'Hallo?')).toMatchObject({ outcome: 'ignored', reason: 'no_guest' });
    const number = phone();
    const booked = await bookGuest(r, number, 'Stef Stop');
    expect((await text(number, 'STOP')).outcome).toBe('applied');
    const guestId = await guestOf(booked.id);
    expect((await r.admin.send('get', r.path(`/messages/${guestId}`))).status).toBe(404);
  });
});

describe('reading and replying (AC-6)', () => {
  it('marks read, sends the reply to the guest’s number and shows it in the conversation and the queue', async () => {
    const number = phone();
    const booked = await bookGuest(r, number, 'Ruben Reply');
    await text(number, 'Is er parkeergelegenheid?');
    const guestId = await guestOf(booked.id);

    const read = await r.admin.send('post', r.path(`/messages/${guestId}/read`), {}, { headers: idempotency() });
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect(ConversationThread.parse(read.body).messages[0]!.readAt).not.toBeNull();

    const res = await r.admin.send(
      'post',
      r.path(`/messages/${guestId}/reply`),
      { body: 'Ja, achter het restaurant.' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const thread = ConversationThread.parse(res.body);
    expect(thread.messages.map((m) => [m.direction, m.body])).toEqual([
      ['in', 'Is er parkeergelegenheid?'],
      ['out', 'Ja, achter het restaurant.'],
    ]);
    expect(thread.messages[1]!.sentBy).not.toBeNull();

    // The outbound queue: one staff_reply notification, sent by the worker to the guest's own number.
    const sent = await eventually(async () => {
      const { rows } = await owner.query<{ status: string; template: string; channel: string }>(
        `SELECT n.status, n.template, n.channel FROM notification n
           JOIN guest_message m ON m.notification_id = n.id WHERE m.guest_id = $1`,
        [guestId],
      );
      expect(rows[0]?.status).toBe('sent');
      return rows[0]!;
    });
    expect(sent).toMatchObject({ template: 'staff_reply', channel: 'sms' });
    const out = sms.to(number).at(-1)!;
    expect(out.text.startsWith('Ja, achter het restaurant.')).toBe(true);
    const after = ConversationThread.parse((await r.admin.send('get', r.path(`/messages/${guestId}`))).body);
    expect(after.messages[1]!.status).toBe('sent');

    // Audited without the text.
    const { rows } = await owner.query<{ after: Record<string, unknown> }>(
      `SELECT after_json AS after FROM audit_event WHERE action = 'guest.message_sent' AND entity_id = $1`,
      [guestId],
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0]!.after)).not.toContain('restaurant');
    expect(booked.id).toBeTruthy();
  });

  it('is refused with SMS off or an opted-out guest, and for floor staff', async () => {
    const number = phone();
    const booked = await bookGuest(r, number, 'Bo Blok');
    await text(number, 'Hoi');
    const guestId = await guestOf(booked.id);
    const send = (client = r.admin) =>
      client.send('post', r.path(`/messages/${guestId}/reply`), { body: 'Hallo' }, { headers: idempotency() });

    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    expect((await floor.send('get', r.path(`/messages/${guestId}`))).status).toBe(200);
    expect((await send(floor)).status).toBe(403);

    await setSms(owner, r.scope.locationId, false);
    try {
      const off = await send();
      expect(off.status).toBe(409);
      expect(err(off.body).code).toBe('SMS_OFF');
    } finally {
      await setSms(owner, r.scope.locationId, true);
    }
    await text(number, 'STOP');
    const opted = await send();
    expect(opted.status).toBe(409);
    expect(err(opted.body).code).toBe('GUEST_OPTED_OUT');
    expect((await other.admin.send('get', other.path(`/messages/${guestId}`))).status).toBe(404);
  });
});

describe('the conversation pane (FEAT-024 P12; DR-161 aj)', () => {
  it('names the guest’s visits and tags and the reservation the conversation is about', async () => {
    const number = phone();
    const booked = await bookGuest(r, number, 'Pien Profiel', '2026-10-02');
    await text(number, 'Mogen we om 19:30 komen?');
    const guestId = await guestOf(booked.id);
    await owner.query(`UPDATE guest SET tags = ARRAY['VIP'] WHERE id = $1`, [guestId]);
    const thread = ConversationThread.parse((await r.admin.send('get', r.path(`/messages/${guestId}`))).body);
    expect(thread.reservation).toEqual({ id: booked.id, date: '2026-10-02' });
    expect(thread.profile).toEqual({ visits: 0, lastVisit: null, tags: ['VIP'] });
  });

  it('archive takes the conversation out of the list until the guest writes again; guest.modify only', async () => {
    const number = phone();
    const booked = await bookGuest(r, number, 'Arie Archief', '2026-10-03');
    await text(number, 'Bedankt!');
    const guestId = await guestOf(booked.id);
    const archive = (client = r.admin, target = r) =>
      client.send('post', target.path(`/messages/${guestId}/archive`), {}, { headers: idempotency() });

    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    expect((await archive(floor)).status).toBe(403);
    expect((await archive(other.admin, other)).status).toBe(404);

    const res = await archive();
    expect(res.status, JSON.stringify(res.body)).toBe(204);
    expect((await conversations()).items.some((c) => c.guestId === guestId)).toBe(false);
    // The messages stay readable; archiving again is allowed.
    expect((await r.admin.send('get', r.path(`/messages/${guestId}`))).status).toBe(200);
    expect((await archive()).status).toBe(204);

    await text(number, 'Nog één vraag');
    const back = (await conversations()).items.find((c) => c.guestId === guestId);
    expect(back?.last.body).toBe('Nog één vraag');

    const { rows } = await owner.query<{ after: Record<string, unknown> }>(
      `SELECT after_json AS after FROM audit_event WHERE action = 'guest.conversation_archived' AND entity_id = $1`,
      [guestId],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]!.after).toEqual({ archived: true });
  });
});

describe('a guest merge (DR-155)', () => {
  it('moves the conversation to the surviving guest, and the undo moves it back', async () => {
    const number = phone();
    const booked = await bookGuest(r, number, 'Mara Merge', '2026-09-30');
    await text(number, 'Wij komen met z’n vieren');
    const source = await guestOf(booked.id);
    const target = await r.admin.send(
      'post',
      `/orgs/${r.scope.organisationId}/guests`,
      { name: 'Mara Merge-Vries', email: `mara-${seq}@example.nl` },
      { headers: idempotency() },
    );
    expect(target.status, JSON.stringify(target.body)).toBe(201);
    const targetId = (target.body as { id: string }).id;
    const merged = await r.admin.send(
      'post',
      `/orgs/${r.scope.organisationId}/guests/${targetId}/merge`,
      { sourceGuestId: source, version: 1, sourceVersion: 1, reason: 'Dubbel' },
      { headers: idempotency() },
    );
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const survivor = ConversationThread.parse((await r.admin.send('get', r.path(`/messages/${targetId}`))).body);
    expect(survivor.messages.map((m) => m.body)).toEqual(['Wij komen met z’n vieren']);
    expect((await r.admin.send('get', r.path(`/messages/${source}`))).status).toBe(404);

    const { mergeId } = merged.body as { mergeId: string };
    const undo = await r.admin.send(
      'post',
      `/orgs/${r.scope.organisationId}/guest-merges/${mergeId}/undo`,
      { reason: 'Toch twee mensen' },
      { headers: idempotency() },
    );
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect((await r.admin.send('get', r.path(`/messages/${source}`))).status).toBe(200);
    expect((await r.admin.send('get', r.path(`/messages/${targetId}`))).status).toBe(404);
  });
});
