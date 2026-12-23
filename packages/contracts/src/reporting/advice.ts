import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { LocalDateString } from '../services/service.ts';

/**
 * The watcher (FEAT-037; register DR-197): advice on the tables and their
 * rules from what the booking engine itself answers. Read only, nothing is
 * changed; staff decide. No guest data: only party sizes, times, table labels
 * and counts.
 *
 *   GET /orgs/{orgId}/locations/{locationId}/reports/advice?from&to   (report.read)
 *
 * Kinds:
 *   minimum-blocks      online, a party of this size finds no time on these dates while a table that is
 *                       big enough and free has a higher minimum: the times appear once the minimum allows it
 *   combination-seats   a combination takes more guests than its tables have seats together
 *   large-table-online  a very large table (20 seats or more) is bookable online by a small party
 *   minimum-hindsight   looking back (FEAT-039): online attempts of this size got no time because of a table rule
 *                       and booked nothing; each past date is computed again with the bookings as they ended up.
 *                       Missed = a minimum still kept times from the party, so those tables stayed empty;
 *                       deliberate = they filled up, so the minimum was a sound choice
 *
 * Signals from what happened (FEAT-037 part 3), each only above a minimum amount of data:
 *   searches-without-time  online, a party of this size often searched a whole day without any time (28 days)
 *   idle-tables            tables bookable online that no booking used in 28 days, while the location was busy
 *   no-shows               a weekday with a high share of no-shows among its settled bookings (90 days)
 */
export const AdviceKind = z.enum([
  'minimum-blocks',
  'combination-seats',
  'large-table-online',
  'minimum-hindsight',
  'searches-without-time',
  'idle-tables',
  'no-shows',
]);
export type AdviceKind = z.infer<typeof AdviceKind>;

export const AdviceDay = z.object({
  date: LocalDateString,
  /** Times (HH:MM) that are missing online today and would be offered if the minimum allowed the party. */
  times: z.array(z.string()),
  /** Labels of the free tables, big enough, that refuse the party only by their minimum (at the first time). */
  tables: z.array(z.string()),
  /**
   * FEAT-039, looking back: absent or open = a date still to come, the tables may still fill; missed = the
   * tables that refused the party by their minimum stayed empty; deliberate = they filled up after all.
   */
  verdict: z.enum(['open', 'missed', 'deliberate']).optional(),
  /** minimum-hindsight: widget attempts of this size that got no time by a table rule and booked nothing. */
  attempts: z.int().optional(),
  /** minimum-hindsight: the guests of those attempts. */
  guests: z.int().optional(),
});
export type AdviceDay = z.infer<typeof AdviceDay>;

/**
 * One change that carries the advice out (FEAT-037 part 2, one click): a
 * field of a table or combination from its current value to the advised one.
 * The screen applies it through the ordinary floor routes, with their own
 * permission (settings.modify) and version check, and only after staff
 * confirmed the list; a value that changed in the meantime stops it.
 */
export const AdviceChange = z.object({
  target: z.enum(['table', 'combination']),
  id: z.uuid(),
  label: z.string(),
  field: z.enum(['minParty', 'seats', 'onlineBookable']),
  from: z.union([z.int(), z.boolean()]),
  to: z.union([z.int(), z.boolean()]),
});
export type AdviceChange = z.infer<typeof AdviceChange>;

export const AdviceItem = z.object({
  kind: AdviceKind,
  /** minimum-blocks: the party size. */
  partySize: z.int().nullable(),
  /** minimum-blocks: one entry per date with missing times. */
  days: z.array(AdviceDay),
  /** The tables or combination the advice is about (labels or names). */
  subjects: z.array(z.string()),
  /** combination-seats: the combination's maximum and the seats of its tables together. */
  maxParty: z.int().nullable(),
  seats: z.int().nullable(),
  /** minimum-blocks: online searches for this party size in the 28 days before today, and those with no time that day. */
  demand: z.object({ requests: z.int(), rejected: z.int() }).nullable(),
  /** Signals: the ISO weekday (1 = Monday), and the count over its denominator (no-shows of settled, rejected of searches). */
  weekday: z.int().min(1).max(7).nullable(),
  count: z.int().nullable(),
  of: z.int().nullable(),
  /** The changes that carry the advice out; empty when there is nothing to apply by one click. */
  changes: z.array(AdviceChange),
});
export type AdviceItem = z.infer<typeof AdviceItem>;

export const LocationAdvice = z.object({
  locationId: z.uuid(),
  from: LocalDateString,
  to: LocalDateString,
  /** Dates looked at: open dates of the period with at least one booking. */
  datesChecked: z.int(),
  items: z.array(AdviceItem),
});
export type LocationAdvice = z.infer<typeof LocationAdvice>;

/**
 * FEAT-037 part 4: Claude words the advice of the same period, in the given
 * language. `available` is false while the AI is off (DR-23) or the call did
 * not give a usable answer; the card then shows the computed advice only.
 *
 *   GET /orgs/{orgId}/locations/{locationId}/reports/advice/summary?from&to&locale   (report.read)
 */
export const AdviceSummaryQuery = z.strictObject({ from: LocalDateString, to: LocalDateString, locale: Locale });
export type AdviceSummaryQuery = z.infer<typeof AdviceSummaryQuery>;

export const AdviceSummary = z.object({ available: z.boolean(), text: z.string().nullable() });
export type AdviceSummary = z.infer<typeof AdviceSummary>;
