import { RegistrationProvisioned } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyTenantContext } from '../../src/database/tenant-context';
import { createStaff } from '../support/auth-client';
import { grant, signIn } from '../support/authz';
import { onboardingCommand, services } from '../support/test-app';
import {
  type RegistrationHarness,
  signUpAndOpenLink,
  signUpBody,
  startRegistrationHarness,
  visitor,
} from './registration-support';

// Block B28a: a self-registered trial tenant is isolated like any other from
// its first write (FEAT-002 § 7, acceptance 5): API scope, repository filters
// and row-level security; out of scope is 404 in both directions.

let h: RegistrationHarness;

beforeAll(async () => {
  h = await startRegistrationHarness();
}, 180_000);

afterAll(async () => {
  await h?.stop();
});

describe('a freshly provisioned trial tenant (FEAT-002 acceptance 5)', () => {
  it('is invisible to another organisation, and the other organisation to it', async () => {
    const who = visitor(h);
    const link = await signUpAndOpenLink(h, who, signUpBody());
    const fresh = RegistrationProvisioned.parse((await who.verify(link.id, link.token)).body);

    const other = await services(h.app).onboarding.createOrganisation(
      onboardingCommand(`iso-${Date.now().toString(36)}`, { ownerEmail: `iso-${Date.now()}@test.invalid` }),
    );
    const neighbour = await createStaff(h.app);
    await grant(h.app, neighbour.id, { organisationId: other.organisationId }, 'organisation_admin');
    const outsider = await signIn(h.app, neighbour.email);

    for (const path of [
      `/orgs/${fresh.organisationId}/locations`,
      `/orgs/${fresh.organisationId}/locations/${fresh.locationId}`,
      `/orgs/${fresh.organisationId}/guests`,
    ]) {
      expect((await outsider.send('get', path)).status, path).toBe(404);
    }
    for (const path of [
      `/orgs/${other.organisationId}/locations`,
      `/orgs/${other.organisationId}/locations/${other.locationId}`,
      `/orgs/${other.organisationId}/guests`,
    ]) {
      expect((await who.browser.send('get', path)).status, path).toBe(404);
    }
    // Its own data answers normally.
    expect((await who.browser.send('get', `/orgs/${fresh.organisationId}/locations`)).status).toBe(200);

    // Row-level security: the application role sees the new trial only inside its own tenant.
    const seen = (organisationId: string) =>
      h.db.transaction().execute(async (trx) => {
        await applyTenantContext(trx, { organisationId });
        return (await trx.selectFrom('trial_state').select('organisation_id').execute()).map((r) => r.organisation_id);
      });
    expect(await seen(fresh.organisationId)).toEqual([fresh.organisationId]);
    const outside = await seen(other.organisationId);
    expect(outside).toEqual([other.organisationId]);
  });
});
