import type { INestApplication } from '@nestjs/common';
import { createDatabase, simulatedProvider, syncExternalLink } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, grantPlatform, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { externalEnv, platformAdmin, send, verifiedLink } from './external-setup';

// Block B34 — security of the external restaurant data adapter (ADR 0015;
// DR-98; EXTERNAL-RESTAURANT-DATA.md acceptance 1 and § Security): only a
// Guestit Admin searches and onboards, with step-up for the change; the
// switch off means no provider; provider errors never reach logs, the console
// or the database (a provider message could carry a credential).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let restore: () => void;
const clock = new FakeClock();
const create = {
  externalRestaurantId: 'SIM-1003',
  slug: 'de-molen',
  publicSlug: 'de-molen',
  timezone: 'Europe/Amsterdam',
  ownerEmail: 'molen-owner@test.invalid',
};

beforeAll(async () => {
  restore = externalEnv(true);
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  restore();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('who may search and onboard from an external record', () => {
  it('support can neither search nor create (as with the links, B27b); an organisation admin finds no console; step-up is required', async () => {
    const support = await platformAdmin(app, owner, clock, 'support');
    expect((await send(support.browser, 'get', '/admin/external-records?q=molen')).status).toBe(403);
    const refused = await send(support.browser, 'post', '/admin/organisations/from-external', create);
    expect(refused.status).toBe(403);

    const org = await services(app).onboarding.createOrganisation(
      onboardingCommand('ext-sec', { name: 'Sec', town: 'Ede', ownerEmail: 'ext-sec@test.invalid' }),
    );
    const user = await createStaff(app);
    await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
    const orgAdmin = await signIn(app, user.email, { stepUp: true });
    expect((await send(orgAdmin, 'get', '/admin/external-records?q=molen')).status).toBe(404);
    expect((await send(orgAdmin, 'post', '/admin/organisations/from-external', create)).status).toBe(404);

    const noStepUp = await createStaff(app);
    await grantPlatform(owner, noStepUp.id, 'platform_admin', { grantedAt: new Date(clock.now().getTime() - 60_000) });
    const browser = await signIn(app, noStepUp.email, { stepUp: false });
    const res = await send(browser, 'post', '/admin/organisations/from-external', create);
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('STEP_UP_REQUIRED');
    expect((await owner.query("SELECT 1 FROM organisation WHERE slug = 'de-molen'")).rows).toEqual([]);
  });

  it('a malformed search is 422; the request body cannot supply the record’s data', async () => {
    const admin = await platformAdmin(app, owner, clock);
    expect((await send(admin.browser, 'get', '/admin/external-records?q=x')).status).toBe(422);
    const res = await send(admin.browser, 'post', '/admin/organisations/from-external', {
      ...create,
      name: 'Zelf verzonnen',
    });
    expect(res.status).toBe(422);
  });
});

describe('the switch and provider errors', () => {
  it('a provider message never reaches the database, the logs or the console', async () => {
    const admin = await platformAdmin(app, owner, clock);
    const org = await services(app).onboarding.createOrganisation(
      onboardingCommand('ext-leak', { name: 'Leak', town: 'Ede', ownerEmail: 'ext-leak@test.invalid' }),
    );
    const link = await verifiedLink(admin.browser, org.locationId, 'SIM-1001');
    const logs: string[] = [];
    const { Writable } = await import('node:stream');
    const logger = createLogger({
      service: 'worker',
      level: 'trace',
      destination: new Writable({
        write(chunk, _e, done) {
          logs.push(String(chunk));
          done();
        },
      }),
    });
    const secret = 'Bearer s3cr3t-token password=hunter2';
    const leaky = simulatedProvider();
    leaky.products = () => Promise.reject(new Error(secret));
    const db = createDatabase(tdb.appUrl, { maxConnections: 2 });
    try {
      await expect(
        syncExternalLink({ db, provider: leaky, logger, now: () => new Date() }, org, link.id),
      ).rejects.toThrow('provider_error');
    } finally {
      await db.destroy();
    }
    const stored = await owner.query('SELECT failure, issues::text FROM external_sync_run WHERE link_id = $1', [
      link.id,
    ]);
    expect(JSON.stringify(stored.rows)).not.toContain('hunter2');
    expect(stored.rows.map((r) => r.failure)).toContain('provider_error');
    expect(logs.join('')).not.toContain('hunter2');
    const console = await send(admin.browser, 'get', '/admin/external-links');
    expect(JSON.stringify(console.body)).not.toContain('hunter2');
  });
});

describe('switched off (the production default)', () => {
  let offApp: INestApplication;
  let undo: () => void;

  beforeAll(async () => {
    undo = externalEnv(false);
    offApp = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  }, 60_000);

  afterAll(async () => {
    undo();
    await offApp?.close();
  });

  it('search and onboarding answer 503 EXTERNAL_DATA_UNAVAILABLE; the list says sync is off', async () => {
    const admin = await platformAdmin(offApp, owner, clock);
    const search = await send(admin.browser, 'get', '/admin/external-records?q=zon');
    expect(search.status).toBe(503);
    expect(errorOf(search).code).toBe('EXTERNAL_DATA_UNAVAILABLE');
    const created = await send(admin.browser, 'post', '/admin/organisations/from-external', create);
    expect(created.status).toBe(503);
    const list = await send(admin.browser, 'get', '/admin/external-links');
    expect((list.body as { syncEnabled: boolean }).syncEnabled).toBe(false);
  });
});
