import { LINK_LIFETIMES } from '@guestit/backend';
import { SESSION_ABSOLUTE_DAYS, SESSION_IDLE_DAYS, STEP_UP_MINUTES } from '@guestit/contracts';

/**
 * The numbers of docs/security/AUTHENTICATION.md (decisions B2, T7; register
 * DR-18). Limits the document leaves open are marked as B05 defaults
 * (register DR-43) and can change without a product decision.
 */
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const AUTH_LIMITS = {
  sessionIdleMs: SESSION_IDLE_DAYS * DAY,
  sessionAbsoluteMs: SESSION_ABSOLUTE_DAYS * DAY,
  stepUpMs: STEP_UP_MINUTES * MINUTE,
  /** last_seen_at is written at most once a minute per session (B05 default). */
  touchIntervalMs: MINUTE,

  /** 5 failed sign-ins per account per 15 minutes → temporary lock. */
  accountFailures: 5,
  accountWindowMs: 15 * MINUTE,
  /** The lock grows: 15 minutes, doubled per further lock, at most 24 hours (B05 default). */
  lockBaseMs: 15 * MINUTE,
  lockMaxMs: DAY,
  /** 20 failed attempts per IP per 15 minutes. */
  ipFailures: 20,
  ipWindowMs: 15 * MINUTE,
  /** Global ceiling on sign-in attempts per minute across the platform (B05 default). */
  globalLoginsPerMinute: 600,

  /** Reset links per account per 15 minutes; more are accepted silently but not sent (B05 default). */
  forgotPerAccount: 3,
  resetTokenMs: LINK_LIFETIMES.password_reset,
  /** Failed step-ups per user per 15 minutes before 429 (B05 default). */
  stepUpFailures: 5,

  /** 5 wrong PINs disable PIN switching for that person on that device (DR-18). */
  pinFailures: 5,
  /** PIN attempts per device per 15 minutes (B05 default). */
  pinAttemptsPerDevice: 30,
  pinWindowMs: 15 * MINUTE,

  /** An invitation link is single-use and valid for 7 days (block B06; AUTHENTICATION.md § Account management). */
  invitationTokenMs: LINK_LIFETIMES.invitation,

  /** Lifetime of the trusted-device cookie (browsers cap cookies at 400 days). */
  deviceCookieMs: 400 * DAY,
} as const;

export function lockDuration(previousLocks: number): number {
  return Math.min(AUTH_LIMITS.lockBaseMs * 2 ** previousLocks, AUTH_LIMITS.lockMaxMs);
}
