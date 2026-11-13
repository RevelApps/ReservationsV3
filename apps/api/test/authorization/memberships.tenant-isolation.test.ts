import type { INestApplication } from '@nestjs/common';
import { Membership } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Organisation B's administrator never sees or changes A's team (block B06):
// every cross-tenant attempt answers 404, exactly like an unknown id.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };
let adminA: { id: string; email: string };
let adminB: { id: string; email: string };

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock: new FakeClock() });
  orgA = await services(app).onboarding.createOrganisation(onboardingCommand('iso-a'));
  orgB = await services(app).onboarding.createOrganisation(onboardingCommand('iso-b'));
  adminA = await createStaff(app);
  adminB = await createStaff(app);
  await grant(app, adminA.id, { organisationId: orgA.organisationId }, 'organisation_admin');
  await grant(app, adminB.id, { organisationId: orgB.organisationId }, 'organisation_admin');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('team routes across organisations', () => {
  it('B cannot invite into A, not even naming A’s location from B’s own route', async () => {
    const b = await signIn(app, adminB.email, { stepUp: true });
    const body = { email: 'cross@test.invalid', name: 'Cross', roleKey: 'host', locationId: orgA.locationId };
    const intoA = await b.send('post', `/orgs/${orgA.organisationId}/users/invite`, body, { headers: idempotency() });
    expect(intoA.status).toBe(404);
    const viaB = await b.send('post', `/orgs/${orgB.organisationId}/users/invite`, body, { headers: idempotency() });
    expect(viaB.status).toBe(404);
    const { rows } = await owner.query(
      "SELECT 1 FROM user_ u JOIN membership m ON m.user_id = u.id WHERE u.email = 'cross@test.invalid'",
    );
    expect(rows).toEqual([]);
  });

  it('B cannot revoke A’s memberships: 404, the same as an unknown id', async () => {
    const a = await signIn(app, adminA.email, { stepUp: true });
    const invited = Membership.parse(
      (
        await a.send(
          'post',
          `/orgs/${orgA.organisationId}/users/invite`,
          { email: 'a-team@test.invalid', name: 'A team', roleKey: 'host', locationId: orgA.locationId },
          { headers: idempotency() },
        )
      ).body,
    );
    const b = await signIn(app, adminB.email, { stepUp: true });
    const res = await b.send('delete', `/memberships/${invited.id}`, undefined, { headers: idempotency() });
    expect(res.status).toBe(404);
    expect(errorOf(res).code).toBe('NOT_FOUND');
    const unknown = await b.send('delete', '/memberships/0192f0a0-0000-7000-8000-00000000beef', undefined, {
      headers: idempotency(),
    });
    expect({ status: unknown.status, code: errorOf(unknown).code }).toEqual({ status: 404, code: 'NOT_FOUND' });
    const { rows } = await owner.query('SELECT status FROM membership WHERE id = $1', [invited.id]);
    expect(rows).toEqual([{ status: 'invited' }]);
  });

  it('B’s administrator sees no location of A', async () => {
    const b = await signIn(app, adminB.email);
    expect((await b.send('get', `/orgs/${orgA.organisationId}/locations`)).status).toBe(404);
    expect((await b.send('get', `/orgs/${orgA.organisationId}/locations/${orgA.locationId}`)).status).toBe(404);
  });
});
