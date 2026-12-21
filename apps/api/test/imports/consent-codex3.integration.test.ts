import type { INestApplication } from '@nestjs/common';
import {
  classifyRecipient,
  consentOptOuts,
  createDatabase,
  type Database,
  anonymiseOrganisation,
  locationGuests,
  type MailTransport,
  NotificationPlanner,
  NotificationSender,
  sendCampaignBatch,
  smsOptedOut,
  withTenantContext,
} from '@guestit/backend';
import type { Logger } from '@guestit/observability/node';
import { PublicUnsubscribe } from '@guestit/contracts';
import { sql } from 'kysely';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { GuestLinker } from '../../src/modules/guests/guest-linker';
import { MarketingPublicService } from '../../src/modules/marketing/marketing-public.service';
import { content } from '../marketing/marketing-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { FakeSmsTransport, PUBLIC_BASE_URL } from '../support/test-worker';

// DR-194 (j), the Codex review of 0fb2c210 (round 3 on import-complete): an
// opt-out stays with the contact it was given for, and the last check before
// a campaign message leaves reads the same organisation-wide decision as the
// audience. Invented data; the phone numbers are fixture numbers of the
// repository. Each test has its own organisation.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Logger;
const clock = new FakeClock(new Date('2026-12-20T10:00:00.000Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

type Event = { kind: string; granted: boolean; source: string; at: string };

/** A guest of the location written as the migration owner, with its consent events. */
async function guest(
  r: Restaurant,
  profile: { name: string; email?: string | null; phone?: string | null; archived?: boolean },
  ...events: Event[]
): Promise<string> {
  const org = r.scope.organisationId;
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, first_name, email, phone, archived_at)
     VALUES ($1, $2, $2, $3, $4, $5) RETURNING id`,
    [org, profile.name, profile.email ?? null, profile.phone ?? null, profile.archived ? '2026-07-01T10:00:00Z' : null],
  );
  const id = rows[0]!.id;
  if (!profile.archived) {
    await owner.query(
      `INSERT INTO guest_location_data (organisation_id, location_id, guest_id, visits, tags)
       VALUES ($1, $2, $3, 1, '{}')`,
      [org, r.scope.locationId, id],
    );
  }
  for (const event of events) await consent(r, id, event);
  return id;
}

/** A consent event for the profile's contact at that moment (every writer records its contact; A). */
async function consent(r: Restaurant, guestId: string, event: Event) {
  await owner.query(
    `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
     SELECT $1, g.id, $3, $4, $5, $6, consent_email_key(g.email_key), consent_phone_key(g.phone)
       FROM guest g WHERE g.id = $2`,
    [r.scope.organisationId, guestId, event.kind, event.granted, event.source, event.at],
  );
}

const no = (kind: string, at = '2026-06-01T10:00:00Z'): Event => ({ kind, granted: false, source: 'unsubscribe', at });
const yes = (kind: string, at = '2026-08-01T10:00:00Z', source = 'booking'): Event => ({
  kind,
  granted: true,
  source,
  at,
});

/** A finished visit within the last 24 months (soft opt-in). */
async function visit(r: Restaurant, guestId: string) {
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                              party_size, zone_id, booking_status, visit_status, channel, source, guest_id,
                              seated_at, left_at, arrived_at, guest_name)
     VALUES ($1, $2, '2026-11-01T18:00:00Z', '2026-11-01', 'Europe/Amsterdam', 90, 2, $3, 'confirmed', 'done',
             'counter', 'phone', $4, '2026-11-01T18:00:00Z', '2026-11-01T19:30:00Z', '2026-11-01T18:00:00Z', 'Gast')`,
    [r.scope.organisationId, r.scope.locationId, r.kamer.id, guestId],
  );
}

/** The audience reader's decision for one guest of the location. */
async function decide(r: Restaurant, guestId: string, channel: 'email' | 'sms', softOptIn = false) {
  return withTenantContext(worker, r.scope, async (trx) => {
    const found = (await locationGuests(trx, r.scope.organisationId, r.scope.locationId)).find(
      (g) => g.id === guestId,
    )!;
    return classifyRecipient(found, softOptIn, clock.now(), channel);
  });
}

/** Staff save the profile (PUT) with this email and phone. */
async function put(r: Restaurant, id: string, body: { email: string | null; phone: string | null }) {
  const { rows } = await owner.query<{ version: number; name: string }>(
    `SELECT version, name FROM guest WHERE id = $1`,
    [id],
  );
  const res = await r.admin.send(
    'put',
    `/orgs/${r.scope.organisationId}/guests/${id}`,
    { name: rows[0]!.name, version: rows[0]!.version, ...body },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

describe('point 1: an opt-out stays with the contact it was given for', () => {
  it('the old address and number keep their opt-out after a contact change; the new ones do not inherit it', async () => {
    const r = await restaurant(app, 'codex3-1-keys');
    const org = r.scope.organisationId;
    await owner.query(`INSERT INTO marketing_settings (organisation_id, soft_opt_in) VALUES ($1, true)`, [org]);
    // Ada opted out of marketing e-mail and SMS in June, at her old address and number.
    const ada = await guest(
      r,
      { name: 'Ada', email: 'ada@example.test', phone: '+31612345002' },
      no('marketing'),
      no('marketing_sms'),
    );
    // Staff change both (no consent in force: nothing is withdrawn).
    await put(r, ada, { email: 'ada.nieuw@example.test', phone: '+31612345003' });
    expect((await owner.query(`SELECT 1 FROM consent_event WHERE source = 'contact_changed'`)).rowCount).toBe(0);

    // Bob now has Ada's old address and number (an older SMS yes, a recent visit for soft opt-in).
    const bob = await guest(
      r,
      { name: 'Bob', email: 'ada@example.test', phone: '+31612345002' },
      yes('marketing_sms', '2026-05-01T10:00:00Z'),
    );
    await visit(r, bob);
    // Cor has Ada's new number, with an SMS yes from before Ada's no.
    const cor = await guest(r, { name: 'Cor', phone: '+31612345003' }, yes('marketing_sms', '2026-05-01T10:00:00Z'));

    expect(await decide(r, bob, 'email', true)).toEqual({ send: false, reason: 'unsubscribed' });
    expect(await decide(r, bob, 'sms')).toEqual({ send: false, reason: 'unsubscribed' });
    expect(await decide(r, cor, 'sms')).toMatchObject({ send: true });

    // The import's check and the sender's check read the same keys.
    const optOuts = await withTenantContext(worker, r.scope, (trx) =>
      consentOptOuts(trx, org, {
        emails: ['ada@example.test', 'ada.nieuw@example.test'],
        phones: ['+31612345002', '+31612345003'],
      }),
    );
    expect([...optOuts.emails.keys()]).toEqual(['ada@example.test']);
    expect([...optOuts.phones.keys()]).toEqual(['+31612345002']);
    await withTenantContext(worker, r.scope, async (trx) => {
      expect(await smsOptedOut(trx, org, '+31612345002', bob, 'marketing_sms')).toBe(true);
      expect(await smsOptedOut(trx, org, '+31612345003', cor, 'marketing_sms')).toBe(false);
    });
  });
});

const mails: string[] = [];
const mailTexts: string[] = [];
const mail: MailTransport = {
  provider: 'test',
  send: (message) => {
    mails.push(message.to);
    mailTexts.push(message.text);
    return Promise.resolve();
  },
};
const sms = new FakeSmsTransport();

/** The batch's job queue: the test delivers the message itself (delivered). */
const noQueue = { enqueue: () => Promise.resolve() } as unknown as ConstructorParameters<typeof NotificationPlanner>[0];

/** A campaign message to the guest, queued as the batch queues it (status sending, a recipient, a notification). */
async function queued(r: Restaurant, guestId: string, channel: 'email' | 'sms'): Promise<string> {
  const org = r.scope.organisationId;
  const campaign = (
    await owner.query<{ id: string }>(
      `INSERT INTO marketing_campaign (organisation_id, location_id, name, status, default_language, channel, content,
                                       sms_content, scheduled_at, next_batch_at, started_at)
       VALUES ($1, $2, 'Winter', 'sending', 'nl', $3, $4, $5, $6, $6, $6) RETURNING id`,
      [
        org,
        r.scope.locationId,
        channel,
        JSON.stringify(channel === 'email' ? content : {}),
        channel === 'sms' ? JSON.stringify({ nl: { text: 'Hoi {firstname}, vrijdag oesteravond!' } }) : null,
        '2026-12-20T09:00:00Z',
      ],
    )
  ).rows[0]!.id;
  const recipient = (
    await owner.query<{ id: string }>(
      `INSERT INTO marketing_recipient (organisation_id, location_id, campaign_id, guest_id, language, basis, status,
                                        consent_event_id)
       SELECT $1, $2, $3, $4, 'nl', 'consent', 'queued',
              (SELECT id FROM consent_event WHERE guest_id = $4 AND granted ORDER BY occurred_at DESC, id DESC LIMIT 1)
       RETURNING id`,
      [org, r.scope.locationId, campaign, guestId],
    )
  ).rows[0]!.id;
  const { rows } = await owner.query<{ email: string | null; phone: string | null }>(
    `SELECT email, phone FROM guest WHERE id = $1`,
    [guestId],
  );
  const planned = await withTenantContext(worker, r.scope, (trx) =>
    new NotificationPlanner(noQueue, { sms: true }).marketing(
      trx,
      r.scope,
      {
        marketingRecipientId: recipient,
        language: 'nl',
        email: rows[0]!.email,
        channel,
        phone: rows[0]!.phone,
        segments: 1,
      },
      clock.now(),
    ),
  );
  return planned.notificationId;
}

/** The delivery worker's send of a queued message, with its outcome and skip reason. */
async function delivered(r: Restaurant, notificationId: string) {
  const sender = new NotificationSender(worker, mail, { publicBaseUrl: PUBLIC_BASE_URL, now: () => clock.now(), sms });
  const outcome = await sender.deliver(
    { organisationId: r.scope.organisationId, locationId: r.scope.locationId } as Parameters<
      NotificationSender['deliver']
    >[0],
    notificationId,
    1,
  );
  const { rows } = await owner.query<{ skip_reason: string | null }>(
    `SELECT skip_reason FROM notification WHERE id = $1`,
    [notificationId],
  );
  return { outcome, skipReason: rows[0]!.skip_reason };
}

describe('point 2: the last check before a campaign e-mail leaves reads the address-wide decision', () => {
  it('an opt-out on another profile between queueing and sending stops the e-mail', async () => {
    const r = await restaurant(app, 'codex3-2-delivery');
    const bea = await guest(r, { name: 'Bea', email: 'bea@example.test' }, yes('marketing'));
    const dirk = await guest(r, { name: 'Dirk', email: 'dirk@example.test' }, yes('marketing'));
    const toBea = await queued(r, bea, 'email');
    const toDirk = await queued(r, dirk, 'email');
    // After the batch queued the e-mail, Bea's old (archived) profile with the same address unsubscribes.
    await guest(
      r,
      { name: 'Bea Oud', email: 'bea@example.test', archived: true },
      no('marketing', clock.now().toISOString()),
    );

    expect(await delivered(r, toBea)).toEqual({ outcome: 'skipped', skipReason: 'opted_out' });
    expect(mails).not.toContain('bea@example.test');
    // The other guest's e-mail leaves as before.
    expect(await delivered(r, toDirk)).toEqual({ outcome: 'sent', skipReason: null });
    expect(mails).toContain('dirk@example.test');
  });
});

describe('point 3: a changed e-mail address withdraws no SMS consent', () => {
  it('an explicit SMS yes still sends after the address changed, at the audience and at delivery', async () => {
    const r = await restaurant(app, 'codex3-3-sms');
    const eva = await guest(
      r,
      { name: 'Eva', email: 'eva@example.test', phone: '+31612345002' },
      yes('marketing'),
      yes('marketing_sms'),
    );
    await put(r, eva, { email: 'eva.nieuw@example.test', phone: '+31612345002' });
    expect(await decide(r, eva, 'email')).toEqual({ send: false, reason: 'unsubscribed' });
    expect(await decide(r, eva, 'sms')).toMatchObject({ send: true });
    expect(await delivered(r, await queued(r, eva, 'sms'))).toEqual({ outcome: 'sent', skipReason: null });
    expect(sms.to('+31612345002')).toHaveLength(1);
  });

  it('a general marketing yes keeps counting for SMS after the address changed', async () => {
    const r = await restaurant(app, 'codex3-3-general');
    const fien = await guest(r, { name: 'Fien', email: 'fien@example.test', phone: '+31612345003' }, yes('marketing'));
    expect(await decide(r, fien, 'sms')).toMatchObject({ send: true });
    await put(r, fien, { email: 'fien.nieuw@example.test', phone: '+31612345003' });
    expect(await decide(r, fien, 'email')).toEqual({ send: false, reason: 'unsubscribed' });
    expect(await decide(r, fien, 'sms')).toMatchObject({ send: true });
  });
});

describe('point 4: a number opt-out is weighed against the consent that counts for marketing SMS', () => {
  it('a later general marketing yes on the profile counts again over an older opt-out of the number', async () => {
    const r = await restaurant(app, 'codex3-4-general');
    await guest(r, { name: 'Gijs Oud', phone: '+31612345002', archived: true }, no('marketing_sms'));
    const gijs = await guest(r, { name: 'Gijs', phone: '+31612345002' }, yes('marketing', '2026-09-01T10:00:00Z'));
    expect(await decide(r, gijs, 'sms')).toMatchObject({ send: true });
  });

  it('a later service-SMS yes does not mask an opt-out of the number after the marketing-SMS yes', async () => {
    const r = await restaurant(app, 'codex3-4-service');
    await guest(r, { name: 'Hans Oud', phone: '+31612345002', archived: true }, no('marketing_sms'));
    const hans = await guest(
      r,
      { name: 'Hans', phone: '+31612345002' },
      yes('marketing_sms', '2026-05-01T10:00:00Z'),
      yes('sms', '2026-09-01T10:00:00Z'),
    );
    expect(await decide(r, hans, 'sms')).toEqual({ send: false, reason: 'unsubscribed' });
  });
});

// The lead, 2026-12-20 (DR-194 (j) 9): a `contact_changed` withdrawal is no organisation-wide no.
describe('a changed contact withdraws only its own profile consent', () => {
  it('a corrected address or number leaves a yes on another profile with the old one in force', async () => {
    const r = await restaurant(app, 'codex3-5-typo');
    const org = r.scope.organisationId;
    const ida = await guest(
      r,
      { name: 'Ida', email: 'ida@exampel.test', phone: '+31612345002' },
      yes('marketing'),
      yes('marketing_sms'),
    );
    // Staff correct a typo in the address and replace the number: Ida's own consent of both ends.
    await put(r, ida, { email: 'ida@example.test', phone: '+31612345003' });
    expect(await decide(r, ida, 'email')).toEqual({ send: false, reason: 'unsubscribed' });
    expect(await decide(r, ida, 'sms')).toEqual({ send: false, reason: 'unsubscribed' });
    // Jan has the old address and number now, with his own explicit yes from before the correction.
    const jan = await guest(
      r,
      { name: 'Jan', email: 'ida@exampel.test', phone: '+31612345002' },
      yes('marketing'),
      yes('marketing_sms'),
    );
    expect(await decide(r, jan, 'email')).toMatchObject({ send: true });
    expect(await decide(r, jan, 'sms')).toMatchObject({ send: true });
    const optOuts = await withTenantContext(worker, r.scope, (trx) =>
      consentOptOuts(trx, org, { emails: ['ida@exampel.test'], phones: ['+31612345002'] }),
    );
    expect(optOuts.emails.size + optOuts.phones.size).toBe(0);
    // At send time too.
    expect(await delivered(r, await queued(r, jan, 'email'))).toEqual({ outcome: 'sent', skipReason: null });
    expect(await delivered(r, await queued(r, jan, 'sms'))).toEqual({ outcome: 'sent', skipReason: null });
  });
});

/** The batch's recheck of a pending recipient of a sending campaign: its status and skip reason afterwards. */
async function batched(r: Restaurant, guestId: string, channel: 'email' | 'sms') {
  const org = r.scope.organisationId;
  const campaign = (
    await owner.query<{ id: string }>(
      `INSERT INTO marketing_campaign (organisation_id, location_id, name, status, default_language, channel, content,
                                       sms_content, scheduled_at, next_batch_at, started_at)
       VALUES ($1, $2, 'Lente', 'sending', 'nl', $3, $4, $5, $6, $6, $6) RETURNING id`,
      [
        org,
        r.scope.locationId,
        channel,
        JSON.stringify(channel === 'email' ? content : {}),
        channel === 'sms' ? JSON.stringify({ nl: { text: 'Hoi {firstname}, vrijdag oesteravond!' } }) : null,
        '2026-12-20T09:00:00Z',
      ],
    )
  ).rows[0]!.id;
  await owner.query(
    `INSERT INTO marketing_recipient (organisation_id, location_id, campaign_id, guest_id, language, basis, status,
                                      consent_event_id)
     SELECT $1, $2, $3, $4, 'nl', 'consent', 'pending',
            (SELECT id FROM consent_event WHERE guest_id = $4 AND granted ORDER BY occurred_at DESC, id DESC LIMIT 1)`,
    [org, r.scope.locationId, campaign, guestId],
  );
  await sendCampaignBatch(
    worker,
    new NotificationPlanner(noQueue, { sms: true }),
    r.scope,
    campaign,
    clock.now(),
    quiet,
  );
  const { rows } = await owner.query<{ status: string; skip_reason: string | null }>(
    `SELECT status, skip_reason FROM marketing_recipient WHERE campaign_id = $1`,
    [campaign],
  );
  return rows[0]!;
}

// The Codex review of 221fb1e3, point 2 (the lead, 2026-12-20): a yes counts only for the contact it was given
// for; no order of contact changes revives it.
describe('round 4, point 2: a yes counts only for its own contact', () => {
  it('after an address change and then a phone change, the old general yes sends no SMS to the new number', async () => {
    const r = await restaurant(app, 'codex4-2-sequence');
    const nora = await guest(r, { name: 'Nora', email: 'nora@example.test', phone: '+31612345002' }, yes('marketing'));
    expect(await decide(r, nora, 'sms')).toMatchObject({ send: true });
    // First the address (the e-mail yes is withdrawn), then the number: the second edit withdraws the old number's
    // SMS yes (contact_changed; the final Codex review of the assembled branch, 190009de).
    await put(r, nora, { email: 'nora.nieuw@example.test', phone: '+31612345002' });
    expect(await decide(r, nora, 'sms')).toMatchObject({ send: true });
    const toOld = await queued(r, nora, 'sms');
    await put(r, nora, { email: 'nora.nieuw@example.test', phone: '+31612345003' });
    // The audience, the batch and the delivery worker: the yes was for the old number.
    expect(await decide(r, nora, 'sms')).toEqual({ send: false, reason: 'unsubscribed' });
    expect(await batched(r, nora, 'sms')).toEqual({ status: 'skipped', skip_reason: 'unsubscribed' });
    expect(await delivered(r, toOld)).toEqual({ outcome: 'skipped', skipReason: 'opted_out' });
    expect(sms.to('+31612345003')).toHaveLength(0);
  });
});

// The Codex review of 221fb1e3, point 4: the delivery worker decides as the audience does (mayMarket, with the
// same consent facts), also for the SMS opt-outs of the number.
describe('round 4, point 4: audience and delivery agree on SMS', () => {
  it('an older opt-out of the number on another profile, then a general yes here: the audience and delivery send', async () => {
    const r = await restaurant(app, 'codex4-4-agree');
    await guest(r, { name: 'Ole Oud', phone: '+31612345002', archived: true }, no('marketing_sms'));
    const pim = await guest(r, { name: 'Pim', phone: '+31612345002' }, yes('marketing', '2026-09-01T10:00:00Z'));
    expect(await decide(r, pim, 'sms')).toMatchObject({ send: true });
    expect(await delivered(r, await queued(r, pim, 'sms'))).toEqual({ outcome: 'sent', skipReason: null });
  });

  it('a STOP of the number on another profile: the audience and delivery both leave the guest out', async () => {
    const r = await restaurant(app, 'codex4-4-stop');
    await guest(r, { name: 'Ruud Oud', phone: '+31612345003', archived: true }, no('sms'));
    const sam = await guest(r, { name: 'Sam', phone: '+31612345003' }, yes('marketing', '2026-09-01T10:00:00Z'));
    expect(await decide(r, sam, 'sms')).toEqual({ send: false, reason: 'unsubscribed' });
    expect(await delivered(r, await queued(r, sam, 'sms'))).toEqual({ outcome: 'skipped', skipReason: 'opted_out' });
  });
});

// The Codex review of 9ce42f96, point 4 (the lead, 2026-12-20, B): a yes counts only for its own contact key,
// never through the profile; a no counts for its key and for its profile.
describe('round 5, B: a yes for another number never lifts a STOP', () => {
  it('a STOP from number A, then a service yes for number B on the same profile: no SMS to A', async () => {
    const r = await restaurant(app, 'codex5-b-stop');
    const org = r.scope.organisationId;
    const tom = await guest(r, { name: 'Tom', phone: '+31612345002' }, no('sms', '2026-09-01T10:00:00Z'));
    // Tom moves to number B and says yes to service SMS there; a booking of his still carries number A.
    await owner.query(`UPDATE guest SET phone = '+31612345003' WHERE id = $1`, [tom]);
    await consent(r, tom, yes('sms', '2026-10-01T10:00:00Z'));
    await withTenantContext(worker, r.scope, async (trx) => {
      expect(await smsOptedOut(trx, org, '+31612345002', tom)).toBe(true);
      expect(await smsOptedOut(trx, org, '+31612345003', tom)).toBe(false);
    });
  });

  it("a marketing-SMS yes for another number does not outweigh the number's opt-out", async () => {
    const r = await restaurant(app, 'codex5-b-weigh');
    await guest(r, { name: 'Vera Oud', phone: '+31612345003', archived: true }, no('marketing_sms'));
    // Wim's general yes was given for number A; he has number B now, which another profile opted out of.
    const wim = await guest(r, { name: 'Wim', phone: '+31612345002' }, yes('marketing', '2026-09-01T10:00:00Z'));
    await owner.query(`UPDATE guest SET phone = '+31612345003' WHERE id = $1`, [wim]);
    await consent(r, wim, yes('marketing_sms', '2026-05-01T10:00:00Z'));
    expect(await decide(r, wim, 'sms')).toEqual({ send: false, reason: 'unsubscribed' });
  });
});

// The Codex review of 9ce42f96, points 2 and 3 (the lead, 2026-12-20, A): the trigger fills no key; every writer
// records the contact it acted on, and a yes without the key of its channel is refused.
describe('round 5, A: every writer records the contact it acted on', () => {
  const book = (r: Restaurant, contact: { email?: string; phone?: string }) =>
    withTenantContext(worker, r.scope, (trx) =>
      app
        .get(GuestLinker)
        .link(
          trx,
          r.scope.organisationId,
          { name: 'Gast', ...contact, marketingConsent: true },
          { language: 'nl', actor: { actorType: 'guest', actorId: null }, now: clock.now(), consentSource: 'booking' },
        ),
    );

  it('a booking without a phone number gives no SMS yes for the number on the profile', async () => {
    const r = await restaurant(app, 'codex5-a-nophone');
    const ria = await guest(r, { name: 'Ria', email: 'ria@example.test', phone: '+31612345002' });
    expect((await book(r, { email: 'ria@example.test' })).guestId).toBe(ria);
    expect(await decide(r, ria, 'email')).toMatchObject({ send: true });
    expect(await decide(r, ria, 'sms')).toEqual({ send: false, reason: 'no_consent' });
  });

  it("a booking with another phone number gives no SMS yes for the profile's number", async () => {
    const r = await restaurant(app, 'codex5-a-otherphone');
    const rik = await guest(r, { name: 'Rik', email: 'rik@example.test', phone: '+31612345002' });
    expect((await book(r, { email: 'rik@example.test', phone: '+31612345003' })).guestId).toBe(rik);
    const { rows } = await owner.query<{ phone_key: string | null; booked: string }>(
      `SELECT phone_key, consent_phone_key('+31612345003') AS booked FROM consent_event WHERE guest_id = $1`,
      [rik],
    );
    expect(rows[0]!.phone_key).toBe(rows[0]!.booked);
    expect(await decide(r, rik, 'sms')).toEqual({ send: false, reason: 'no_consent' });
  });

  it('an unsubscribe after an address change binds the address the campaign went to', async () => {
    const r = await restaurant(app, 'codex5-a-unsubscribe');
    const org = r.scope.organisationId;
    const lea = await guest(r, { name: 'Lea', email: 'lea@example.test' }, yes('marketing'));
    const note = await queued(r, lea, 'email');
    expect((await delivered(r, note)).outcome).toBe('sent');
    const token = /unsubscribe\/([A-Za-z0-9_-]{22})/.exec(mailTexts.at(-1)!)![1]!;
    // Staff replace the address; the consent for the old one is withdrawn on this profile (contact_changed).
    await put(r, lea, { email: 'lea.nieuw@example.test', phone: null });
    // Another profile with the old address and a yes of its own.
    const oud = await guest(r, { name: 'Lea Oud', email: 'lea@example.test' }, yes('marketing'));
    const { rows } = await owner.query<{ recipient_id: string }>(
      `SELECT recipient_id FROM marketing_unsubscribe_token WHERE organisation_id = $1`,
      [org],
    );
    await app
      .get(MarketingPublicService)
      .unsubscribe({ organisationId: org, locationId: r.scope.locationId, recipientId: rows[0]!.recipient_id }, token);
    expect(await decide(r, oud, 'email')).toEqual({ send: false, reason: 'unsubscribed' });
  });

  // Codex review of 14851207, point 2: the page (GET) reads the same contact as the button (POST).
  it('the unsubscribe page after an address change offers the button, and confirming unsubscribes', async () => {
    const r = await restaurant(app, 'codex6-a-page');
    const pia = await guest(r, { name: 'Pia', email: 'pia@example.test' }, yes('marketing'));
    expect((await delivered(r, await queued(r, pia, 'email'))).outcome).toBe('sent');
    const token = /unsubscribe\/([A-Za-z0-9_-]{22})/.exec(mailTexts.at(-1)!)![1]!;
    await put(r, pia, { email: 'pia.nieuw@example.test', phone: null });
    const opened = await request(app.getHttpServer()).get(`/public/unsubscribe/${token}`);
    expect(opened.status).toBe(200);
    expect(PublicUnsubscribe.parse(opened.body).state).toBe('subscribed');
    // The lead, 2026-12-21: the holder of the old address sees nothing of the new one.
    expect(PublicUnsubscribe.parse(opened.body).addressMasked).toBeNull();
    expect(JSON.stringify(opened.body)).not.toContain('nieuw');
    const confirmed = await request(app.getHttpServer()).post(`/public/unsubscribe/${token}`);
    expect(confirmed.status).toBe(200);
    expect(PublicUnsubscribe.parse(confirmed.body).state).toBe('unsubscribed');
    const again = await request(app.getHttpServer()).get(`/public/unsubscribe/${token}`);
    expect(PublicUnsubscribe.parse(again.body).state).toBe('unsubscribed');
  });

  /** A sent campaign e-mail's unsubscribe link for this recipient: keyed by the profile's address, or without a key. */
  let links = 0;
  async function link(r: Restaurant, guestId: string, key: 'address' | null): Promise<string> {
    const org = r.scope.organisationId;
    const token = `CodexLink${String((links += 1)).padStart(13, '0')}`;
    const consentEvent = (
      await owner.query<{ id: string }>(
        `SELECT id FROM consent_event WHERE guest_id = $1 AND granted ORDER BY occurred_at DESC LIMIT 1`,
        [guestId],
      )
    ).rows[0]?.id;
    await owner.query(
      `WITH c AS (
         INSERT INTO marketing_campaign (organisation_id, location_id, name, status, default_language, channel, content,
                                         scheduled_at, next_batch_at, started_at)
         VALUES ($1, $2, 'Lente', 'sending', 'nl', 'email', $5, now(), now(), now()) RETURNING id
       ), m AS (
         INSERT INTO marketing_recipient (organisation_id, location_id, campaign_id, guest_id, language, basis, status,
                                          consent_event_id)
         SELECT $1, $2, c.id, $3, 'nl', CASE WHEN $4::uuid IS NULL THEN 'soft_opt_in' ELSE 'consent' END, 'queued', $4
           FROM c RETURNING id
       )
       INSERT INTO marketing_unsubscribe_token (token_hash, organisation_id, location_id, recipient_id, created_at,
                                                contact_key)
       SELECT sha256(convert_to($6, 'UTF8')), $1, $2, m.id, now(),
              CASE WHEN $7 THEN (SELECT consent_email_key(g.email_key) FROM guest g WHERE g.id = $3) END
         FROM m`,
      [org, r.scope.locationId, guestId, consentEvent ?? null, JSON.stringify(content), token, key === 'address'],
    );
    return token;
  }
  const page = async (token: string) => {
    const res = await request(app.getHttpServer()).get(`/public/unsubscribe/${token}`);
    expect(res.status).toBe(200);
    return PublicUnsubscribe.parse(res.body);
  };
  const confirm = async (token: string) => {
    const res = await request(app.getHttpServer()).post(`/public/unsubscribe/${token}`);
    expect(res.status).toBe(200);
    return PublicUnsubscribe.parse(res.body);
  };

  // Codex review of 796b08d2, point 1: a link from before the contact was kept on it.
  // DR-194 (j) 17, the safety net (the lead, 2026-12-21): the no of a legacy link arrives without a key, so the
  // trigger gives it the key of the profile's current address; it binds that address too (blocks too much, never
  // too little). The page still shows no address.
  it('a link without a contact key shows no address, and its opt-out binds the profile and its current address', async () => {
    const r = await restaurant(app, 'codex7-1-legacy');
    const tia = await guest(r, { name: 'Tia', email: 'tia@example.test' }, yes('marketing'));
    const token = await link(r, tia, null);
    expect(await page(token)).toMatchObject({ state: 'subscribed', addressMasked: null });
    expect((await confirm(token)).state).toBe('unsubscribed');
    const { rows } = await owner.query<{ email_key: string | null; phone_key: string | null }>(
      `SELECT email_key, phone_key FROM consent_event WHERE guest_id = $1 AND source = 'unsubscribe'`,
      [tia],
    );
    const current = await owner.query<{ key: string }>(
      `SELECT consent_email_key(email_key) AS key FROM guest WHERE id = $1`,
      [tia],
    );
    expect(rows).toEqual([{ email_key: current.rows[0]!.key, phone_key: null }]);
    expect((await page(token)).state).toBe('unsubscribed');
  });

  // Codex review of 796b08d2, point 2: unsubscribing is always possible; "unsubscribed" only after an explicit no.
  it('a soft opt-in recipient without any consent event gets the button, and confirming unsubscribes', async () => {
    const r = await restaurant(app, 'codex7-2-soft');
    const uri = await guest(r, { name: 'Uri', email: 'uri@example.test' });
    const token = await link(r, uri, 'address');
    expect((await page(token)).state).toBe('subscribed');
    expect((await confirm(token)).state).toBe('unsubscribed');
    expect((await page(token)).state).toBe('unsubscribed');
  });

  it('a yes on a profile merged away since gets the button on the surviving profile, and confirming unsubscribes', async () => {
    const r = await restaurant(app, 'codex7-2-merged');
    const oud = await guest(r, { name: 'Wes Oud', email: 'wes@example.test' }, yes('marketing'));
    const wes = await guest(r, { name: 'Wes', email: 'wes.nu@example.test' });
    const token = await link(r, oud, 'address');
    await owner.query('UPDATE guest SET merged_into_id = $1 WHERE id = $2', [wes, oud]);
    expect((await page(token)).state).toBe('subscribed');
    expect((await confirm(token)).state).toBe('unsubscribed');
    expect((await page(token)).state).toBe('unsubscribed');
  });

  it('the database refuses a yes without the key of its contact', async () => {
    const r = await restaurant(app, 'codex5-a-refuse');
    const vos = await guest(r, { name: 'Vos', email: 'vos@example.test', phone: '+31612345001' });
    for (const kind of ['marketing', 'marketing_sms', 'sms']) {
      await expect(
        owner.query(
          `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at)
           VALUES ($1, $2, $3, true, 'staff', now())`,
          [r.scope.organisationId, vos, kind],
        ),
      ).rejects.toThrow(/without the key of its contact/);
    }
    // A no without a key still binds its own profile.
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at)
       VALUES ($1, $2, 'marketing', false, 'staff', now())`,
      [r.scope.organisationId, vos],
    );
    expect(await decide(r, vos, 'email')).toEqual({ send: false, reason: 'unsubscribed' });
  });
});

// The final Codex review of the assembled branch (190009de): a number the guest leaves loses its SMS yes, also
// when an e-mail change came first; returning to the number does not revive it.
describe('final review: phone A, an e-mail change, phone B, back to A', () => {
  it('after returning to A there is no SMS yes for A, and no SMS goes to A', async () => {
    const r = await restaurant(app, 'codexf-aba');
    const zoe = await guest(
      r,
      { name: 'Zoe', email: 'zoe@example.test', phone: '+31612345001' },
      yes('marketing', '2026-09-01T10:00:00Z'),
    );
    expect(await decide(r, zoe, 'sms')).toMatchObject({ send: true });
    await put(r, zoe, { email: 'zoe.nieuw@example.test', phone: '+31612345001' });
    await put(r, zoe, { email: 'zoe.nieuw@example.test', phone: '+31612345002' });
    await put(r, zoe, { email: 'zoe.nieuw@example.test', phone: '+31612345001' });
    expect(await decide(r, zoe, 'sms')).toMatchObject({ send: false });
    const outcome = await delivered(r, await queued(r, zoe, 'sms'));
    expect(outcome.outcome).toBe('skipped');
  });
});

// The Codex review of 221fb1e3, point 3 (the lead, 2026-12-20): the consent history keeps no plain address or
// number. A key is the sha256 of the contact as the database normalises it (one place: consent_email_key,
// consent_phone_key); anonymising a guest clears the keys of its yes events and keeps those of its no events.
describe('round 4, point 3: contact keys are hashes, and anonymisation keeps only the suppression', () => {
  const hex = /^[0-9a-f]{64}$/;
  const keysOf = async (guestId: string) =>
    (
      await owner.query<{ kind: string; granted: boolean; email_key: string | null; phone_key: string | null }>(
        `SELECT kind, granted, email_key, phone_key FROM consent_event WHERE guest_id = $1 ORDER BY kind`,
        [guestId],
      )
    ).rows;

  it('one normalisation: another spelling of an address has the same key and its opt-out stops the send', async () => {
    const r = await restaurant(app, 'codex4-3-keys');
    const same = await owner.query<{ same: boolean }>(
      `SELECT consent_email_key(' Kim@Example.TEST ') = consent_email_key('kim@example.test') AS same`,
    );
    expect(same.rows[0]!.same).toBe(true);
    const kim = await guest(r, { name: 'Kim', email: 'kim@example.test', phone: '+31612345002' }, yes('marketing'));
    const toKim = await queued(r, kim, 'email');
    // An old profile of Kim's, spelled in capitals, unsubscribes after the e-mail was queued.
    const old = await guest(
      r,
      { name: 'Kim Oud', email: 'KIM@Example.test', archived: true },
      no('marketing', clock.now().toISOString()),
    );
    // No plain contact in the history: keys only, the same for both spellings.
    const [kimKeys, oldKeys] = [await keysOf(kim), await keysOf(old)];
    expect(kimKeys[0]!.email_key).toMatch(hex);
    expect(kimKeys[0]!.phone_key).toMatch(hex);
    expect(oldKeys[0]!.email_key).toBe(kimKeys[0]!.email_key);
    const plain = await owner.query(`SELECT 1 FROM consent_event WHERE email_key LIKE '%@%' OR phone_key LIKE '+%'`);
    expect(plain.rowCount).toBe(0);
    expect(await delivered(r, toKim)).toEqual({ outcome: 'skipped', skipReason: 'opted_out' });
    const optOuts = await withTenantContext(worker, r.scope, (trx) =>
      consentOptOuts(trx, r.scope.organisationId, { emails: ['kim@example.test'], phones: [] }),
    );
    expect([...optOuts.emails.keys()]).toEqual(['kim@example.test']);
  });

  it('staff anonymise a guest: the yes keeps no key, the no keeps its key and still binds the number', async () => {
    const r = await restaurant(app, 'codex4-3-staff');
    const org = r.scope.organisationId;
    const lea = await guest(
      r,
      { name: 'Lea', email: 'lea@example.test', phone: '+31612345002' },
      yes('marketing'),
      no('marketing_sms', '2026-09-01T10:00:00Z'),
    );
    const { rows } = await owner.query<{ version: number }>(`SELECT version FROM guest WHERE id = $1`, [lea]);
    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${lea}/anonymise`,
      { version: rows[0]!.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    const keys = await keysOf(lea);
    expect(keys.find((e) => e.granted)).toMatchObject({ email_key: null, phone_key: null });
    expect(keys.find((e) => !e.granted)!.phone_key).toMatch(hex);
    // The suppression holds: another profile with the number and an older SMS yes gets no marketing SMS.
    const max = await guest(r, { name: 'Max', phone: '+31612345002' }, yes('marketing_sms', '2026-05-01T10:00:00Z'));
    expect(await decide(r, max, 'sms')).toEqual({ send: false, reason: 'unsubscribed' });
  });

  // The retention job's per-organisation path, for this test's organisation only.
  it('the retention job anonymises a guest: the same', async () => {
    const r = await restaurant(app, 'codex4-3-retention');
    const mia = await guest(
      r,
      { name: 'Mia', email: 'mia@example.test', phone: '+31612345003' },
      yes('marketing_sms'),
      no('marketing', '2026-09-01T10:00:00Z'),
    );
    await anonymiseOrganisation(
      worker,
      r.scope.organisationId,
      new Date('2040-01-01T00:00:00Z'),
      'created',
      new Date('2040-01-01T00:00:00Z'),
    );
    const anonymised = await owner.query(`SELECT 1 FROM guest WHERE id = $1 AND anonymised_at IS NOT NULL`, [mia]);
    expect(anonymised.rowCount).toBe(1);
    const keys = await keysOf(mia);
    expect(keys.find((e) => e.granted)).toMatchObject({ email_key: null, phone_key: null });
    expect(keys.find((e) => !e.granted)!.email_key).toMatch(hex);
  });

  // Codex review of 14851207, point 4: the key of the address a message went to is personal data as well.
  const tokenKeys = async (org: string) =>
    (
      await owner.query<{ contact_key: string | null }>(
        `SELECT contact_key FROM marketing_unsubscribe_token WHERE organisation_id = $1`,
        [org],
      )
    ).rows.map((row) => row.contact_key);

  it('staff anonymise a guest: the unsubscribe links of its merge family keep no key of the address', async () => {
    const r = await restaurant(app, 'codex6-4-staff');
    const org = r.scope.organisationId;
    const ivo = await guest(r, { name: 'Ivo', email: 'ivo@example.test' }, yes('marketing'));
    const oud = await guest(r, { name: 'Ivo Oud', email: 'ivo.oud@example.test' }, yes('marketing'));
    for (const id of [ivo, oud]) expect((await delivered(r, await queued(r, id, 'email'))).outcome).toBe('sent');
    expect(await tokenKeys(org)).toEqual([expect.stringMatching(hex), expect.stringMatching(hex)]);
    await owner.query('UPDATE guest SET merged_into_id = $1 WHERE id = $2', [ivo, oud]);
    const { rows } = await owner.query<{ version: number }>(`SELECT version FROM guest WHERE id = $1`, [ivo]);
    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${ivo}/anonymise`,
      { version: rows[0]!.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    expect(await tokenKeys(org)).toEqual([null, null]);
  });

  it('the retention job anonymises a guest: its unsubscribe link keeps no key of the address', async () => {
    const r = await restaurant(app, 'codex6-4-retention');
    const org = r.scope.organisationId;
    const eva = await guest(r, { name: 'Eva', email: 'eva@example.test' }, yes('marketing'));
    expect((await delivered(r, await queued(r, eva, 'email'))).outcome).toBe('sent');
    expect(await tokenKeys(org)).toEqual([expect.stringMatching(hex)]);
    const at = new Date('2040-01-01T00:00:00Z');
    await anonymiseOrganisation(worker, org, at, 'created', at);
    expect(await tokenKeys(org)).toEqual([null]);
  });

  // The Codex review of 9ce42f96, point 6 (the lead, 2026-12-20, D): the application cannot rewrite a key; only the
  // anonymisation function clears keys, and only those of yes events.
  it("the application cannot change an event's keys; the anonymisation function clears a yes's only", async () => {
    const r = await restaurant(app, 'codex5-d-keys');
    const noor = await guest(
      r,
      { name: 'Noor', email: 'noor@example.test', phone: '+31612345001' },
      yes('marketing_sms'),
      no('marketing', '2026-09-01T10:00:00Z'),
    );
    const before = await keysOf(noor);
    await expect(
      withTenantContext(worker, r.scope, (trx) =>
        sql`UPDATE consent_event SET email_key = NULL, phone_key = NULL WHERE guest_id = ${noor} AND NOT granted`.execute(
          trx,
        ),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      withTenantContext(worker, r.scope, (trx) =>
        sql`UPDATE consent_event SET email_key = NULL WHERE guest_id = ${noor} AND granted`.execute(trx),
      ),
    ).rejects.toThrow(/permission denied/);
    expect(await keysOf(noor)).toEqual(before);
    await withTenantContext(worker, r.scope, (trx) =>
      sql`SELECT app_clear_consent_grant_keys(${[noor]}::uuid[])`.execute(trx),
    );
    const after = await keysOf(noor);
    expect(after.find((e) => e.granted)).toMatchObject({ email_key: null, phone_key: null });
    expect(after.find((e) => !e.granted)).toEqual(before.find((e) => !e.granted));
  });
});
