import type { INestApplication } from '@nestjs/common';
import {
  AdminFailedImportList,
  AdminImportTemplateList,
  AdminImportUsageList,
  ImportAiSetting,
} from '@guestit/contracts';
import { createDatabase, type Database, type ImportAiProvider, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grantPlatform, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { fixture, fixtureAi, getJob, requestAnalysis, runAnalysis, uploaded } from '../imports/imports-setup';

// FEAT-025 part 7: the AI import in the Guestit Admin console.
//   - usage and estimated cost per organisation, the latest failed imports, the learned templates;
//   - only a platform_admin (import.execute on a Guestit role) sees them — support and restaurant staff do not;
//   - nothing in them names a file or a guest;
//   - the kill switch: off = no AI call for any import at the next analysis; step-up; version-checked; audited.

const MINUTE = 60_000;
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
let haven: Restaurant;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  haven = await restaurant(app, 'admin-imports');
  // A failed import (an unsafe XML file) and an analysed one whose AI calls cost something.
  const broken = await requestAnalysis(haven, await uploaded(haven, 'secret-guests-list.xml', fixture('xxe.xml')));
  await runAnalysis({ db: worker, store, ai: null }, haven, broken.id);
  const job = await uploaded(haven, 'reservations.xml');
  await owner.query(
    `INSERT INTO import_ai_call (organisation_id, location_id, import_job_id, purpose, provider, model,
       input_tokens, output_tokens, cost_micros, outcome, created_at)
     VALUES ($1, $2, $3, 'mapping', 'anthropic', 'claude-opus-5-5', 1000, 200, 10000, 'ok', $4),
            ($1, $2, $3, 'extraction', 'anthropic', 'claude-opus-5-5', 500, 100, NULL, 'ok', $4)`,
    [haven.scope.organisationId, haven.scope.locationId, job.id, clock.now()],
  );
  await owner.query(
    `INSERT INTO import_template (organisation_id, location_id, fingerprint, version, columns, entries_json,
       learned_from_job_id, uses, created_at, updated_at)
     VALUES ($1, $2, $3, 1, ARRAY['datum', 'naam', 'opmerking'],
       '[{"sourceColumn":"Datum","targetField":"reservation.date"},{"sourceColumn":"Naam","targetField":"guest.name"},{"sourceColumn":"Opmerking","targetField":null}]',
       $4, 3, $5, $5)`,
    [haven.scope.organisationId, haven.scope.locationId, 'a'.repeat(64), job.id, clock.now()],
  );
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function platformUser(role: 'support' | 'platform_admin', stepUp = true) {
  const user = await createStaff(app);
  await grantPlatform(owner, user.id, role, { grantedAt: new Date(clock.now().getTime() - MINUTE) });
  return { user, browser: await signIn(app, user.email, { stepUp }) };
}

describe('the AI import in the console', () => {
  it('a platform_admin sees usage and cost, failed imports and templates — no file name, no guest', async () => {
    const { browser } = await platformUser('platform_admin');
    const usage = AdminImportUsageList.parse((await browser.send('get', '/admin/imports/usage?days=30')).body);
    const mine = usage.items.find((item) => item.organisationId === haven.scope.organisationId)!;
    expect(mine).toMatchObject({
      imports: 2,
      failed: 1,
      aiCalls: 2,
      inputTokens: 1500,
      outputTokens: 300,
      costUsd: 0.01,
      unpricedCalls: 1,
    });
    expect(usage.totals.aiCalls).toBeGreaterThanOrEqual(2);

    const failed = AdminFailedImportList.parse((await browser.send('get', '/admin/imports/failed')).body);
    expect(failed.items.find((item) => item.organisationId === haven.scope.organisationId)).toMatchObject({
      sourceType: 'xml',
      failure: 'xml_unsafe',
    });
    expect(JSON.stringify(failed)).not.toContain('secret-guests-list');

    const templates = AdminImportTemplateList.parse((await browser.send('get', '/admin/imports/templates')).body);
    expect(templates.items.find((item) => item.organisationId === haven.scope.organisationId)).toMatchObject({
      version: 1,
      status: 'active',
      columns: 3,
      mappedColumns: 2,
      uses: 3,
    });
    expect(JSON.stringify(templates)).not.toContain('Opmerking');

    const bad = await browser.send('get', '/admin/imports/usage?days=0');
    expect(bad.status).toBe(422);
  });

  it('support and restaurant staff cannot see it', async () => {
    const { browser } = await platformUser('support');
    for (const route of ['usage', 'failed', 'templates', 'settings']) {
      expect((await browser.send('get', `/admin/imports/${route}`)).status).toBe(403);
    }
    expect((await haven.admin.send('get', '/admin/imports/usage')).status).toBe(404);
  });

  it('the kill switch: step-up, version check, audit; off means no AI call at the next analysis', async () => {
    const { user, browser } = await platformUser('platform_admin');
    const before = ImportAiSetting.parse((await browser.send('get', '/admin/imports/settings')).body);
    expect(before.aiEnabled).toBe(true);

    const { browser: noStepUp } = await platformUser('platform_admin', false);
    const refused = await noStepUp.send(
      'put',
      '/admin/imports/settings',
      { aiEnabled: false, version: before.version },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(403);

    const off = await browser.send(
      'put',
      '/admin/imports/settings',
      { aiEnabled: false, version: before.version },
      { headers: idempotency() },
    );
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    const after = ImportAiSetting.parse(off.body);
    expect([after.aiEnabled, after.version]).toEqual([false, before.version + 1]);
    const stale = await browser.send(
      'put',
      '/admin/imports/settings',
      { aiEnabled: true, version: before.version },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    const { rows } = await owner.query(
      `SELECT actor_id, after_json FROM platform_audit_event WHERE action = 'import.ai_disabled'`,
    );
    expect(rows).toEqual([
      { actor_id: user.id, after_json: { key: 'import.ai_enabled', aiEnabled: false, before: true } },
    ]);

    // The worker reads the switch: the AI provider is not called.
    const ai: ImportAiProvider & { requests: unknown[] } = fixtureAi(null);
    const job = await requestAnalysis(haven, await uploaded(haven, 'reservations.xml'));
    expect(await runAnalysis({ db: worker, store, ai }, haven, job.id)).toBe('analyzed');
    expect(ai.requests).toHaveLength(0);
    expect((await getJob(haven, job.id)).ai.outcome).toBe('off');

    const on = await browser.send(
      'put',
      '/admin/imports/settings',
      { aiEnabled: true, version: after.version },
      { headers: idempotency() },
    );
    expect(ImportAiSetting.parse(on.body).aiEnabled).toBe(true);
    const again = await requestAnalysis(haven, await uploaded(haven, 'reservations.xml'));
    await runAnalysis({ db: worker, store, ai }, haven, again.id);
    expect(ai.requests).toHaveLength(1);
  });
});
