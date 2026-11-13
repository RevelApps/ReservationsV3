import type { INestApplication } from '@nestjs/common';
import { AuditPage } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B07 acceptance 3: audit search respects scope. Real sessions, real
// memberships, real permission check (production wiring). A location manager
// sees only the events of their locations; events without a location only
// organisation-wide audit.read holders see (product owner 2026-11-13, DR-48);
// another organisation sees nothing and gets 404.

let tdb: TestDatabase;
let app: INestApplication;
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };
let secondLocation: string;
let adminActor: string;
const browsers: Record<'admin' | 'manager' | 'host' | 'adminB', Awaited<ReturnType<typeof signIn>>> = {} as never;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding, locations } = services(app);
  orgA = await onboarding.createOrganisation(onboardingCommand('audit-scope-a'));
  orgB = await onboarding.createOrganisation(onboardingCommand('audit-scope-b'));

  const admin = await createStaff(app);
  const manager = await createStaff(app);
  const host = await createStaff(app);
  const adminB = await createStaff(app);
  adminActor = admin.id;
  await grant(app, admin.id, { organisationId: orgA.organisationId }, 'organisation_admin');
  await grant(app, manager.id, orgA, 'location_manager');
  await grant(app, host.id, orgA, 'host');
  await grant(app, adminB.id, { organisationId: orgB.organisationId }, 'organisation_admin');

  // A location event at each location of A, made by the admin.
  const actor = { actorType: 'staff' as const, actorId: admin.id };
  const second = await locations.create(
    { organisationId: orgA.organisationId },
    { ...onboardingCommand('audit-scope-a2').firstLocation, slug: 'second', publicSlug: 'audit-scope-second' },
    actor,
  );
  secondLocation = second.id;
  const current = (await locations.list({ organisationId: orgA.organisationId })).find(
    (l) => l.id === orgA.locationId,
  )!;
  await locations.update(
    { organisationId: orgA.organisationId },
    orgA.locationId,
    { ...onboardingCommand('audit-scope-a').firstLocation, name: 'Eerste zaak' },
    current.version,
    actor,
  );

  browsers.admin = await signIn(app, admin.email);
  browsers.manager = await signIn(app, manager.email);
  browsers.host = await signIn(app, host.email);
  browsers.adminB = await signIn(app, adminB.email);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

async function search(who: keyof typeof browsers, query = '', organisationId = orgA.organisationId) {
  return browsers[who].send('get', `/orgs/${organisationId}/audit${query ? `?${query}` : ''}`);
}

async function page(who: keyof typeof browsers, query = '') {
  const res = await search(who, query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return AuditPage.parse(res.body);
}

describe('audit search scope (acceptance 3)', () => {
  it('an organisation admin sees every event of the organisation, newest first', async () => {
    const { items } = await page('admin');
    const actions = items.map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['organisation.created', 'location.created', 'location.updated']));
    expect(new Set(items.map((e) => e.locationId))).toEqual(new Set([null, orgA.locationId, secondLocation]));
    const times = items.map((e) => e.occurredAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect(items.every((e) => e.id && e.occurredAt)).toBe(true);
  });

  it('a location manager sees only the events of their location: not the other location, not organisation events', async () => {
    const { items } = await page('manager');
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((e) => e.locationId === orgA.locationId)).toBe(true);
    expect(items.map((e) => e.action)).toContain('location.updated');
  });

  it('asking a location manager’s search for another location answers 404, as if it did not exist', async () => {
    const res = await search('manager', `locationId=${secondLocation}`);
    expect(res.status).toBe(404);
    expect(errorOf(res).code).toBe('NOT_FOUND');
  });

  it('a role without audit.read is refused; another organisation gets 404', async () => {
    const host = await search('host');
    expect(host.status).toBe(403);
    expect(errorOf(host).code).toBe('FORBIDDEN');
    const other = await search('adminB');
    expect(other.status).toBe(404);
    // And B's own log holds nothing of A.
    const own = await search('adminB', '', orgB.organisationId);
    expect(own.status).toBe(200);
    const ids = new Set([orgA.locationId, secondLocation, orgA.organisationId]);
    for (const event of AuditPage.parse(own.body).items) {
      expect(ids.has(event.locationId ?? '')).toBe(false);
      expect(ids.has(event.entityId ?? '')).toBe(false);
    }
  });
});

describe('filters, pagination and validation', () => {
  it('filters by location, entity and actor', async () => {
    const byLocation = await page('admin', `locationId=${secondLocation}`);
    expect(byLocation.items.map((e) => e.action)).toEqual(['location.created']);
    const byEntity = await page('admin', `entity=${orgA.locationId}`);
    expect(byEntity.items.map((e) => e.action)).toEqual(['location.updated']);
    expect(byEntity.items[0]!.before).toMatchObject({ name: 'Restaurant audit-scope-a' });
    expect(byEntity.items[0]!.after).toMatchObject({ name: 'Eerste zaak' });
    const byActor = await page('admin', `actor=${adminActor}`);
    expect(byActor.items.map((e) => e.action).sort()).toEqual(['location.created', 'location.updated']);
  });

  it('pages through every event exactly once with the cursor', async () => {
    const all = (await page('admin')).items.map((e) => e.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const next: AuditPage = await page('admin', `limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      expect(next.items.length).toBeLessThanOrEqual(1);
      seen.push(...next.items.map((e) => e.id));
      cursor = next.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all);
  });

  it.each([
    ['cursor=not-a-cursor', 'cursor', 'invalid_cursor'],
    ['from=2026-01-01T00:00:00Z&to=2027-06-01T00:00:00Z', 'from', 'window_too_long'],
    ['from=2026-11-12T00:00:00Z&to=2026-11-01T00:00:00Z', 'from', 'after_to'],
  ])('refuses %s with 422', async (query, field, code) => {
    const res = await search('admin', query);
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toContainEqual(expect.objectContaining({ field, code }));
  });

  it('refuses unknown parameters and limits outside 1–200', async () => {
    for (const query of ['organisationId=x', 'limit=0', 'limit=201', 'actor=not-a-uuid']) {
      expect((await search('admin', query)).status, query).toBe(422);
    }
  });
});
