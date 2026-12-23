import { HttpStatus, Inject, Injectable, Logger, type Provider } from '@nestjs/common';
import { type CaptchaProvider, type CaptchaSettings, TEST_CAPTCHA_TOKEN } from '@guestit/contracts';
import { sql } from 'kysely';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';

/**
 * Abuse protection of the public routes (block B15; decision B10; register
 * DR-67). Evidence lives in PostgreSQL (public_request), so every API instance
 * sees the same counts behind a load balancer, like the sign-in limits.
 *
 * Every request is recorded first, then judged over a sliding window:
 * 1. hard limits per IP (per kind) and per location (writes) → 429 RATE_LIMITED;
 * 2. abuse signals on writes — more than `captchaAfter` holds and bookings
 *    from one IP, or a burst of bookings at one location — ask for a captcha
 *    (header X-Captcha-Token) → 403 CAPTCHA_REQUIRED until one verifies.
 *    Without a captcha provider holds and bookings skip this step (DR-201):
 *    only the hard limits apply. Sign-ups and shop orders are still refused.
 * An ordinary guest (a hold and a booking) never meets either.
 */

export type PublicKind =
  | 'availability'
  | 'hold'
  | 'reservation'
  | 'manage_view'
  | 'manage_cancel'
  /** Self-registration (block B28a; ONB-007): signing up, and using an emailed link. */
  | 'signup'
  | 'signup_verify'
  /** Block B32 (FEAT-007 P13): the booking page's "shown" and "selected" signals. */
  | 'experience_event'
  /** FEAT-039 (DR-199): the widget's attempt steps, a few per attempt; no personal data. */
  | 'attempt_event'
  /** FEAT-025: the public voucher page and its QR image. */
  | 'voucher_view'
  /** FEAT-025 slice 3: the widget's code check, and a code that matched nothing (counted per IP). */
  | 'gift_card_check'
  | 'gift_card_miss'
  /** FEAT-025 P2 (ADR 0020): the online shop page, an order, the return page, and the provider's exchange call. */
  | 'shop_view'
  | 'shop_order'
  | 'shop_status'
  | 'payment_exchange'
  /**
   * FEAT-026: the unsubscribe page and its one-click POST (mail providers post from shared addresses, so the
   * limit is high), the campaign button and the campaign image (fetched through image proxies).
   */
  | 'unsubscribe_view'
  | 'unsubscribe'
  | 'campaign_click'
  | 'campaign_image'
  /** FEAT-026 P3 part B (DR-177): CM.com's status reports and replies (server to server, from CM.com's ranges). */
  | 'cm_webhook';

export const PUBLIC_LIMITS = {
  windowMs: 10 * 60_000,
  perIp: {
    availability: 300,
    hold: 30,
    reservation: 20,
    manage_view: 60,
    manage_cancel: 10,
    signup: 20,
    signup_verify: 30,
    experience_event: 120,
    attempt_event: 600,
    voucher_view: 60,
    gift_card_check: 20,
    gift_card_miss: 5,
    shop_view: 120,
    shop_order: 20,
    shop_status: 120,
    payment_exchange: 600,
    unsubscribe_view: 120,
    unsubscribe: 1000,
    campaign_click: 300,
    campaign_image: 3000,
    cm_webhook: 6000,
  } as Record<PublicKind, number>,
  perLocation: { hold: 600, reservation: 300, gift_card_check: 300, shop_order: 300 } as Partial<
    Record<PublicKind, number>
  >,
  /** Holds and bookings from one IP in the window before a captcha is asked. */
  captchaAfter: 5,
  /** Bookings at one location in the window before every booker there is asked. */
  locationCaptchaAfter: 150,
  /** Sign-ups from one IP in the window before a captcha is asked (block B28a; register DR-81). */
  signupCaptchaAfter: 3,
  /** Shop orders from one IP in the window before a captcha is asked (FEAT-025 P2). */
  shopOrderCaptchaAfter: 5,
} as const;

const WRITES: readonly PublicKind[] = ['hold', 'reservation'];

/**
 * Verifies a captcha answer (register DR-67 a, DR-77 a). CAPTCHA_PROVIDER
 * picks the implementation: TurnstileCaptcha (Cloudflare Turnstile, the
 * provider for now), UnconfiguredCaptcha (verifies nothing, so when abuse
 * signals fire a sign-up or shop order is refused; holds and bookings are not
 * challenged, DR-201) or the test double. Every failure
 * fails closed: false, and the guard answers 403 CAPTCHA_REQUIRED.
 */
export abstract class CaptchaVerifier {
  abstract verify(token: string, ip: string | null): Promise<boolean>;
}

export class UnconfiguredCaptcha extends CaptchaVerifier {
  verify(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

/**
 * The test double as a configurable provider (block B37; register DR-77):
 * exactly TEST_CAPTCHA_TOKEN verifies. For the end-to-end tests and local
 * development only; captchaProviderFromEnv refuses it in production.
 */
export class TestDoubleCaptcha extends CaptchaVerifier {
  verify(token: string): Promise<boolean> {
    return Promise.resolve(token === TEST_CAPTCHA_TOKEN);
  }
}

/** Cloudflare's server-side check of a Turnstile token (register DR-77 a). */
export const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** How long the api waits for Cloudflare before it refuses the request (fail closed). */
export const TURNSTILE_TIMEOUT_MS = 4000;

const SiteverifyAnswer = z.object({
  success: z.boolean(),
  hostname: z.string().optional(),
  'error-codes': z.array(z.string()).optional(),
});

/**
 * Cloudflare Turnstile (register DR-67 a, DR-77 a: the provider for now,
 * because it is free; Cloudflare is a US party, an EU service may follow).
 * Sends only the secret and the widget's token to siteverify — never the
 * client address: `remoteip` is optional and left out (DR-77, data
 * minimisation: the guest's IP does not go to Cloudflare) — and accepts only
 * `success: true` from a widget on an allowed hostname.
 * Cloudflare refusing, answering anything unexpected, being unreachable or
 * slower than the timeout all mean false: the request is refused. The secret
 * is a private field and is never logged; neither is the token.
 */
export class TurnstileCaptcha extends CaptchaVerifier {
  readonly #secret: string;
  private readonly allowed: ReadonlySet<string>;
  private readonly logger = new Logger('TurnstileCaptcha');

  constructor(
    secret: string,
    allowedHostnames: readonly string[],
    private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init),
    private readonly timeoutMs: number = TURNSTILE_TIMEOUT_MS,
  ) {
    super();
    this.#secret = secret;
    this.allowed = new Set(allowedHostnames.map((host) => host.toLowerCase()));
  }

  async verify(token: string): Promise<boolean> {
    // No `remoteip` (DR-77): the client address the guard passes stays here.
    const form = new URLSearchParams({ secret: this.#secret, response: token });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(TURNSTILE_SITEVERIFY_URL, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
      if (!response.ok) {
        this.logger.warn(`turnstile siteverify answered HTTP ${response.status}; captcha refused`);
        return false;
      }
      const answer = SiteverifyAnswer.safeParse(await response.json().catch(() => undefined));
      if (!answer.success) {
        this.logger.warn('turnstile siteverify answered an unexpected body; captcha refused');
        return false;
      }
      if (!answer.data.success) {
        const codes = (answer.data['error-codes'] ?? []).filter((code) => /^[a-z-]{1,64}$/.test(code)).join(',');
        this.logger.log(`turnstile token not accepted (${codes || 'no error code'})`);
        return false;
      }
      // A success without a hostname is refused too: the token's hostname must be one allowed (DR-77).
      const hostname = answer.data.hostname?.toLowerCase() ?? '';
      if (hostname === '' || !this.allowed.has(hostname)) {
        this.logger.warn('turnstile token solved on a hostname that is not allowed; captcha refused');
        return false;
      }
      return true;
    } catch (error) {
      const reason = controller.signal.aborted ? 'timed out' : 'unreachable';
      this.logger.warn(
        `turnstile siteverify ${reason}; captcha refused (${error instanceof Error ? error.name : 'error'})`,
      );
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** What the captcha configuration gives the api: the public settings for the pages and the verifier. */
export interface CaptchaSetup {
  settings: CaptchaSettings;
  verifier: CaptchaVerifier;
}

/**
 * Cloudflare's public Turnstile testing keys: site keys such as
 * 1x00000000000000000000AA and dummy secret keys such as
 * 1x0000000000000000000000000000000AA. They pass, fail or challenge every
 * token whatever the guest does, so with NODE_ENV=production the api refuses
 * to start with one (DR-77). Real keys begin with `0x`.
 */
const TURNSTILE_TEST_KEY = /^[123]x0{20,}[A-F]{2}$/i;

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * The hostnames a Turnstile token may be solved on: TURNSTILE_ALLOWED_HOSTNAMES
 * (comma-separated) when set, else the hosts of PUBLIC_BOOKING_BASE_URL (the
 * booking pages) and APP_BASE_URL (the staff app with /signup).
 */
export function turnstileHostnames(env: NodeJS.ProcessEnv): string[] {
  const listed = (env.TURNSTILE_ALLOWED_HOSTNAMES ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host !== '');
  if (listed.length) {
    for (const host of listed) {
      if (!HOSTNAME.test(host)) {
        throw new Error(`TURNSTILE_ALLOWED_HOSTNAMES: "${host}" is not a hostname (no scheme, port or path)`);
      }
    }
    return [...new Set(listed)];
  }
  const derived = [env.PUBLIC_BOOKING_BASE_URL, env.APP_BASE_URL].flatMap((url) => {
    if (!url?.trim()) return [];
    try {
      // A URL without a host (file:///book) adds nothing: an empty hostname is never allowed.
      const host = new URL(url.trim()).hostname.toLowerCase();
      return host ? [host] : [];
    } catch {
      return [];
    }
  });
  return [...new Set(derived)];
}

/**
 * CAPTCHA_PROVIDER (register DR-67 a, DR-77 a), checked when the api starts —
 * a throw here stops it:
 * - unset or `unconfigured`: no provider; a challenged request is refused;
 * - `test`: the test double, refused when NODE_ENV is production;
 * - `turnstile`: Cloudflare Turnstile. Needs TURNSTILE_SECRET_KEY (server
 *   environment only, never logged), TURNSTILE_SITE_KEY (public, sent to the
 *   pages) and at least one allowed hostname (turnstileHostnames); in
 *   production neither key may be one of Cloudflare's public test keys.
 * Any other value stops the api too.
 */
export function captchaFromEnv(env: NodeJS.ProcessEnv = process.env, fetchFn?: typeof fetch): CaptchaSetup {
  const provider = captchaProviderFromEnv(env);
  if (provider === 'test') return { settings: { provider }, verifier: new TestDoubleCaptcha() };
  if (provider === 'unconfigured') return { settings: { provider }, verifier: new UnconfiguredCaptcha() };
  const secret = env.TURNSTILE_SECRET_KEY?.trim() ?? '';
  if (secret === '') throw new Error('CAPTCHA_PROVIDER=turnstile needs TURNSTILE_SECRET_KEY');
  const siteKey = env.TURNSTILE_SITE_KEY?.trim() ?? '';
  if (siteKey === '') throw new Error('CAPTCHA_PROVIDER=turnstile needs TURNSTILE_SITE_KEY');
  // The site key goes to every page; the same value in both means the secret was pasted there (DR-77).
  if (siteKey === secret) throw new Error('TURNSTILE_SITE_KEY must differ from TURNSTILE_SECRET_KEY');
  if (env.NODE_ENV === 'production') {
    // The message names the variable, never its value.
    for (const [name, value] of [
      ['TURNSTILE_SITE_KEY', siteKey],
      ['TURNSTILE_SECRET_KEY', secret],
    ] as const) {
      if (TURNSTILE_TEST_KEY.test(value)) {
        throw new Error(`${name} is a Cloudflare Turnstile test key, which is not allowed in production`);
      }
    }
  }
  const hostnames = turnstileHostnames(env);
  if (!hostnames.length) {
    throw new Error(
      'CAPTCHA_PROVIDER=turnstile needs TURNSTILE_ALLOWED_HOSTNAMES or PUBLIC_BOOKING_BASE_URL/APP_BASE_URL',
    );
  }
  return { settings: { provider, siteKey }, verifier: new TurnstileCaptcha(secret, hostnames, fetchFn) };
}

/** CAPTCHA_PROVIDER alone: `unconfigured`, `test` (not in production) or `turnstile`; anything else throws. */
export function captchaProviderFromEnv(env: NodeJS.ProcessEnv = process.env): CaptchaProvider {
  const value = env.CAPTCHA_PROVIDER?.trim() ?? '';
  if (value === '' || value === 'unconfigured') return 'unconfigured';
  if (value === 'test') {
    if (env.NODE_ENV === 'production') throw new Error('CAPTCHA_PROVIDER=test is not allowed in production');
    return 'test';
  }
  if (value === 'turnstile') return 'turnstile';
  throw new Error(`CAPTCHA_PROVIDER: unknown provider "${value}"`);
}

/** The captcha configuration read at start (captchaFromEnv). */
export const CAPTCHA_SETUP = Symbol('guestit.captchaSetup');
/** The public captcha settings (provider, Turnstile site key) for the booking page and the sign-up page. */
export const CAPTCHA_SETTINGS = Symbol('guestit.captchaSettings');

/**
 * The captcha providers of PublicBookingModule: the configuration is read and
 * checked once when the api starts. Without CAPTCHA_PROVIDER (and without any
 * TURNSTILE_* variable) this is UnconfiguredCaptcha, exactly as before.
 */
export const CAPTCHA_PROVIDERS: Provider[] = [
  { provide: CAPTCHA_SETUP, useFactory: (): CaptchaSetup => captchaFromEnv() },
  { provide: CAPTCHA_SETTINGS, useFactory: (setup: CaptchaSetup) => setup.settings, inject: [CAPTCHA_SETUP] },
  { provide: CaptchaVerifier, useFactory: (setup: CaptchaSetup) => setup.verifier, inject: [CAPTCHA_SETUP] },
];

@Injectable()
export class PublicAbuseGuard {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CaptchaVerifier) private readonly captcha: CaptchaVerifier,
  ) {}

  private get db(): Database {
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    return this.database;
  }

  /** Records the request and refuses it when a limit is reached or a captcha is due and missing. */
  async admit(kind: PublicKind, ip: string | null, locationId: string | null, captchaToken?: string): Promise<void> {
    const now = this.clock.now();
    await this.db
      .insertInto('public_request')
      .values({ kind, ip, location_id: locationId, occurred_at: now })
      .execute();
    const since = new Date(now.getTime() - PUBLIC_LIMITS.windowMs);
    if ((await this.count([kind], since, { ip })) > PUBLIC_LIMITS.perIp[kind]) throw rateLimited();
    // FEAT-025 slice 3: after five codes that matched nothing, code checks from this IP wait. A coded booking is
    // held to the booking limits and the captcha above.
    if (kind === 'gift_card_check' && (await this.codesBlocked(ip))) throw rateLimited();
    const locationLimit = PUBLIC_LIMITS.perLocation[kind];
    if (
      locationId &&
      locationLimit !== undefined &&
      (await this.count([kind], since, { locationId })) > locationLimit
    ) {
      throw rateLimited();
    }
    let suspicious: boolean;
    if (kind === 'signup') {
      suspicious = (await this.count(['signup'], since, { ip })) > PUBLIC_LIMITS.signupCaptchaAfter;
    } else if (kind === 'shop_order') {
      suspicious = (await this.count(['shop_order'], since, { ip })) > PUBLIC_LIMITS.shopOrderCaptchaAfter;
    } else {
      if (!WRITES.includes(kind)) return;
      // DR-201: without a provider nobody can answer the challenge, so a third booking from one network was sent to
      // the phone. The hard limits above still hold.
      if (this.captcha instanceof UnconfiguredCaptcha) return;
      const fromIp = await this.count(WRITES, since, { ip });
      const atLocation = locationId ? await this.count(['reservation'], since, { locationId }) : 0;
      suspicious = fromIp > PUBLIC_LIMITS.captchaAfter || atLocation > PUBLIC_LIMITS.locationCaptchaAfter;
    }
    if (!suspicious) return;
    if (!captchaToken || captchaToken.length > 4096 || !(await this.captcha.verify(captchaToken, ip))) {
      throw new ApiError(
        HttpStatus.FORBIDDEN,
        'auth',
        'CAPTCHA_REQUIRED',
        'Please confirm you are not a robot, then try again.',
      );
    }
  }

  /** FEAT-025 slice 3: a gift card code that matched nothing usable (brute-force protection, § 3.4). */
  /**
   * Whether codes from this IP wait: five codes that matched nothing in the window (the code check answers 429;
   * availability and holds ignore the code, DR-191 (K) review round 4).
   */
  async codesBlocked(ip: string | null): Promise<boolean> {
    const since = new Date(this.clock.now().getTime() - PUBLIC_LIMITS.windowMs);
    return (await this.count(['gift_card_miss'], since, { ip })) >= PUBLIC_LIMITS.perIp.gift_card_miss;
  }

  async miss(ip: string | null, locationId: string): Promise<void> {
    await this.db
      .insertInto('public_request')
      .values({ kind: 'gift_card_miss', ip, location_id: locationId, occurred_at: this.clock.now() })
      .execute();
  }

  private async count(
    kinds: readonly PublicKind[],
    since: Date,
    key: { ip?: string | null; locationId?: string },
  ): Promise<number> {
    let query = this.db
      .selectFrom('public_request')
      .select(sql<string>`count(*)`.as('n'))
      .where('kind', 'in', [...kinds])
      .where('occurred_at', '>', since);
    if (key.ip !== undefined) query = key.ip === null ? query.where('ip', 'is', null) : query.where('ip', '=', key.ip);
    if (key.locationId) query = query.where('location_id', '=', key.locationId);
    const row = await query.executeTakeFirstOrThrow();
    return Number(row.n);
  }
}

function rateLimited(): ApiError {
  return new ApiError(
    HttpStatus.TOO_MANY_REQUESTS,
    'rate_limit',
    'RATE_LIMITED',
    'Too many requests. Try again later.',
  );
}
