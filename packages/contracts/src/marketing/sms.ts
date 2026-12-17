/**
 * SMS campaigns (FEAT-026 P2; registers DR-166, DR-176): the pure rules the
 * composer (live counter, cost estimate) and the server (budget, ledger,
 * validation) share, so both count the same.
 *
 * The counter itself (GSM-7 160/153, UCS-2 70/67) is the one of block B36:
 * smsCount in integrations/messaging.ts.
 */

export const SMS_LIMITS = {
  /** CM.com advises at most 8 parts; a campaign text (with the opt-out line) may use no more. */
  maxSegments: 8,
  /** The restaurant's own text; the opt-out line comes on top. */
  text: 900,
  /** An alphanumeric sender: 1-11 characters (the GSM rule), letters, digits and spaces, at least one letter. */
  senderLength: 11,
} as const;

export const SMS_SENDER_PATTERN = /^(?=.*[A-Za-z])[A-Za-z0-9 ]{1,11}$/;

/**
 * A number an SMS campaign may go to (DR-176): international form (+ and 8-15
 * digits); a Dutch number must be a mobile one (+316…). Other countries'
 * numbers cannot be told apart and are accepted as they are.
 */
export function isMobileNumber(phone: string | null | undefined): phone is string {
  if (!phone) return false;
  const value = phone.replace(/[\s-]/g, '');
  if (!/^\+[1-9]\d{7,14}$/.test(value)) return false;
  return !value.startsWith('+31') || /^\+316\d{8}$/.test(value);
}

/** The cost of `segments` at `priceMillis` (thousandths of a euro per segment), in whole cents rounded up. */
export function smsCostCents(segments: number, priceMillis: number): number {
  return Math.ceil((segments * priceMillis) / 10);
}

/** The sample length of the opt-out link token (128 bits, base64url), so a count holds before a token exists. */
export const SMS_LINK_TOKEN_SAMPLE = 'x'.repeat(22);

/**
 * The value a placeholder is counted with when no guest is known yet (the
 * composer's estimate): a first name of 10 characters.
 */
export const SMS_FIRSTNAME_SAMPLE = 'Alexandria';
