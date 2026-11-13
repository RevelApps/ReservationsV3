/**
 * Password policy (docs/security/AUTHENTICATION.md § Rules — the Phase 0
 * default): at least 12 characters (at most 128, to bound hashing cost);
 * common passwords refused from the list below (no external breach service:
 * that would send password material outside, register DR-43); no forced
 * periodic change. The answer names the rule, never echoes the password.
 */
export type PasswordViolation = 'too_short' | 'too_long' | 'common' | 'contains_email';

const MIN = 12;
const MAX = 128;

// Frequent passwords of 12+ characters from public breach statistics, lower case.
const COMMON = new Set([
  '123456789012',
  '1234567890123',
  '12345678901234',
  '123456789123',
  '1234567891011',
  '111111111111',
  '000000000000',
  '123123123123',
  'password1234',
  'password12345',
  'password123456',
  'passwordpassword',
  'qwertyuiop12',
  'qwertyuiopasdf',
  'qwertyuiopasdfgh',
  'qwerty123456',
  '1q2w3e4r5t6y',
  'abcdefghijkl',
  'abcd1234abcd',
  'iloveyou1234',
  'welcome12345',
  'letmein12345',
  'administrator',
  'admin1234567',
  'wachtwoord12',
  'wachtwoord123',
  'wachtwoord1234',
  'welkom123456',
  'restaurant123',
  'guestit12345',
  'guestit123456',
]);

export function passwordViolations(password: string, email?: string): PasswordViolation[] {
  const violations: PasswordViolation[] = [];
  const length = [...password].length;
  if (length < MIN) violations.push('too_short');
  if (length > MAX) violations.push('too_long');
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) violations.push('common');
  const local = email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) violations.push('contains_email');
  return violations;
}
