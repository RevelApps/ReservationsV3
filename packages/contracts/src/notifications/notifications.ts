import { z } from 'zod';
import { Locale } from '../common/locale.ts';

/**
 * Notifications to guests (block B22b; SYS-001, SYS-002, SET-005; register
 * DR-72, DR-74). Each message has a built-in Dutch and English text; HQ may
 * replace it for the organisation and a location for itself (DR-74 g). Texts
 * are plain text with placeholders; the server renders them into a fixed
 * layout, so no user text is ever HTML (DR-74 c; THREAT-MODEL T13).
 */

export const NotificationTemplateKey = z.enum([
  'confirmation',
  'request_received',
  'request_confirmed',
  'reminder',
  'cancellation',
  'waitlist_offer',
  /** FEAT-019 item 7: staff moved a confirmed reservation to another date or time. */
  'change',
  /** FEAT-019 item 7: three hours after the visit, by e-mail, with the location's review link. */
  'review_request',
  /** ZC item 6: staff propose another time for a request; {date} and {time} are the proposed ones. */
  'time_proposal',
]);
export type NotificationTemplateKey = z.infer<typeof NotificationTemplateKey>;

export const NotificationLocale = Locale;
export type NotificationLocale = z.infer<typeof NotificationLocale>;

export const NOTIFICATION_PLACEHOLDERS = [
  'name',
  'party',
  'date',
  'time',
  'restaurant',
  'link',
  'minutes',
  'type',
  'experience',
  /** FEAT-019: the location's review link (the review request only; body only). */
  'review',
] as const;
export type NotificationPlaceholder = (typeof NOTIFICATION_PLACEHOLDERS)[number];

const BASE: NotificationPlaceholder[] = ['name', 'party', 'date', 'time', 'restaurant'];

/**
 * The placeholders each message may use; `{link}` (the manage link) only in the
 * body. `{type}` (block B29; DR-78 b): the reservation type's name — a line
 * that holds it is left out when the reservation has no type. `{experience}`
 * (block B32; FEAT-007 P14): the agreed Booking Experience from the frozen
 * agreement ("2× free welcome drink — conditions"); a line that holds it is
 * left out without one. The internal name never reaches a guest.
 */
export const TEMPLATE_PLACEHOLDERS: Record<NotificationTemplateKey, readonly NotificationPlaceholder[]> = {
  confirmation: [...BASE, 'link', 'type', 'experience'],
  request_received: [...BASE, 'link', 'type', 'experience'],
  request_confirmed: [...BASE, 'link', 'type', 'experience'],
  reminder: [...BASE, 'link', 'type', 'experience'],
  cancellation: BASE,
  waitlist_offer: ['name', 'party', 'time', 'restaurant', 'minutes'],
  change: [...BASE, 'link', 'type', 'experience'],
  review_request: ['name', 'restaurant', 'review'],
  time_proposal: [...BASE, 'link', 'type'],
};

/**
 * ZC item 6: the placeholders a message's body must keep. The time proposal is
 * accepted only on the manage page and the e-mail has no button for it (decision
 * of the product owner), so its text always carries `{link}`.
 */
export const REQUIRED_BODY_PLACEHOLDERS: Partial<Record<NotificationTemplateKey, readonly NotificationPlaceholder[]>> =
  {
    time_proposal: ['link'],
  };

/** The placeholders a body must keep and does not (empty = valid). */
export function missingPlaceholders(key: NotificationTemplateKey, body: string): string[] {
  return (REQUIRED_BODY_PLACEHOLDERS[key] ?? []).filter((name) => !body.includes(`{${name}}`));
}

/** The placeholders in a text that the message does not offer (empty = valid). */
export function unknownPlaceholders(key: NotificationTemplateKey, text: string, part: 'subject' | 'body'): string[] {
  const allowed = new Set<string>(TEMPLATE_PLACEHOLDERS[key]);
  if (part === 'subject') {
    allowed.delete('link');
    allowed.delete('review');
  }
  const found = [...text.matchAll(/\{([^{}\s]*)\}/g)].map((match) => match[1]!);
  return [...new Set(found.filter((name) => !allowed.has(name)))];
}

const Version = z.int().min(0);

export const NotificationTemplateSource = z.enum(['default', 'organisation', 'location']);
export type NotificationTemplateSource = z.infer<typeof NotificationTemplateSource>;

const Text = z.strictObject({ subject: z.string(), body: z.string() });

/** One message in one language as it applies at this level, and what applies without this level's own text. */
export const NotificationTemplate = z.object({
  key: NotificationTemplateKey,
  locale: NotificationLocale,
  subject: z.string(),
  body: z.string(),
  source: NotificationTemplateSource,
  /** The text one level up (the built-in default for HQ; HQ's or the default for a location). */
  inherited: Text,
  placeholders: z.array(z.enum(NOTIFICATION_PLACEHOLDERS)),
  /** Version of this level's own text; 0 = none (follows `inherited`). */
  version: Version,
});
export type NotificationTemplate = z.infer<typeof NotificationTemplate>;

export const NotificationTemplateList = z.object({ items: z.array(NotificationTemplate) });
export type NotificationTemplateList = z.infer<typeof NotificationTemplateList>;

/** This level's own text. Version 0 creates it; unknown placeholders answer 422 (`unknown_placeholder`). */
export const UpdateNotificationTemplateRequest = z.strictObject({
  subject: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((value) => !/[\r\n]/.test(value), 'one line'),
  body: z.string().trim().min(1).max(5000),
  version: Version,
});
export type UpdateNotificationTemplateRequest = z.infer<typeof UpdateNotificationTemplateRequest>;

export const NotificationChannel = z.enum(['email', 'sms']);
/**
 * `failed`: Guestit could not hand it to the provider (after the retries);
 * `delivered` / `undelivered`: the provider's report after sending (block B36).
 */
export const NotificationStatus = z.enum(['queued', 'sent', 'delivered', 'undelivered', 'failed', 'skipped']);
export type NotificationStatus = z.infer<typeof NotificationStatus>;

/**
 * Why nothing was sent: no address, the message or channel is off, SMS
 * sending is not available (switched off or no provider), a later message
 * replaced it, the reservation was cancelled, it was no longer current when
 * due, or the guest opted out of SMS (block B36; DR-100 b).
 */
export const NotificationSkipReason = z.enum([
  'no_address',
  'turned_off',
  'sms_unavailable',
  'replaced',
  'cancelled',
  'stale',
  'opted_out',
]);
export type NotificationSkipReason = z.infer<typeof NotificationSkipReason>;

/** One line of the notification log (DR-74 f): the recipient masked, never the address. */
export const NotificationLogEntry = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  dueAt: z.iso.datetime({ offset: true }),
  channel: NotificationChannel,
  /** A template, or `staff_reply`: a reply staff wrote in Messages (FEAT-017; DR-155). */
  template: z.enum([...NotificationTemplateKey.options, 'staff_reply']),
  language: NotificationLocale,
  toMasked: z.string().nullable(),
  status: NotificationStatus,
  skipReason: NotificationSkipReason.nullable(),
  attempts: z.int().min(0),
  /**
   * A short error class: of the last failed attempt (`provider_rejected`, `provider_unavailable`) or,
   * when undelivered, the provider's failure class (block B36).
   */
  errorCode: z.string().nullable(),
  sentAt: z.iso.datetime({ offset: true }).nullable(),
  /** When the provider reported it delivered or undelivered (block B36). */
  deliveredAt: z.iso.datetime({ offset: true }).nullable(),
  reservationId: z.uuid().nullable(),
  waitlistEntryId: z.uuid().nullable(),
  guestName: z.string().nullable(),
});
export type NotificationLogEntry = z.infer<typeof NotificationLogEntry>;

export const NotificationLogQuery = z.strictObject({
  reservationId: z.uuid().optional(),
  status: NotificationStatus.optional(),
  /** Entries older than this one (paging, newest first; ids are time-ordered UUID v7). */
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type NotificationLogQuery = z.infer<typeof NotificationLogQuery>;

export const NotificationLog = z.object({
  items: z.array(NotificationLogEntry),
  /** Pass as `before` for the next page; null on the last page. */
  next: z.uuid().nullable(),
});
export type NotificationLog = z.infer<typeof NotificationLog>;
