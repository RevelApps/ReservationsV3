import { z } from 'zod';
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
 */
export const AdviceKind = z.enum(['minimum-blocks', 'combination-seats', 'large-table-online']);
export type AdviceKind = z.infer<typeof AdviceKind>;

export const AdviceDay = z.object({
  date: LocalDateString,
  /** Times (HH:MM) that are missing online today and would be offered if the minimum allowed the party. */
  times: z.array(z.string()),
  /** Labels of the free tables, big enough, that refuse the party only by their minimum (at the first time). */
  tables: z.array(z.string()),
});
export type AdviceDay = z.infer<typeof AdviceDay>;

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
