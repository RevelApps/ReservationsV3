import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ChannelReport, ErrorEnvelope, GoogleIntegration, PublicLocation } from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { guestClient, publicBooking, staffApi } from '../experiences/experiences-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B33 — the Google payloads match the generated OpenAPI document
// (FEAT-009 § 10 "Contract: … the Guestit API"): every status a route answers
// is declared, and every body parses with its contract schema.

type Operation = { responses: Record<string, unknown> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const base = '/orgs/{orgId}/locations/{locationId}';

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = doc.paths[path]?.[method]?.responses ?? {};
  expect(Object.keys(declared), `${method.toUpperCase()} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = res.status >= 300 ? ErrorEnvelope.safeParse(res.body) : schema.safeParse(res.body);
  expect(parsed.success, JSON.stringify(res.body)).toBe(true);
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'ggl-contract');
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await app?.close();
  await tdb?.stop();
});

describe('Google Reservations match the contract', () => {
  it('the document declares the public flag and the Google schemas', () => {
    expect(doc.components.schemas.PublicLocation?.required).toContain('google');
    for (const name of ['GoogleIntegration', 'UpdateGoogleIntegrationRequest', 'ChannelReport']) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
  });

  it('every answer of the Google routes is declared and parses', async () => {
    const send = staffApi(r);
    const page = `${base}/integrations/google`;
    check(await send('get', r.path('/integrations/google')), 'get', page, GoogleIntegration);
    check(
      await send('patch', r.path('/integrations/google'), { version: 0, linkAdded: true }),
      'patch',
      page,
      GoogleIntegration,
    );
    check(
      await send('patch', r.path('/integrations/google'), { version: 0, linkAdded: false }),
      'patch',
      page,
      GoogleIntegration,
    );
    check(
      await send('patch', r.path('/integrations/google'), { version: 1, location: { placeId: '!' } }),
      'patch',
      page,
      GoogleIntegration,
    );
    check(
      await send('post', r.path('/integrations/google/reachability'), {}),
      'post',
      `${page}/reachability`,
      GoogleIntegration,
    );
    const report = `${base}/reports/channels`;
    check(
      await send('get', r.path('/reports/channels?source=google&from=2026-09-01&to=2026-09-30')),
      'get',
      report,
      ChannelReport,
    );
    check(
      await send('get', r.path('/reports/channels?source=thefork&from=2026-09-01&to=2026-09-30')),
      'get',
      report,
      ChannelReport,
    );
  });

  it('the public answers: the flag, and 409 GOOGLE_PAUSED declared on the booking route', async () => {
    const location = await guestClient(app).get('/public/book/pub-ggl-contract');
    check(location, 'get', '/public/book/{slug}', PublicLocation);
    const g = GoogleIntegration.parse((await staffApi(r)('get', r.path('/integrations/google'))).body);
    await staffApi(r)('patch', r.path('/integrations/google'), { version: g.version, state: 'off' });
    const refused = await guestClient(app).post(
      '/public/book/pub-ggl-contract/reservations',
      publicBooking({ date: '2026-09-26', ref: 'google' }),
    );
    expect(refused.status).toBe(409);
    check(refused, 'post', '/public/book/{slug}/reservations', PublicLocation);
  });
});
