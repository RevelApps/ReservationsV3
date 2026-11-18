import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { onboardingCommand, services } from '../support/test-app';
import {
  count,
  deliverAll,
  type RegistrationHarness,
  signUpBody,
  startRegistrationHarness,
  visitor,
} from './registration-support';

// Block B28a security: the sign-up form must not become an account-existence
// oracle (FEAT-002 § 7, acceptance 2; register DR-81). An address with an
// account, an invited address and a fresh address get indistinguishable HTTP
// answers; the difference is only in the inbox, and no second account is made.

let h: RegistrationHarness;

beforeAll(async () => {
  h = await startRegistrationHarness();
}, 180_000);

afterAll(async () => {
  await h?.stop();
});

/** What an observer of the HTTP answer can compare: status, body and header names (values like the request id differ). */
function observable(res: request.Response) {
  const varying = new Set(['x-request-id', 'date', 'etag', 'content-length']);
  return {
    status: res.status,
    body: res.body as unknown,
    length: res.text.length,
    headers: Object.keys(res.headers)
      .filter((name) => !varying.has(name))
      .sort(),
  };
}

describe('no enumeration on sign-up (FEAT-002 § 7)', () => {
  it('an address with an account, an invited address and a fresh address get the same answer; only the email differs', async () => {
    const existing = await createStaff(h.app);
    const invited = `invited-${Date.now()}@test.invalid`;
    await services(h.app).onboarding.createOrganisation(
      onboardingCommand(`sec-${Date.now().toString(36)}`, { ownerEmail: invited }),
    );
    await deliverAll(h);
    const fresh = signUpBody().email;

    const answers = [];
    for (const email of [existing.email, invited, fresh]) {
      answers.push(observable(await visitor(h).signUp(signUpBody({ email }))));
    }
    expect(answers[0]).toEqual(answers[2]);
    expect(answers[1]).toEqual(answers[2]);
    expect(answers[2]).toMatchObject({ status: 202, body: { status: 'accepted' } });
    expect(answers[2]!.headers).not.toContain('set-cookie');

    // The inbox tells the difference (in the account's own language): a sign-in email twice, a verification link.
    const sent = await deliverAll(h);
    expect(sent.filter((m) => m.to === existing.email).map((m) => m.subject)).toEqual([
      'Je hebt al een account bij Guestit Reservations',
    ]);
    expect(sent.filter((m) => m.to === invited).map((m) => m.subject)).toEqual([
      'Je hebt al een account bij Guestit Reservations',
    ]);
    expect(sent.filter((m) => m.to === fresh)).toHaveLength(1);
    expect(sent.find((m) => m.to === fresh)!.text).toMatch(/\/signup\/verify#id=/);

    // No sign-up is stored for an address with an account, and never a second account.
    for (const email of [existing.email, invited]) {
      expect(await count(h.owner, 'SELECT count(*) AS n FROM registration WHERE email = $1', [email])).toBe(0);
      expect(await count(h.owner, 'SELECT count(*) AS n FROM user_ WHERE email = $1', [email])).toBe(1);
    }
  });

  it('the answer does not change with the letter case or the password of an existing address', async () => {
    const existing = await createStaff(h.app);
    const a = observable(await visitor(h).signUp(signUpBody({ email: existing.email.toUpperCase() })));
    const b = observable(await visitor(h).signUp(signUpBody({ email: signUpBody().email.toUpperCase() })));
    expect(a).toEqual(b);
    expect(
      await count(h.owner, 'SELECT count(*) AS n FROM user_ WHERE lower(email) = lower($1)', [existing.email]),
    ).toBe(1);
  });

  it('a sign-up answer never carries a token, a registration id or the password hash', async () => {
    const body = signUpBody();
    const res = await visitor(h).signUp(body);
    const [row] = (
      await h.owner.query<{ id: string; password_hash: string }>(
        'SELECT id, password_hash FROM registration WHERE email = $1',
        [body.email],
      )
    ).rows;
    expect(res.text).not.toContain(row!.id);
    expect(res.text).not.toContain(row!.password_hash);
    expect(res.text).not.toContain(body.password);
  });
});
