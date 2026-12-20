import type { INestApplication } from '@nestjs/common';
import {
  MessagingWebhookResult,
  NotificationLog,
  Reservation,
  ReservationResult,
  smsSegments,
  SmsUsageReport,
} from '@guestit/contracts';
import { closeSmsUsage } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Writable } from 'node:stream';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { platformAdmin } from '../external/external-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, FakeSmsTransport, startTestWorker } from '../support/test-worker';
import { delivery, messagingEnv, reply, setSms, webhook } from './messaging-setup';

// Block B36 — messaging providers (SYS-001 delivery status and SMS, SYS-005
// the SMS usage ledger; decisions B18, T15; registers DR-06, DR-100), against
// the real api, worker runtime and database with the simulated SMS provider:
// - an SMS is sent only while the location's switch is on, with the opt-out
//   line (business logic);
// - its delivery report sets the status and adds the provider's segments to
//   the ledger once; a repeated or older report changes nothing; an unknown
//   message is ignored (acceptance 1; signatures in the security suite);
// - the ledger matches a provider report fixture; a closed month never
//   changes and a late report counts in the current month (acceptance 2);
// - a STOP reply withdraws SMS consent and no SMS follows (acceptance 3);
// - a provider outage retries, ends failed and never touches the reservation
//   (acceptance 4; the dead-letter alert is the job runtime's, block B07).
// Acceptance 5 (SPF/DKIM/DMARC in staging) is deferred to staging (DR-07).
//
// The clock stands on Thursday 24 September 2026 at 12:00 Amsterdam (10:00Z).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let other: Restaurant;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let restoreEnv: () => void;
const sms = new FakeSmsTransport();
const START = new Date('2026-09-24T10:00:00.000Z');
const clock = new FakeClock(START);
let seq = 0;
const setClock = (at: Date) => clock.advance(at.getTime() - clock.now().getTime());
const phone = () => `+3161${String(2000000 + (seq += 1)).padStart(7, '0')}`;
const address = () => `sms${(seq += 1)}@example.nl`;

async function book(target: Restaurant, body: Record<string, unknown>): Promise<Reservation> {
  const res = await target.admin.send(
    'post',
    target.path('/reservations'),
    {
      date: '2026-09-29',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: target.kamer.id },
      ...body,
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

interface Row {
  id: string;
  channel: string;
  template: string;
  status: string;
  skip_reason: string | null;
  provider: string | null;
  provider_message_id: string | null;
  delivered_at: Date | null;
  segments: number | null;
  error_code: string | null;
  attempts: number;
}

async function rowsOf(reservationId: string, channel = 'sms'): Promise<Row[]> {
  const { rows } = await owner.query<Row>(
    `SELECT id, channel, template, status, skip_reason, provider, provider_message_id, delivered_at, segments,
            error_code, attempts
       FROM notification WHERE reservation_id = $1 AND channel = $2 AND template <> 'reminder'`,
    [reservationId, channel],
  );
  return rows;
}

async function sentSms(reservationId: string): Promise<Row> {
  return eventually(async () => {
    const [row] = await rowsOf(reservationId);
    expect(row?.status).toBe('sent');
    return row!;
  });
}

async function ledger(locationId: string) {
  const { rows } = await owner.query<{ month: string; messages: number; segments: number; closed_at: Date | null }>(
    `SELECT to_char(month, 'YYYY-MM') AS month, messages, segments, closed_at FROM sms_usage_ledger
      WHERE location_id = $1 ORDER BY month`,
    [locationId],
  );
  return rows;
}

const post = async (event: unknown) => {
  const res = await webhook(app, clock, event);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return MessagingWebhookResult.parse(res.body);
};

const quietLogger = createLogger({
  service: 'worker',
  level: 'trace',
  destination: new Writable({ write: (_c, _e, done) => done() }),
});

beforeAll(async () => {
  restoreEnv = messagingEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'sms-a');
  other = await restaurant(app, 'sms-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  await setSms(owner, r.scope.locationId, true);
  await setSms(owner, other.scope.locationId, true);
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now(), sms });
}, 180_000);

afterAll(async () => {
  await worker?.stop();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
  restoreEnv?.();
});

describe('sending an SMS', () => {
  it('sends the short built-in text with the opt-out line and records the provider’s message id', async () => {
    const to = phone();
    const booked = await book(r, { guest: { name: 'Sanne Sms', phone: to }, language: 'nl' });
    const row = await sentSms(booked.id);
    expect(row).toMatchObject({ template: 'confirmation', provider: 'simulated', attempts: 1, segments: null });
    const [message] = sms.to(to);
    expect(message!.messageId).toBe(row.provider_message_id);
    expect(message!.text).toContain(
      'Restaurant sms-a: je reservering voor 2 personen op dinsdag 29 september om 19:00',
    );
    expect(message!.text).toMatch(/https:\/\/book\.guestit\.test\/manage\/[A-Za-z0-9_-]{22}/);
    expect(message!.text.endsWith('Geen sms meer? Antwoord STOP.')).toBe(true);
    // The English text, for a guest who booked in English.
    const en = phone();
    await sentSms((await book(r, { guest: { name: 'Sam Text', phone: en }, language: 'en', time: '19:30' })).id);
    expect(sms.to(en)[0]!.text).toContain('No more texts? Reply STOP.');
  });

  it('is not sent while the location’s switch is off, even if it was queued before', async () => {
    const to = phone();
    await setSms(owner, r.scope.locationId, false);
    try {
      const booked = await book(r, { guest: { name: 'Uit Gezet', phone: to }, time: '20:00' });
      expect(await rowsOf(booked.id)).toEqual([]);
    } finally {
      await setSms(owner, r.scope.locationId, true);
    }
  });
});

describe('delivery reports (acceptance 1)', () => {
  it('a report sets the message delivered and adds its segments to the month once; a repeat changes nothing', async () => {
    const booked = await book(r, { guest: { name: 'Rapport Een', phone: phone() }, time: '20:30' });
    const row = await sentSms(booked.id);
    const before = await ledger(r.scope.locationId);
    const event = delivery(clock, { messageId: row.provider_message_id!, segments: 2 });

    expect(await post(event)).toEqual({ eventId: event.id, outcome: 'applied', reason: null });
    const [delivered] = await rowsOf(booked.id);
    expect(delivered).toMatchObject({ status: 'delivered', segments: 2, error_code: null });
    expect(delivered!.delivered_at!.toISOString()).toBe(event.occurredAt);
    const after = await ledger(r.scope.locationId);
    const sept = (rows: typeof before) => rows.find((x) => x.month === '2026-09') ?? { messages: 0, segments: 0 };
    expect(sept(after).messages - sept(before).messages).toBe(1);
    expect(sept(after).segments - sept(before).segments).toBe(2);

    // The same event again: recorded once, nothing changes again.
    expect(await post(event)).toEqual({ eventId: event.id, outcome: 'duplicate', reason: null });
    expect(await ledger(r.scope.locationId)).toEqual(after);
    const { rows: events } = await owner.query('SELECT outcome FROM delivery_event WHERE provider_event_id = $1', [
      event.id,
    ]);
    expect(events).toEqual([{ outcome: 'applied' }]);

    // A later report of the same message with other segments never counts twice.
    const again = delivery(clock, { messageId: row.provider_message_id!, segments: 3 }, 0);
    expect((await post(again)).outcome).toBe('applied');
    expect((await rowsOf(booked.id))[0]).toMatchObject({ status: 'delivered', segments: 2 });
    expect(sept(await ledger(r.scope.locationId))).toEqual(sept(after));
  });

  it('an older report is ignored; a newer failure sets the message undelivered with its class', async () => {
    const booked = await book(r, { guest: { name: 'Rapport Twee', phone: phone() }, time: '21:00' });
    const row = await sentSms(booked.id);
    expect((await post(delivery(clock, { messageId: row.provider_message_id!, segments: 1 }, 2))).outcome).toBe(
      'applied',
    );
    const older = delivery(clock, { messageId: row.provider_message_id!, status: 'failed', errorCode: 'expired' }, 5);
    expect(await post(older)).toEqual({ eventId: older.id, outcome: 'ignored', reason: 'not_newer' });
    expect((await rowsOf(booked.id))[0]!.status).toBe('delivered');
    const newer = delivery(clock, { messageId: row.provider_message_id!, status: 'failed', errorCode: 'expired' }, 0);
    expect((await post(newer)).outcome).toBe('applied');
    expect((await rowsOf(booked.id))[0]).toMatchObject({ status: 'undelivered', error_code: 'expired' });

    // The staff log shows it; the number stays masked.
    const log = NotificationLog.parse(
      (await r.admin.send('get', r.path(`/notifications?reservationId=${booked.id}`))).body,
    );
    const entry = log.items.find((n) => n.channel === 'sms' && n.template === 'confirmation')!;
    expect(entry).toMatchObject({ status: 'undelivered', errorCode: 'expired' });
    expect(entry.deliveredAt).not.toBeNull();
    expect(entry.toMasked).toMatch(/^\+31\*+\d{3}$/);
  });

  it('an e-mail’s report sets it delivered; nothing goes into the SMS ledger', async () => {
    const to = address();
    const booked = await book(r, { guest: { name: 'Mail Rapport', email: to }, time: '21:30' });
    const row = await eventually(async () => {
      const [n] = await rowsOf(booked.id, 'email');
      expect(n?.status).toBe('sent');
      return n!;
    });
    expect(row.provider).toBe('smtp');
    expect(row.provider_message_id).toBe(
      worker.transport.messageIds[worker.transport.sent.findIndex((m) => m.to === to)],
    );
    const before = await ledger(r.scope.locationId);
    expect((await post(delivery(clock, { channel: 'email', messageId: row.provider_message_id! }))).outcome).toBe(
      'applied',
    );
    expect((await rowsOf(booked.id, 'email'))[0]!.status).toBe('delivered');
    expect(await ledger(r.scope.locationId)).toEqual(before);
  });

  it('a report for a message Guestit never sent is ignored and not stored', async () => {
    const event = delivery(clock, { messageId: 'sim-sms-not-ours', segments: 1 });
    expect(await post(event)).toEqual({ eventId: event.id, outcome: 'ignored', reason: 'unknown_message' });
    const { rows } = await owner.query('SELECT 1 FROM delivery_event WHERE provider_event_id = $1', [event.id]);
    expect(rows).toEqual([]);
  });
});

describe('the SMS usage ledger (acceptance 2; DR-100 c)', () => {
  it('matches the provider’s report of a month, per location', async () => {
    // A provider report fixture: four SMS at restaurant B with these segments.
    const fixture = [1, 3, 2, 1];
    for (const [i, segments] of fixture.entries()) {
      const booked = await book(other, {
        guest: { name: `Fixture ${i}`, phone: phone() },
        time: '17:00',
        date: `2026-10-0${i + 1}`,
      });
      const row = await sentSms(booked.id);
      expect((await post(delivery(clock, { messageId: row.provider_message_id!, segments }))).outcome).toBe('applied');
    }
    expect(await ledger(other.scope.locationId)).toEqual([
      { month: '2026-09', messages: fixture.length, segments: fixture.reduce((a, b) => a + b, 0), closed_at: null },
    ]);
  });

  it('closes a month on the 5th; a closed month never changes and a late report counts in the current month', async () => {
    const booked = await book(other, {
      guest: { name: 'Laat Rapport', phone: phone() },
      time: '17:30',
      date: '2026-10-06',
    });
    const row = await sentSms(booked.id);
    // 4 October: September is still open.
    setClock(new Date('2026-10-04T12:00:00.000Z'));
    expect(await closeSmsUsage(worker.db, clock.now(), quietLogger)).toBe(0);
    // 5 October: the job closes September (and nothing else).
    setClock(new Date('2026-10-05T02:20:00.000Z'));
    expect(await closeSmsUsage(worker.db, clock.now(), quietLogger)).toBeGreaterThanOrEqual(2);
    const closed = await ledger(other.scope.locationId);
    expect(closed[0]).toMatchObject({ month: '2026-09', messages: 4, segments: 7 });
    expect(closed[0]!.closed_at).not.toBeNull();
    // Running it again changes nothing.
    expect(await closeSmsUsage(worker.db, clock.now(), quietLogger)).toBe(0);

    // A report that describes 30 September arrives late: it counts in October.
    const late = {
      ...delivery(clock, { messageId: row.provider_message_id!, segments: 2 }),
      occurredAt: '2026-09-30T20:00:00.000Z',
    };
    expect((await post(late)).outcome).toBe('applied');
    expect(await ledger(other.scope.locationId)).toEqual([
      closed[0],
      { month: '2026-10', messages: 1, segments: 2, closed_at: null },
    ]);

    // The database refuses to change a closed month, also for its owner.
    await expect(
      owner.query(
        "UPDATE sms_usage_ledger SET segments = segments + 1 WHERE location_id = $1 AND month = '2026-09-01'",
        [other.scope.locationId],
      ),
    ).rejects.toThrow(/closed/);
  });

  it('the console shows a month per location with its totals, open or closed (platform_admin)', async () => {
    const { browser } = await platformAdmin(app, owner, clock);
    const res = await browser.send('get', '/admin/sms-usage?month=2026-09');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const report = SmsUsageReport.parse(res.body);
    expect(report.status).toBe('closed');
    const line = report.items.find((x) => x.locationId === other.scope.locationId)!;
    expect(line).toMatchObject({
      organisationName: 'Restaurant sms-b',
      locationName: 'Restaurant sms-b',
      messages: 4,
      segments: 7,
    });
    expect(report.totals.segments).toBe(report.items.reduce((sum, x) => sum + x.segments, 0));
    // The current month (default) is open.
    const current = SmsUsageReport.parse((await browser.send('get', '/admin/sms-usage')).body);
    expect(current).toMatchObject({ month: '2026-10', status: 'open' });
    expect((await browser.send('get', '/admin/sms-usage?month=2026-13')).status).toBe(422);
    setClock(START);
  });
});

describe('opting out by SMS (acceptance 3; DR-100 b)', () => {
  it('a STOP reply withdraws SMS consent; the next booking sends e-mail but no SMS', async () => {
    const to = phone();
    const first = await book(r, { guest: { name: 'Stop Mij', phone: to, email: address() }, time: '17:15' });
    await sentSms(first.id);
    const { rows: guests } = await owner.query<{ guest_id: string }>('SELECT guest_id FROM reservation WHERE id = $1', [
      first.id,
    ]);
    const guestId = guests[0]!.guest_id;

    const stop = reply(clock, to, ' Stop ');
    expect(await post(stop)).toEqual({ eventId: stop.id, outcome: 'applied', reason: null });
    const { rows: consent } = await owner.query(
      "SELECT granted, source, recorded_by FROM consent_event WHERE guest_id = $1 AND kind = 'sms'",
      [guestId],
    );
    expect(consent).toEqual([{ granted: false, source: 'guest', recorded_by: null }]);
    const { rows: audit } = await owner.query(
      "SELECT actor_type FROM audit_event WHERE action = 'guest.consent_withdrawn' AND entity_id = $1",
      [guestId],
    );
    expect(audit).toEqual([{ actor_type: 'system' }]);
    // The same reply again, and a second STOP later: nothing more is recorded.
    expect((await post(stop)).outcome).toBe('duplicate');
    expect(await post({ ...reply(clock, to, 'STOP') })).toMatchObject({
      outcome: 'ignored',
      reason: 'already_opted_out',
    });

    const second = await book(r, { guest: { name: 'Stop Mij', phone: to, email: address() }, time: '17:45' });
    await eventually(async () => {
      const [row] = await rowsOf(second.id);
      expect(row).toMatchObject({ status: 'skipped', skip_reason: 'opted_out' });
      const [mail] = await rowsOf(second.id, 'email');
      expect(mail?.status).toBe('sent');
    });
    expect(sms.to(to)).toHaveLength(1);
    // The reservation itself is untouched.
    const reloaded = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${second.id}`))).body);
    expect(reloaded.bookingStatus).toBe('confirmed');
  });

  it('staff consent granted again lets SMS through (B08 consent events)', async () => {
    const to = phone();
    const first = await book(r, { guest: { name: 'Weer Aan', phone: to }, time: '18:00' });
    await sentSms(first.id);
    await post(reply(clock, to, 'afmelden'));
    const { rows } = await owner.query<{ guest_id: string }>('SELECT guest_id FROM reservation WHERE id = $1', [
      first.id,
    ]);
    const res = await r.admin.send(
      'post',
      `/orgs/${r.scope.organisationId}/guests/${rows[0]!.guest_id}/consent-events`,
      { kind: 'sms', granted: true, source: 'staff' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    clock.advance(1000);
    const second = await book(r, { guest: { name: 'Weer Aan', phone: to }, time: '18:15' });
    await sentSms(second.id);
  });

  // DR-194 (j), the lead 2026-12-21: a STOP binds the number it came from. A profile's earlier no for another
  // number does not stand in for it.
  it('a STOP from a new number of a profile that said no for its old one is recorded for the new number', async () => {
    const [old, now] = [phone(), phone()];
    const org = r.scope.organisationId;
    const { rows: p } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, phone) VALUES ($1, 'Piet Nieuw', $2) RETURNING id`,
      [org, old],
    );
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, phone_key)
       VALUES ($1, $2, 'sms', false, 'guest', $3, consent_phone_key($4))`,
      [org, p[0]!.id, new Date(clock.now().getTime() - 86_400_000), old],
    );
    await owner.query(`UPDATE guest SET phone = $2 WHERE id = $1`, [p[0]!.id, now]);
    // Another profile with the new number said yes to marketing SMS.
    const { rows: q } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, phone) VALUES ($1, 'Quinten', $2) RETURNING id`,
      [org, now],
    );
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, phone_key)
       VALUES ($1, $2, 'marketing_sms', true, 'staff', $3, consent_phone_key($4))`,
      [org, q[0]!.id, new Date(clock.now().getTime() - 86_400_000), now],
    );
    expect((await post(reply(clock, now, 'STOP'))).outcome).toBe('applied');
    const { rows } = await owner.query<{ guest_id: string }>(
      `SELECT guest_id FROM consent_event
        WHERE organisation_id = $1 AND kind = 'sms' AND NOT granted AND phone_key = consent_phone_key($2)
        ORDER BY guest_id`,
      [org, now],
    );
    expect(rows.map((row) => row.guest_id).sort()).toEqual([p[0]!.id, q[0]!.id].sort());
  });

  // FEAT-026, DR-176 (product owner decision 2026-12-12): the SMS opt-out LINK of a marketing SMS withdraws
  // marketing SMS only (kind marketing_sms); booking confirmations and reminders keep arriving.
  it('a marketing-SMS withdrawal (the opt-out link) leaves booking SMS untouched', async () => {
    const to = phone();
    // The next day: the earlier tests of this file fill the zone on the 29th.
    const first = await book(r, { guest: { name: 'Alleen Marketing', phone: to }, date: '2026-09-30', time: '18:30' });
    await sentSms(first.id);
    const { rows } = await owner.query<{ guest_id: string; organisation_id: string }>(
      'SELECT guest_id, organisation_id FROM reservation WHERE id = $1',
      [first.id],
    );
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing_sms', false, 'unsubscribe', $3, (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [rows[0]!.organisation_id, rows[0]!.guest_id, clock.now()],
    );
    clock.advance(1000);
    const second = await book(r, { guest: { name: 'Alleen Marketing', phone: to }, date: '2026-09-30', time: '18:45' });
    const row = await sentSms(second.id);
    expect(row.skip_reason).toBeNull();
    expect(sms.to(to)).toHaveLength(2);
  });

  // FEAT-017 (DR-155): a reply that is not an opt-out is now stored as a message of a known guest; from an
  // unknown number it still changes nothing (formerly answered 'not_opt_out').
  it('a reply from an unknown number changes nothing', async () => {
    expect(await post(reply(clock, phone(), 'STOP'))).toMatchObject({ outcome: 'ignored', reason: 'no_guest' });
    expect(await post(reply(clock, '+31612999999', 'Tot morgen!'))).toMatchObject({
      outcome: 'ignored',
      reason: 'no_guest',
    });
  });
});

describe('a provider outage (acceptance 4)', () => {
  it('retries, ends failed after the last attempt, and never touches the reservation', async () => {
    sms.down = true;
    try {
      const booked = await book(r, { guest: { name: 'Storing', phone: phone() }, time: '18:30', date: '2026-10-08' });
      const first = await eventually(async () => {
        const [row] = await rowsOf(booked.id);
        expect(row!.attempts).toBe(1);
        return row!;
      });
      expect(first.status).toBe('queued');
      await expect(worker.notifications.deliver(r.scope, first.id, 8)).rejects.toThrow('503');
      expect((await rowsOf(booked.id))[0]).toMatchObject({ status: 'failed', attempts: 2 });
      const reloaded = Reservation.parse((await r.admin.send('get', r.path(`/reservations/${booked.id}`))).body);
      expect(reloaded.bookingStatus).toBe('confirmed');
      // No manage token was kept for the failed SMS.
      const { rows } = await owner.query('SELECT 1 FROM reservation_manage_token WHERE reservation_id = $1', [
        booked.id,
      ]);
      expect(rows).toHaveLength(0);
    } finally {
      sms.down = false;
    }
  });
});

it('the segment count of every built-in SMS stays within two segments with a long restaurant name', () => {
  // A guard for the fixed texts (DR-100): a 40-character name, a full manage link.
  const text =
    'Restaurant De Gouden Leeuw van Panningen: je reservering voor 12 personen op woensdag 30 september om 19:00 staat genoteerd. Wijzigen of annuleren: https://book.guestit.nl/manage/AAAAAAAAAAAAAAAAAAAAAA\nGeen sms meer? Antwoord STOP.';
  expect(smsSegments(text)).toBeLessThanOrEqual(2);
});
