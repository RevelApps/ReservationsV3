import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, Location, LocationList } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { onboardingCommand, services, startTestApp, TEST_USER_HEADER } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B04, acceptance 2 and the isolation test of
// docs/multistore/MULTI-TENANT-ARCHITECTURE.md § Enforcing isolation (5):
// a user of organisation A never sees or changes organisation B — every
// attempt answers 404 (not 403), and B's data is unchanged afterwards.

let tdb: TestDatabase;
let app: INestApplication;
let a: { organisationId: string; locationId: string };
let b: { organisationId: string; locationId: string };

const ALICE = '0192f0a0-0000-7000-8000-000000000003'; // organisation_admin of A
const BOB = '0192f0a0-0000-7000-8000-000000000004'; // organisation_admin of B
const MANAGE = ['location.read', 'location.manage'] as const;

beforeAll(async () => {
  tdb = await startTestDatabase();
  // Organisations exist first; the memberships refer to them.
  const bootstrap = await startTestApp({ url: tdb.appUrl, memberships: {} });
  const { onboarding } = services(bootstrap);
  a = await onboarding.createOrganisation(onboardingCommand('iso-a'));
  b = await onboarding.createOrganisation(onboardingCommand('iso-b'));
  await bootstrap.close();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: {
      [ALICE]: [{ organisationId: a.organisationId, permissions: [...MANAGE] }],
      [BOB]: [{ organisationId: b.organisationId, permissions: [...MANAGE] }],
    },
  });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const as = (user: string) => ({
  get: (path: string) => request(app.getHttpServer()).get(path).set(TEST_USER_HEADER, user),
  post: (path: string) =>
    request(app.getHttpServer()).post(path).set(TEST_USER_HEADER, user).set('Idempotency-Key', `key-${Math.random()}`),
  put: (path: string) =>
    request(app.getHttpServer()).put(path).set(TEST_USER_HEADER, user).set('Idempotency-Key', `key-${Math.random()}`),
});

const body = (key: string, extra: object = {}) => ({
  name: `Location ${key}`,
  slug: key,
  publicSlug: `public-${key}`,
  timezone: 'Europe/Amsterdam',
  address: { town: 'Haarlem', country: 'NL' },
  ...extra,
});

function expectNotFound(res: request.Response): void {
  expect(res.status).toBe(404);
  expect(ErrorEnvelope.parse(res.body).error).toMatchObject({ type: 'not_found', code: 'NOT_FOUND' });
}

async function snapshotOfB(): Promise<Location[]> {
  const res = await as(BOB).get(`/orgs/${b.organisationId}/locations`).expect(200);
  return LocationList.parse(res.body).items;
}

describe('organisation A never sees organisation B (block B04)', () => {
  it('lists only its own locations', async () => {
    const res = await as(ALICE).get(`/orgs/${a.organisationId}/locations`).expect(200);
    const items = LocationList.parse(res.body).items;
    expect(items.map((l) => l.id)).toEqual([a.locationId]);
    expect(items.every((l) => l.organisationId === a.organisationId)).toBe(true);
  });

  it("gets 404 for B's organisation path", async () => {
    expectNotFound(await as(ALICE).get(`/orgs/${b.organisationId}/locations`));
    expectNotFound(await as(ALICE).get(`/orgs/${b.organisationId}/locations/${b.locationId}`));
  });

  it("gets 404 for B's location under A's own organisation path (acceptance 2)", async () => {
    expectNotFound(await as(ALICE).get(`/orgs/${a.organisationId}/locations/${b.locationId}`));
  });

  it('answers an existing foreign location exactly like a location that does not exist', async () => {
    const foreign = await as(ALICE).get(`/orgs/${a.organisationId}/locations/${b.locationId}`);
    const missing = await as(ALICE).get(`/orgs/${a.organisationId}/locations/0192f0a0-0000-7000-8000-0000000000ff`);
    const strip = (r: request.Response) => ({ status: r.status, error: { ...r.body.error, correlationId: undefined } });
    expect(strip(foreign)).toEqual(strip(missing));
  });

  it("cannot change B's location, through either path", async () => {
    const before = await snapshotOfB();
    expectNotFound(
      await as(ALICE)
        .put(`/orgs/${b.organisationId}/locations/${b.locationId}`)
        .send(body('hijack', { version: 1 })),
    );
    expectNotFound(
      await as(ALICE)
        .put(`/orgs/${a.organisationId}/locations/${b.locationId}`)
        .send(body('hijack', { version: 1 })),
    );
    expect(await snapshotOfB()).toEqual(before);
  });

  it('cannot create a location in B', async () => {
    const before = await snapshotOfB();
    expectNotFound(await as(ALICE).post(`/orgs/${b.organisationId}/locations`).send(body('intruder')));
    expect(await snapshotOfB()).toEqual(before);
  });

  it('cannot plant a location in B by naming B in the body', async () => {
    const res = await as(ALICE)
      .post(`/orgs/${a.organisationId}/locations`)
      .send(body('planted', { organisationId: b.organisationId }));
    expect(res.status).toBe(422);
    expect(ErrorEnvelope.parse(res.body).error.details).toEqual([
      { field: 'organisationId', code: 'unrecognized_keys' },
    ]);
    expect((await snapshotOfB()).map((l) => l.slug)).not.toContain('planted');
  });

  it('creates and updates within its own organisation, and B still sees nothing of it', async () => {
    const created = Location.parse(
      (await as(ALICE).post(`/orgs/${a.organisationId}/locations`).send(body('alice-second')).expect(201)).body,
    );
    expect(created.organisationId).toBe(a.organisationId);
    const updated = Location.parse(
      (
        await as(ALICE)
          .put(`/orgs/${a.organisationId}/locations/${created.id}`)
          .send(body('alice-second', { name: 'Renamed', version: created.version }))
          .expect(200)
      ).body,
    );
    expect(updated).toMatchObject({ name: 'Renamed', version: created.version + 1 });
    expectNotFound(await as(BOB).get(`/orgs/${b.organisationId}/locations/${created.id}`));
    expect((await snapshotOfB()).map((l) => l.id)).not.toContain(created.id);
  });

  it('works the same in the other direction', async () => {
    expectNotFound(await as(BOB).get(`/orgs/${a.organisationId}/locations`));
    expectNotFound(await as(BOB).get(`/orgs/${b.organisationId}/locations/${a.locationId}`));
  });
});
