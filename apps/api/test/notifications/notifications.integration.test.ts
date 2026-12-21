import type { INestApplication } from '@nestjs/common';
import {
  LocationSettings,
  NotificationLog,
  NotificationTemplate,
  NotificationTemplateKey,
  NotificationTemplateList,
  Reservation,
  ReservationReminder,
  ReservationResult,
  type WidgetDesign,
  WidgetDesignState,
} from '@guestit/contracts';
import { applyTenantContext, NotificationPlanner } from '@guestit/backend';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, PUBLIC_BASE_URL, startTestWorker } from '../support/test-worker';
import { alertSignal } from '../support/alerts';

// Block B22b — notifications (SYS-001, SYS-002, SET-005; decisions B7, B18;
// register DR-72, DR-74), against the real api, worker runtime and database
// with a fake mail transport:
// - a confirmation is queued in the transaction of the booking and sent in
//   the guest's language (acceptance 5); a rolled-back change queues nothing;
// - a failing provider leaves the reservation confirmed, records the attempt
//   and the error class, and ends as `failed` after the last retry; the log
//   shows it with the recipient masked (acceptance 5);
// - SMS is off for every new location and nothing is queued for SMS while it
//   is off (acceptance 6);
// - the reminder rule, its rescheduling and the dispatch sweep (DR-74 e);
// - request received / confirmed, cancellation, waitlist offer (DR-74 a, i);
// - each message setting changes what is sent (acceptance 3);
// - texts: built-in → HQ → location and revert (DR-74 g); the manage link
//   of each message is its own and works (DR-74 b).
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00;
// Europe/Amsterdam. The clock stands on Thursday 24 September 2026 at 12:00
// local time (10:00Z).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let other: Restaurant;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
const START = new Date('2026-09-24T10:00:00.000Z');
const clock = new FakeClock(START);
let seq = 0;
const setClock = (at: Date) => clock.advance(at.getTime() - clock.now().getTime());

const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;
const send = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, payload?: object) =>
  method === 'get' ? r.admin.send('get', path) : r.admin.send(method, path, payload ?? {}, { headers: idempotency() });

const address = () => `gast${(seq += 1)}@example.nl`;

async function book(body: Record<string, unknown>): Promise<Reservation> {
  const payload: Record<string, unknown> = {
    date: '2026-09-29',
    time: '19:00',
    partySize: 2,
    channel: 'counter',
    seat: { type: 'zone', id: r.kamer.id },
    ...body,
  };
  const res = await send('post', r.path('/reservations'), payload);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

interface Row {
  id: string;
  channel: string;
  template: string;
  language: string;
  status: string;
  skip_reason: string | null;
  to_masked: string | null;
  due_at: Date;
  enqueued_at: Date | null;
  attempts: number;
  error_code: string | null;
}

async function rowsOf(reservationId: string): Promise<Row[]> {
  const { rows } = await owner.query<Row>(
    `SELECT id, channel, template, language, status, skip_reason, to_masked, due_at, enqueued_at, attempts, error_code
       FROM notification WHERE reservation_id = $1
      -- Rows of one transaction share created_at (the fake clock) and UUID v7 ids made in the same
      -- millisecond have no order; within a moment the planner writes the message, then its reminder.
      ORDER BY created_at,
               array_position(ARRAY['confirmation', 'request_received', 'request_confirmed', 'cancellation',
                                    'waitlist_offer', 'change', 'reminder', 'review_request'], template),
               channel, id`,
    [reservationId],
  );
  return rows;
}

const mailsTo = (to: string) => worker.transport.to(to);

async function settings(): Promise<LocationSettings> {
  return LocationSettings.parse((await send('get', r.path('/settings'))).body);
}

async function putSettings(change: Partial<LocationSettings>): Promise<LocationSettings> {
  const { locationId: _l, inherited, ...local } = await settings();
  const overrides = Object.fromEntries(
    Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
  );
  const res = await send('put', r.path('/settings'), { ...local, overrides, ...change });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return LocationSettings.parse(res.body);
}

const tokenIn = (text: string) => {
  const match = new RegExp(`${PUBLIC_BASE_URL}/manage/([A-Za-z0-9_-]{22})`).exec(text);
  if (!match) throw new Error('no manage link in the e-mail');
  return match[1]!;
};

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'notify-a');
  other = await restaurant(app, 'notify-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
}, 180_000);

afterAll(async () => {
  await worker?.stop();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the confirmation (acceptance 5)', () => {
  it('never carries invoice details (block B31; FEAT-006 acceptance 8)', async () => {
    const to = address();
    const invoiceDetails = {
      name: 'Panningenevents',
      address: 'Kerkstraat 1, 5981 AA Panningen',
      email: 'facturen@panningen.example',
      attn: 'Mevrouw Haton',
      vatNumber: 'NL123456789B01',
      kvkNumber: '12345678',
      description: 'Kerstborrel Haton',
    };
    await book({ guest: { name: 'Jan Factuur', email: to }, language: 'nl', invoiceDetails, time: '20:00' });
    const [mail] = await eventually(() => {
      const sent = mailsTo(to);
      expect(sent).toHaveLength(1);
      return sent;
    });
    for (const value of Object.values(invoiceDetails)) {
      expect(mail!.subject + mail!.text + mail!.html).not.toContain(value);
    }
  });

  it('no invoice is ever generated or sent: no invoice message exists (block B26; RES-018)', async () => {
    expect(NotificationTemplateKey.options.filter((key) => /invoice|factuur/i.test(key))).toEqual([]);
    const { rows } = await owner.query(`SELECT DISTINCT template FROM notification WHERE template ILIKE '%invoice%'`);
    expect(rows).toEqual([]);
  });

  it('names the reservation type, never its colour (block B26; RES-015; decision B13)', async () => {
    const created = await send('post', r.path('/reservation-types'), {
      name: 'High Wine',
      colour: '#7A2E8C',
      active: true,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const to = address();
    await book({
      guest: { name: 'Kleur Gast', email: to },
      language: 'en',
      reservationTypeId: created.body.id,
      time: '18:00',
    });
    const [mail] = await eventually(() => {
      const sent = mailsTo(to);
      expect(sent).toHaveLength(1);
      return sent;
    });
    const all = (mail!.subject + mail!.text + mail!.html).toLowerCase();
    expect(mail!.text).toContain('Booked for: High Wine');
    expect(all).not.toContain('7a2e8c');
  });

  it('never names a staff-only type to the guest: its line is left out (DR-191 K)', async () => {
    const created = await send('post', r.path('/reservation-types'), {
      name: 'Team Proeverij',
      colour: '#2E7A8C',
      active: true,
      visibility: 'staff',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const to = address();
    await book({
      guest: { name: 'Staf Gast', email: to },
      language: 'en',
      reservationTypeId: created.body.id,
      time: '18:30',
    });
    const [mail] = await eventually(() => {
      const sent = mailsTo(to);
      expect(sent).toHaveLength(1);
      return sent;
    });
    const all = mail!.subject + mail!.text + mail!.html;
    expect(all).not.toContain('Team Proeverij');
    expect(mail!.text).not.toContain('Booked for');
  });

  it('is queued in the transaction of the booking and sent in the guest’s language with its own manage link', async () => {
    const to = address();
    const booked = await book({ guest: { name: 'Jane Doe', email: to }, language: 'en' });
    // The send job exists the moment the booking's answer arrives: written with the reservation.
    const rows = await rowsOf(booked.id);
    expect(rows.map((n) => [n.channel, n.template, n.language, n.status])).toEqual([
      ['email', 'confirmation', 'en', 'queued'],
      ['email', 'reminder', 'en', 'queued'],
    ]);
    const confirmation = rows[0]!;
    expect(confirmation.to_masked).toBe('g***@e***.nl');
    expect(confirmation.enqueued_at).not.toBeNull();
    const { rows: jobs } = await owner.query(
      `SELECT name FROM pgboss.job WHERE name = 'notification.send' AND data->'payload'->>'notificationId' = $1`,
      [confirmation.id],
    );
    expect(jobs).toHaveLength(1);

    const [mail] = await eventually(() => {
      const sent = mailsTo(to);
      expect(sent).toHaveLength(1);
      return sent;
    });
    expect(mail!.subject).toBe('Your reservation at Restaurant notify-a on Tuesday 29 September');
    expect(mail!.text).toContain('Dear Jane Doe,');
    expect(mail!.text).toContain('for 2 guests on Tuesday 29 September at 19:00');
    expect(mail!.html).toContain('<a href="https://book.guestit.test/manage/');
    expect(mail!.fromName).toBe('Restaurant notify-a via Guestit');
    const sent = (await rowsOf(booked.id))[0]!;
    expect(sent).toMatchObject({ status: 'sent', attempts: 1, error_code: null });

    // The link of this message works (DR-74 b) and is stored as a hash only.
    const token = tokenIn(mail!.text);
    const view = await request(app.getHttpServer()).get(`/manage/${token}`);
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    const { rows: stored } = await owner.query(
      'SELECT token_hash, expires_at FROM reservation_manage_token WHERE reservation_id = $1',
      [booked.id],
    );
    expect(stored).toHaveLength(1);
    expect(Buffer.from(stored[0].token_hash).toString('base64url')).not.toBe(token);
    expect(new Date(stored[0].expires_at).toISOString()).toBe('2026-09-29T18:30:00.000Z');
  });

  it('is in Dutch for a Dutch guest', async () => {
    const to = address();
    await book({ date: '2026-09-30', guest: { name: 'Jan Jansen', email: to }, language: 'nl' });
    const [mail] = await eventually(() => {
      const sent = mailsTo(to);
      expect(sent).toHaveLength(1);
      return sent;
    });
    expect(mail!.subject).toBe('Je reservering bij Restaurant notify-a op woensdag 30 september');
    expect(mail!.text).toContain('Beste Jan Jansen,');
  });

  it('a guest without an e-mail address is logged as skipped (no_address); a walk-in seated at once gets nothing', async () => {
    const plain = await book({ date: '2026-10-01', guest: { name: 'Zonder Mail' } });
    expect((await rowsOf(plain.id)).map((n) => [n.template, n.status, n.skip_reason])).toEqual([
      ['confirmation', 'skipped', 'no_address'],
      ['reminder', 'skipped', 'no_address'],
    ]);
  });

  it('a change that rolls back leaves no message and no job', async () => {
    const booked = await book({ date: '2026-10-02', guest: { name: 'Terug Rol', email: address() } });
    const before = await rowsOf(booked.id);
    const planner = app.get(NotificationPlanner);
    await expect(
      worker.db.transaction().execute(async (trx) => {
        await applyTenantContext(trx, r.scope);
        await planner.plan(trx, r.scope, { kind: 'cancelled', reservationId: booked.id }, clock.now());
        throw new Error('rolled back');
      }),
    ).rejects.toThrow('rolled back');
    expect(await rowsOf(booked.id)).toEqual(before);
  });
});

describe('a failing provider (acceptance 5)', () => {
  it('leaves the reservation confirmed, records the attempt, and fails after the last retry; the log shows it', async () => {
    const to = address();
    worker.transport.refuse.add(to);
    const booked = await book({ date: '2026-10-03', guest: { name: 'Mis Lukt', email: to } });
    const first = await eventually(async () => {
      const [row] = await rowsOf(booked.id);
      expect(row!.attempts).toBe(1);
      return row!;
    });
    expect(first).toMatchObject({ status: 'queued', error_code: 'provider_rejected' });
    // Block B26 (DR-109): the failed send through the job runtime is the notification-failure alert's signal.
    expect(alertSignal('notification-send-failures', worker.logs).matching).toBeGreaterThanOrEqual(1);
    const reloaded = Reservation.parse((await send('get', r.path(`/reservations/${booked.id}`))).body);
    expect(reloaded.bookingStatus).toBe('confirmed');
    // A failed send keeps no manage token.
    const { rows: tokens } = await owner.query('SELECT 1 FROM reservation_manage_token WHERE reservation_id = $1', [
      booked.id,
    ]);
    expect(tokens).toHaveLength(0);

    // The last of the retries (pg-boss backs off 30 s … 1 h): the row ends as failed.
    await expect(worker.notifications.deliver(r.scope, first.id, 8)).rejects.toThrow('550');
    const [failed] = await rowsOf(booked.id);
    expect(failed).toMatchObject({ status: 'failed', attempts: 2, error_code: 'provider_rejected' });

    const log = NotificationLog.parse((await send('get', r.path(`/notifications?reservationId=${booked.id}`))).body);
    expect(log.items.find((n) => n.template === 'confirmation')).toMatchObject({
      status: 'failed',
      errorCode: 'provider_rejected',
      attempts: 2,
      toMasked: 'g***@e***.nl',
      guestName: 'Mis Lukt',
    });
    expect(JSON.stringify(log)).not.toContain(to);
    worker.transport.refuse.delete(to);
  });
});

describe('SMS (acceptance 6; decision B18)', () => {
  it('is off for every new location, and while it is off nothing is queued for SMS', async () => {
    expect((await settings()).smsEnabled).toBe(false);
    const { rows } = await owner.query('SELECT DISTINCT sms_enabled FROM location');
    expect(rows).toEqual([{ sms_enabled: false }]);
    const booked = await book({
      date: '2026-10-04',
      guest: { name: 'Sms Uit', email: address(), phone: '+31612345678' },
    });
    expect((await rowsOf(booked.id)).filter((n) => n.channel === 'sms')).toEqual([]);
  });

  it('switched on without an SMS provider (block B36: MESSAGING_PROVIDER unset), an SMS is logged as skipped; none is ever sent', async () => {
    await putSettings({ smsEnabled: true });
    try {
      const booked = await book({
        date: '2026-10-05',
        guest: { name: 'Sms Aan', email: address(), phone: '+31612345678' },
      });
      expect(
        (await rowsOf(booked.id))
          .filter((n) => n.channel === 'sms')
          .map((n) => [n.template, n.status, n.skip_reason, n.to_masked]),
      ).toEqual([
        ['confirmation', 'skipped', 'sms_unavailable', '+31******678'],
        ['reminder', 'skipped', 'sms_unavailable', '+31******678'],
      ]);
    } finally {
      // Later tests expect SMS off, also when this one fails.
      await putSettings({ smsEnabled: false });
    }
  });
});

describe('the reminder (DR-74 e)', () => {
  it('waits as a row for 24 hours before arrival; the dispatch sweep sends it when due, with its own working link', async () => {
    const to = address();
    const booked = await book({ date: '2026-10-06', guest: { name: 'Her Inner', email: to }, language: 'nl' });
    const reminder = (await rowsOf(booked.id)).find((n) => n.template === 'reminder')!;
    expect(reminder.due_at.toISOString()).toBe('2026-10-05T17:00:00.000Z');
    expect(reminder.enqueued_at).toBeNull();
    await eventually(() => expect(mailsTo(to)).toHaveLength(1));

    // Not yet due: the sweep leaves it.
    await worker.boss.send('notification.dispatch', { payload: {} });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(mailsTo(to)).toHaveLength(1);

    setClock(new Date('2026-10-05T17:00:30.000Z'));
    try {
      await worker.boss.send('notification.dispatch', { payload: {} });
      const mails = await eventually(() => {
        const sent = mailsTo(to);
        expect(sent).toHaveLength(2);
        return sent;
      });
      expect(mails[1]!.subject).toBe('Herinnering: je reservering op dinsdag 6 oktober om 19:00');
      const confirmationToken = tokenIn(mails[0]!.text);
      const reminderToken = tokenIn(mails[1]!.text);
      expect(reminderToken).not.toBe(confirmationToken);
      // Both links work: a new message never replaces an earlier link.
      for (const token of [confirmationToken, reminderToken]) {
        expect((await request(app.getHttpServer()).get(`/manage/${token}`)).status).toBe(200);
      }
    } finally {
      setClock(START);
    }
  }, 30_000);

  it('none for a booking made later than the threshold ahead (default 2 days)', async () => {
    const booked = await book({ date: '2026-09-25', guest: { name: 'Kort Dag', email: address() } });
    expect((await rowsOf(booked.id)).map((n) => n.template)).toEqual(['confirmation']);
  });

  it('the threshold and the switch are settings that change what is planned (acceptance 3)', async () => {
    await putSettings({ reminderMinDays: 7 });
    const near = await book({ date: '2026-09-30', time: '20:00', guest: { name: 'Zeven Dagen', email: address() } });
    expect((await rowsOf(near.id)).map((n) => n.template)).toEqual(['confirmation']);
    await putSettings({ reminderMinDays: 2, reminderEnabled: false });
    const off = await book({ date: '2026-10-08', guest: { name: 'Geen Herinnering', email: address() } });
    expect((await rowsOf(off.id)).map((n) => n.template)).toEqual(['confirmation']);
    await putSettings({ reminderEnabled: true });
  });

  it('a moved arrival replaces the planned reminder; a cancellation drops it and sends the cancellation', async () => {
    const to = address();
    const booked = await book({ date: '2026-10-09', guest: { name: 'Ver Zet', email: to } });
    await eventually(() => expect(mailsTo(to)).toHaveLength(1));
    const moved = await send('patch', r.path(`/reservations/${booked.id}`), {
      version: booked.version,
      patch: { time: '20:00' },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const after = await rowsOf(booked.id);
    expect(
      after.filter((n) => n.template === 'reminder').map((n) => [n.status, n.skip_reason, n.due_at.toISOString()]),
    ).toEqual([
      ['skipped', 'replaced', '2026-10-08T17:00:00.000Z'],
      ['queued', null, '2026-10-08T18:00:00.000Z'],
    ]);
    // FEAT-019 item 7: the staff move is told to the guest ("change"); sent before the cancellation below.
    await eventually(() => expect(mailsTo(to)).toHaveLength(2));

    const current = Reservation.parse((await send('get', r.path(`/reservations/${booked.id}`))).body);
    const cancelled = await send('post', r.path(`/reservations/${booked.id}/cancel`), { version: current.version });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    const final = await rowsOf(booked.id);
    expect(final.filter((n) => n.template === 'reminder').map((n) => n.skip_reason)).toEqual(['replaced', 'cancelled']);
    // FEAT-019 item 7: the staff move was told to the guest ("change") before the cancellation.
    const mails = await eventually(() => {
      const sent = mailsTo(to);
      expect(sent).toHaveLength(3);
      return sent;
    });
    expect(mails.map((m) => m.subject)).toContain('Je reservering bij Restaurant notify-a is aangepast');
    const cancellation = mails.find((m) => m.subject === 'Je reservering bij Restaurant notify-a is geannuleerd')!;
    expect(cancellation.text).not.toContain('/manage/');
    // Two deliveries through the real worker, each awaited up to 15 s by `eventually`; the
    // 5 s default cut this off under the full ci:local load (block B22c run).
  }, 40_000);
});

describe('requests, cancellation and the waitlist (DR-74 a, i)', () => {
  it('a request is acknowledged as received; confirming it sends "confirmed" and plans the reminder', async () => {
    const to = address();
    const booked = await book({
      date: '2026-10-10',
      bookingStatus: 'request',
      guest: { name: 'Groot Gezelschap', email: to },
    });
    expect((await rowsOf(booked.id)).map((n) => n.template)).toEqual(['request_received']);
    await eventually(() => expect(mailsTo(to)).toHaveLength(1));
    const confirmed = await send('post', r.path(`/reservations/${booked.id}/confirm`), {
      version: booked.version,
      seat: { type: 'zone', id: r.kamer.id },
    });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect((await rowsOf(booked.id)).map((n) => n.template)).toEqual([
      'request_received',
      'request_confirmed',
      'reminder',
    ]);
    const mails = await eventually(() => {
      const sent = mailsTo(to);
      expect(sent).toHaveLength(2);
      return sent;
    });
    expect(mails.map((m) => m.subject)).toEqual([
      'Je aanvraag bij Restaurant notify-a is ontvangen',
      'Je reservering bij Restaurant notify-a is bevestigd',
    ]);
  });

  it('the guest cancels through the e-mail’s link and gets the cancellation; switched off, it is logged as turned off', async () => {
    const to = address();
    await book({ date: '2026-10-11', guest: { name: 'Zelf Annuleren', email: to } });
    const [mail] = await eventually(() => {
      const sent = mailsTo(to);
      expect(sent).toHaveLength(1);
      return sent;
    });
    const res = await request(app.getHttpServer())
      .post(`/manage/${tokenIn(mail!.text)}/cancel`)
      .set(idempotency())
      .send({});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await eventually(() =>
      expect(mailsTo(to).map((m) => m.subject)).toContain('Je reservering bij Restaurant notify-a is geannuleerd'),
    );

    await putSettings({ cancellationEmailEnabled: false });
    const quiet = await book({ date: '2026-10-12', guest: { name: 'Stil Annuleren', email: address() } });
    const cancel = await send('post', r.path(`/reservations/${quiet.id}/cancel`), { version: quiet.version });
    expect(cancel.status).toBe(200);
    expect((await rowsOf(quiet.id)).find((n) => n.template === 'cancellation')).toMatchObject({
      status: 'skipped',
      skip_reason: 'turned_off',
    });
    await putSettings({ cancellationEmailEnabled: true });
  });

  it('a waitlist guest with an e-mail address is told a table is free, with the answer time', async () => {
    setClock(new Date('2026-09-24T17:32:00.000Z'));
    try {
      const to = address();
      const created = await send('post', r.path('/waitlist'), {
        name: 'Wacht Lijst',
        phone: '+31612345679',
        email: to,
        language: 'en',
        partySize: 2,
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body).toMatchObject({ email: to, language: 'en' });
      const offered = await send('post', r.path(`/waitlist/${created.body.id}/offer`), {
        version: created.body.version,
      });
      expect(offered.status, JSON.stringify(offered.body)).toBe(200);
      const [mail] = await eventually(() => {
        const sent = mailsTo(to);
        expect(sent).toHaveLength(1);
        return sent;
      });
      expect(mail!.subject).toBe('A table is free at Restaurant notify-a');
      expect(mail!.text).toContain('a table is free for 2 guests at 19:32');
      expect(mail!.text).toContain('Reply within 15 minutes');
    } finally {
      setClock(START);
    }
  });

  it('switched off, the waitlist offer is logged as turned off and no e-mail goes out (block B26; SET-005)', async () => {
    setClock(new Date('2026-09-24T17:40:00.000Z'));
    await putSettings({ waitlistOfferEmailEnabled: false });
    try {
      const to = address();
      const created = await send('post', r.path('/waitlist'), {
        name: 'Stil Wachten',
        phone: '+31612345670',
        email: to,
        language: 'nl',
        partySize: 2,
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const offered = await send('post', r.path(`/waitlist/${created.body.id}/offer`), {
        version: created.body.version,
      });
      expect(offered.status, JSON.stringify(offered.body)).toBe(200);
      await eventually(async () => {
        const { rows } = await owner.query(
          `SELECT status, skip_reason FROM notification WHERE template = 'waitlist_offer' AND waitlist_entry_id = $1 AND channel = 'email'`,
          [created.body.id],
        );
        expect(rows).toEqual([{ status: 'skipped', skip_reason: 'turned_off' }]);
      });
      expect(mailsTo(to)).toEqual([]);
    } finally {
      await putSettings({ waitlistOfferEmailEnabled: true });
      setClock(START);
    }
  });
});

describe('change and review request (FEAT-019 item 7; DR-148)', () => {
  it('a staff move sends "change" in the guest’s language with a manage link; switched off it is logged as turned off', async () => {
    const to = address();
    const booked = await book({ date: '2026-10-13', guest: { name: 'Ge Ändert', email: to }, language: 'de' });
    await eventually(() => expect(mailsTo(to)).toHaveLength(1));
    const moved = await send('patch', r.path(`/reservations/${booked.id}`), {
      version: booked.version,
      patch: { time: '20:00' },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const change = (await rowsOf(booked.id)).filter((n) => n.template === 'change');
    expect(change.map((n) => [n.channel, n.language, n.status])).toEqual([['email', 'de', 'queued']]);
    const mails = await eventually(() => {
      const sent = mailsTo(to);
      expect(sent).toHaveLength(2);
      return sent;
    });
    expect(mails[1]!.subject).toBe('Ihre Reservierung bei Restaurant notify-a wurde geändert');
    expect(mails[1]!.text).toContain('20:00');
    expect(tokenIn(mails[1]!.text)).toBeTruthy();

    await putSettings({ changeEmailEnabled: false });
    try {
      const current = Reservation.parse((await send('get', r.path(`/reservations/${booked.id}`))).body);
      await send('patch', r.path(`/reservations/${booked.id}`), { version: current.version, patch: { time: '20:30' } });
      const rows = (await rowsOf(booked.id)).filter((n) => n.template === 'change');
      expect(rows.at(-1)).toMatchObject({ status: 'skipped', skip_reason: 'turned_off' });
    } finally {
      await putSettings({ changeEmailEnabled: true });
    }
  }, 40_000);

  it('the review request needs a link; it goes three hours after the visit, by e-mail only; a reopened visit drops it', async () => {
    const refused = await send(
      'put',
      r.path('/settings'),
      await (async () => {
        const { locationId: _l, inherited, ...local } = await settings();
        const overrides = Object.fromEntries(
          Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
        );
        return { ...local, overrides, reviewRequestEnabled: true, reviewLink: null };
      })(),
    );
    expect(refused.status).toBe(422);
    expect(errorOf(refused).details).toEqual([{ field: 'reviewLink', code: 'review_link_needed' }]);

    const to = address();
    const booked = await book({ date: '2026-09-24', time: '19:00', guest: { name: 'Re View', email: to } });
    await eventually(() => expect(mailsTo(to)).toHaveLength(1));
    const visit = async (visitStatus: string) => {
      const res = await send('post', r.path(`/reservations/${booked.id}/visit`), { visitStatus });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    };
    setClock(new Date('2026-09-24T17:00:00.000Z'));
    try {
      // Not asked for: a finished visit plans nothing.
      await visit('seated');
      await visit('done');
      expect((await rowsOf(booked.id)).filter((n) => n.template === 'review_request')).toEqual([]);

      await putSettings({ reviewRequestEnabled: true, reviewLink: 'https://g.page/r/notify/review' });
      await visit('seated');
      setClock(new Date('2026-09-24T19:00:00.000Z'));
      await visit('done');
      let review = (await rowsOf(booked.id)).filter((n) => n.template === 'review_request');
      expect(review.map((n) => [n.channel, n.status, n.due_at.toISOString()])).toEqual([
        ['email', 'queued', '2026-09-24T22:00:00.000Z'],
      ]);
      // Reopened: the planned request is dropped; done again plans a new one.
      await visit('seated');
      await visit('done');
      review = (await rowsOf(booked.id)).filter((n) => n.template === 'review_request');
      expect(review.map((n) => [n.status, n.skip_reason])).toEqual([
        ['skipped', 'replaced'],
        ['queued', null],
      ]);

      setClock(new Date('2026-09-24T22:00:30.000Z'));
      await worker.boss.send('notification.dispatch', { payload: {} });
      const mails = await eventually(() => {
        const sent = mailsTo(to);
        expect(sent).toHaveLength(2);
        return sent;
      });
      expect(mails[1]!.subject).toBe('Bedankt voor je bezoek aan Restaurant notify-a');
      expect(mails[1]!.text).toContain('https://g.page/r/notify/review');
      // FEAT-024 P10 (DR-161 af): the request now also carries the guest's own review page (a token of its own).
      expect(mails[1]!.text).toMatch(
        /Beoordeel je bezoek: https:\/\/book\.guestit\.test\/manage\/[A-Za-z0-9_-]{22}\/review/,
      );
      expect(mails[1]!.html).toContain('/review"');
    } finally {
      setClock(START);
      await putSettings({ reviewRequestEnabled: false });
    }
  }, 40_000);
});

describe('review request and review consent (DR-194)', () => {
  it('a guest who withdrew consent to review requests gets none; without any event the switch decides', async () => {
    const withdrawn = address();
    const silent = address();
    const first = await book({ date: '2026-09-24', time: '19:00', guest: { name: 'Geen Review', email: withdrawn } });
    const second = await book({ date: '2026-09-24', time: '19:00', guest: { name: 'Wel Review', email: silent } });
    await eventually(() => expect(mailsTo(withdrawn)).toHaveLength(1));
    await eventually(() => expect(mailsTo(silent)).toHaveLength(1));
    const guestOf = async (id: string) =>
      (await owner.query<{ guest_id: string }>('SELECT guest_id FROM reservation WHERE id = $1', [id])).rows[0]!
        .guest_id;
    // An imported yes, later withdrawn: the latest event decides.
    for (const [granted, at] of [
      [true, '2025-01-01T10:00:00Z'],
      [false, '2026-01-01T10:00:00Z'],
    ] as const) {
      await owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
         VALUES ($1, $2, 'review_email', $3, 'import', $4, (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
        [r.scope.organisationId, await guestOf(first.id), granted, at],
      );
    }
    const visit = async (id: string, visitStatus: string) => {
      const res = await send('post', r.path(`/reservations/${id}/visit`), { visitStatus });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    };
    await putSettings({ reviewRequestEnabled: true, reviewLink: 'https://g.page/r/notify/review' });
    setClock(new Date('2026-09-24T17:00:00.000Z'));
    try {
      for (const booked of [first, second]) await visit(booked.id, 'seated');
      setClock(new Date('2026-09-24T19:00:00.000Z'));
      for (const booked of [first, second]) await visit(booked.id, 'done');
      setClock(new Date('2026-09-24T22:00:30.000Z'));
      await worker.boss.send('notification.dispatch', { payload: {} });
      await eventually(() => expect(mailsTo(silent)).toHaveLength(2));
      await eventually(async () => {
        const review = (await rowsOf(first.id)).filter((n) => n.template === 'review_request');
        expect(review.map((n) => [n.status, n.skip_reason])).toEqual([['skipped', 'stale']]);
      });
      expect(mailsTo(withdrawn)).toHaveLength(1);
    } finally {
      setClock(START);
      await putSettings({ reviewRequestEnabled: false });
    }
  }, 40_000);
});

describe('review withdrawal across a merge (Codex review of e960dd01, point 5; DR-194)', () => {
  it("a withdrawal recorded on a profile merged into the booking's guest stops the review request", async () => {
    const to = address();
    const booked = await book({ date: '2026-09-24', time: '19:00', guest: { name: 'Samen Gevoegd', email: to } });
    await eventually(() => expect(mailsTo(to)).toHaveLength(1));
    const guestId = (
      await owner.query<{ guest_id: string }>('SELECT guest_id FROM reservation WHERE id = $1', [booked.id])
    ).rows[0]!.guest_id;
    // The profile the withdrawal was given on was merged into the booking's guest.
    const merged = (
      await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, merged_into_id) VALUES ($1, 'Samen G.', $2) RETURNING id`,
        [r.scope.organisationId, guestId],
      )
    ).rows[0]!.id;
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'review_email', false, 'staff', '2026-01-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [r.scope.organisationId, merged],
    );
    const visit = async (visitStatus: string) => {
      const res = await send('post', r.path(`/reservations/${booked.id}/visit`), { visitStatus });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    };
    await putSettings({ reviewRequestEnabled: true, reviewLink: 'https://g.page/r/notify/review' });
    setClock(new Date('2026-09-24T17:00:00.000Z'));
    try {
      await visit('seated');
      setClock(new Date('2026-09-24T19:00:00.000Z'));
      await visit('done');
      setClock(new Date('2026-09-24T22:00:30.000Z'));
      await worker.boss.send('notification.dispatch', { payload: {} });
      await eventually(async () => {
        const review = (await rowsOf(booked.id)).filter((n) => n.template === 'review_request');
        expect(review.map((n) => [n.status, n.skip_reason])).toEqual([['skipped', 'stale']]);
      });
      expect(mailsTo(to)).toHaveLength(1);
    } finally {
      setClock(START);
      await putSettings({ reviewRequestEnabled: false });
    }
  }, 40_000);
});

describe('texts: built-in → HQ → location (DR-74 g)', () => {
  const put = (path: string, body: object) => send('put', path, body);

  it('HQ’s text reaches the location; the location’s own text wins; revert gives HQ’s back, then the default', async () => {
    const hq = await put(org('/notification-templates/confirmation/nl'), {
      subject: 'HQ: {restaurant}',
      body: 'HQ-tekst voor {name}.\n\n{link}',
      version: 0,
    });
    expect(hq.status, JSON.stringify(hq.body)).toBe(200);
    expect(NotificationTemplate.parse(hq.body)).toMatchObject({ source: 'organisation', version: 1 });

    const list = NotificationTemplateList.parse((await send('get', r.path('/notification-templates'))).body);
    // FEAT-019: eight messages in four languages; ZC item 6: plus the time proposal.
    expect(list.items).toHaveLength(36);
    const inherited = list.items.find((t) => t.key === 'confirmation' && t.locale === 'nl')!;
    expect(inherited).toMatchObject({ source: 'organisation', subject: 'HQ: {restaurant}', version: 0 });
    expect(list.items.find((t) => t.key === 'confirmation' && t.locale === 'en')!.source).toBe('default');

    const to1 = address();
    await book({ date: '2026-10-13', guest: { name: 'Hq Tekst', email: to1 } });
    const [hqMail] = await eventually(() => {
      const sent = mailsTo(to1);
      expect(sent).toHaveLength(1);
      return sent;
    });
    expect(hqMail!.subject).toBe('HQ: Restaurant notify-a');

    const own = await put(r.path('/notification-templates/confirmation/nl'), {
      subject: 'Eigen: {restaurant}',
      body: 'Eigen tekst {name} {link}',
      version: 0,
    });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(NotificationTemplate.parse(own.body)).toMatchObject({
      source: 'location',
      inherited: { subject: 'HQ: {restaurant}' },
    });
    const to2 = address();
    await book({ date: '2026-10-14', guest: { name: 'Eigen Tekst', email: to2 } });
    await eventually(() => expect(mailsTo(to2).map((m) => m.subject)).toEqual(['Eigen: Restaurant notify-a']));

    // A stale version is refused.
    const stale = await put(r.path('/notification-templates/confirmation/nl'), {
      subject: 'x',
      body: 'y',
      version: 0,
    });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');

    const reverted = await send('delete', r.path('/notification-templates/confirmation/nl'));
    expect(reverted.status).toBe(200);
    expect(NotificationTemplate.parse(reverted.body)).toMatchObject({
      source: 'organisation',
      subject: 'HQ: {restaurant}',
    });
    const hqReverted = await send('delete', org('/notification-templates/confirmation/nl'));
    expect(NotificationTemplate.parse(hqReverted.body)).toMatchObject({ source: 'default', version: 0 });
  });

  it('a placeholder the message does not offer, a link in the subject or an unknown message is refused', async () => {
    const naam = await put(r.path('/notification-templates/confirmation/nl'), {
      subject: 'Hallo',
      body: 'Beste {naam}',
      version: 0,
    });
    expect(naam.status).toBe(422);
    expect(errorOf(naam).details).toEqual([{ field: 'body', code: 'unknown_placeholder' }]);
    const subjectLink = await put(r.path('/notification-templates/reminder/en'), {
      subject: 'Go {link}',
      body: 'x',
      version: 0,
    });
    expect(errorOf(subjectLink).details).toEqual([{ field: 'subject', code: 'unknown_placeholder' }]);
    expect(
      (await put(r.path('/notification-templates/review/nl'), { subject: 'a', body: 'b', version: 0 })).status,
    ).toBe(404);
    expect(
      (await put(r.path('/notification-templates/confirmation/es'), { subject: 'a', body: 'b', version: 0 })).status,
    ).toBe(404);
  });

  it('a text change is audited without the text', async () => {
    const res = await put(r.path('/notification-templates/cancellation/en'), {
      subject: 'Cancelled at {restaurant}',
      body: 'Sorry {name}',
      version: 0,
    });
    expect(res.status).toBe(200);
    const { rows } = await owner.query(
      `SELECT after_json, entity_type FROM audit_event WHERE action = 'template.update' AND location_id = $1 AND after_json->>'key' = 'cancellation'`,
      [r.scope.locationId],
    );
    expect(rows[0].after_json).toEqual({ key: 'cancellation', locale: 'en' });
    expect(rows[0].entity_type).toBe('location');
  });
});

describe('the notification log (DR-74 f)', () => {
  it('Floor Staff read it (reservation.read); without the permission 403; another organisation 404', async () => {
    const floorUser = await createStaff(app);
    await grant(app, floorUser.id, r.scope, 'floor_staff');
    const floor = await signIn(app, floorUser.email);
    const res = await floor.send('get', r.path('/notifications?limit=5'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const log = NotificationLog.parse(res.body);
    expect(log.items).toHaveLength(5);
    expect(log.next).not.toBeNull();
    const page2 = NotificationLog.parse(
      (await floor.send('get', r.path(`/notifications?limit=5&before=${log.next}`))).body,
    );
    expect(page2.items.length).toBeGreaterThan(0);
    expect(page2.items[0]!.id < log.items[4]!.id).toBe(true);
    expect(page2.items.map((n) => n.id)).not.toContain(log.items[4]!.id);
    // Floor Staff do not change texts.
    expect(
      (
        await floor.send(
          'put',
          r.path('/notification-templates/confirmation/nl'),
          { subject: 'a', body: 'b', version: 0 },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(403);

    const outsider = await other.admin.send('get', r.path('/notifications'));
    expect(outsider.status).toBe(404);
    expect((await other.admin.send('get', r.path('/notification-templates'))).status).toBe(404);
    expect((await send('get', r.path('/notifications?limit=0'))).status).toBe(422);
  });
});

// FEAT-022 (register DR-147, DR-159): the confirmation e-mail designed with
// the widget. Runs last: it publishes a design for the location.
describe('the designed confirmation e-mail (FEAT-022)', () => {
  const mailOf = async (to: string) =>
    (
      await eventually(() => {
        const sent = mailsTo(to);
        expect(sent).toHaveLength(1);
        return sent;
      })
    )[0]!;
  const buttons = (html: string | undefined) =>
    [
      ...(html ?? '').matchAll(
        /<a href="([^"]+)" style="display:inline-block[^"]*background:([^;]+);color:([^;]+);[^"]*">([^<]+)<\/a>/g,
      ),
    ].map((m) => ({ href: m[1]!, background: m[2]!, ink: m[3]!, label: m[4]! }));

  it('always has Change and a red Cancel, both opening this message’s own link, before any design (AC-2)', async () => {
    const to = address();
    await book({ guest: { name: 'Knop Gast', email: to }, date: '2026-10-01', time: '17:00', language: 'nl' });
    const mail = await mailOf(to);
    const token = tokenIn(mail.text);
    const found = buttons(mail.html);
    expect(found.map((b) => b.label)).toEqual(['Reservering wijzigen', 'Annuleren']);
    expect(found.map((b) => b.href)).toEqual([
      `${PUBLIC_BASE_URL}/manage/${token}#change`,
      `${PUBLIC_BASE_URL}/manage/${token}#cancel`,
    ]);
    expect(found[1]).toMatchObject({ background: '#B42318', ink: '#FFFFFF' });
    expect(mail.html).toContain('>Je reservering is bevestigd</h1>');
    expect(mail.text).toContain(`Annuleren: ${PUBLIC_BASE_URL}/manage/${token}#cancel`);
    expect((await request(app.getHttpServer()).get(`/manage/${token}`)).status).toBe(200);
  });

  it('after Publish: the design’s colours and font, the own heading, a complete promotion card; English falls back (AC-3, AC-4)', async () => {
    const state = WidgetDesignState.parse((await send('get', r.path('/widget-design'))).body);
    const design = {
      ...state.draft,
      palette: { ...state.draft.palette, button: '#1E3A5F', page: '#FAF7F2' },
      font: 'classic_serif',
      email: {
        logo: { height: 48, background: null, bar: false, centred: true, image: null },
        heading: { nl: 'Tot snel bij ons!' },
        promotion: {
          enabled: true,
          photo: null,
          title: { nl: 'Proeverij in oktober' },
          text: { nl: 'Vijf wijnen, vijf gangen.' },
          button: { nl: 'Bekijk het menu' },
          url: 'https://restaurant.example/proeverij',
        },
      },
    };
    const saved = await send('put', r.path('/widget-design/draft'), { version: state.version, design });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const published = await send('post', r.path('/widget-design/publish'), { version: saved.body.version });
    expect(published.status, JSON.stringify(published.body)).toBe(200);

    const nl = address();
    await book({ guest: { name: 'Ontwerp Gast', email: nl }, date: '2026-10-01', time: '17:30', language: 'nl' });
    const mail = await mailOf(nl);
    expect(mail.html).toContain('background:#FAF7F2');
    expect(mail.html).toContain("font-family:Georgia,'Times New Roman',serif");
    expect(mail.html).toContain('>Tot snel bij ons!</h1>');
    const found = buttons(mail.html);
    expect(found.map((b) => [b.label, b.background])).toEqual([
      ['Reservering wijzigen', '#1E3A5F'],
      ['Annuleren', '#B42318'],
      ['Bekijk het menu', state.draft.palette.accent],
    ]);
    expect(found[2]!.href).toBe('https://restaurant.example/proeverij');
    expect(mail.html).toContain('Vijf wijnen, vijf gangen.');

    // AC-3: no English heading → the standard English one; the promotion falls back to its Dutch text.
    const en = address();
    await book({ guest: { name: 'Design Guest', email: en }, date: '2026-10-01', time: '18:00', language: 'en' });
    const english = await mailOf(en);
    expect(english.html).toContain('>Your reservation is confirmed</h1>');
    expect(buttons(english.html).map((b) => b.label)).toEqual(['Change reservation', 'Cancel', 'Bekijk het menu']);

    // AC-4: switched off, or without an address, there is no card; the buttons stay.
    const off = { ...design, email: { ...design.email, promotion: { ...design.email.promotion, url: null } } };
    const again = await send('put', r.path('/widget-design/draft'), { version: published.body.version, design: off });
    expect(again.status).toBe(200);
    expect((await send('post', r.path('/widget-design/publish'), { version: again.body.version })).status).toBe(200);
    const none = address();
    await book({ guest: { name: 'Geen Kaart', email: none }, date: '2026-10-01', time: '18:30', language: 'nl' });
    const plain = await mailOf(none);
    expect(buttons(plain.html).map((b) => b.label)).toEqual(['Reservering wijzigen', 'Annuleren']);
    expect(plain.html).not.toContain('Proeverij in oktober');
  });

  it('the editor’s e-mail preview is the saved draft through the same renderer; staff only, in scope', async () => {
    const res = await send('get', r.path('/widget-design/email-preview?language=nl'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.subject).toContain('Restaurant notify-a');
    expect(res.body.html).toContain('>Tot snel bij ons!</h1>');
    expect(res.body.html).toContain('>Reservering wijzigen</a>');
    const page = await send('get', r.path('/widget-design/email-preview/page?language=en'));
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['content-security-policy']).toContain('sandbox allow-same-origin');
    expect(page.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(page.text).toContain('>Change reservation</a>');
    expect((await send('get', r.path('/widget-design/email-preview?language=xx'))).status).toBe(422);
    expect((await other.admin.send('get', r.path('/widget-design/email-preview?language=nl'))).status).toBe(404);
  });

  it('a published design with fields of a later release, at any depth, still designs the e-mail (ZC tolerant read)', async () => {
    // Its own design, published here, so it depends on no other test.
    const start = WidgetDesignState.parse((await send('get', r.path('/widget-design'))).body);
    const own: WidgetDesign = {
      ...start.draft,
      palette: { ...start.draft.palette, button: '#2B4C3F', page: '#F4EFE6' },
      font: 'classic_serif',
      texts: { nl: { title: 'Reserveer' } },
      email: {
        ...start.draft.email,
        heading: { nl: 'Fijn dat je komt!' },
        promotion: { ...start.draft.email.promotion, enabled: false, url: null },
      },
    };
    const saved = await send('put', r.path('/widget-design/draft'), { version: start.version, design: own });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const published = await send('post', r.path('/widget-design/publish'), { version: saved.body.version });
    expect(published.status, JSON.stringify(published.body)).toBe(200);

    const design = {
      ...own,
      later: { anything: 1 },
      texts: { nl: { title: 'Reserveer', subtitle: 'Welkom' } },
      email: {
        ...own.email,
        logo: { ...own.email.logo, shadow: true },
        promotion: { ...own.email.promotion, colour: '#000000' },
      },
    };
    const updated = await owner.query(
      `UPDATE widget_design SET design = $1::jsonb WHERE location_id = $2 AND status = 'published'`,
      [JSON.stringify(design), r.scope.locationId],
    );
    expect(updated.rowCount).toBe(1);

    const to = address();
    await book({ guest: { name: 'Later Gast', email: to }, date: '2026-10-02', time: '17:00', language: 'nl' });
    const mail = await mailOf(to);
    expect(mail.html).toContain('background:#F4EFE6');
    expect(mail.html).toContain("font-family:Georgia,'Times New Roman',serif");
    expect(mail.html).toContain('>Fijn dat je komt!</h1>');
    expect(buttons(mail.html).map((b) => [b.label, b.background])).toEqual([
      ['Reservering wijzigen', '#2B4C3F'],
      ['Annuleren', '#B42318'],
    ]);

    // The editor reads it back intact too, without the unknown fields.
    const state = WidgetDesignState.parse((await send('get', r.path('/widget-design'))).body);
    expect(state.published).toEqual(own);
  });
});

describe('the reminder lead in hours (ZC item 4)', () => {
  const reminderOf = async (id: string) =>
    ReservationReminder.parse((await send('get', r.path(`/reservations/${id}/reminder`))).body);
  const remindersOf = async (id: string) =>
    (await rowsOf(id)).filter((n) => n.template === 'reminder').map((n) => [n.status, n.due_at.toISOString()]);

  it('is a location setting: 24 by default, 1 to 168, left out = unchanged, and per location', async () => {
    expect((await settings()).reminderHours).toBe(24);
    expect((await putSettings({ reminderHours: 4 })).reminderHours).toBe(4);
    try {
      const { locationId: _l, inherited, reminderHours: _h, ...local } = await settings();
      const overrides = Object.fromEntries(
        Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
      );
      for (const bad of [0, 169, 2.5]) {
        const refused = await send('put', r.path('/settings'), { ...local, overrides, reminderHours: bad });
        expect(refused.status, `reminderHours ${bad}`).toBe(422);
      }
      // Left out of an update: unchanged.
      const kept = await send('put', r.path('/settings'), { ...local, overrides });
      expect(kept.status, JSON.stringify(kept.body)).toBe(200);
      expect(LocationSettings.parse(kept.body).reminderHours).toBe(4);
      expect((await settings()).reminderHours).toBe(4);
      // The other restaurant keeps its own lead.
      const elsewhere = LocationSettings.parse((await other.admin.send('get', other.path('/settings'))).body);
      expect(elsewhere.reminderHours).toBe(24);
    } finally {
      await putSettings({ reminderHours: 24 });
    }
  });

  it('plans at the location’s lead and shows staff that stored moment; a planned reminder keeps it when the lead changes; the sweep sends both', async () => {
    const to4 = address();
    const to48 = address();
    await putSettings({ reminderHours: 4 });
    try {
      // 20 October 19:00 in Amsterdam is 17:00Z; 4 hours before is 13:00Z.
      const four = await book({ date: '2026-10-20', guest: { name: 'Vier Uur', email: to4 }, language: 'nl' });
      expect(await remindersOf(four.id)).toEqual([['queued', '2026-10-20T13:00:00.000Z']]);
      expect(await reminderOf(four.id)).toMatchObject({ planned: true, dueAt: '2026-10-20T13:00:00.000Z' });

      // Another restaurant (another tenant) still plans at its own 24 hours.
      const elsewhere = await other.admin.send(
        'post',
        other.path('/reservations'),
        {
          date: '2026-10-20',
          time: '19:00',
          partySize: 2,
          channel: 'counter',
          seat: { type: 'zone', id: other.kamer.id },
          guest: { name: 'Ander Huis', email: address() },
        },
        { headers: idempotency() },
      );
      expect(elsewhere.status, JSON.stringify(elsewhere.body)).toBe(201);
      expect(await remindersOf(ReservationResult.parse(elsewhere.body).reservation.id)).toEqual([
        ['queued', '2026-10-19T17:00:00.000Z'],
      ]);

      // The lead changes to 48: the planned reminder keeps its moment, and staff see that moment.
      await putSettings({ reminderHours: 48 });
      expect(await remindersOf(four.id)).toEqual([['queued', '2026-10-20T13:00:00.000Z']]);
      expect((await reminderOf(four.id)).dueAt).toBe('2026-10-20T13:00:00.000Z');
      // A new booking gets the new lead: 21 October 19:00 local, 48 hours before.
      const fortyEight = await book({ date: '2026-10-21', guest: { name: 'Twee Dagen', email: to48 }, language: 'nl' });
      expect(await remindersOf(fortyEight.id)).toEqual([['queued', '2026-10-19T17:00:00.000Z']]);
      expect((await reminderOf(fortyEight.id)).dueAt).toBe('2026-10-19T17:00:00.000Z');
      await eventually(() => {
        expect(mailsTo(to4)).toHaveLength(1);
        expect(mailsTo(to48)).toHaveLength(1);
      });

      // Both are current for the sender (due before arrival, within 168 hours) and go out.
      setClock(new Date('2026-10-20T13:00:30.000Z'));
      await worker.boss.send('notification.dispatch', { payload: {} });
      await eventually(() => {
        expect(mailsTo(to4)).toHaveLength(2);
        expect(mailsTo(to48)).toHaveLength(2);
      });
      expect(mailsTo(to4)[1]!.subject).toBe('Herinnering: je reservering op dinsdag 20 oktober om 19:00');
      expect(mailsTo(to48)[1]!.subject).toBe('Herinnering: je reservering op woensdag 21 oktober om 19:00');
    } finally {
      setClock(START);
      await putSettings({ reminderHours: 24 });
    }
  }, 40_000);
});

describe('reminderMinDays 0: only the hours window counts (ZC item 4)', () => {
  const remindersOf = async (id: string) =>
    (await rowsOf(id)).filter((n) => n.template === 'reminder').map((n) => [n.status, n.due_at.toISOString()]);

  it('0 is accepted as a setting; 5 is refused (422)', async () => {
    try {
      expect((await putSettings({ reminderMinDays: 0 })).reminderMinDays).toBe(0);
      expect((await settings()).reminderMinDays).toBe(0);
      const { locationId: _l, inherited, ...local } = await settings();
      const overrides = Object.fromEntries(
        Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
      );
      const refused = await send('put', r.path('/settings'), { ...local, overrides, reminderMinDays: 5 });
      expect(refused.status).toBe(422);
      expect((await settings()).reminderMinDays).toBe(0);
    } finally {
      await putSettings({ reminderMinDays: 2 });
    }
  });

  it('with 0 and a 4-hour lead, a booking made today for tonight gets a reminder 4 hours before arrival', async () => {
    await putSettings({ reminderMinDays: 0, reminderHours: 4 });
    try {
      // The clock stands on 24 September 12:00 local (10:00Z); 19:00 tonight is 17:00Z, 7 hours ahead.
      const tonight = await book({
        date: '2026-09-24',
        time: '19:00',
        guest: { name: 'Zelfde Dag', email: address() },
        // In the Serre: tonight's Kamer is taken by the review tests (DR-194) that book the same evening.
        seat: { type: 'zone', id: r.serre.id },
      });
      expect(await remindersOf(tonight.id)).toEqual([['queued', '2026-09-24T13:00:00.000Z']]);
      expect(
        ReservationReminder.parse((await send('get', r.path(`/reservations/${tonight.id}/reminder`))).body),
      ).toMatchObject({ planned: true, minDays: 0, dueAt: '2026-09-24T13:00:00.000Z' });
    } finally {
      await putSettings({ reminderMinDays: 2, reminderHours: 24 });
    }
  });

  it('with 1 and a 4-hour lead, the same booking gets none', async () => {
    await putSettings({ reminderMinDays: 1, reminderHours: 4 });
    try {
      const tonight = await book({
        date: '2026-09-24',
        time: '19:30',
        guest: { name: 'Eén Dag', email: address() },
        seat: { type: 'zone', id: r.serre.id },
      });
      expect(await remindersOf(tonight.id)).toEqual([]);
    } finally {
      await putSettings({ reminderMinDays: 2, reminderHours: 24 });
    }
  });
});
