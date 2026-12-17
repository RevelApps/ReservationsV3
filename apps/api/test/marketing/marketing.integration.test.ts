import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  MarketingAudiencePreview,
  MarketingCampaign,
  MarketingPreview,
  MarketingResults,
  MarketingSettings,
  MarketingTestQueued,
  PublicUnsubscribe,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, PUBLIC_BASE_URL, startTestWorker } from '../support/test-worker';
import { giftCardRestaurant } from '../gift-cards/gift-cards-setup';
import {
  createCampaign,
  dispatchCampaigns,
  type MarketingRestaurant,
  scheduleNow,
  type SeededGuest,
  seedGuest,
  unsubscribeToken,
} from './marketing-setup';

// FEAT-026 P1 (DR-165, DR-166, DR-175) against the real api, worker and database:
//   - the live count never shows a guest without consent as reachable;
//   - a test goes to the staff member's own address through the one sender;
//   - "send now" snapshots the audience, queues e-mails in batches through the
//     notification path on the marketing stream, each recipient row carrying
//     the consent event that allowed it;
//   - the e-mail comes from "<restaurant> via Guestit" <book@guestit.nl> with
//     the one-click unsubscribe headers (RFC 8058);
//   - opening the unsubscribe page (GET) writes no consent event (link
//     scanners; DR-175 i, changed 2026-12-12);
//   - unsubscribing records one consent event (source unsubscribe) for the
//     organisation; a repeat records nothing;
//   - the button counts the click and leads to the booking page with the campaign;
//   - the results count sent, unsubscribed and clicked.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let dispatcher: { stop: () => void } | undefined;
let r: MarketingRestaurant;
let yes: SeededGuest;
let none: SeededGuest;
let no: SeededGuest;
const clock = new FakeClock(new Date('2027-05-12T10:00:00.000Z'));

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;
let ips = 0;
const anonymous = () => `198.51.100.${(ips = (ips % 250) + 1)}`;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
  dispatcher = dispatchCampaigns(worker, () => clock.now());
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await giftCardRestaurant(app, 'mkt-int');
  yes = await seedGuest(owner, r, { email: 'yes@example.test', firstName: 'Anna', consent: true });
  none = await seedGuest(owner, r, { email: 'none@example.test', firstName: 'Bram', consent: null });
  no = await seedGuest(owner, r, { email: 'no@example.test', firstName: 'Cas', consent: false });
}, 180_000);

afterAll(async () => {
  dispatcher?.stop();
  await worker?.stop();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('marketing campaigns (FEAT-026 P1)', () => {
  it('the live count shows only guests with a "yes" as reachable', async () => {
    const res = await r.admin.send(
      'post',
      r.path('/marketing/audiences/preview'),
      { filters: {} },
      {
        headers: idempotency(),
      },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const count = MarketingAudiencePreview.parse(res.body);
    expect(count.matched).toBe(3);
    expect(count.reachable).toBe(1);
    expect(count.leftOut.noConsent).toBe(1);
    expect(count.leftOut.unsubscribed).toBe(1);
  });

  it('the settings start at the defaults: Guestit’s no-reply sender with a warning', async () => {
    const res = await r.admin.send('get', `/orgs/${r.scope.organisationId}/marketing/settings`);
    expect(res.status).toBe(200);
    const settings = MarketingSettings.parse(res.body);
    expect(settings.version).toBe(0);
    expect(settings.sender).toMatchObject({ mode: 'default', fromAddress: 'book@guestit.nl', warning: 'no_reply' });
    expect(settings.sender.fromName).toContain('via Guestit');
    expect(settings).toMatchObject({ quietStart: '21:00', quietEnd: '09:00', frequencyCap: 4, softOptIn: false });
  });

  it('the preview renders the fixed layout and shows the sender warning', async () => {
    const campaign = await createCampaign(r);
    const res = await r.admin.send('get', r.path(`/marketing/campaigns/${campaign.id}/preview?language=nl`));
    expect(res.status).toBe(200);
    const preview = MarketingPreview.parse(res.body);
    expect(preview.subject).toContain('Lente bij');
    expect(preview.html).toContain(`ref=campaign&amp;cid=${campaign.id}`);
    expect(preview.html).not.toContain('<script');
    expect(preview.sender.warning).toBe('no_reply');

    // The composer's frame loads the same e-mail as a page of its own: sandboxed, no script, no-store.
    const page = await r.admin.send('get', r.path(`/marketing/campaigns/${campaign.id}/preview/page?language=nl`));
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['content-security-policy']).toContain('sandbox');
    expect(page.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(page.headers['cache-control']).toBe('private, no-store');
    expect(page.text).toContain(`ref=campaign&amp;cid=${campaign.id}`);
  });

  it('a test goes to the staff member’s own address, marked [TEST], and is not a recipient in the results', async () => {
    const campaign = await createCampaign(r);
    const res = await r.admin.send(
      'post',
      r.path(`/marketing/campaigns/${campaign.id}/test`),
      { language: 'nl' },
      {
        headers: idempotency(),
      },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    MarketingTestQueued.parse(res.body);
    // The test goes to the signed-in staff member who asked for it.
    const mail = await eventually(() => {
      const sent = worker.transport.to(r.adminEmail).find((m) => m.subject.startsWith('[TEST]'));
      expect(sent).toBeDefined();
      return sent!;
    });
    expect(mail.stream).toBe('marketing');
    expect(mail.fromAddress).toBe('book@guestit.nl');
    const results = MarketingResults.parse(
      (await r.admin.send('get', r.path(`/marketing/campaigns/${campaign.id}/results`))).body,
    );
    expect(results.recipients).toBe(0);
  });

  it('send now: only the guest with a "yes" gets it, with the proof, the sender and the one-click headers', async () => {
    const campaign = await createCampaign(r);
    const scheduled = await scheduleNow(r, campaign);
    expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(200);
    expect(MarketingCampaign.parse(scheduled.body).status).toBe('scheduled');

    const mail = await eventually(() => {
      const sent = worker.transport.to(yes.email!);
      expect(sent).toHaveLength(1);
      return sent[0]!;
    }, 30_000);
    expect(worker.transport.to(none.email!)).toHaveLength(0);
    expect(worker.transport.to(no.email!)).toHaveLength(0);
    expect(mail.stream).toBe('marketing');
    expect(mail.fromAddress).toBe('book@guestit.nl');
    expect(mail.fromName).toMatch(/via Guestit$/);
    expect(mail.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(mail.headers?.['List-Unsubscribe']).toContain(`${PUBLIC_BASE_URL}/api/public/unsubscribe/`);
    expect(mail.text).toContain('Anna');

    const rows = await owner.query<{
      guest_id: string;
      basis: string;
      consent_event_id: string | null;
      status: string;
    }>(
      `SELECT guest_id, basis, consent_event_id, status FROM marketing_recipient
       WHERE campaign_id = $1 AND guest_id IS NOT NULL ORDER BY guest_id`,
      [campaign.id],
    );
    const ofYes = rows.rows.find((row) => row.guest_id === yes.id)!;
    expect(ofYes).toMatchObject({ basis: 'consent', consent_event_id: yes.consentEventId, status: 'queued' });
    for (const other of [none, no]) {
      expect(rows.rows.find((row) => row.guest_id === other.id)?.status).toBe('skipped');
    }
    await eventually(async () => {
      const done = MarketingCampaign.parse(
        (await r.admin.send('get', r.path(`/marketing/campaigns/${campaign.id}`))).body,
      );
      expect(done.status).toBe('sent');
    });

    // The button: counted once, then to the booking page with the campaign.
    const token = unsubscribeToken(mail.headers);
    const click = await request(app.getHttpServer())
      .get(`/public/marketing/click/${token}`)
      .set('X-Forwarded-For', anonymous());
    expect(click.status).toBe(302);
    expect(click.headers.location).toContain(`ref=campaign&cid=${campaign.id}`);

    // Opening the page (a link scanner does it too) changes nothing (DR-175 i, changed 2026-12-12).
    const opened = await request(app.getHttpServer())
      .get(`/public/unsubscribe/${token}`)
      .set('X-Forwarded-For', anonymous());
    expect(opened.status).toBe(200);
    const shown = PublicUnsubscribe.parse(opened.body);
    expect(shown.state).toBe('subscribed');
    expect(shown.addressMasked).toMatch(/^.\*\*\*@/);
    const afterOpen = await owner.query<{ n: string }>(
      `SELECT count(*) AS n FROM consent_event WHERE guest_id = $1 AND source = 'unsubscribe'`,
      [yes.id],
    );
    expect(Number(afterOpen.rows[0]?.n)).toBe(0);
    const tokenAfterOpen = await owner.query<{ used_at: Date | null }>(
      `SELECT t.used_at FROM marketing_unsubscribe_token t JOIN marketing_recipient r ON r.id = t.recipient_id
       WHERE r.campaign_id = $1 AND r.guest_id = $2`,
      [campaign.id, yes.id],
    );
    expect(tokenAfterOpen.rows[0]?.used_at).toBeNull();

    // One-click unsubscribe (RFC 8058): no session, no CSRF, no Idempotency-Key.
    const first = await request(app.getHttpServer())
      .post(`/public/unsubscribe/${token}`)
      .set('X-Forwarded-For', anonymous())
      .type('form')
      .send('List-Unsubscribe=One-Click');
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(PublicUnsubscribe.parse(first.body).state).toBe('unsubscribed');
    const again = await request(app.getHttpServer())
      .post(`/public/unsubscribe/${token}`)
      .set('X-Forwarded-For', anonymous());
    expect(again.status).toBe(200);
    const events = await owner.query<{ granted: boolean; source: string }>(
      `SELECT granted, source FROM consent_event WHERE guest_id = $1 AND kind = 'marketing' ORDER BY occurred_at`,
      [yes.id],
    );
    expect(events.rows).toEqual([
      { granted: true, source: 'booking' },
      { granted: false, source: 'unsubscribe' },
    ]);
    const page = await request(app.getHttpServer())
      .get(`/public/unsubscribe/${token}`)
      .set('X-Forwarded-For', anonymous());
    expect(PublicUnsubscribe.parse(page.body).state).toBe('unsubscribed');

    const results = MarketingResults.parse(
      (await r.admin.send('get', r.path(`/marketing/campaigns/${campaign.id}/results`))).body,
    );
    expect(results).toMatchObject({ recipients: 1, sent: 1, unsubscribed: 1, clicked: 1, attributionDays: 14 });
    expect(results.leftOut.no_consent).toBe(1);
    expect(results.leftOut.unsubscribed).toBe(1);

    // The audit holds no address and no text.
    const audit = await owner.query<{ action: string; before_json: unknown; after_json: unknown }>(
      `SELECT action, before_json, after_json FROM audit_event WHERE organisation_id = $1 AND action LIKE 'marketing%'`,
      [r.scope.organisationId],
    );
    expect(audit.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit.rows)).not.toContain('@example.test');
    expect(JSON.stringify(audit.rows)).not.toContain('lentemenu');
  });

  it('a draft that was sent can no longer change', async () => {
    const campaign = await createCampaign(r);
    const scheduled = MarketingCampaign.parse((await scheduleNow(r, campaign)).body);
    const res = await r.admin.send(
      'put',
      r.path(`/marketing/campaigns/${campaign.id}`),
      {
        name: 'Anders',
        audienceId: null,
        defaultLanguage: 'nl',
        content: campaign.content,
        imageAssetId: null,
        cta: { kind: 'booking' },
        version: scheduled.version,
      },
      { headers: idempotency() },
    );
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('MARKETING_CAMPAIGN_NOT_DRAFT');
  });

  it('scheduling refuses a local time that does not exist, and asks the occurrence of a double one (ADR 0016)', async () => {
    const campaign = await createCampaign(r);
    const gap = await r.admin.send(
      'post',
      r.path(`/marketing/campaigns/${campaign.id}/schedule`),
      { when: 'later', date: '2028-03-26', time: '02:30', version: campaign.version },
      { headers: idempotency() },
    );
    expect(gap.status).toBe(422);
    expect(err(gap).code).toBe('nonexistent-local-time');
    const twice = await r.admin.send(
      'post',
      r.path(`/marketing/campaigns/${campaign.id}/schedule`),
      { when: 'later', date: '2027-10-31', time: '02:30', version: campaign.version },
      { headers: idempotency() },
    );
    expect(twice.status).toBe(422);
    expect(err(twice).code).toBe('ambiguous-local-time');
  });

  it('a sent campaign never touches a reservation', async () => {
    const before = await owner.query('SELECT count(*)::int AS n FROM reservation WHERE organisation_id = $1', [
      r.scope.organisationId,
    ]);
    const campaign = await createCampaign(r);
    await scheduleNow(r, campaign);
    await eventually(async () => {
      const done = MarketingCampaign.parse(
        (await r.admin.send('get', r.path(`/marketing/campaigns/${campaign.id}`))).body,
      );
      expect(done.status).toBe('sent');
    }, 30_000);
    const after = await owner.query('SELECT count(*)::int AS n FROM reservation WHERE organisation_id = $1', [
      r.scope.organisationId,
    ]);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });
});
