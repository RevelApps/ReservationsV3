import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, EmailDelivery, type MailMessage } from '@guestit/backend';
import { CAPTCHA_HEADER, type CreateRegistrationRequest } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { Browser } from '../support/auth-client';
import { CAPTCHA_PASS, FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { APP_BASE_URL, FakeMailTransport } from '../support/test-worker';

/**
 * Shared set-up of the block B28a tests: the production wiring (real
 * sessions, real permission checks), a fake clock, the captcha test double,
 * TRUST_PROXY so each test signs up from its own IP, and the worker's email
 * delivery run in-process so a test can read the emailed link.
 */
export interface RegistrationHarness {
  tdb: TestDatabase;
  app: INestApplication;
  owner: Client;
  clock: FakeClock;
  mail: FakeMailTransport;
  delivery: EmailDelivery;
  db: Database;
  stop: () => Promise<void>;
}

export async function startRegistrationHarness(): Promise<RegistrationHarness> {
  process.env.TRUST_PROXY = 'loopback';
  const tdb = await startTestDatabase();
  const clock = new FakeClock();
  const app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  const owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const db = createDatabase(tdb.appUrl, { maxConnections: 2 });
  const mail = new FakeMailTransport();
  const delivery = new EmailDelivery(db, mail, { appBaseUrl: APP_BASE_URL, now: () => clock.now() });
  return {
    tdb,
    app,
    owner,
    clock,
    mail,
    delivery,
    db,
    stop: async () => {
      delete process.env.TRUST_PROXY;
      await db.destroy();
      await owner.end();
      await app.close();
      await tdb.stop();
    },
  };
}

let ips = 0;
/** A fresh documentation-range IP, so the per-IP limits of one test never touch another. */
export const freshIp = () => {
  ips += 1;
  return `10.28.${Math.floor(ips / 250)}.${(ips % 250) + 1}`;
};

let seq = 0;
export function signUpBody(overrides: Partial<CreateRegistrationRequest> = {}): CreateRegistrationRequest {
  seq += 1;
  const key = `${Date.now().toString(36)}${seq}`;
  return {
    restaurantName: `Bistro ${key}`,
    town: `Dorp ${key}`,
    country: 'NL',
    name: 'Rana Registrant',
    email: `signup-${key}@test.invalid`,
    password: 'a long enough password 42',
    locale: 'nl',
    ...overrides,
  };
}

/** A visitor without a session, from one IP. */
export function visitor(h: RegistrationHarness, ip = freshIp()) {
  const browser = new Browser(h.app);
  const headers = (captcha?: boolean) => ({
    'X-Forwarded-For': ip,
    ...(captcha ? { [CAPTCHA_HEADER]: CAPTCHA_PASS } : {}),
  });
  return {
    ip,
    browser,
    signUp: (body: object, options: { captcha?: boolean } = {}) =>
      browser.send('post', '/onboarding/registrations', body, { headers: headers(options.captcha) }),
    verify: (id: string, token: string) =>
      browser.send('post', `/onboarding/registrations/${id}/verify`, { token }, { headers: headers() }),
    requestAccess: (id: string, token: string, organisationId: string) =>
      browser.send(
        'post',
        `/onboarding/registrations/${id}/access-request`,
        { token, organisationId },
        { headers: headers() },
      ),
    provision: (id: string, token: string, duplicateReason: string) =>
      browser.send(
        'post',
        `/onboarding/registrations/${id}/provision`,
        { token, duplicateReason },
        { headers: headers() },
      ),
    raw: () => request(h.app.getHttpServer()),
  };
}

/** Sends every pending email the way the worker does; returns what went out. */
export async function deliverAll(h: RegistrationHarness): Promise<MailMessage[]> {
  const before = h.mail.sent.length;
  const { rows } = await h.owner.query<{ id: string }>(
    'SELECT id FROM email_outbox WHERE sent_at IS NULL AND discarded_at IS NULL ORDER BY created_at, id',
  );
  for (const row of rows) await h.delivery.deliver(row.id);
  return h.mail.sent.slice(before);
}

/** The registration id and token of a verification email's link (`#id=…&token=…`). */
export function verificationLink(message: MailMessage): { id: string; token: string } {
  const match = /\/signup\/verify#id=([0-9a-f-]{36})&token=([A-Za-z0-9_-]{43})/.exec(message.text);
  if (!match) throw new Error(`no verification link in: ${message.subject}`);
  return { id: match[1]!, token: match[2]! };
}

/** Signs up and returns the emailed link; the email must be the only one to that address in this delivery. */
export async function signUpAndOpenLink(
  h: RegistrationHarness,
  who: ReturnType<typeof visitor>,
  body: CreateRegistrationRequest,
): Promise<{ id: string; token: string }> {
  const res = await who.signUp(body);
  if (res.status !== 202) throw new Error(`sign-up answered ${res.status}: ${JSON.stringify(res.body)}`);
  const sent = (await deliverAll(h)).filter((m) => m.to === body.email);
  if (sent.length !== 1) throw new Error(`expected one email to ${body.email}, got ${sent.length}`);
  return verificationLink(sent[0]!);
}

export const count = async (owner: Client, sql: string, params: unknown[] = []) =>
  Number((await owner.query<{ n: string }>(sql, params)).rows[0]!.n);
