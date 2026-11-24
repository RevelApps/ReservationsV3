/**
 * The redaction list (block B02; docs/engineering/OBSERVABILITY.md § What never
 * appears in logs). Every log line and every error report passes through
 * `redact` before it leaves the process. This is the only redaction list.
 *
 * Two layers:
 * 1. Keys: a value whose key names a secret or a personal identifier is
 *    replaced, whatever its type.
 * 2. Text: email addresses, phone numbers, bearer tokens, JWTs and URL
 *    credentials inside any
 *    string (messages, error texts, stack traces) are masked.
 */

export const REDACTED = '[redacted]';

/** Keys compared case-insensitively, ignoring `-`, `_` and `.`. */
export const REDACTED_KEYS: readonly string[] = [
  // passwords and PINs
  'password',
  'logincode',
  'codehash',
  'browserhash',
  'passwd',
  'passwordhash',
  'newpassword',
  'currentpassword',
  'pin',
  'pinhash',
  'pincode',
  'newpin',
  'otp',
  // tokens and secrets
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'resettoken',
  'verificationtoken',
  'apikey',
  'xapikey',
  'secret',
  'clientsecret',
  'authorization',
  'proxyauthorization',
  'signature',
  'xhubsignature',
  'xhubsignature256',
  // cookies and sessions
  'cookie',
  'cookies',
  'setcookie',
  'session',
  'sessionid',
  'sessiontoken',
  'sid',
  'csrf',
  'csrftoken',
  'xcsrftoken',
  'xxsrftoken',
  // personal identifiers
  'email',
  'emailaddress',
  'phone',
  'phonenumber',
  'mobile',
  'telephone',
];

/** Any key ending in one of these is redacted too (guestEmail, apiToken, …). */
export const REDACTED_KEY_SUFFIXES: readonly string[] = [
  'password',
  'passwordhash',
  'pinhash',
  'token',
  'secret',
  'apikey',
  'cookie',
  'email',
  'phone',
  'phonenumber',
];

const KEY_SET = new Set(REDACTED_KEYS);
const normalise = (key: string) => key.toLowerCase().replace(/[-_.]/g, '');

export function isRedactedKey(key: string): boolean {
  const k = normalise(key);
  return KEY_SET.has(k) || REDACTED_KEY_SUFFIXES.some((suffix) => k.endsWith(suffix));
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// International (+31 6 1234 5678, 0031-20-1234567) and Dutch national
// (0612345678, 020 123 4567) numbers. Dates, times and ids do not match:
// national numbers start with 0 and have exactly ten digits.
const PHONE_INTERNATIONAL = /(?<![\w-])(?:\+|00)[1-9]\d{0,2}(?:[\s.-]?\(?\d{1,4}\)?){2,5}(?![\w-])/g;
const PHONE_NATIONAL = /(?<![\w-])0\d(?:[\s-]?\d){8}(?![\w-])/g;
// scheme://user:password@host — credentials in connection strings and URLs.
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g;

/** Masks personal identifiers and credentials inside free text. */
export function scrubText(text: string): string {
  return text
    .replace(URL_CREDENTIALS, (_m, scheme: string) => `${scheme}${REDACTED}@`)
    .replace(BEARER, (_m, scheme: string) => `${scheme} ${REDACTED}`)
    .replace(JWT, REDACTED)
    .replace(EMAIL, '[email]')
    .replace(PHONE_INTERNATIONAL, '[phone]')
    .replace(PHONE_NATIONAL, '[phone]');
}

const MAX_DEPTH = 8;

/**
 * Returns a redacted, JSON-safe copy. Errors become { type, message, stack }
 * (scrubbed); cycles and very deep structures are cut off.
 */
export function redact(value: unknown): unknown {
  return walk(value, 0, new WeakSet());
}

function walk(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (value === null || typeof value !== 'object') {
    return typeof value === 'bigint' ? value.toString() : value;
  }
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  seen.add(value);

  if (value instanceof Error) {
    const out: Record<string, unknown> = { type: value.name, message: scrubText(value.message) };
    if (value.stack) out.stack = scrubText(value.stack);
    if (value.cause !== undefined) out.cause = walk(value.cause, depth + 1, seen);
    return out;
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1, seen));

  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = isRedactedKey(key) ? REDACTED : walk(item, depth + 1, seen);
  }
  return out;
}
