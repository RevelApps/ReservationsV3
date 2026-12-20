import type { INestApplication } from '@nestjs/common';
import {
  classifyRecipient,
  consentOptOuts,
  createDatabase,
  type Database,
  locationGuests,
  type MailTransport,
  NotificationPlanner,
  NotificationSender,
  smsOptedOut,
  withTenantContext,
} from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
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

async function consent(r: Restaurant, guestId: string, event: Event) {
  await owner.query(
    `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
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
const mail: MailTransport = {
  provider: 'test',
  send: (message) => {
    mails.push(message.to);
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
