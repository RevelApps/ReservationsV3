import { isSupportedCountry, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';

/**
 * The identity keys of a guest (block B08; register DR-26, DR-52). Exactly one
 * implementation: every path that stores or matches a guest — the guest API,
 * reservations (block B13), public booking and import (blocks B23, B24) — goes
 * through these two functions. In packages/backend since block B23, so the
 * worker's import analysis uses the same phone rule.
 */

/** Trimmed and lower case: the database derives the same key (guest.email_key). */
export function emailKey(email: string): string {
  return email.trim().toLowerCase();
}

export type PhoneResult = { ok: true; e164: string } | { ok: false };

/**
 * E.164 for a number as typed. A number without a country code is read in the
 * organisation's country (product owner 2026-11-13, DR-52); a number that is
 * not valid for its region is refused.
 */
export function normalisePhone(raw: string, defaultCountry: string): PhoneResult {
  const parsed = parsePhoneNumberFromString(raw.trim(), defaultCountry as CountryCode);
  if (!parsed || !parsed.isValid()) return { ok: false };
  return { ok: true, e164: parsed.number };
}

/** DR-189 (part 2): whether numbers without a country code can be read in this country (e.g. not AQ). */
export function isPhoneCountry(country: string): boolean {
  return isSupportedCountry(country);
}
