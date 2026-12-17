import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, MarketingCampaign } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, startTestWorker } from '../support/test-worker';
import { giftCardRestaurant } from '../gift-cards/gift-cards-setup';
import { messagingEnv } from '../messaging/messaging-setup';
import {
  createCampaign,
  dispatchCampaigns,
  type MarketingRestaurant,
  scheduleNow,
  seedGuest,
  smsCampaign,
  unsubscribeToken,
} from './marketing-setup';

// FEAT-026 under concurrency:
//   - two schedules of the same draft at once: one wins, the other is
//     STALE_VERSION (or MARKETING_CAMPAIGN_NOT_DRAFT), and the guest gets one e-mail;
//   - the same Idempotency-Key twice answers the same campaign once;
//   - two one-click unsubscribes at once record one consent event;
//   - two campaigns at once respect the organisation's frequency cap;
//   - P2: two SMS campaigns scheduled at once never overspend the location's
//     monthly SMS budget (advisory lock per location): one gets 409.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let dispatcher: { stop: () => void } | undefined;
let r: MarketingRestaurant;
let restoreEnv: () => void = () => {};
const clock = new FakeClock(new Date('2027-05-12T10:00:00.000Z'));

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;

beforeAll(async () => {
  tdb = await startTestDatabase();
  // MARKETING_SMS.available comes from MESSAGING_PROVIDER when the module starts: the simulated provider.
  restoreEnv = messagingEnv();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
  dispatcher = dispatchCampaigns(worker, () => clock.now());
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await giftCardRestaurant(app, 'mkt-con');
}, 180_000);

afterAll(async () => {
  dispatcher?.stop();
  restoreEnv();
  await worker?.stop();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('marketing under concurrency (FEAT-026)', () => {
  it('two schedules of one draft: one wins, the guest gets one e-mail', async () => {
    const guest = await seedGuest(owner, r, { email: 'once@example.test', consent: true });
    const campaign = await createCampaign(r);
    const [first, second] = await Promise.all([scheduleNow(r, campaign), scheduleNow(r, campaign)]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = first.status === 409 ? first : second;
    expect(['STALE_VERSION', 'MARKETING_CAMPAIGN_NOT_DRAFT']).toContain(err(loser).code);
    await eventually(() => expect(worker.transport.to(guest.email!)).toHaveLength(1), 30_000);
    const rows = await owner.query('SELECT count(*)::int AS n FROM marketing_recipient WHERE campaign_id = $1', [
      campaign.id,
    ]);
    expect(rows.rows[0]).toEqual({ n: 1 });
  });

  it('the same Idempotency-Key twice creates one campaign', async () => {
    const headers = idempotency();
    const body = {
      name: 'Eén keer',
      audienceId: null,
      defaultLanguage: 'nl',
      content: { nl: { subject: 'S', previewText: null, heading: null, body: 'B', buttonLabel: 'K' } },
      imageAssetId: null,
      cta: { kind: 'booking' },
    };
    const [one, two] = await Promise.all([
      r.admin.send('post', r.path('/marketing/campaigns'), body, { headers }),
      r.admin.send('post', r.path('/marketing/campaigns'), body, { headers }),
    ]);
    const created = [one, two].filter((res) => res.status === 201);
    expect(created.length).toBeGreaterThanOrEqual(1);
    const ids = new Set(created.map((res) => MarketingCampaign.parse(res.body).id));
    expect(ids.size).toBe(1);
    const count = await owner.query(`SELECT count(*)::int AS n FROM marketing_campaign WHERE name = 'Eén keer'`);
    expect(count.rows[0]).toEqual({ n: 1 });
  });

  it('two one-click unsubscribes at once record one consent event', async () => {
    const guest = await seedGuest(owner, r, { email: 'twice@example.test', consent: true });
    const campaign = await createCampaign(r);
    await scheduleNow(r, campaign);
    const mail = await eventually(() => {
      const sent = worker.transport.to(guest.email!);
      expect(sent).toHaveLength(1);
      return sent[0]!;
    }, 30_000);
    const token = unsubscribeToken(mail.headers);
    const [a, b] = await Promise.all([
      request(app.getHttpServer()).post(`/public/unsubscribe/${token}`).set('X-Forwarded-For', '198.51.100.201'),
      request(app.getHttpServer()).post(`/public/unsubscribe/${token}`).set('X-Forwarded-For', '198.51.100.202'),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const events = await owner.query(
      `SELECT count(*)::int AS n FROM consent_event WHERE guest_id = $1 AND kind = 'marketing' AND granted = false`,
      [guest.id],
    );
    expect(events.rows[0]).toEqual({ n: 1 });
  });

  it('two campaigns at once never exceed the frequency cap', async () => {
    const settings = `/orgs/${r.scope.organisationId}/marketing/settings`;
    const current = (await r.admin.send('get', settings)).body as { version: number };
    const saved = await r.admin.send(
      'put',
      settings,
      {
        replyTo: null,
        footerAddress: null,
        ownFromAddress: null,
        quietStart: '21:00',
        quietEnd: '09:00',
        frequencyCap: 1,
        frequencyDays: 30,
        attributionDays: 14,
        approvalRequired: false,
        softOptIn: false,
        version: current.version,
      },
      { headers: idempotency() },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const guest = await seedGuest(owner, r, { email: 'capped@example.test', consent: true });
    const [c1, c2] = [await createCampaign(r), await createCampaign(r)];
    await Promise.all([scheduleNow(r, c1), scheduleNow(r, c2)]);
    await eventually(async () => {
      for (const c of [c1, c2]) {
        const done = MarketingCampaign.parse((await r.admin.send('get', r.path(`/marketing/campaigns/${c.id}`))).body);
        expect(done.status).toBe('sent');
      }
    }, 30_000);
    // "sent" means every e-mail is queued; the notification job delivers it a moment later.
    await eventually(() => expect(worker.transport.to(guest.email!)).toHaveLength(1));
    const capped = await owner.query(
      `SELECT count(*)::int AS n FROM marketing_recipient WHERE guest_id = $1 AND skip_reason = 'frequency_cap'`,
      [guest.id],
    );
    expect(capped.rows[0]).toEqual({ n: 1 });
  });

  it('two SMS campaigns scheduled at once never overspend the budget: one gets 409 (P2; DR-176)', async () => {
    await seedGuest(owner, r, { email: null, firstName: 'Sms', consent: true, phone: '+31612340001' });
    await seedGuest(owner, r, { email: null, firstName: 'Sms', consent: true, phone: '+31612340002' });
    // Room for one campaign of two one-part SMS at 9 cents: 18 cents, budget 20.
    const saved = await r.admin.send(
      'put',
      r.path('/marketing/sms'),
      { budgetCents: 20, version: 0 },
      {
        headers: idempotency(),
      },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const one = await smsCampaign(r);
    const two = await smsCampaign(r);
    const [a, b] = await Promise.all([
      r.admin.send(
        'post',
        r.path(`/marketing/campaigns/${one.id}/schedule`),
        { when: 'later', date: '2027-06-01', time: '12:00', version: one.version },
        { headers: idempotency() },
      ),
      r.admin.send(
        'post',
        r.path(`/marketing/campaigns/${two.id}/schedule`),
        { when: 'later', date: '2027-06-01', time: '12:00', version: two.version },
        { headers: idempotency() },
      ),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const reserved = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM marketing_campaign
       WHERE location_id = $1 AND channel = 'sms' AND status = 'scheduled' AND sms_estimate_segments > 0`,
      [r.scope.locationId],
    );
    expect(reserved.rows[0]).toEqual({ n: 1 });
  });
});
