import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, MarketingCampaign, MarketingSettings } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { giftCardRestaurant } from '../gift-cards/gift-cards-setup';
import { messagingEnv } from '../messaging/messaging-setup';
import { createCampaign, type MarketingRestaurant, scheduleNow } from './marketing-setup';

// FEAT-026 security (THREAT-MODEL § marketing):
//   - the permissions of AUTHORIZATION-MATRIX: read_only reads, a
//     reservation manager drafts but does not send, approval is marketing.send,
//     the settings are the organisation admin's;
//   - an unknown or malformed unsubscribe or click token is 404, and the
//     routes are rate limited before the lookup;
//   - an own sender address at free mail or at Guestit is refused, and an
//     unverified own address is never the sender (no spoofing);
//   - staff routes still need the CSRF token; the one-click POST does not.

let tdb: TestDatabase;
let restoreEnv: (() => void) | undefined;
let app: INestApplication;
let owner: Client;
let r: MarketingRestaurant;

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;
const settingsBody = (version: number, extra: Record<string, unknown> = {}) => ({
  replyTo: null,
  footerAddress: null,
  ownFromAddress: null,
  quietStart: '21:00',
  quietEnd: '09:00',
  frequencyCap: 4,
  frequencyDays: 30,
  attributionDays: 14,
  approvalRequired: false,
  softOptIn: false,
  version,
  ...extra,
});

beforeAll(async () => {
  tdb = await startTestDatabase();
  // The sender-domain records and SMS come from MESSAGING_PROVIDER when the module starts: the simulated provider.
  restoreEnv = messagingEnv();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await giftCardRestaurant(app, 'mkt-sec');
}, 180_000);

afterAll(async () => {
  restoreEnv?.();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('SMS permissions and abuse limits (FEAT-026 P2; THREAT-MODEL § SMS pumping)', () => {
  it('the budget is marketing.settings: a location manager reads it but cannot raise it', async () => {
    const manager = await r.staff('location_manager');
    expect((await manager.send('get', r.path('/marketing/sms'))).status).toBe(200);
    const raised = await manager.send(
      'put',
      r.path('/marketing/sms'),
      { budgetCents: 1000000, version: 0 },
      {
        headers: idempotency(),
      },
    );
    expect(raised.status).toBe(403);
  });

  it('read_only cannot save a test number; a budget above the ceiling is 422', async () => {
    const reader = await r.staff('read_only');
    const number = await reader.send(
      'put',
      r.path('/marketing/sms/test-number'),
      { phone: '+31612345678' },
      {
        headers: idempotency(),
      },
    );
    expect(number.status).toBe(403);
    const huge = await r.admin.send(
      'put',
      r.path('/marketing/sms'),
      { budgetCents: 1000001, version: 0 },
      {
        headers: idempotency(),
      },
    );
    expect(huge.status).toBe(422);
  });

  it('a premium-rate or foreign landline number is refused as test number (toll fraud)', async () => {
    for (const phone of ['+319001234567', '+31201234567', '0612345678', '+31 6 1234']) {
      const res = await r.admin.send(
        'put',
        r.path('/marketing/sms/test-number'),
        { phone },
        {
          headers: idempotency(),
        },
      );
      expect(res.status, phone).toBe(422);
      expect(
        (err(res).details ?? []).map((d) => d.code),
        phone,
      ).toContain('MARKETING_MOBILE_INVALID');
    }
  });

  it('the test number is the user’s own: another user’s saved number is never used', async () => {
    const editor = await r.staff('location_manager');
    const saved = await r.admin.send(
      'put',
      r.path('/marketing/sms/test-number'),
      { phone: '+31612345678' },
      {
        headers: idempotency(),
      },
    );
    expect(saved.status).toBe(200);
    const theirs = await editor.send('get', r.path('/marketing/sms'));
    expect((theirs.body as { testNumberMasked: string | null }).testNumberMasked).toBeNull();
    // The audit keeps the number masked.
    const audit = await owner.query<{ after: unknown }>(
      `SELECT after_json FROM audit_event WHERE action = 'user.mobile_phone.update' AND organisation_id = $1`,
      [r.scope.organisationId],
    );
    expect(JSON.stringify(audit.rows)).not.toContain('12345678');
  });

  it('a sender name must be 1-11 letters, digits or spaces with a letter; an SMS has no image', async () => {
    const base = { name: 'Sms', audienceId: null, defaultLanguage: 'nl', content: {}, cta: { kind: 'booking' } };
    for (const sender of ['12345', 'Veel te lange naam', 'Bad<name>']) {
      const res = await r.admin.send(
        'post',
        r.path('/marketing/campaigns'),
        { ...base, channel: 'sms', imageAssetId: null, sms: { sender, content: { nl: { text: 'Hoi' } } } },
        { headers: idempotency() },
      );
      expect(res.status, sender).toBe(422);
    }
  });
});

describe('marketing permissions (FEAT-026)', () => {
  it('read_only reads but cannot draft', async () => {
    const reader = await r.staff('read_only');
    expect((await reader.send('get', r.path('/marketing/campaigns'))).status).toBe(200);
    const res = await reader.send('post', r.path('/marketing/campaigns'), {}, { headers: idempotency() });
    expect(res.status).toBe(403);
  });

  it('a reservation manager drafts; without the approval step it cannot send, with it the campaign waits', async () => {
    const manager = await r.staff('reservation_manager');
    const campaign = await createCampaign(r, {}, manager);
    const refused = await scheduleNow(r, campaign, manager);
    expect(refused.status).toBe(403);

    const settings = `/orgs/${r.scope.organisationId}/marketing/settings`;
    const saved = await r.admin.send('put', settings, settingsBody(0, { approvalRequired: true }), {
      headers: idempotency(),
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const submitted = await scheduleNow(r, campaign, manager);
    expect(submitted.status).toBe(200);
    const waiting = MarketingCampaign.parse(submitted.body);
    expect(waiting.status).toBe('awaiting_approval');

    // Approving is marketing.send: the manager cannot, the location manager can.
    const self = await manager.send(
      'post',
      r.path(`/marketing/campaigns/${campaign.id}/approve`),
      { version: waiting.version },
      { headers: idempotency() },
    );
    expect(self.status).toBe(403);
    const lead = await r.staff('location_manager');
    const approved = await lead.send(
      'post',
      r.path(`/marketing/campaigns/${campaign.id}/approve`),
      { version: waiting.version },
      { headers: idempotency() },
    );
    expect(approved.status).toBe(200);
    expect(MarketingCampaign.parse(approved.body).status).toBe('scheduled');
  });

  it('the settings are the organisation admin’s', async () => {
    const lead = await r.staff('location_manager');
    expect((await lead.send('get', `/orgs/${r.scope.organisationId}/marketing/settings`)).status).toBe(403);
    // The composer's view of the sender at a location is marketing.read.
    expect((await lead.send('get', r.path('/marketing/settings'))).status).toBe(200);
  });
});

describe('the public links (FEAT-026)', () => {
  it('an unknown or malformed token is 404, the same answer', async () => {
    for (const token of ['AAAAAAAAAAAAAAAAAAAAAA', 'short', "AAAAAAAAAAAAAAAAAAAA'x"]) {
      const view = await request(app.getHttpServer()).get(`/public/unsubscribe/${encodeURIComponent(token)}`);
      expect(view.status, token).toBe(404);
      const post = await request(app.getHttpServer()).post(`/public/unsubscribe/${encodeURIComponent(token)}`);
      expect(post.status, token).toBe(404);
      const click = await request(app.getHttpServer()).get(`/public/marketing/click/${encodeURIComponent(token)}`);
      expect(click.status, token).toBe(404);
    }
    const image = await request(app.getHttpServer()).get('/public/marketing/campaigns/not-a-uuid/image');
    expect(image.status).toBe(404);
  });

  it('guessing tokens is rate limited per IP before the lookup', async () => {
    const ip = '203.0.113.77';
    let limited = false;
    for (let i = 0; i < 130 && !limited; i += 1) {
      const res = await request(app.getHttpServer())
        .get('/public/unsubscribe/AAAAAAAAAAAAAAAAAAAAAA')
        .set('X-Forwarded-For', ip);
      limited = res.status === 429;
    }
    expect(limited).toBe(true);
  });

  it('the token is stored hashed: no table holds it in clear', async () => {
    const columns = await owner.query<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'marketing_unsubscribe_token'`,
    );
    expect(columns.rows.find((c) => c.column_name === 'token_hash')?.data_type).toBe('bytea');
    expect(columns.rows.map((c) => c.column_name)).not.toContain('token');
  });
});

describe('the sender (DR-175)', () => {
  const settings = () => `/orgs/${r.scope.organisationId}/marketing/settings`;
  const current = async () => MarketingSettings.parse((await r.admin.send('get', settings())).body);

  it('an address at free mail or at Guestit cannot be connected', async () => {
    const version = (await current()).version;
    for (const [address, code] of [
      ['eigenaar@gmail.com', 'MARKETING_FREEMAIL_ADDRESS'],
      ['news@guestit.nl', 'MARKETING_GUESTIT_ADDRESS'],
    ] as const) {
      const res = await r.admin.send('put', settings(), settingsBody(version, { ownFromAddress: address }), {
        headers: idempotency(),
      });
      expect(res.status, address).toBe(422);
      expect(err(res).code, address).toBe(code);
    }
  });

  it('an own address is not the sender until its domain is verified', async () => {
    const saved = await r.admin.send(
      'put',
      settings(),
      settingsBody((await current()).version, { ownFromAddress: 'nieuws@pending.degans.example' }),
      { headers: idempotency() },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const pending = MarketingSettings.parse(saved.body);
    expect(pending.ownAddress?.status).toBe('pending');
    expect(pending.sender.fromAddress).toBe('book@guestit.nl');
    expect(pending.ownAddress?.records.length).toBeGreaterThan(0);
    // The audit keeps whether an address is set, never the address.
    const audit = await owner.query(
      `SELECT after_json FROM audit_event WHERE organisation_id = $1 AND action = 'marketingsettings.update'`,
      [r.scope.organisationId],
    );
    expect(JSON.stringify(audit.rows)).not.toContain('degans.example');
  });

  it('staff writes still need the CSRF token; only the one-click unsubscribe does without', async () => {
    const res = await r.admin.send('post', r.path('/marketing/campaigns'), {}, { headers: idempotency(), csrf: null });
    expect(res.status).toBe(403);
    expect(err(res).code).toBe('CSRF_INVALID');
  });
});
