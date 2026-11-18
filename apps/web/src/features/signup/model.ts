import type { MeTrial } from '@guestit/contracts';

/**
 * Pure helpers of self-registration and the trial banner (block B28a;
 * FEAT-002; register DR-81).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Reads the verification link's fragment (`#id=…&token=…`, the token never
 * reaches a server log, register DR-49) and removes it from the address bar.
 */
export function takeVerificationLink(): { id: string; token: string } | null {
  const hash = window.location.hash;
  const id = /(?:^#|&)id=([0-9a-f-]{36})(?:&|$)/.exec(hash)?.[1];
  const token = /(?:^#|&)token=([A-Za-z0-9_-]{20,200})(?:&|$)/.exec(hash)?.[1];
  if (hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  return id && token ? { id, token } : null;
}

/** Whole days left until an instant, rounded up (0 once it has passed). */
export function daysLeft(until: string, now: Date): number {
  return Math.max(0, Math.ceil((new Date(until).getTime() - now.getTime()) / DAY_MS));
}

/** What the banner says for a trial (block B28a shows `trial`; the later states come with block B28b). */
export function trialNotice(trial: MeTrial, now: Date): { key: string; days: number } {
  if (trial.state === 'trial') return { key: 'trial.banner.trial', days: daysLeft(trial.trialEndsAt, now) };
  if (trial.state === 'grace') return { key: 'trial.banner.grace', days: daysLeft(trial.graceEndsAt, now) };
  return { key: 'trial.banner.readOnly', days: 0 };
}

/** A written reason of at least 5 characters (the "different restaurant" choice, DR-81 c). */
export const reasonOk = (value: string) => value.trim().length >= 5 && value.length <= 500;
