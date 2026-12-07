import { z } from 'zod';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';

/**
 * Availability of one location (block B14; CAP-006, the availability part of
 * RES-002; decision T11; register DR-65). Routes under
 * /orgs/{orgId}/locations/{locationId}, both reservation.read:
 *   GET /availability?date&pax&channel          the bookable times of one date
 *   GET /availability/month?month&pax&channel   the day status of every date
 *
 * INDICATIVE. Availability is computed from a snapshot and may be cached; it
 * never confirms anything. The truth is the write path: creating a hold or a
 * reservation runs the full capacity check under the capacity lock and may
 * still answer 409 CAPACITY_CHANGED. No guest data is ever part of it.
 */

const Instant = z.iso.datetime({ offset: true });
const Channel = z.enum(['online', 'counter']);
const PartySize = z.coerce.number().int().min(1).max(1000);

/** FEAT-020: the reservation type asked for; its days, times and zones then apply (one engine, every channel). */
const Type = z.uuid().optional();

export const AvailabilityQuery = z.strictObject({
  date: LocalDateString,
  pax: PartySize,
  channel: Channel,
  type: Type,
});
export type AvailabilityQuery = z.infer<typeof AvailabilityQuery>;

export const AvailabilityMonthQuery = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM'),
  pax: PartySize,
  channel: Channel,
  type: Type,
});
export type AvailabilityMonthQuery = z.infer<typeof AvailabilityMonthQuery>;

/**
 * outside  before the location's today, or (online) after the horizon;
 * closed   no service open for the channel on that calendar date, or (FEAT-020)
 *          the asked reservation type is not offered on its weekday;
 * full     open, but no bookable time for this party;
 * bookable at least one bookable time.
 */
export const DayStatus = z.enum(['bookable', 'closed', 'full', 'outside']);
export type DayStatus = z.infer<typeof DayStatus>;

/**
 * How this party books: `book` (a table is found when confirming), `request`
 * (online, above the online maximum: a request without a table, RES-014) or
 * `too-large` (online, above the maximum, requests switched off: no times).
 */
export const PartyRoute = z.enum(['book', 'request', 'too-large']);
export type PartyRoute = z.infer<typeof PartyRoute>;

export const AvailabilitySlot = z.object({
  /** The arrival on the location's wall clock. */
  time: LocalTimeOfDay,
  /** Only on a clock-change night when the time occurs twice: pass it on when booking (ADR 0016). */
  occurrence: z.enum(['first', 'second']).nullable(),
  startAt: Instant,
  /** The stay offered: the longest the rules allow that fits, never shorter than their minimum. */
  durationMinutes: z.int(),
  /** True when the stay is shorter than the rules' maximum so that it fits. */
  shortened: z.boolean(),
  route: z.enum(['book', 'request']),
});
export type AvailabilitySlot = z.infer<typeof AvailabilitySlot>;

export const DayAvailability = z.object({
  locationId: z.uuid(),
  date: LocalDateString,
  partySize: z.int(),
  channel: Channel,
  status: DayStatus,
  partyRoute: PartyRoute,
  slots: z.array(AvailabilitySlot),
  /** Always true: see the note above. */
  indicative: z.literal(true),
  computedAt: Instant,
});
export type DayAvailability = z.infer<typeof DayAvailability>;

export const MonthAvailability = z.object({
  locationId: z.uuid(),
  month: z.string(),
  partySize: z.int(),
  channel: Channel,
  partyRoute: PartyRoute,
  days: z.array(z.object({ date: LocalDateString, status: DayStatus })),
  /** The location's today, and (online) the last date within the horizon; null for the counter. */
  today: LocalDateString,
  horizonEnd: LocalDateString.nullable(),
  indicative: z.literal(true),
  computedAt: Instant,
});
export type MonthAvailability = z.infer<typeof MonthAvailability>;
