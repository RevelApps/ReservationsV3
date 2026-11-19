import type { INestApplication } from '@nestjs/common';
import {
  createDatabase,
  type Database,
  type ExternalRestaurantProvider,
  syncExternalLink,
  type SyncOutcome,
} from '@guestit/backend';
import { ExternalLink } from '@guestit/contracts';
import { createLogger } from '@guestit/observability/node';
import type { Client } from 'pg';
import { expect } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grantPlatform, idempotency, signIn } from '../support/authz';
import type { FakeClock } from '../support/test-app';

// Block B34 — shared set-up of the external restaurant data suites.

/** Switch synchronisation on with the simulated provider for the api under test (DR-98 d). */
export function externalEnv(on = true): () => void {
  const before = { data: process.env.EXTERNAL_DATA, provider: process.env.EXTERNAL_DATA_PROVIDER };
  if (on) {
    process.env.EXTERNAL_DATA = 'on';
    process.env.EXTERNAL_DATA_PROVIDER = 'simulated';
  } else {
    delete process.env.EXTERNAL_DATA;
    delete process.env.EXTERNAL_DATA_PROVIDER;
  }
  return () => {
    for (const [key, value] of [
      ['EXTERNAL_DATA', before.data],
      ['EXTERNAL_DATA_PROVIDER', before.provider],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

export async function platformAdmin(app: INestApplication, owner: Client, clock: FakeClock, role = 'platform_admin') {
  const user = await createStaff(app);
  await grantPlatform(owner, user.id, role as 'platform_admin', {
    grantedAt: new Date(clock.now().getTime() - 60_000),
  });
  return { user, browser: await signIn(app, user.email, { stepUp: true }) };
}

type Browser = Awaited<ReturnType<typeof platformAdmin>>['browser'];

export const send = (browser: Browser, method: 'get' | 'post', path: string, body?: object) =>
  method === 'get' ? browser.send('get', path) : browser.send('post', path, body ?? {}, { headers: idempotency() });

/** Proposes and verifies a link by hand (block B27b console routes). */
export async function verifiedLink(browser: Browser, locationId: string, externalRestaurantId: string) {
  const proposed = await send(browser, 'post', '/admin/external-links', {
    locationId,
    externalRestaurantId,
    externalName: externalRestaurantId,
  });
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  const link = ExternalLink.parse(proposed.body);
  const verified = await send(browser, 'post', `/admin/external-links/${link.id}/verify`, { version: link.version });
  expect(verified.status, JSON.stringify(verified.body)).toBe(200);
  return ExternalLink.parse(verified.body);
}

export async function linkStatus(browser: Browser, linkId: string): Promise<ExternalLink> {
  const res = await send(browser, 'get', '/admin/external-links');
  expect(res.status).toBe(200);
  const link = (res.body as { items: unknown[] }).items.map((i) => ExternalLink.parse(i)).find((l) => l.id === linkId);
  expect(link).toBeDefined();
  return link!;
}

export function syncer(url: string) {
  const db: Database = createDatabase(url, { maxConnections: 2 });
  // The lines are kept so the alert rules can be checked against them (block B26, DR-109).
  const logs: string[] = [];
  const logger = createLogger({
    service: 'worker',
    level: 'info',
    destination: { write: (line: string) => void logs.push(line) },
  });
  return {
    db,
    logs,
    run(
      provider: ExternalRestaurantProvider,
      scope: { organisationId: string; locationId: string },
      linkId: string,
    ): Promise<SyncOutcome> {
      return syncExternalLink({ db, provider, logger, now: () => new Date() }, scope, linkId);
    },
    close: () => db.destroy(),
  };
}

export const restaurantRecord = (externalId: string, name: string, town = 'Utrecht') => ({
  externalId,
  name,
  street: 'Teststraat 1',
  postcode: '1234 AB',
  town,
  country: 'NL',
  phone: '030 000 0000',
  vatNumber: null,
  cocNumber: null,
});
