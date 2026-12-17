import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  MarketingAudiencePreview,
  MarketingCampaign,
  MarketingPreview,
  MarketingResults,
  MarketingSmsSettings,
  MarketingTestQueued,
  PublicUnsubscribe,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, FakeSmsTransport, PUBLIC_BASE_URL, startTestWorker } from '../support/test-worker';
import { giftCardRestaurant } from '../gift-cards/gift-cards-setup';
import { messagingEnv } from '../messaging/messaging-setup';
import {
  dispatchCampaigns,
  type MarketingRestaurant,
  scheduleNow,
  type SeededGuest,
  seedGuest,
  smsCampaign,
  smsOptOutToken,
} from './marketing-setup';

// FEAT-026 P2 (DR-176) against the real api, worker and database:
//   - the SMS count needs marketing consent AND an SMS consent not withdrawn
//     AND a mobile number; soft opt-in never applies to SMS; guests without a
//     mobile number are counted;
//   - the monthly budget of the location (0 = no SMS) blocks scheduling with
//     409 MARKETING_SMS_BUDGET_EXCEEDED; the budget is version-checked;
//   - a test goes only to the signed-in user's own saved number, at most 5 a
//     day, and is refused without one;
//   - sending goes through the one notification path on the marketing stream,
//     channel sms, with the restaurant's name, the short opt-out link and STOP;
//     segments are stored and the usage ledger counts them as marketing;
//   - opening /u/<token> (GET) writes nothing; confirming writes one
//     marketing-SMS consent event (marketing_sms, source unsubscribe) and no
//     SMS consent event: booking SMS keep coming (DR-176, product owner
//     decision 2026-12-12; formerly the link withdrew every SMS);
//   - the results show the segments and the cost.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let dispatcher: { stop: () => void } | undefined;
let r: MarketingRestaurant;
let mobile: SeededGuest;
let restoreEnv: () => void = () => {};
const sms = new FakeSmsTransport();
const clock = new FakeClock(new Date('2027-05-12T10:00:00.000Z'));
const MOBILE = '+31612345678';
const OWN = '+31687654321';

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;
const smsSettings = async () => MarketingSmsSettings.parse((await r.admin.send('get', r.path('/marketing/sms'))).body);

beforeAll(async () => {
  tdb = await startTestDatabase();
  // MARKETING_SMS.available comes from MESSAGING_PROVIDER when the module starts: the simulated provider.
  restoreEnv = messagingEnv();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now(), sms });
  dispatcher = dispatchCampaigns(worker, () => clock.now());
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await giftCardRestaurant(app, 'mkt-sms');
  // Reachable: marketing consent, a mobile number, no SMS withdrawal.
  mobile = await seedGuest(owner, r, { email: null, firstName: 'Anna', consent: true, phone: MOBILE });
  // Left out: a landline, a withdrawn SMS consent, no marketing consent, no number at all.
  await seedGuest(owner, r, { email: null, firstName: 'Bram', consent: true, phone: '+31301234567' });
  await seedGuest(owner, r, { email: null, firstName: 'Cas', consent: true, phone: '+31611111111', smsConsent: false });
  await seedGuest(owner, r, { email: null, firstName: 'Dirk', consent: null, phone: '+31622222222' });
  await seedGuest(owner, r, { email: 'eva@example.test', firstName: 'Eva', consent: true });
}, 180_000);

afterAll(async () => {
  dispatcher?.stop();
  restoreEnv();
  await worker?.stop();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('SMS campaigns (FEAT-026 P2)', () => {
  it('counts only guests with marketing consent, no SMS withdrawal and a mobile number', async () => {
    const res = await r.admin.send(
      'post',
      r.path('/marketing/audiences/preview'),
      { filters: {}, channel: 'sms' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const count = MarketingAudiencePreview.parse(res.body);
    expect(count.matched).toBe(5);
    expect(count.reachable).toBe(1);
    expect(count.softOptIn).toBe(0);
    expect(count.leftOut.noAddress).toBe(2); // the landline and the guest without a number
    expect(count.leftOut.unsubscribed).toBe(1);
    expect(count.leftOut.noConsent).toBe(1);
  });

  it('never uses soft opt-in for SMS, even when the organisation allows it for e-mail', async () => {
    const settings = `/orgs/${r.scope.organisationId}/marketing/settings`;
    const current = (await r.admin.send('get', settings)).body as { version: number };
    const body = {
      replyTo: null,
      footerAddress: null,
      ownFromAddress: null,
      quietStart: '21:00',
      quietEnd: '09:00',
      frequencyCap: 4,
      frequencyDays: 30,
      attributionDays: 14,
      approvalRequired: false,
      softOptIn: true,
      version: current.version,
    };
    expect((await r.admin.send('put', settings, body, { headers: idempotency() })).status).toBe(200);
    const recent = await seedGuest(owner, r, { email: null, firstName: 'Fien', consent: null, phone: '+31633333333' });
    // Fien never said yes: with soft opt-in allowed for e-mail she may still never get an SMS.
    const count = MarketingAudiencePreview.parse(
      (
        await r.admin.send(
          'post',
          r.path('/marketing/audiences/preview'),
          { filters: {}, channel: 'sms' },
          { headers: idempotency() },
        )
      ).body,
    );
    expect(count.softOptIn).toBe(0);
    expect(count.reachable).toBe(1);
    await owner.query('DELETE FROM guest_location_data WHERE guest_id = $1', [recent.id]);
    const restored = (await r.admin.send('get', settings)).body as { version: number };
    await r.admin.send(
      'put',
      settings,
      { ...body, softOptIn: false, version: restored.version },
      {
        headers: idempotency(),
      },
    );
  });

  it('starts with budget 0, which blocks scheduling with 409 MARKETING_SMS_BUDGET_EXCEEDED', async () => {
    const start = await smsSettings();
    expect(start).toMatchObject({ budgetCents: 0, version: 0, available: true, stopReply: true });
    expect(start.optOutLines.nl).toMatch(/^Afmelden: https:\/\/.+\/u\/x{22} of antwoord STOP$/);
    const campaign = await smsCampaign(r);
    const refused = await scheduleNow(r, campaign);
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('MARKETING_SMS_BUDGET_EXCEEDED');
    const still = MarketingCampaign.parse(
      (await r.admin.send('get', r.path(`/marketing/campaigns/${campaign.id}`))).body,
    );
    expect(still.status).toBe('draft');
  });

  it('saves the budget version-checked and audited; a stale version is 409', async () => {
    const saved = await r.admin.send(
      'put',
      r.path('/marketing/sms'),
      { budgetCents: 2000, version: 0 },
      { headers: idempotency() },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(MarketingSmsSettings.parse(saved.body)).toMatchObject({ budgetCents: 2000, version: 1 });
    const stale = await r.admin.send(
      'put',
      r.path('/marketing/sms'),
      { budgetCents: 9000, version: 0 },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    const audit = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_event
       WHERE organisation_id = $1 AND action = 'marketinglocationsettings.update'`,
      [r.scope.organisationId],
    );
    expect(audit.rows[0]!.n).toBe(1);
  });

  it('a test needs the user’s own saved number, goes only there, and stops after 5 a day', async () => {
    const campaign = await smsCampaign(r);
    const none = await r.admin.send(
      'post',
      r.path(`/marketing/campaigns/${campaign.id}/test`),
      { language: 'nl' },
      { headers: idempotency() },
    );
    expect(none.status).toBe(409);
    expect(err(none).code).toBe('MARKETING_SMS_NO_TEST_NUMBER');
    // A number in the request is not accepted: the test goes only to the saved own number (toll fraud).
    const sneaky = await r.admin.send(
      'post',
      r.path(`/marketing/campaigns/${campaign.id}/test`),
      { language: 'nl', phone: '+447700900123' },
      { headers: idempotency() },
    );
    expect(sneaky.status).toBe(422);
    const landline = await r.admin.send(
      'put',
      r.path('/marketing/sms/test-number'),
      { phone: '+31301234567' },
      { headers: idempotency() },
    );
    expect(landline.status).toBe(422);
    const saved = await r.admin.send(
      'put',
      r.path('/marketing/sms/test-number'),
      { phone: OWN },
      { headers: idempotency() },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    // Masked by the one masking rule (maskPhone): the country code and the last three digits.
    expect(MarketingSmsSettings.parse(saved.body).testNumberMasked).toBe('+31******321');

    for (let i = 0; i < 5; i += 1) {
      const sent = await r.admin.send(
        'post',
        r.path(`/marketing/campaigns/${campaign.id}/test`),
        { language: 'nl' },
        { headers: idempotency() },
      );
      expect(sent.status, JSON.stringify(sent.body)).toBe(200);
      expect(MarketingTestQueued.parse(sent.body).toMasked).toBe('+31******321');
    }
    const sixth = await r.admin.send(
      'post',
      r.path(`/marketing/campaigns/${campaign.id}/test`),
      { language: 'nl' },
      { headers: idempotency() },
    );
    expect(sixth.status).toBe(429);
    expect(err(sixth).code).toBe('MARKETING_SMS_TEST_LIMIT');
    const tests = await eventually(() => {
      const got = sms.to(OWN);
      expect(got.length).toBe(5);
      return got;
    });
    expect(tests[0]!.text).toMatch(/^\[TEST\] /);
    expect(sms.sent.every((m) => m.to === OWN)).toBe(true);
  });

  it('the preview counts the SMS as the guest gets it, with the opt-out line', async () => {
    const campaign = await smsCampaign(r);
    const preview = MarketingPreview.parse(
      (await r.admin.send('get', r.path(`/marketing/campaigns/${campaign.id}/preview?language=nl`))).body,
    );
    expect(preview.channel).toBe('sms');
    expect(preview.sms).not.toBeNull();
    expect(preview.sms!.text).toMatch(/^.+: Hoi .+, vrijdag oesteravond!\nAfmelden: .+\/u\/.+ of antwoord STOP$/);
    expect(preview.sms!.encoding).toBe('gsm7');
    expect(preview.sms!.segments).toBe(1);
  });

  it('sends through the notification path, records segments as marketing usage, and shows the cost', async () => {
    const campaign = await smsCampaign(r);
    const scheduled = await scheduleNow(r, campaign);
    expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(200);
    const message = await eventually(() => {
      const got = sms.to(MOBILE);
      expect(got.length).toBe(1);
      return got[0]!;
    });
    expect(message.text).toMatch(/: Hoi Anna, vrijdag oesteravond!\n/);
    expect(message.text).toContain(`${PUBLIC_BASE_URL}/u/`);
    expect(message.text).toMatch(/of antwoord STOP$/);
    expect(message.reference).toBeTruthy();
    // Only the one reachable guest: no SMS to the landline, the withdrawn, the unconsented.
    for (const phone of ['+31301234567', '+31611111111', '+31622222222']) expect(sms.to(phone)).toHaveLength(0);

    const rows = await owner.query<{ channel: string; stream: string; segments: number }>(
      `SELECT n.channel, n.stream, n.segments FROM notification n
       JOIN marketing_recipient mr ON n.marketing_recipient_id = mr.id
       WHERE mr.campaign_id = $1`,
      [campaign.id],
    );
    expect(rows.rows).toEqual([{ channel: 'sms', stream: 'marketing', segments: 1 }]);
    const ledger = await eventually(async () => {
      const got = await owner.query<{ category: string; messages: number; segments: number }>(
        `SELECT category, messages, segments FROM sms_usage_ledger WHERE location_id = $1 AND category = 'marketing'`,
        [r.scope.locationId],
      );
      // The five tests and the one campaign SMS, one segment each.
      expect(got.rows).toEqual([{ category: 'marketing', messages: 6, segments: 6 }]);
      return got.rows[0]!;
    });
    expect(ledger.messages).toBe(6);
    await eventually(async () => {
      const admin = await owner.query<{ marketing_messages: number; marketing_segments: number }>(
        `SELECT marketing_messages, marketing_segments FROM app_admin_sms_usage('2027-05-01') WHERE location_id = $1`,
        [r.scope.locationId],
      );
      expect(admin.rows[0]).toEqual({ marketing_messages: 6, marketing_segments: 6 });
    });

    const results = await eventually(async () => {
      const got = MarketingResults.parse(
        (await r.admin.send('get', r.path(`/marketing/campaigns/${campaign.id}/results`))).body,
      );
      expect(got.sent).toBe(1);
      return got;
    });
    expect(results.sms).toEqual({ segments: 1, costCents: 9, priceMillis: 90 });
    const after = await smsSettings();
    expect(after.usedSegments).toBeGreaterThanOrEqual(6);
  });

  // DR-176 (product owner decision 2026-12-12): the link withdraws marketing SMS only (kind marketing_sms);
  // this test expected the broader SMS withdrawal (kind sms) before that decision.
  it('opening the short link writes nothing; confirming withdraws marketing SMS once, not every SMS', async () => {
    const message = sms.to(MOBILE)[0]!;
    const token = smsOptOutToken(message.text);
    const opened = await request(app.getHttpServer()).get(`/public/unsubscribe/${token}`);
    expect(opened.status).toBe(200);
    const page = PublicUnsubscribe.parse(opened.body);
    expect(page.channel).toBe('sms');
    expect(page.state).toBe('subscribed');
    expect(page.addressMasked).not.toContain('2345');
    const before = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM consent_event WHERE guest_id = $1 AND kind IN ('sms', 'marketing_sms')`,
      [mobile.id],
    );
    expect(before.rows[0]!.n).toBe(0);

    const confirmed = await request(app.getHttpServer()).post(`/public/unsubscribe/${token}`);
    expect(confirmed.status).toBe(200);
    expect(PublicUnsubscribe.parse(confirmed.body).state).toBe('unsubscribed');
    await request(app.getHttpServer()).post(`/public/unsubscribe/${token}`);
    const events = await owner.query<{ kind: string; granted: boolean; source: string }>(
      `SELECT kind, granted, source FROM consent_event WHERE guest_id = $1 AND kind IN ('sms', 'marketing_sms')`,
      [mobile.id],
    );
    // Only marketing SMS: the SMS consent that booking confirmations and reminders check is untouched.
    expect(events.rows).toEqual([{ kind: 'marketing_sms', granted: false, source: 'unsubscribe' }]);
    const audit = await owner.query<{ after_json: { kind: string } }>(
      `SELECT after_json FROM audit_event WHERE action = 'guest.consent_withdrawn' AND entity_id = $1`,
      [mobile.id],
    );
    expect(audit.rows.map((row) => row.after_json.kind)).toEqual(['marketing_sms']);
    // The marketing (e-mail) consent is untouched.
    const marketing = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM consent_event WHERE guest_id = $1 AND kind = 'marketing' AND granted = false`,
      [mobile.id],
    );
    expect(marketing.rows[0]!.n).toBe(0);
    // The next SMS count leaves the guest out.
    const count = MarketingAudiencePreview.parse(
      (
        await r.admin.send(
          'post',
          r.path('/marketing/audiences/preview'),
          { filters: {}, channel: 'sms' },
          { headers: idempotency() },
        )
      ).body,
    );
    expect(count.reachable).toBe(0);
  });
});
