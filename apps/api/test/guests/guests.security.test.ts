import type { INestApplication } from '@nestjs/common';
import { Guest } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B08: who may read, change, merge and export guests — the real guard,
// real sessions and the permission matrix in the database
// (docs/security/AUTHORIZATION-MATRIX.md: guest.read, guest.modify,
// guest.merge, guest.export). Merge, undo and export need a reason; every
// change needs the CSRF token and an Idempotency-Key; no personal data of a
// guest reaches the log or an error response.

let tdb: TestDatabase;
let app: INestApplication;
let org: { organisationId: string; locationId: string };
const logs: string[] = [];
type Who = 'admin' | 'manager' | 'host' | 'floor' | 'readOnly';
const browsers = {} as Record<Who, Browser>;
let guest: Guest;
let other: Guest;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, logs });
  org = await services(app).onboarding.createOrganisation(onboardingCommand('guests-sec'));
  const roles: [Who, string, boolean][] = [
    ['admin', 'organisation_admin', true],
    ['manager', 'location_manager', false],
    ['host', 'host', false],
    ['floor', 'floor_staff', false],
    ['readOnly', 'read_only', false],
  ];
  for (const [who, role, organisationWide] of roles) {
    const user = await createStaff(app);
    await grant(app, user.id, organisationWide ? { organisationId: org.organisationId } : org, role);
    browsers[who] = await signIn(app, user.email);
  }
  guest = Guest.parse(
    (
      await browsers.admin.send(
        'post',
        `/orgs/${org.organisationId}/guests`,
        { name: 'Privé Persoon', email: 'prive.persoon@example.test', phone: '0612398765', notes: 'Notenallergie' },
        { headers: idempotency() },
      )
    ).body,
  );
  other = Guest.parse(
    (
      await browsers.admin.send(
        'post',
        `/orgs/${org.organisationId}/guests`,
        { name: 'Tweede Persoon' },
        { headers: idempotency() },
      )
    ).body,
  );
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const path = (suffix = '') => `/orgs/${org.organisationId}/guests${suffix}`;

describe('authentication and request rules', () => {
  it('without a session every guest route answers 401', async () => {
    const anonymous = new Browser(app);
    expect((await anonymous.send('get', path())).status).toBe(401);
    expect((await anonymous.send('get', path(`/${guest.id}`))).status).toBe(401);
    expect((await anonymous.send('post', path(), { name: 'X' }, { headers: idempotency() })).status).toBe(401);
  });

  it('a change without the CSRF token is refused (403), without an Idempotency-Key too (400)', async () => {
    const noCsrf = await browsers.admin.send(
      'post',
      path(),
      { name: 'Geen Token' },
      { csrf: null, headers: idempotency() },
    );
    expect(noCsrf.status).toBe(403);
    expect(errorOf(noCsrf).code).toBe('CSRF_INVALID');
    const noKey = await browsers.admin.send('post', path(), { name: 'Geen Sleutel' });
    expect(noKey.status).toBe(400);
    expect(errorOf(noKey).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('a body naming an organisation or id is refused; scope comes only from the path', async () => {
    const res = await browsers.admin.send(
      'post',
      path(),
      { name: 'Smokkel', organisationId: '0192f0a0-0000-7000-8000-000000000001' },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
  });
});

describe('the permission matrix for guests', () => {
  it('every role reads guests — also with a grant at one location only (HQ-005)', async () => {
    for (const who of Object.keys(browsers) as Who[]) {
      expect((await browsers[who].send('get', path(`/${guest.id}`))).status, who).toBe(200);
      expect((await browsers[who].send('get', path('?q=persoon'))).status, who).toBe(200);
    }
  });

  it('floor staff and read-only users cannot create or change a guest or record consent', async () => {
    for (const who of ['floor', 'readOnly'] as const) {
      const create = await browsers[who].send('post', path(), { name: 'Niet Toegestaan' }, { headers: idempotency() });
      expect(create.status, who).toBe(403);
      const consent = await browsers[who].send(
        'post',
        path(`/${guest.id}/consent-events`),
        { kind: 'marketing', granted: true },
        { headers: idempotency() },
      );
      expect(consent.status, who).toBe(403);
    }
  });

  it('a host creates and changes guests but cannot merge or export', async () => {
    const created = await browsers.host.send('post', path(), { name: 'Door Host' }, { headers: idempotency() });
    expect(created.status).toBe(201);
    const merge = await browsers.host.send(
      'post',
      path(`/${guest.id}/merge`),
      { sourceGuestId: other.id, version: 1, sourceVersion: 1, reason: 'Probeer samenvoegen' },
      { headers: idempotency() },
    );
    expect(merge.status).toBe(403);
    expect(errorOf(merge).code).toBe('FORBIDDEN');
    const exported = await browsers.host.send(
      'post',
      path(`/${guest.id}/export`),
      { reason: 'Inzage' },
      { headers: idempotency() },
    );
    expect(exported.status).toBe(403);
  });

  it('a location manager may export and merge, always with a reason (acceptance 1)', async () => {
    const noReason = await browsers.manager.send(
      'post',
      path(`/${guest.id}/merge`),
      { sourceGuestId: other.id, version: 1, sourceVersion: 1 },
      { headers: idempotency() },
    );
    expect(noReason.status).toBe(422);
    expect(errorOf(noReason).details).toContainEqual(expect.objectContaining({ field: 'reason' }));
    const blank = await browsers.manager.send(
      'post',
      path(`/${guest.id}/merge`),
      { sourceGuestId: other.id, version: 1, sourceVersion: 1, reason: '  ' },
      { headers: idempotency() },
    );
    expect(blank.status).toBe(422);
    const exported = await browsers.manager.send(
      'post',
      path(`/${guest.id}/export`),
      { reason: 'Inzageverzoek' },
      { headers: idempotency() },
    );
    expect(exported.status).toBe(200);
    const merged = await browsers.manager.send(
      'post',
      path(`/${guest.id}/merge`),
      { sourceGuestId: other.id, version: 1, sourceVersion: 1, reason: 'Dubbel profiel' },
      { headers: idempotency() },
    );
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
  });

  it('an unknown guest or merge id answers 404, as does a malformed one', async () => {
    for (const id of ['0192f0a0-0000-7000-8000-0000000000ff', 'not-a-uuid']) {
      expect((await browsers.admin.send('get', path(`/${id}`))).status, id).toBe(404);
      const undo = await browsers.admin.send(
        'post',
        `/orgs/${org.organisationId}/guest-merges/${id}/undo`,
        { reason: 'Ongedaan maken' },
        { headers: idempotency() },
      );
      expect(undo.status, id).toBe(404);
    }
  });
});

describe('no personal data in logs or error responses', () => {
  it('the guest’s name, email, phone and notes never reach the log', async () => {
    // Provoke failures that touch the guest's data as well.
    await browsers.admin.send(
      'post',
      path(),
      { name: 'Dubbel', email: 'prive.persoon@example.test' },
      { headers: idempotency() },
    );
    await browsers.admin.send('post', path(), { name: 'Fout Nummer', phone: '0612' }, { headers: idempotency() });
    expect(logs.length).toBeGreaterThan(0);
    const log = logs.join('\n');
    expect(log).not.toMatch(/Privé Persoon|prive\.persoon|612398765|Notenallergie/);
  });

  it('error responses do not echo the submitted personal data', async () => {
    const res = await browsers.admin.send(
      'post',
      path(),
      { name: 'Dubbel', email: 'prive.persoon@example.test' },
      { headers: idempotency() },
    );
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).not.toContain('prive.persoon');
  });
});
