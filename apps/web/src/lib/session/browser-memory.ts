import { SUPPORTED_LOCALES, type Locale } from '@guestit/contracts';

/**
 * Per-browser conveniences (block B16; register DR-51). Never a token or a
 * secret: the session and the device token are HttpOnly cookies the page
 * cannot read. What is kept here is public identifiers and the interface
 * language only, and every read
 * and write tolerates storage being unavailable (private windows, blocked
 * site data).
 */
const DEVICE_KEY = 'guestit.trustedDeviceId';
const LOCATION_KEY = 'guestit.lastLocationId';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LOCALE_KEY = 'guestit.locale';
const LOCALE = new RegExp(`^(${SUPPORTED_LOCALES.join('|')})$`);

function read(key: string, valid: RegExp = UUID): string | null {
  try {
    const value = window.localStorage.getItem(key);
    return value && valid.test(value) ? value : null;
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the app works without it.
  }
}

/** The id of the trusted device this browser is (the PIN screen needs it to list the staff). */
export const trustedDevice = {
  get: () => read(DEVICE_KEY),
  set: (id: string | null) => write(DEVICE_KEY, id),
};

/** The location chosen last, offered first on the location picker. */
export const lastLocation = {
  get: () => read(LOCATION_KEY),
  set: (id: string | null) => write(LOCATION_KEY, id),
};

/**
 * The interface language last chosen in this browser, so the sign-in screens
 * keep it across pages and reloads. After sign-in the user's stored language
 * wins (decision B7; register DR-51).
 */
export const uiLocale = {
  get: () => read(LOCALE_KEY, LOCALE) as Locale | null,
  set: (locale: Locale) => write(LOCALE_KEY, locale),
};

/** Only a same-app path may be a redirect target after sign-in (no open redirect). */
export function safeNext(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  if (/^\/(login|forgot-password|reset-password|accept-invitation|pin)(\/|\?|$)/.test(value)) return null;
  return value;
}
