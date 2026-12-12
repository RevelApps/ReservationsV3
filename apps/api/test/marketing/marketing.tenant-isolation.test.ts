import type { INestApplication } from '@nestjs/common';
import {
  MarketingAudiencePreview,
  MarketingAutomation,
  MarketingAutomationList,
  MarketingCampaignList,
  MarketingSmsSettings,
} from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { giftCardRestaurant } from '../gift-cards/gift-cards-setup';
import { content, createCampaign, type MarketingRestaurant, seedGuest } from './marketing-setup';

// FEAT-026 and the three locks of tenant isolation:
//   - another organisation's campaign, audience and settings are 404 for
//     reading and for every change;
//   - another location of the same organisation does not see this location's
//     campaigns, nor count its guests;
//   - row-level security alone hides the other organisation's rows;
//   - P2: the SMS budget and the test number route are 404 across
//     organisations, and a budget belongs to one location.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let a: MarketingRestaurant;
let b: MarketingRestaurant;
let secondA: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  a = await giftCardRestaurant(app, 'mkt-ten-a');
  b = await giftCardRestaurant(app, 'mkt-ten-b');
  secondA = await a.secondLocation('two');
  await seedGuest(owner, a, { email: 'a1@example.test', consent: true });
  await seedGuest(owner, a, { email: 'a2@example.test', consent: true });
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('marketing across tenants (FEAT-026)', () => {
  it('another organisation gets 404 for a campaign and every change to it', async () => {
    const campaign = await createCampaign(a);
    const foreign = `/orgs/${a.scope.organisationId}/locations/${a.scope.locationId}/marketing/campaigns/${campaign.id}`;
    expect((await b.admin.send('get', foreign)).status).toBe(404);
    expect((await b.admin.send('get', b.path(`/marketing/campaigns/${campaign.id}`))).status).toBe(404);
    for (const [action, body] of [
      ['test', { language: 'nl' }],
      ['schedule', { when: 'now', version: campaign.version }],
      ['approve', { version: campaign.version }],
      ['cancel', { version: campaign.version }],
    ] as const) {
      const res = await b.admin.send('post', b.path(`/marketing/campaigns/${campaign.id}/${action}`), body, {
        headers: idempotency(),
      });
      expect(res.status, action).toBe(404);
    }
    expect((await b.admin.send('get', b.path(`/marketing/campaigns/${campaign.id}/results`))).status).toBe(404);
    expect((await b.admin.send('get', b.path(`/marketing/campaigns/${campaign.id}/preview`))).status).toBe(404);
    const list = MarketingCampaignList.parse((await b.admin.send('get', b.path('/marketing/campaigns'))).body);
    expect(list.items).toHaveLength(0);
  });

  it('another organisation’s settings are 404', async () => {
    const res = await b.admin.send('get', `/orgs/${a.scope.organisationId}/marketing/settings`);
    expect(res.status).toBe(404);
    const put = await b.admin.send(
      'put',
      `/orgs/${a.scope.organisationId}/marketing/settings`,
      {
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
        version: 0,
      },
      { headers: idempotency() },
    );
    expect(put.status).toBe(404);
  });

  it('another organisation gets 404 for the SMS budget, its change and the test number (P2)', async () => {
    const foreign = `/orgs/${a.scope.organisationId}/locations/${a.scope.locationId}/marketing/sms`;
    expect((await b.admin.send('get', foreign)).status).toBe(404);
    const put = await b.admin.send('put', foreign, { budgetCents: 100000, version: 0 }, { headers: idempotency() });
    expect(put.status).toBe(404);
    const number = await b.admin.send(
      'put',
      `${foreign}/test-number`,
      { phone: '+31612345678' },
      {
        headers: idempotency(),
      },
    );
    expect(number.status).toBe(404);
    const rows = await owner.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM marketing_location_settings WHERE location_id = $1',
      [a.scope.locationId],
    );
    expect(rows.rows[0]).toEqual({ n: 0 });
  });

  it('a budget of one location is not the budget of another location of the same organisation (P2)', async () => {
    const saved = await a.admin.send(
      'put',
      a.path('/marketing/sms'),
      { budgetCents: 1500, version: 0 },
      {
        headers: idempotency(),
      },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const other = MarketingSmsSettings.parse((await a.admin.send('get', a.path('/marketing/sms', secondA))).body);
    expect(other.budgetCents).toBe(0);
    expect(other.version).toBe(0);
  });

  it('another location of the same organisation neither sees the campaign nor counts its guests', async () => {
    const campaign = await createCampaign(a);
    expect((await a.admin.send('get', a.path(`/marketing/campaigns/${campaign.id}`, secondA))).status).toBe(404);
    const count = MarketingAudiencePreview.parse(
      (
        await a.admin.send(
          'post',
          a.path('/marketing/audiences/preview', secondA),
          { filters: {} },
          {
            headers: idempotency(),
          },
        )
      ).body,
    );
    expect(count.matched).toBe(0);
  });

  it('row-level security alone hides the other organisation’s campaigns and recipients', async () => {
    await createCampaign(a);
    const app_ = new Client({ connectionString: tdb.appUrl });
    await app_.connect();
    try {
      await app_.query('BEGIN');
      await app_.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.scope.organisationId]);
      await app_.query(`SELECT set_config('app.location_id', $1, true)`, [b.scope.locationId]);
      for (const table of [
        'marketing_campaign',
        'marketing_recipient',
        'marketing_audience',
        'marketing_settings',
        'marketing_location_settings',
      ]) {
        const rows = await app_.query(`SELECT count(*)::int AS n FROM ${table} WHERE organisation_id = $1`, [
          a.scope.organisationId,
        ]);
        expect(rows.rows[0], table).toEqual({ n: 0 });
      }
      await app_.query('ROLLBACK');
    } finally {
      await app_.end();
    }
  });
});

describe('automations across tenants (FEAT-026 P3; DR-177)', () => {
  it('an automation belongs to one location: another organisation and another location see only their own', async () => {
    const body = {
      channel: 'email',
      days: 1,
      windowStart: '10:00',
      windowEnd: '18:00',
      defaultLanguage: 'nl',
      content,
      sms: null,
      imageAssetId: null,
      cta: { kind: 'booking' },
      version: 0,
    };
    const saved = await a.admin.send('put', a.path('/marketing/automations/thank_you'), body, {
      headers: idempotency(),
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const version = MarketingAutomation.parse(saved.body).version;
    const foreign = `/orgs/${a.scope.organisationId}/locations/${a.scope.locationId}/marketing/automations`;
    expect((await b.admin.send('get', foreign)).status).toBe(404);
    for (const action of ['enable', 'approve', 'disable']) {
      const res = await b.admin.send('post', `${foreign}/thank_you/${action}`, { version }, { headers: idempotency() });
      expect(res.status, action).toBe(404);
    }
    expect((await b.admin.send('put', `${foreign}/thank_you`, body, { headers: idempotency() })).status).toBe(404);
    // The same organisation's other location has its own, never-saved automation.
    const other = MarketingAutomationList.parse(
      (await a.admin.send('get', a.path('/marketing/automations', secondA))).body,
    );
    expect(other.items.find((item) => item.kind === 'thank_you')?.version).toBe(0);
    // Organisation B lists only its own automations, none saved.
    const rows = await b.admin.send('get', b.path('/marketing/automations'));
    expect(MarketingAutomationList.parse(rows.body).items.every((item) => item.version === 0)).toBe(true);
  });
});
