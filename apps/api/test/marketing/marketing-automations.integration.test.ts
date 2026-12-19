import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, runMarketingAutomations } from '@guestit/backend';
import {
  ErrorEnvelope,
  MarketingAutomation,
  MarketingAutomationList,
  MarketingCampaignList,
  MarketingPreview,
  MarketingResults,
} from '@guestit/contracts';
import { createLogger } from '@guestit/observability/node';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, startTestWorker } from '../support/test-worker';
import { giftCardRestaurant } from '../gift-cards/gift-cards-setup';
import { content, dispatchCampaigns, type MarketingRestaurant, type SeededGuest, seedGuest } from './marketing-setup';

// FEAT-026 P3 (DR-177) against the real api, worker and database:
//   - both automations are listed with their defaults (off, version 0) until saved;
//   - saving is version-checked and only while off; the day range is the kind's;
//   - switching on needs marketing.send, or waits for approval while the
//     approval step is on, otherwise 403; approving needs marketing.send;
//   - the evaluation runs inside the local send window once per local date,
//     creates the day's run (hidden from the campaign list) and one recipient
//     per guest per automation per occurrence — a second evaluation adds none;
//   - it never messages the backlog of before it was switched on;
//   - the run is sent by the campaign pipeline (consent, cap, the one path);
//   - the card counts a message when the sender queued it; a click never moves
//     that count or the frequency cap;
//   - switching off skips today's messages not yet queued;
//   - the audit holds the actions, never the text.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let dispatcher: { stop: () => void } | undefined;
let db: Database;
let r: MarketingRestaurant;
let anna: SeededGuest;
let bram: SeededGuest;
let cas: SeededGuest;
// 12:00 in Amsterdam: inside the default window 10:00-18:00.
const clock = new FakeClock(new Date('2027-05-12T10:00:00.000Z'));
const logger = createLogger({ service: 'test', level: 'silent' });

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;
const list = async () =>
  MarketingAutomationList.parse((await r.admin.send('get', r.path('/marketing/automations'))).body).items;
const one = async (kind: string) => (await list()).find((item) => item.kind === kind)!;
const body = (version: number, extra: Record<string, unknown> = {}) => ({
  channel: 'email',
  days: 1,
  windowStart: '10:00',
  windowEnd: '18:00',
  defaultLanguage: 'nl',
  content,
  sms: null,
  imageAssetId: null,
  cta: { kind: 'booking' },
  version,
  ...extra,
});

/** A finished visit of a guest at the location on a local business date. */
async function visit(guestId: string, date: string, status: 'done' | 'expected' = 'done') {
  // A new restaurant has no zone yet, and a reservation needs one.
  const zone = await owner.query<{ id: string }>(
    `WITH found AS (SELECT id FROM zone WHERE location_id = $2 LIMIT 1),
          made AS (INSERT INTO zone (organisation_id, location_id, name)
                   SELECT $1, $2, 'Zaal' WHERE NOT EXISTS (SELECT 1 FROM found) RETURNING id)
     SELECT id FROM found UNION ALL SELECT id FROM made`,
    [r.scope.organisationId, r.scope.locationId],
  );
  await owner.query(
    `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
                              party_size, zone_id, booking_status, visit_status, channel, source, guest_id,
                              seated_at, left_at, arrived_at, guest_name)
     VALUES ($1, $2, ($3::date + time '19:00') AT TIME ZONE 'Europe/Amsterdam', $3::date, 'Europe/Amsterdam', 90,
             2, $4, 'confirmed', $5, 'counter', 'phone', $6,
             CASE WHEN $5 = 'done' THEN ($3::date + time '19:00') AT TIME ZONE 'Europe/Amsterdam' END,
             CASE WHEN $5 = 'done' THEN ($3::date + time '20:30') AT TIME ZONE 'Europe/Amsterdam' END,
             CASE WHEN $5 = 'done' THEN ($3::date + time '19:00') AT TIME ZONE 'Europe/Amsterdam' END,
             'Gast')`,
    [r.scope.organisationId, r.scope.locationId, date, zone.rows[0]?.id ?? null, status, guestId],
  );
}

const evaluate = () =>
  runMarketingAutomations(
    db,
    { organisationId: r.scope.organisationId, locationId: r.scope.locationId },
    clock.now(),
    logger,
    {
      smsAvailable: false,
    },
  );

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
  dispatcher = dispatchCampaigns(worker, () => clock.now());
  db = createDatabase(tdb.appUrl, { maxConnections: 2 });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await giftCardRestaurant(app, 'mkt-auto');
  // Anna: first visit yesterday (thank-you due today). Bram: same, but never said yes to marketing.
  anna = await seedGuest(owner, r, { email: 'anna@example.test', firstName: 'Anna', consent: true });
  bram = await seedGuest(owner, r, { email: 'bram@example.test', firstName: 'Bram', consent: null });
  // Cas: first visit three days ago — before the automation was switched on, beyond the catch-up.
  cas = await seedGuest(owner, r, { email: 'cas@example.test', firstName: 'Cas', consent: true });
  await visit(anna.id, '2027-05-11');
  await visit(bram.id, '2027-05-11');
  await visit(cas.id, '2027-05-01');
}, 180_000);

afterAll(async () => {
  dispatcher?.stop();
  await worker?.stop();
  await db?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('marketing automations (FEAT-026 P3)', () => {
  it('lists both automations with their defaults, off and never saved', async () => {
    const items = await list();
    expect(items.map((item) => item.kind)).toEqual(['win_back', 'thank_you']);
    const winBack = items[0]!;
    expect(winBack).toMatchObject({ status: 'off', days: 120, windowStart: '10:00', windowEnd: '18:00', version: 0 });
    expect(items[1]!.days).toBe(1);
  });

  it('saves version-checked, refuses a day outside the kind’s range and an unknown kind', async () => {
    const outside = await r.admin.send('put', r.path('/marketing/automations/thank_you'), body(0, { days: 30 }), {
      headers: idempotency(),
    });
    expect(outside.status).toBe(422);
    expect(err(outside).code).toBe('MARKETING_AUTOMATION_DAYS');
    const unknown = await r.admin.send('put', r.path('/marketing/automations/birthday'), body(0), {
      headers: idempotency(),
    });
    expect(unknown.status).toBe(404);
    const saved = await r.admin.send('put', r.path('/marketing/automations/thank_you'), body(0), {
      headers: idempotency(),
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(MarketingAutomation.parse(saved.body)).toMatchObject({ status: 'off', version: 1 });
    const stale = await r.admin.send('put', r.path('/marketing/automations/thank_you'), body(0), {
      headers: idempotency(),
    });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
  });

  it('the preview renders the saved e-mail with a sample guest', async () => {
    const res = await r.admin.send('get', r.path('/marketing/automations/thank_you/preview?language=nl'));
    expect(res.status).toBe(200);
    const preview = MarketingPreview.parse(res.body);
    expect(preview.channel).toBe('email');
    expect(preview.text).toContain('Anna');
  });

  it('switches on with marketing.send, and cannot be changed while on', async () => {
    const current = await one('thank_you');
    const on = await r.admin.send(
      'post',
      r.path('/marketing/automations/thank_you/enable'),
      { version: current.version },
      { headers: idempotency() },
    );
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    const enabled = MarketingAutomation.parse(on.body);
    expect(enabled.status).toBe('on');
    const locked = await r.admin.send('put', r.path('/marketing/automations/thank_you'), body(enabled.version), {
      headers: idempotency(),
    });
    expect(locked.status).toBe(409);
    expect(err(locked).code).toBe('MARKETING_AUTOMATION_NOT_OFF');
  });

  it('evaluates once per local date: one recipient for Anna, nobody without consent, no backlog', async () => {
    const lines = await evaluate();
    expect(lines.find((line) => line.kind === 'thank_you')).toMatchObject({ outcome: 'evaluated', recipients: 1 });
    const again = await evaluate();
    expect(again.find((line) => line.kind === 'thank_you')?.outcome).toBe('done_today');
    const recipients = await owner.query<{ guest_id: string; occurrence: string }>(
      `SELECT guest_id, occurrence FROM marketing_recipient WHERE location_id = $1 AND automation_id IS NOT NULL`,
      [r.scope.locationId],
    );
    expect(recipients.rows).toEqual([{ guest_id: anna.id, occurrence: 'first' }]);
    // The run is not a campaign: it is not listed.
    const campaigns = MarketingCampaignList.parse((await r.admin.send('get', r.path('/marketing/campaigns'))).body);
    expect(campaigns.items).toHaveLength(0);
    // Sent by the campaign pipeline, through the one notification path.
    const mail = await eventually(() => {
      const sent = worker.transport.to(anna.email!);
      expect(sent).toHaveLength(1);
      return sent[0]!;
    }, 90_000);
    expect(mail.subject).toContain('Lente');
    expect(worker.transport.to(bram.email!)).toHaveLength(0);
    expect(worker.transport.to(cas.email!)).toHaveLength(0);
  });

  it('a second run on a later date never messages the same guest for the same occurrence', async () => {
    await owner.query(`UPDATE marketing_automation SET last_run_date = NULL WHERE location_id = $1`, [
      r.scope.locationId,
    ]);
    const lines = await evaluate();
    expect(lines.find((line) => line.kind === 'thank_you')?.recipients).toBe(0);
    const count = await owner.query<{ n: string }>(
      `SELECT count(*) AS n FROM marketing_recipient WHERE location_id = $1 AND guest_id = $2`,
      [r.scope.locationId, anna.id],
    );
    expect(Number(count.rows[0]!.n)).toBe(1);
  });

  it('shows its results over every run', async () => {
    const res = await r.admin.send('get', r.path('/marketing/automations/thank_you/results'));
    expect(res.status).toBe(200);
    expect(MarketingResults.parse(res.body).recipients).toBe(1);
  });

  it('the card counts a message when it was queued; a click never moves it, nor the frequency cap', async () => {
    // Anna's thank-you was queued today by the sender's clock: the card counts it.
    expect((await one('thank_you')).summary.sent).toBe(1);
    // A click moves marketing_recipient.updated_at (trigger, database clock): the count stays one.
    await owner.query(`UPDATE marketing_recipient SET clicked_at = now() WHERE location_id = $1 AND guest_id = $2`, [
      r.scope.locationId,
      anna.id,
    ]);
    expect((await one('thank_you')).summary.sent).toBe(1);
    // The message is 40 days old by the sender's clock: neither the card nor the cap counts it, clicked or not.
    const old = new Date(clock.now().getTime() - 40 * 86_400_000).toISOString();
    await owner.query(
      `UPDATE notification SET created_at = $2 WHERE marketing_recipient_id IN
         (SELECT id FROM marketing_recipient WHERE location_id = $1 AND guest_id = $3)`,
      [r.scope.locationId, old, anna.id],
    );
    expect((await one('thank_you')).summary.sent).toBe(0);
    const since = new Date(clock.now().getTime() - 30 * 86_400_000).toISOString();
    await owner.query('BEGIN');
    try {
      await owner.query(`SELECT set_config('app.organisation_id', $1, true)`, [r.scope.organisationId]);
      const sentSince = async (from: string) => {
        const got = await owner.query<{ sent: string }>(
          `SELECT coalesce(sum(sent), 0) AS sent FROM app_marketing_sent_since($1, $2) WHERE guest_id = $3`,
          [r.scope.organisationId, from, anna.id],
        );
        return Number(got.rows[0]!.sent);
      };
      // Control: the function sees the message from before it was sent, so a 0 below is the window, not the context.
      const earlier = new Date(clock.now().getTime() - 50 * 86_400_000).toISOString();
      expect(await sentSince(earlier)).toBeGreaterThanOrEqual(1);
      expect(await sentSince(since)).toBe(0);
    } finally {
      await owner.query('ROLLBACK');
    }
  });

  it('switching off is marketing.edit and skips what is not yet queued', async () => {
    const current = await one('thank_you');
    const off = await r.admin.send(
      'post',
      r.path('/marketing/automations/thank_you/disable'),
      { version: current.version },
      { headers: idempotency() },
    );
    expect(off.status).toBe(200);
    expect(MarketingAutomation.parse(off.body).status).toBe('off');
    const pending = await owner.query<{ n: string }>(
      `SELECT count(*) AS n FROM marketing_recipient WHERE location_id = $1 AND automation_id IS NOT NULL
         AND status = 'pending'`,
      [r.scope.locationId],
    );
    expect(Number(pending.rows[0]!.n)).toBe(0);
  });

  it('without marketing.send it waits for approval while the step is on, else 403', async () => {
    const manager = await r.staff('reservation_manager');
    const current = await one('thank_you');
    const refused = await manager.send(
      'post',
      r.path('/marketing/automations/thank_you/enable'),
      { version: current.version },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(403);
    const settings = `/orgs/${r.scope.organisationId}/marketing/settings`;
    const now = (await r.admin.send('get', settings)).body as Record<string, unknown> & { version: number };
    const { replyTo, footerAddress, quietStart, quietEnd, frequencyCap, frequencyDays } = now;
    // The GET answer shows the own address as ownAddress.address; the PUT takes it as ownFromAddress.
    const ownFromAddress = (now.ownAddress as { address: string } | null)?.address ?? null;
    const saved = await r.admin.send(
      'put',
      settings,
      {
        replyTo,
        footerAddress,
        ownFromAddress,
        quietStart,
        quietEnd,
        frequencyCap,
        frequencyDays,
        attributionDays: now.attributionDays,
        approvalRequired: true,
        softOptIn: false,
        version: now.version,
      },
      { headers: idempotency() },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const submitted = await manager.send(
      'post',
      r.path('/marketing/automations/thank_you/enable'),
      { version: current.version },
      { headers: idempotency() },
    );
    expect(submitted.status).toBe(200);
    const waiting = MarketingAutomation.parse(submitted.body);
    expect(waiting.status).toBe('awaiting_approval');
    const self = await manager.send(
      'post',
      r.path('/marketing/automations/thank_you/approve'),
      { version: waiting.version },
      { headers: idempotency() },
    );
    expect(self.status).toBe(403);
    const approved = await r.admin.send(
      'post',
      r.path('/marketing/automations/thank_you/approve'),
      { version: waiting.version },
      { headers: idempotency() },
    );
    expect(approved.status).toBe(200);
    expect(MarketingAutomation.parse(approved.body).status).toBe('on');
  });

  it('concurrency: two evaluations at once give a guest one message (row lock and the unique occurrence)', async () => {
    const dirk = await seedGuest(owner, r, { email: 'dirk@example.test', firstName: 'Dirk', consent: true });
    await visit(dirk.id, '2027-05-11');
    await owner.query(`UPDATE marketing_automation SET last_run_date = NULL WHERE location_id = $1`, [
      r.scope.locationId,
    ]);
    const [first, second] = await Promise.all([evaluate(), evaluate()]);
    const total = [...first, ...second]
      .filter((line) => line.kind === 'thank_you')
      .reduce((sum, line) => sum + line.recipients, 0);
    expect(total).toBe(1);
    const rows = await owner.query<{ n: string }>(
      `SELECT count(*) AS n FROM marketing_recipient WHERE location_id = $1 AND guest_id = $2`,
      [r.scope.locationId, dirk.id],
    );
    expect(Number(rows.rows[0]!.n)).toBe(1);
  });

  it('audits every change without the message text', async () => {
    const audit = await owner.query<{ action: string; before_json: unknown; after_json: unknown }>(
      `SELECT action, before_json, after_json FROM audit_event
       WHERE organisation_id = $1 AND entity_type = 'marketing_automation' ORDER BY occurred_at`,
      [r.scope.organisationId],
    );
    const actions = audit.rows.map((row) => row.action);
    for (const action of ['update', 'enable', 'run', 'disable', 'submit', 'approve']) {
      expect(actions).toContain(`marketingautomation.${action}`);
    }
    expect(JSON.stringify(audit.rows)).not.toContain('lentemenu');
    expect(JSON.stringify(audit.rows)).not.toContain('anna@example.test');
  });
});
