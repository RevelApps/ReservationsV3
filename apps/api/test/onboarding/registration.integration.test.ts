import {
  AdminOrganisationList,
  Me,
  RegistrationDuplicate,
  RegistrationProvisioned,
  TRIAL_DAYS,
  GRACE_DAYS,
  DELETION_AFTER_GRACE_DAYS,
} from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, grantPlatform, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services } from '../support/test-app';
import {
  count,
  deliverAll,
  type RegistrationHarness,
  signUpAndOpenLink,
  signUpBody,
  startRegistrationHarness,
  verificationLink,
  visitor,
} from './registration-support';

// Block B28a over HTTP with the production wiring: self-registration and the
// trial record (FEAT-002 with its v2.0 update; ONB-001 to ONB-008; decisions
// B1, B4, B5; register DR-81). A restaurant signs itself up with a password,
// verifies its address by link and works in a 30-day trial; nothing exists
// before verification, a link never provisions twice, a look-alike restaurant
// is offered access instead, and only a platform_admin converts a trial.

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60_000;
let h: RegistrationHarness;
let haven: { organisationId: string; locationId: string };

beforeAll(async () => {
  h = await startRegistrationHarness();
  haven = await services(h.app).onboarding.createOrganisation(
    onboardingCommand('reg-haven', { name: 'De Haven', town: 'Utrecht', ownerEmail: 'reg-haven@test.invalid' }),
  );
}, 180_000);

afterAll(async () => {
  await h?.stop();
});

const organisations = () => count(h.owner, 'SELECT count(*) AS n FROM organisation');
const tenantAudit = async (organisationId: string, action: string) =>
  (
    await h.owner.query<{ actor_id: string | null; reason: string | null; after_json: Record<string, unknown> }>(
      'SELECT actor_id, reason, after_json FROM audit_event WHERE organisation_id = $1 AND action = $2',
      [organisationId, action],
    )
  ).rows;
const platformAudit = async (entityId: string) =>
  (
    await h.owner.query<{ action: string; after_json: Record<string, unknown> | null }>(
      'SELECT action, after_json FROM platform_audit_event WHERE entity_id = $1 ORDER BY occurred_at, action',
      [entityId],
    )
  ).rows;

describe('signing up and verifying (ONB-001 to ONB-003, ONB-008)', () => {
  it('registers without a password, verifies by email and opens a short email session', async () => {
    const body = signUpBody({ restaurantName: 'Passwordless Garden', town: 'Delft' });
    delete body.password;
    const who = visitor(h);
    const link = await signUpAndOpenLink(h, who, body);
    const verified = await who.verify(link.id, link.token);
    expect(verified.status, JSON.stringify(verified.body)).toBe(201);
    const outcome = RegistrationProvisioned.parse(verified.body);
    expect(outcome.session.authMethod).toBe('email');
    expect(Date.parse(outcome.session.absoluteExpiresAt) - h.clock.now().getTime()).toBe(12 * 3_600_000);
    const user = Me.parse((await who.browser.send('get', '/me')).body).user;
    expect(await count(h.owner, 'SELECT count(*) AS n FROM password_credential WHERE user_id = $1', [user.id])).toBe(0);
  });
  it('the sign-up page learns the captcha provider and the countries without a session', async () => {
    const res = await visitor(h).raw().get('/onboarding/settings');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ captcha: { provider: 'unconfigured' }, countries: ['NL', 'BE', 'DE', 'GB', 'FR'] });
  });

  it('nothing exists before the link is used; the link provisions the restaurant, the owner and a 30-day trial and signs in', async () => {
    const who = visitor(h);
    const body = signUpBody({ restaurantName: 'Café Zonnig', town: 'Gouda' });
    const before = await organisations();

    const res = await who.signUp(body);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ status: 'accepted' });
    // Nothing but the sign-up itself: no organisation, location, user or membership.
    expect(await organisations()).toBe(before);
    expect(await count(h.owner, 'SELECT count(*) AS n FROM user_ WHERE email = $1', [body.email])).toBe(0);
    const [stored] = (
      await h.owner.query<{ password_hash: string; token_hash: Buffer | null; status: string }>(
        'SELECT password_hash, token_hash, status FROM registration WHERE email = $1',
        [body.email],
      )
    ).rows;
    expect(stored?.status).toBe('pending');
    expect(stored?.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(stored?.password_hash).not.toContain(body.password!);
    // The token is minted when the email is sent, never before.
    expect(stored?.token_hash).toBeNull();

    const sent = (await deliverAll(h)).filter((m) => m.to === body.email);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Bevestig je e-mailadres voor Café Zonnig');
    const link = verificationLink(sent[0]!);

    const now = h.clock.now();
    const verified = await who.verify(link.id, link.token);
    expect(verified.status).toBe(201);
    const outcome = RegistrationProvisioned.parse(verified.body);
    expect(outcome.outcome).toBe('provisioned');
    expect(await organisations()).toBe(before + 1);

    // Signed in at once, as the new organisation's administrator, with the trial in /me.
    const me = Me.parse((await who.browser.send('get', '/me')).body);
    expect(me.user).toMatchObject({ email: body.email, name: body.name, locale: 'nl' });
    expect(me.memberships).toEqual([
      expect.objectContaining({
        scope: 'organisation',
        organisationId: outcome.organisationId,
        locationId: null,
        role: expect.objectContaining({ key: 'organisation_admin' }),
      }),
    ]);
    expect(me.trials).toEqual([
      {
        organisationId: outcome.organisationId,
        state: 'trial',
        trialEndsAt: new Date(now.getTime() + TRIAL_DAYS * DAY).toISOString(),
        graceEndsAt: new Date(now.getTime() + (TRIAL_DAYS + GRACE_DAYS) * DAY).toISOString(),
      },
    ]);
    const location = await who.browser.send('get', `/orgs/${outcome.organisationId}/locations/${outcome.locationId}`);
    expect(location.status).toBe(200);
    expect(location.body).toMatchObject({
      name: 'Café Zonnig',
      timezone: 'Europe/Amsterdam',
      address: { town: 'Gouda', country: 'NL' },
    });

    const [trial] = (
      await h.owner.query<{ state: string; verified_at: Date; deletion_due_at: Date }>(
        'SELECT state, verified_at, deletion_due_at FROM trial_state WHERE organisation_id = $1',
        [outcome.organisationId],
      )
    ).rows;
    expect(trial?.state).toBe('trial');
    expect(trial?.deletion_due_at.toISOString()).toBe(
      new Date(now.getTime() + (TRIAL_DAYS + GRACE_DAYS + DELETION_AFTER_GRACE_DAYS) * DAY).toISOString(),
    );
    const [channel] = (
      await h.owner.query<{ onboarding_channel: string }>('SELECT onboarding_channel FROM organisation WHERE id = $1', [
        outcome.organisationId,
      ])
    ).rows;
    expect(channel?.onboarding_channel).toBe('self_registration');

    // The password chosen at sign-up signs in later.
    const again = visitor(h);
    expect((await again.browser.login(body.email, body.password!)).status).toBe(200);

    // Audit: started, verified (platform), organisation created and trial started (tenant) — no token anywhere.
    expect((await platformAudit(link.id)).map((row) => row.action)).toEqual([
      'registration.started',
      'registration.verified',
    ]);
    const created = await tenantAudit(outcome.organisationId, 'organisation.created');
    expect(created).toHaveLength(1);
    expect(created[0]!.after_json).toMatchObject({ channel: 'self_registration' });
    expect(await tenantAudit(outcome.organisationId, 'trial.started')).toHaveLength(1);
    const everything = JSON.stringify([
      await platformAudit(link.id),
      await tenantAudit(outcome.organisationId, 'organisation.created'),
      await tenantAudit(outcome.organisationId, 'trial.started'),
    ]);
    expect(everything).not.toContain(link.token);
    expect(everything).not.toContain(body.password!);
  });

  it('the same link twice provisions once; a wrong or expired link is refused', async () => {
    const who = visitor(h);
    const body = signUpBody();
    const link = await signUpAndOpenLink(h, who, body);
    const before = await organisations();

    expect(errorOf(await who.verify(link.id, `${link.token.slice(0, -2)}xx`)).code).toBe('REGISTRATION_LINK_INVALID');
    expect(errorOf(await who.verify('00000000-0000-7000-8000-000000000000', link.token)).code).toBe(
      'REGISTRATION_LINK_INVALID',
    );
    expect(errorOf(await who.verify('not-a-uuid', link.token)).code).toBe('REGISTRATION_LINK_INVALID');

    const [first, second] = await Promise.all([who.verify(link.id, link.token), who.verify(link.id, link.token)]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    expect(errorOf([first, second].find((r) => r.status === 409)!).code).toBe('REGISTRATION_CLOSED');
    expect(await organisations()).toBe(before + 1);
    expect(await count(h.owner, 'SELECT count(*) AS n FROM user_ WHERE email = $1', [body.email])).toBe(1);

    const late = visitor(h);
    const expiring = await signUpAndOpenLink(h, late, signUpBody());
    h.clock.advance(24 * 60 * MINUTE + MINUTE);
    const expired = await late.verify(expiring.id, expiring.token);
    expect(expired.status).toBe(400);
    expect(errorOf(expired).code).toBe('REGISTRATION_LINK_INVALID');
  });

  it('a second sign-up for the same address cannot change the first one’s password; the later link finds the account', async () => {
    const first = visitor(h);
    const attacker = visitor(h);
    const body = signUpBody();
    const mine = await signUpAndOpenLink(h, first, body);
    const theirs = await signUpAndOpenLink(h, attacker, { ...body, password: 'someone else entirely 99' });
    expect(theirs.id).not.toBe(mine.id);

    expect((await first.verify(mine.id, mine.token)).status).toBe(201);
    expect((await visitor(h).browser.login(body.email, body.password!)).status).toBe(200);
    expect((await visitor(h).browser.login(body.email, 'someone else entirely 99')).status).toBe(401);
    expect(errorOf(await attacker.verify(theirs.id, theirs.token)).code).toBe('REGISTRATION_ACCOUNT_EXISTS');
  });

  it('a password that breaks the policy is refused before anything is stored', async () => {
    const body = signUpBody({ password: 'short' });
    const res = await visitor(h).signUp(body);
    expect(res.status).toBe(422);
    expect(errorOf(res)).toMatchObject({
      code: 'PASSWORD_POLICY',
      details: [{ field: 'password', code: 'too_short' }],
    });
    expect(await count(h.owner, 'SELECT count(*) AS n FROM registration WHERE email = $1', [body.email])).toBe(0);
  });

  it('a failure halfway through provisioning leaves nothing behind; the link still works afterwards', async () => {
    const who = visitor(h);
    const body = signUpBody();
    const link = await signUpAndOpenLink(h, who, body);
    const before = await organisations();
    await h.owner.query(`
      CREATE FUNCTION test_refuse_trial() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'refused by the test'; END $$;
      CREATE TRIGGER test_refuse_trial BEFORE INSERT ON trial_state FOR EACH ROW EXECUTE FUNCTION test_refuse_trial();`);
    try {
      expect((await who.verify(link.id, link.token)).status).toBe(500);
    } finally {
      await h.owner.query('DROP TRIGGER test_refuse_trial ON trial_state; DROP FUNCTION test_refuse_trial();');
    }
    expect(await organisations()).toBe(before);
    expect(await count(h.owner, 'SELECT count(*) AS n FROM user_ WHERE email = $1', [body.email])).toBe(0);
    expect(
      await count(h.owner, "SELECT count(*) AS n FROM registration WHERE id = $1 AND status = 'pending'", [link.id]),
    ).toBe(1);
    expect((await who.verify(link.id, link.token)).status).toBe(201);
  });
});

describe('a restaurant that looks like an existing one (DR-81 c)', () => {
  it('is offered the match after verification; asking for access emails its administrators and creates nothing', async () => {
    const admin = await createStaff(h.app);
    await grant(h.app, admin.id, { organisationId: haven.organisationId }, 'organisation_admin');
    const who = visitor(h);
    const body = signUpBody({ restaurantName: 'De Haven', town: 'Utrecht', name: 'Joris Jansen' });
    const link = await signUpAndOpenLink(h, who, body);
    const before = await organisations();

    const res = await who.verify(link.id, link.token);
    expect(res.status).toBe(200);
    const duplicate = RegistrationDuplicate.parse(res.body);
    expect(duplicate).toEqual({
      outcome: 'duplicate',
      restaurantName: 'De Haven',
      town: 'Utrecht',
      matches: [{ organisationId: haven.organisationId, name: 'De Haven', town: 'Utrecht' }],
    });
    expect(await organisations()).toBe(before);
    expect(await count(h.owner, 'SELECT count(*) AS n FROM user_ WHERE email = $1', [body.email])).toBe(0);
    // A reload shows the same choice.
    expect((await who.verify(link.id, link.token)).status).toBe(200);

    const other = await services(h.app).onboarding.createOrganisation(
      onboardingCommand('reg-other', { name: 'Elders', town: 'Ede', ownerEmail: 'reg-other@test.invalid' }),
    );
    const notAMatch = await who.requestAccess(link.id, link.token, other.organisationId);
    expect(notAMatch.status).toBe(422);

    const asked = await who.requestAccess(link.id, link.token, haven.organisationId);
    expect(asked.status).toBe(202);
    expect(asked.body).toEqual({ outcome: 'access_requested' });
    const sent = (await deliverAll(h)).filter((m) => m.to === admin.email);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain('Joris Jansen');
    expect(sent[0]!.text).toContain(body.email);
    expect(await organisations()).toBe(before + 1); // only "Elders", created above
    expect(errorOf(await who.verify(link.id, link.token)).code).toBe('REGISTRATION_CLOSED');
  });

  it('a different restaurant is provisioned anyway with a reason, shown to Guestit in the console', async () => {
    const who = visitor(h);
    const body = signUpBody({ restaurantName: 'De Haven', town: 'Utrecht' });
    const link = await signUpAndOpenLink(h, who, body);
    expect((await who.verify(link.id, link.token)).status).toBe(200);
    expect((await who.provision(link.id, link.token, 'abc')).status).toBe(422);

    const res = await who.provision(link.id, link.token, 'Wij zitten aan de Oudegracht, niet aan de haven');
    expect(res.status).toBe(201);
    const outcome = RegistrationProvisioned.parse(res.body);
    const created = await tenantAudit(outcome.organisationId, 'organisation.created');
    expect(created[0]!.reason).toBe('Wij zitten aan de Oudegracht, niet aan de haven');
    expect(created[0]!.after_json).toMatchObject({
      duplicateOf: [{ organisationId: haven.organisationId, signal: 'name_and_town' }],
    });

    const platform = await createStaff(h.app);
    await grantPlatform(h.owner, platform.id, 'platform_admin', {
      grantedAt: new Date(h.clock.now().getTime() - MINUTE),
    });
    const console = await signIn(h.app, platform.email);
    const list = AdminOrganisationList.parse((await console.send('get', '/admin/organisations')).body);
    const listed = list.items.find((o) => o.id === outcome.organisationId);
    expect(listed?.trial).toMatchObject({
      state: 'trial',
      duplicateReason: 'Wij zitten aan de Oudegracht, niet aan de haven',
    });
    expect(list.items.find((o) => o.id === haven.organisationId)?.trial).toMatchObject({
      state: 'active',
      trialEndsAt: null,
      duplicateReason: null,
    });
  });
});

describe('abuse controls (ONB-007)', () => {
  it('a burst of sign-ups from one IP asks for a captcha; emails per address are capped', async () => {
    const who = visitor(h);
    const email = signUpBody().email;
    for (let i = 0; i < 3; i += 1) expect((await who.signUp(signUpBody({ email }))).status).toBe(202);
    const fourth = await who.signUp(signUpBody({ email }));
    expect(fourth.status).toBe(403);
    expect(errorOf(fourth).code).toBe('CAPTCHA_REQUIRED');
    expect((await who.signUp(signUpBody({ email }), { captcha: true })).status).toBe(202);
    // Accepted the same way, but only three sign-ups per address per hour are stored and emailed.
    expect(await count(h.owner, 'SELECT count(*) AS n FROM registration WHERE email = $1', [email])).toBe(3);
  });

  it('no more than three restaurants are provisioned from one IP per day', async () => {
    const ip = `10.99.${Date.now() % 250}.7`;
    for (let i = 0; i < 3; i += 1) {
      const who = visitor(h, ip);
      const link = await signUpAndOpenLink(h, who, signUpBody());
      expect((await who.verify(link.id, link.token)).status).toBe(201);
      h.clock.advance(11 * MINUTE); // past the captcha window
    }
    const who = visitor(h, ip);
    const link = await signUpAndOpenLink(h, who, signUpBody());
    const refused = await who.verify(link.id, link.token);
    expect(refused.status).toBe(403);
    expect(errorOf(refused).code).toBe('REGISTRATION_PROVISIONING_LIMIT');
    h.clock.advance(DAY);
    const tomorrow = await signUpAndOpenLink(h, visitor(h, ip), signUpBody());
    expect((await visitor(h, ip).verify(tomorrow.id, tomorrow.token)).status).toBe(201);
  });
});

describe('converting a trial (decision B5; DR-11)', () => {
  async function trialOrganisation() {
    const who = visitor(h);
    const link = await signUpAndOpenLink(h, who, signUpBody());
    return RegistrationProvisioned.parse((await who.verify(link.id, link.token)).body);
  }

  async function platformUser(role: 'support' | 'platform_admin', stepUp = true) {
    const user = await createStaff(h.app);
    await grantPlatform(h.owner, user.id, role, { grantedAt: new Date(h.clock.now().getTime() - MINUTE) });
    return signIn(h.app, user.email, { stepUp });
  }

  it('only a platform_admin converts, after the password; it is version-checked and audited', async () => {
    const trial = await trialOrganisation();
    const path = `/admin/organisations/${trial.organisationId}/convert`;

    const support = await platformUser('support');
    expect((await support.send('post', path, { version: 1 }, { headers: idempotency() })).status).toBe(403);
    const orgAdmin = await createStaff(h.app);
    await grant(h.app, orgAdmin.id, { organisationId: trial.organisationId }, 'organisation_admin');
    const restaurant = await signIn(h.app, orgAdmin.email, { stepUp: true });
    expect((await restaurant.send('post', path, { version: 1 }, { headers: idempotency() })).status).toBe(404);
    const notSteppedUp = await platformUser('platform_admin', false);
    expect(errorOf(await notSteppedUp.send('post', path, { version: 1 }, { headers: idempotency() })).code).toBe(
      'STEP_UP_REQUIRED',
    );

    const admin = await platformUser('platform_admin');
    expect(errorOf(await admin.send('post', path, { version: 2 }, { headers: idempotency() })).code).toBe(
      'STALE_VERSION',
    );
    const converted = await admin.send('post', path, { version: 1 }, { headers: idempotency() });
    expect(converted.status).toBe(200);
    expect(converted.body.trial).toMatchObject({ state: 'active', version: 2 });
    expect(converted.body.trial.convertedAt).toBe(h.clock.now().toISOString());
    expect(errorOf(await admin.send('post', path, { version: 2 }, { headers: idempotency() })).code).toBe(
      'TRIAL_NOT_CONVERTIBLE',
    );
    const [audit] = await tenantAudit(trial.organisationId, 'trial.converted');
    expect(audit).toMatchObject({ after_json: { state: 'active' } });

    // The registrant's banner disappears.
    const owner = visitor(h);
    const [registration] = (
      await h.owner.query<{ email: string }>('SELECT email FROM registration WHERE organisation_id = $1', [
        trial.organisationId,
      ])
    ).rows;
    expect((await owner.browser.login(registration!.email, 'a long enough password 42')).status).toBe(200);
    expect(Me.parse((await owner.browser.send('get', '/me')).body).trials).toBeUndefined();
  });

  it('an organisation created by a Guestit Admin or before this block is a customer, never a trial', async () => {
    const [haven_] = (
      await h.owner.query<{ state: string; trial_ends_at: Date | null }>(
        'SELECT state, trial_ends_at FROM trial_state WHERE organisation_id = $1',
        [haven.organisationId],
      )
    ).rows;
    expect(haven_).toEqual({ state: 'active', trial_ends_at: null });
    expect(
      await count(
        h.owner,
        'SELECT count(*) AS n FROM organisation o LEFT JOIN trial_state t ON t.organisation_id = o.id WHERE t.organisation_id IS NULL',
      ),
    ).toBe(0);
    // A signed-in admin of an active organisation sees no trial.
    const staff = await createStaff(h.app);
    await grant(h.app, staff.id, { organisationId: haven.organisationId }, 'organisation_admin');
    const browser = await signIn(h.app, staff.email);
    expect(Me.parse((await browser.send('get', '/me')).body).trials).toBeUndefined();
  });
});
