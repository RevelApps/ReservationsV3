import type { INestApplication } from '@nestjs/common';
import { CAPTCHA_HEADER, ErrorEnvelope, PublicLocation, RegistrationSettings } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TurnstileCaptcha } from '../../src/modules/public-booking/public-abuse';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant } from '../capacity/capacity-setup';

// Register DR-67 a, DR-77 a: Cloudflare Turnstile behind the existing captcha
// check of the public routes. Cloudflare is never called: siteverify is a fake
// fetch that answers per token. The keys are obvious fakes. A challenged hold
// passes only with a token Cloudflare accepts for an allowed hostname; a
// refusal, a wrong hostname, an unreachable or slow Cloudflare all keep the
// request refused (403 CAPTCHA_REQUIRED, fail closed).

const SECRET = 'test-secret';
const SITE_KEY = 'test-site-key';
const ENV = {
  CAPTCHA_PROVIDER: 'turnstile',
  TURNSTILE_SECRET_KEY: SECRET,
  TURNSTILE_SITE_KEY: SITE_KEY,
  TURNSTILE_ALLOWED_HOSTNAMES: 'book.example.test',
};
const saved: Record<string, string | undefined> = {};

let tdb: TestDatabase;
let app: INestApplication;
const logs: string[] = [];
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
const sent: URLSearchParams[] = [];

const siteverify: typeof fetch = (_url, init) => {
  const form = init!.body as URLSearchParams;
  sent.push(form);
  const json = (body: object) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  switch (form.get('response')) {
    case 'good':
      return json({ success: true, hostname: 'book.example.test' });
    case 'wrong-host':
      return json({ success: true, hostname: 'elsewhere.example.test' });
    case 'down':
      return Promise.reject(new TypeError('fetch failed'));
    case 'slow':
      return new Promise((_resolve, reject) =>
        init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
      );
    default:
      return json({ success: false, 'error-codes': ['invalid-input-response'] });
  }
};

let ips = 0;
const freshIp = () => `198.51.100.${(ips += 1)}`;
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}`;

beforeAll(async () => {
  for (const [name, value] of Object.entries({ ...ENV, TRUST_PROXY: 'loopback' })) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    logs,
    captcha: new TurnstileCaptcha(SECRET, ['book.example.test'], siteverify, 200),
  });
  await restaurant(app, 'turnstile-a');
}, 180_000);

afterAll(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await app?.close();
  await tdb?.stop();
});

describe('Turnstile on the public routes (DR-77 a)', () => {
  it('the booking page and the sign-up page get the provider and the site key, never the secret', async () => {
    const page = await request(app.getHttpServer())
      .get('/public/book/pub-turnstile-a')
      .set('X-Forwarded-For', freshIp());
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(PublicLocation.parse(page.body).captcha).toEqual({ provider: 'turnstile', siteKey: SITE_KEY });
    const signup = await request(app.getHttpServer()).get('/onboarding/settings').set('X-Forwarded-For', freshIp());
    expect(signup.status).toBe(200);
    expect(RegistrationSettings.parse(signup.body).captcha).toEqual({ provider: 'turnstile', siteKey: SITE_KEY });
    expect(JSON.stringify([page.body, signup.body])).not.toContain(SECRET);
  });

  it('a challenged hold passes only with a token Cloudflare accepts for an allowed hostname', async () => {
    const ip = freshIp();
    const hold = (n: number, token?: string) => {
      let req = request(app.getHttpServer()).post('/public/book/pub-turnstile-a/holds').set('X-Forwarded-For', ip);
      for (const [name, value] of Object.entries({ ...idempotency(), ...(token ? { [CAPTCHA_HEADER]: token } : {}) })) {
        req = req.set(name, value);
      }
      return req.send({ date: day(n), time: '18:00', partySize: 2 });
    };
    for (let n = 1; n <= 5; n += 1) expect((await hold(n)).status, `hold ${n}`).toBe(201);
    expect(sent).toEqual([]);

    const challenged = await hold(6);
    expect(challenged.status).toBe(403);
    expect(err(challenged).code).toBe('CAPTCHA_REQUIRED');

    for (const token of ['rejected', 'wrong-host', 'down', 'slow']) {
      const refused = await hold(6, token);
      expect(refused.status, token).toBe(403);
      expect(err(refused).code, token).toBe('CAPTCHA_REQUIRED');
    }

    const answered = await hold(6, 'good');
    expect(answered.status, JSON.stringify(answered.body)).toBe(201);

    const last = sent.at(-1)!;
    expect(last.get('secret')).toBe(SECRET);
    expect(last.get('response')).toBe('good');
    // DR-77, data minimisation: siteverify gets the secret and the token, never the guest's IP.
    expect([...last.keys()].sort()).toEqual(['response', 'secret']);
    expect(last.has('remoteip')).toBe(false);
    expect(sent.map((form) => form.toString()).join('&')).not.toContain(ip);
    expect(logs.join('\n')).not.toContain(SECRET);
  });

  it('a challenged booking without a hold needs the captcha itself: a dropped challenge is no way round it', async () => {
    // Review round 2: the page may book without a hold (a challenge the guest left, then Confirm); the
    // booking route asks the captcha on its own, whatever the body carries.
    const ip = freshIp();
    const send = (path: string, body: object, token?: string) => {
      let req = request(app.getHttpServer()).post(`/public/book/pub-turnstile-a/${path}`).set('X-Forwarded-For', ip);
      for (const [name, value] of Object.entries({ ...idempotency(), ...(token ? { [CAPTCHA_HEADER]: token } : {}) })) {
        req = req.set(name, value);
      }
      return req.send(body);
    };
    for (let n = 11; n <= 15; n += 1) {
      expect((await send('holds', { date: day(n), time: '18:00', partySize: 2 })).status, `hold ${n}`).toBe(201);
    }
    const booking = {
      date: day(20),
      time: '19:00',
      partySize: 2,
      language: 'nl',
      guest: { name: 'Sanne de Vries', email: 'sanne-turnstile@example.test', phone: '+31 6 1234 5678' },
    };
    const withoutHold = await send('reservations', booking);
    expect(withoutHold.status, JSON.stringify(withoutHold.body)).toBe(403);
    expect(err(withoutHold).code).toBe('CAPTCHA_REQUIRED');
    const rejected = await send('reservations', booking, 'rejected');
    expect(rejected.status).toBe(403);
    const answered = await send('reservations', booking, 'good');
    expect(answered.status, JSON.stringify(answered.body)).toBe(201);
  });
});
