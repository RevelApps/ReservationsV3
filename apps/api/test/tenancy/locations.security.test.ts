import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, Location } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { onboardingCommand, services, startTestApp, TEST_USER_HEADER } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B04 negative API tests: the fail-closed seam in production wiring,
// 401 / 403 / 404 semantics, Idempotency-Key, mass assignment, validation,
// conflicts and optimistic concurrency.

let tdb: TestDatabase;
let app: INestApplication;
let production: INestApplication;
let org: { organisationId: string; locationId: string };

const ADMIN = '0192f0a0-0000-7000-8000-000000000001'; // user ids are UUIDs (block B07 audits the actor)
const READER = '0192f0a0-0000-7000-8000-000000000002';

beforeAll(async () => {
  tdb = await startTestDatabase();
  const bootstrap = await startTestApp({ url: tdb.appUrl, memberships: {} });
  org = await services(bootstrap).onboarding.createOrganisation(onboardingCommand('sec'));
  await bootstrap.close();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: {
      [ADMIN]: [{ organisationId: org.organisationId, permissions: ['location.read', 'location.manage'] }],
      [READER]: [{ organisationId: org.organisationId, permissions: ['location.read'] }],
    },
  });
  // The application exactly as main.ts wires it: no test seams.
  production = await startTestApp({ url: tdb.appUrl, memberships: false });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await production?.close();
  await tdb?.stop();
});

const valid = (key: string, extra: object = {}) => ({
  name: `Location ${key}`,
  slug: key,
  publicSlug: `public-${key}`,
  timezone: 'Europe/Amsterdam',
  address: { town: 'Leiden', country: 'NL' },
  ...extra,
});

const error = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const key = () => `idem-${Math.random().toString(36).slice(2)}`;

describe('production wiring until blocks B05/B06 (register DR-35)', () => {
  it('answers 401 on every protected route, even with a forged test header', async () => {
    const server = production.getHttpServer();
    const base = `/orgs/${org.organisationId}/locations`;
    for (const res of [
      await request(server).get(base),
      await request(server).get(`${base}/${org.locationId}`),
      await request(server).post(base).set('Idempotency-Key', key()).send(valid('x')),
      await request(server)
        .put(`${base}/${org.locationId}`)
        .set('Idempotency-Key', key())
        .send(valid('x', { version: 1 })),
      await request(server).get(base).set(TEST_USER_HEADER, ADMIN),
    ]) {
      expect(res.status).toBe(401);
      expect(error(res)).toMatchObject({ type: 'auth', code: 'UNAUTHENTICATED' });
      expect(error(res).correlationId).toBe(res.headers['x-request-id']);
    }
  });

  it('still serves the public health routes', async () => {
    await request(production.getHttpServer()).get('/health').expect(200);
  });
});

describe('401, 403 and 404 (block B04)', () => {
  it('401 without a user', async () => {
    const res = await request(app.getHttpServer()).get(`/orgs/${org.organisationId}/locations`);
    expect(res.status).toBe(401);
  });

  it('403 in scope without the permission — and nothing is written', async () => {
    const res = await request(app.getHttpServer())
      .post(`/orgs/${org.organisationId}/locations`)
      .set(TEST_USER_HEADER, READER)
      .set('Idempotency-Key', key())
      .send(valid('reader-made'));
    expect(res.status).toBe(403);
    expect(error(res)).toMatchObject({ type: 'auth', code: 'FORBIDDEN' });
    const list = await request(app.getHttpServer())
      .get(`/orgs/${org.organisationId}/locations`)
      .set(TEST_USER_HEADER, READER)
      .expect(200);
    expect(list.body.items.map((l: { slug: string }) => l.slug)).not.toContain('reader-made');
  });

  it('404 for ids that are not UUIDs, before anything is looked up', async () => {
    for (const path of [
      '/orgs/not-a-uuid/locations',
      `/orgs/${org.organisationId}/locations/123`,
      `/orgs/${org.organisationId}/locations/${org.locationId}'%20OR%20'1'='1`,
    ]) {
      const res = await request(app.getHttpServer()).get(path).set(TEST_USER_HEADER, ADMIN);
      expect(res.status, path).toBe(404);
      expect(error(res).code).toBe('NOT_FOUND');
    }
  });

  it('404 in the uniform envelope for unknown routes', async () => {
    const res = await request(app.getHttpServer()).get('/no-such-route').expect(404);
    expect(error(res)).toMatchObject({ type: 'not_found', code: 'NOT_FOUND' });
  });
});

describe('Idempotency-Key (block B04 requires it; replay arrives in block B15)', () => {
  it('refuses a mutation without the header, or with a malformed one, and writes nothing', async () => {
    for (const header of [undefined, 'short', 'has spaces in it', 'x'.repeat(129)]) {
      let req = request(app.getHttpServer()).post(`/orgs/${org.organisationId}/locations`).set(TEST_USER_HEADER, ADMIN);
      if (header !== undefined) req = req.set('Idempotency-Key', header);
      const res = await req.send(valid('no-key'));
      expect(res.status, String(header)).toBe(400);
      expect(error(res)).toMatchObject({ type: 'validation', code: 'IDEMPOTENCY_KEY_REQUIRED' });
    }
    const list = await request(app.getHttpServer())
      .get(`/orgs/${org.organisationId}/locations`)
      .set(TEST_USER_HEADER, ADMIN);
    expect(list.body.items.map((l: { slug: string }) => l.slug)).not.toContain('no-key');
  });

  it('is not needed for reads', async () => {
    await request(app.getHttpServer())
      .get(`/orgs/${org.organisationId}/locations`)
      .set(TEST_USER_HEADER, ADMIN)
      .expect(200);
  });
});

describe('request bodies', () => {
  const post = (payload: unknown) =>
    request(app.getHttpServer())
      .post(`/orgs/${org.organisationId}/locations`)
      .set(TEST_USER_HEADER, ADMIN)
      .set('Idempotency-Key', key())
      .send(payload as object);

  it('refuses fields the client may not set (mass assignment)', async () => {
    for (const extra of [
      { id: '0192f0a0-0000-7000-8000-0000000000aa' },
      { organisationId: org.organisationId },
      { version: 7 },
      { archivedAt: null },
      { settingsJson: {} },
    ]) {
      const res = await post(valid(`mass-${Object.keys(extra)[0]!.toLowerCase()}`, extra));
      expect(res.status, JSON.stringify(extra)).toBe(422);
      expect(error(res).code).toBe('VALIDATION_FAILED');
    }
  });

  it('reports each invalid field with a code', async () => {
    const res = await post({
      ...valid('bad'),
      slug: 'Bad Slug',
      timezone: 'Mars/Base',
      address: { town: '', country: 'nl' },
    });
    expect(res.status).toBe(422);
    const fields = error(res)
      .details?.map((d) => d.field)
      .sort();
    expect(fields).toEqual(['address.country', 'address.town', 'slug', 'timezone']);
  });

  it('answers malformed JSON with the uniform envelope', async () => {
    const res = await request(app.getHttpServer())
      .post(`/orgs/${org.organisationId}/locations`)
      .set(TEST_USER_HEADER, ADMIN)
      .set('Idempotency-Key', key())
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(res.status).toBe(400);
    expect(error(res)).toMatchObject({ type: 'validation', code: 'BAD_REQUEST' });
  });
});

describe('conflicts and concurrency', () => {
  it('answers a taken slug or public slug with 409 and a stable code', async () => {
    const taken = await request(app.getHttpServer())
      .post(`/orgs/${org.organisationId}/locations`)
      .set(TEST_USER_HEADER, ADMIN)
      .set('Idempotency-Key', key())
      .send(valid('main', { publicSlug: 'fresh-public' }));
    expect(taken.status).toBe(409);
    expect(error(taken)).toMatchObject({ type: 'conflict', code: 'LOCATION_SLUG_TAKEN' });

    const publicTaken = await request(app.getHttpServer())
      .post(`/orgs/${org.organisationId}/locations`)
      .set(TEST_USER_HEADER, ADMIN)
      .set('Idempotency-Key', key())
      .send(valid('fresh', { publicSlug: 'pub-sec' }));
    expect(publicTaken.status).toBe(409);
    expect(error(publicTaken).code).toBe('PUBLIC_SLUG_TAKEN');
  });

  it('refuses an update based on a stale version, and two concurrent updates cannot both win', async () => {
    const path = `/orgs/${org.organisationId}/locations/${org.locationId}`;
    const current = Location.parse(
      (await request(app.getHttpServer()).get(path).set(TEST_USER_HEADER, ADMIN).expect(200)).body,
    );
    const update = (name: string) =>
      request(app.getHttpServer())
        .put(path)
        .set(TEST_USER_HEADER, ADMIN)
        .set('Idempotency-Key', key())
        .send(valid('main', { publicSlug: 'pub-sec', name, version: current.version }));
    const results = await Promise.all([update('First'), update('Second'), update('Third')]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(error(r).code).toBe('STALE_VERSION');
    const after = Location.parse(
      (await request(app.getHttpServer()).get(path).set(TEST_USER_HEADER, ADMIN).expect(200)).body,
    );
    expect(after.version).toBe(current.version + 1);
  });
});

describe('error bodies', () => {
  it('never leak SQL, stack traces or constraint internals', async () => {
    const res = await request(app.getHttpServer())
      .post(`/orgs/${org.organisationId}/locations`)
      .set(TEST_USER_HEADER, ADMIN)
      .set('Idempotency-Key', key())
      .send(valid('main', { publicSlug: 'another-public' }));
    expect(JSON.stringify(res.body)).not.toMatch(/location_organisation_id_slug_key|duplicate key|INSERT|at .*\.ts/);
  });
});
