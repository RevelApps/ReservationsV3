import { z } from 'zod';

/**
 * Messaging providers (block B36; SYS-001 delivery status and SMS sending,
 * SYS-005; decisions B18, T15; registers DR-06, DR-100).
 *
 * The email and SMS providers report what became of a message, and an SMS
 * reply, through a signed webhook. Their own formats are unknown until DR-06
 * chooses them: the simulated provider speaks the normalised model below
 * directly, and a real provider gets a mapper in front of it. A webhook only
 * ever updates a message's delivery status, the SMS usage ledger, and (a STOP
 * reply) the guest's SMS consent — never a reservation.
 */

/** The request headers of a signed webhook (the same scheme as the POS intake, block B35). */
export const MESSAGING_TIMESTAMP_HEADER = 'x-guestit-timestamp';
export const MESSAGING_SIGNATURE_HEADER = 'x-guestit-signature';
/** A signature older or newer than this (seconds) is refused. */
export const MESSAGING_SIGNATURE_TOLERANCE_SECONDS = 300;

/** What is signed: `<timestamp>.<raw body>`, HMAC-SHA256 with the webhook secret, sent as `v1=<hex>`. */
export function messagingSigningInput(timestamp: string, rawBody: string): string {
  return `${timestamp}.${rawBody}`;
}

/** The providers whose webhooks Guestit accepts; `simulated` until DR-06 chooses real ones. */
export const MessagingProviderName = z.enum(['simulated']);
export type MessagingProviderName = z.infer<typeof MessagingProviderName>;

const EventId = z.string().trim().min(1).max(200);
const Instant = z.iso.datetime({ offset: true });
const Phone = z.string().regex(/^\+[1-9][0-9]{6,14}$/, 'phone: E.164');

/**
 * What became of a sent message, matched by the provider's message id.
 * `segments` (SMS): the billable segments the provider counted; they make up
 * the SMS usage ledger (SYS-005).
 */
export const MessagingDeliveryEvent = z.object({
  id: EventId,
  type: z.literal('delivery'),
  channel: z.enum(['email', 'sms']),
  messageId: z.string().trim().min(1).max(300),
  status: z.enum(['delivered', 'failed']),
  occurredAt: Instant,
  segments: z.int().min(1).max(50).optional(),
  /** The provider's short failure class, e.g. `bounced`; never its free text. */
  errorCode: z
    .string()
    .regex(/^[a-z0-9_.-]{1,40}$/)
    .optional(),
});
export type MessagingDeliveryEvent = z.infer<typeof MessagingDeliveryEvent>;

/** An SMS a guest sent back. Only an opt-out word is acted on (DR-100 b); the text is never stored. */
export const MessagingInboundEvent = z.object({
  id: EventId,
  type: z.literal('inbound'),
  channel: z.literal('sms'),
  from: Phone,
  text: z.string().max(1600),
  occurredAt: Instant,
});
export type MessagingInboundEvent = z.infer<typeof MessagingInboundEvent>;

export const MessagingWebhookEvent = z.discriminatedUnion('type', [MessagingDeliveryEvent, MessagingInboundEvent]);
export type MessagingWebhookEvent = z.infer<typeof MessagingWebhookEvent>;

/** The words that withdraw SMS consent, compared case-insensitively after trimming. */
export const SMS_OPT_OUT_WORDS = ['stop', 'stopall', 'unsubscribe', 'afmelden', 'uitschrijven'] as const;

export function isOptOut(text: string): boolean {
  const word = text
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, '');
  return (SMS_OPT_OUT_WORDS as readonly string[]).includes(word);
}

/**
 * - `applied`: the status, the ledger or the consent changed;
 * - `duplicate`: this event id was received before — nothing changed again;
 * - `ignored`: valid but nothing to do (an unknown message id, an older
 *   status than the one known, an SMS reply that is not an opt-out).
 */
export const MessagingWebhookOutcome = z.enum(['applied', 'duplicate', 'ignored']);
export type MessagingWebhookOutcome = z.infer<typeof MessagingWebhookOutcome>;

export const MessagingWebhookReason = z.enum([
  'unknown_message',
  'not_newer',
  'not_opt_out',
  'no_guest',
  'already_opted_out',
  /** FEAT-017: the guest has no reservation in the organisation, so no location to show the message at. */
  'no_reservation',
]);
export type MessagingWebhookReason = z.infer<typeof MessagingWebhookReason>;

export const MessagingWebhookResult = z.object({
  eventId: z.string(),
  outcome: MessagingWebhookOutcome,
  reason: MessagingWebhookReason.nullable(),
});
export type MessagingWebhookResult = z.infer<typeof MessagingWebhookResult>;

// ---------------------------------------------------------------- segments

/** The GSM 03.38 basic character set (one septet each). */
const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
/** The extension table (an escape plus the character: two septets each). */
const GSM_EXTENDED = '^{}\\[~]|€\f';

export interface SmsCount {
  encoding: 'gsm7' | 'ucs2';
  /** Characters as billed: GSM-7 septets (an extension character counts 2) or UTF-16 code units. */
  characters: number;
  /** 0 for an empty text. */
  segments: number;
  /** How many characters one segment holds at this length (160/153 or 70/67). */
  perSegment: number;
}

/**
 * The encoding, billed length and segments of a text (FEAT-026 P2 widens the
 * block B36 counter for the composer's live counter; one counter for both):
 * GSM-7 when every character is in the GSM alphabet (160 septets, or 153 per
 * part when split), otherwise UCS-2 (70 UTF-16 units, or 67 per part).
 */
export function smsCount(text: string): SmsCount {
  let septets = 0;
  let gsm = true;
  for (const char of text) {
    if (GSM_BASIC.includes(char)) septets += 1;
    else if (GSM_EXTENDED.includes(char)) septets += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) {
    const single = septets <= 160;
    return {
      encoding: 'gsm7',
      characters: septets,
      segments: septets === 0 ? 0 : single ? 1 : Math.ceil(septets / 153),
      perSegment: single ? 160 : 153,
    };
  }
  const units = text.length;
  const single = units <= 70;
  return {
    encoding: 'ucs2',
    characters: units,
    segments: single ? 1 : Math.ceil(units / 67),
    perSegment: single ? 70 : 67,
  };
}

/** How many SMS segments a text takes (block B36): at least one. */
export function smsSegments(text: string): number {
  return Math.max(1, smsCount(text).segments);
}

// ---------------------------------------------------------------- usage report

/** A calendar month, `YYYY-MM` (UTC; DR-100 c). */
export const UsageMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month: YYYY-MM');
export type UsageMonth = z.infer<typeof UsageMonth>;

/** The day of the next month on which a month is closed (DR-100 c). */
export const SMS_USAGE_CLOSE_DAY = 5;

export const SmsUsageQuery = z.strictObject({ month: UsageMonth.optional() });
export type SmsUsageQuery = z.infer<typeof SmsUsageQuery>;

/** One location's SMS usage in one month: the provider-reported segments (SYS-005). */
export const SmsUsageLine = z.object({
  organisationId: z.uuid(),
  organisationName: z.string(),
  locationId: z.uuid(),
  locationName: z.string(),
  /** Messages with a provider report this month. */
  messages: z.int().min(0),
  /** Billable segments the provider reported this month. */
  segments: z.int().min(0),
  /** FEAT-026 P2: of those, the marketing SMS (campaigns), billed apart; segments counted at send (DR-166). */
  marketingMessages: z.int().min(0),
  marketingSegments: z.int().min(0),
  closedAt: Instant.nullable(),
});
export type SmsUsageLine = z.infer<typeof SmsUsageLine>;

export const SmsUsageReport = z.object({
  month: UsageMonth,
  /** `closed` once the month is closed for every location; it never changes afterwards. */
  status: z.enum(['open', 'closed']),
  items: z.array(SmsUsageLine),
  totals: z.object({ messages: z.int().min(0), segments: z.int().min(0) }),
});
export type SmsUsageReport = z.infer<typeof SmsUsageReport>;

/** The month an instant falls in (UTC). */
export function usageMonthOf(instant: Date): UsageMonth {
  return instant.toISOString().slice(0, 7);
}

/** The months closed by `now`: every month before the previous one, and the previous one from the 5th on. */
export function lastClosedMonth(now: Date): UsageMonth {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth(); // 0-based: the current month
  const back = now.getUTCDate() >= SMS_USAGE_CLOSE_DAY ? 1 : 2;
  return usageMonthOf(new Date(Date.UTC(year, month - back, 1)));
}
