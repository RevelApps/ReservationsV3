import type { INestApplication } from '@nestjs/common';
import {
  classifyRecipient,
  consentOptOuts,
  createDatabase,
  type Database,
  locationGuests,
  smsOptedOut,
  withTenantContext,
} from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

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
