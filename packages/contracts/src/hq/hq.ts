import { z } from 'zod';
import { BookingStatus, VisitStatus } from '../reservations/reservation.ts';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';

/**
 * HQ (block B22c; HQ-001, HQ-006, HQ-007; decision B8; register DR-72,
 * DR-75). The combined day list and week strip read every location of the
 * organisation (reservation.read at organisation scope); HQ acts on a
 * reservation in its location's workspace through the normal engine. Sibling
 * links are suggested on the public booking page (block B37).
 */

const Instant = z.iso.datetime({ offset: true });

export const HqDayQuery = z.strictObject({ businessDate: LocalDateString });
export type HqDayQuery = z.infer<typeof HqDayQuery>;

/** One reservation in the combined list: enough to recognise it and open it at its location. */
export const HqReservation = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  time: LocalTimeOfDay,
  startAt: Instant,
  partySize: z.int(),
  guestName: z.string().nullable(),
  /** Block B31 (FEAT-004 P2): what the paperclip stands for — a remark, attachments, invoice details; never the content. */
  hasRemark: z.boolean(),
  attachmentCount: z.int().min(0),
  hasInvoiceDetails: z.boolean(),
  bookingStatus: BookingStatus,
  visitStatus: VisitStatus,
  /** The table or combination label, or null while unassigned. */
  seat: z.string().nullable(),
});
export type HqReservation = z.infer<typeof HqReservation>;

/** Counts of one location for one business date; cancelled and no-show bookings are not counted as covers. */
export const HqLocationTotals = z.object({
  reservations: z.int().min(0),
  covers: z.int().min(0),
  requests: z.int().min(0),
  unassigned: z.int().min(0),
});
export type HqLocationTotals = z.infer<typeof HqLocationTotals>;

export const HqLocationDay = z.object({
  locationId: z.uuid(),
  name: z.string(),
  timeZone: z.string(),
  totals: HqLocationTotals,
  /** Every booking of the date, cancelled and no-show included (with their status), ordered by start. */
  items: z.array(HqReservation),
});
export type HqLocationDay = z.infer<typeof HqLocationDay>;

export const HqDay = z.object({
  businessDate: LocalDateString,
  totals: HqLocationTotals,
  locations: z.array(HqLocationDay),
});
export type HqDay = z.infer<typeof HqDay>;

export const HqWeekQuery = z.strictObject({ from: LocalDateString });
export type HqWeekQuery = z.infer<typeof HqWeekQuery>;

/** Seven business dates from `from`: covers and reservations per location per date. */
export const HqWeek = z.object({
  from: LocalDateString,
  dates: z.array(LocalDateString).length(7),
  locations: z.array(
    z.object({
      locationId: z.uuid(),
      name: z.string(),
      days: z.array(z.object({ reservations: z.int().min(0), covers: z.int().min(0) })).length(7),
    }),
  ),
});
export type HqWeek = z.infer<typeof HqWeek>;

/** The sibling-link settings (DR-75 d): the organisation switch and each location's "show me". */
export const SiblingLinks = z.object({
  enabled: z.boolean(),
  locations: z.array(z.object({ locationId: z.uuid(), name: z.string(), town: z.string(), shown: z.boolean() })),
  /** The organisation settings' version (shared with HQ's defaults); 0 while none are stored. */
  version: z.int().min(0),
});
export type SiblingLinks = z.infer<typeof SiblingLinks>;

export const UpdateSiblingLinksRequest = z.strictObject({
  enabled: z.boolean(),
  /** The locations that are not suggested; every other location of the organisation is. */
  hidden: z.array(z.uuid()).max(500),
  version: z.int().min(0),
});
export type UpdateSiblingLinksRequest = z.infer<typeof UpdateSiblingLinksRequest>;

/** A suggested location on the public booking page (block B37 links to its page). */
export const PublicSibling = z.object({ name: z.string(), publicSlug: z.string(), town: z.string() });
export type PublicSibling = z.infer<typeof PublicSibling>;
