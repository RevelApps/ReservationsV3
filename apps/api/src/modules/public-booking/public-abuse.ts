import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type CaptchaProvider, TEST_CAPTCHA_TOKEN } from '@guestit/contracts';
import { sql } from 'kysely';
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
 * Verifies a captcha answer. The provider is not chosen yet (register DR-67):
 * production binds UnconfiguredCaptcha, which verifies nothing, so when abuse
 * signals fire the booking is refused until the provider is configured; tests
 * bind a test double.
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

/**
 * CAPTCHA_PROVIDER: unset = `unconfigured` (production until a provider is
 * chosen, DR-67 a); `test` = the test double, refused when NODE_ENV is
 * production. Any other value stops the api at start.
 */
export function captchaProviderFromEnv(env: NodeJS.ProcessEnv = process.env): CaptchaProvider {
  const value = env.CAPTCHA_PROVIDER?.trim() ?? '';
  if (value === '' || value === 'unconfigured') return 'unconfigured';
  if (value === 'test') {
    if (env.NODE_ENV === 'production') throw new Error('CAPTCHA_PROVIDER=test is not allowed in production');
    return 'test';
  }
  throw new Error(`CAPTCHA_PROVIDER: unknown provider "${value}"`);
}

export function captchaVerifierFor(provider: CaptchaProvider): CaptchaVerifier {
  return provider === 'test' ? new TestDoubleCaptcha() : new UnconfiguredCaptcha();
}

/** The configured provider's name, for the public location answer. */
export const CAPTCHA_PROVIDER = Symbol('guestit.captchaProvider');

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
