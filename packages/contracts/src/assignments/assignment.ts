import { z } from 'zod';
import { OverrideRequest, ReservationLanguage } from '../reservations/reservation.ts';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';

/**
 * Table assignment and walk-ins of one location (block B18; TABLE-004..007,
 * RES-008; ADR 0004; register DR-71). Routes under /orgs/{orgId}/locations/{locationId}:
 *   POST /assignments/feasible        table.assign       the seats the constraint engine accepts (read only)
 *   POST /assignments/feasible-draft  table.assign       the same for a booking not saved yet (FEAT-023, read only)
 *                                                        and, with anySize, the tables staff may put together (DR-210)
 *   POST /assignments/{id}/lock       table.lock         fix an assignment (final, locked)
 *   POST /assignments/{id}/unlock     table.lock         release the lock
 *   GET  /walk-ins/options?partySize  reservation.read   the free seats now for a walk-in (read only)
 *   POST /walk-ins                    reservation.create + table.assign   a walk-in, seated now
 * A table is changed only by a staff action through the one assignment
 * service; the reservation PATCH with a seat stays the way to assign or move.
 */

/** One valid seat, in the order of the placement rule; the first that may be proposed automatically is `best`. */
export const FeasibleSeat = z.object({
  type: z.enum(['table', 'combination']),
  id: z.uuid(),
  label: z.string(),
  zoneId: z.uuid(),
  seats: z.int(),
  /** Seats left over for this party. */
  spare: z.int(),
  /** Valid, but never proposed automatically (DR-58); staff may still choose it. */
  excluded: z.boolean(),
  /** Below the table's minimum party: allowed, with a warning. */
  belowMinimum: z.boolean(),
  best: z.boolean(),
});
export type FeasibleSeat = z.infer<typeof FeasibleSeat>;

/** POST /assignments/feasible — for one reservation at its own time, party and stay. */
export const FeasibleRequest = z.strictObject({ reservationId: z.uuid() });
export type FeasibleRequest = z.infer<typeof FeasibleRequest>;

export const FeasibleList = z.object({
  reservationId: z.uuid(),
  items: z.array(FeasibleSeat),
  /** Why no seat is valid at that moment, whatever the table (for example outside-service, service-cap). */
  reasons: z.array(z.string()),
});
export type FeasibleList = z.infer<typeof FeasibleList>;

/**
 * POST /assignments/feasible-draft — FEAT-023 (register DR-160 d): the seats
 * for a new booking before it is saved (the quick panel's "Automatic" and its
 * table list), with the stay the location's rules give it. The type's zones
 * limit the list; its day and time rules are judged on save.
 */
export const FeasibleDraftRequest = z.strictObject({
  date: LocalDateString,
  time: LocalTimeOfDay,
  occurrence: z.enum(['first', 'second']).optional(),
  partySize: z.int().min(1).max(1000),
  durationMinutes: z.int().min(1).max(1440).optional(),
  reservationTypeId: z.uuid().nullable().optional(),
  /** DR-207: the saved booking the tables are for; its own tables count as free. */
  reservationId: z.uuid().optional(),
  /** DR-207: every free table, also one too small for the party (staff put tables together). */
  anySize: z.boolean().optional(),
});
export type FeasibleDraftRequest = z.infer<typeof FeasibleDraftRequest>;

export const FeasibleDraftList = z.object({
  items: z.array(FeasibleSeat),
  /** Why no seat is valid at that moment, whatever the table (for example outside-service). */
  reasons: z.array(z.string()),
  /** The stay this booking gets (the location's rules unless given). */
  durationMinutes: z.int(),
  /**
   * DR-210, with `anySize`: the tables that cannot be given at that moment: in use by another booking, blocked, or
   * not for this booking (its type or service does not sit there).
   */
  unavailable: z.array(z.object({ id: z.uuid(), reason: z.enum(['occupied', 'blocked', 'other']) })).optional(),
});
export type FeasibleDraftList = z.infer<typeof FeasibleDraftList>;

/** POST /assignments/{id}/lock and /unlock — `version` is the reservation's, as last read. */
export const AssignmentLockRequest = z.strictObject({ version: z.int().min(1) });
export type AssignmentLockRequest = z.infer<typeof AssignmentLockRequest>;

/** GET /walk-ins/options — the free seats now for a party (RES-008). */
export const WalkInOptionsQuery = z.strictObject({
  partySize: z.coerce.number().int().min(1).max(100),
});
export type WalkInOptionsQuery = z.infer<typeof WalkInOptionsQuery>;

export const WalkInOptions = z.object({
  /** The arrival a walk-in gets now: the wall clock rounded down to the arrival slot. */
  date: LocalDateString,
  time: LocalTimeOfDay,
  durationMinutes: z.int(),
  /** At most six seats, best first; empty when nothing is free. */
  items: z.array(FeasibleSeat),
  reasons: z.array(z.string()),
});
export type WalkInOptions = z.infer<typeof WalkInOptions>;

/** POST /walk-ins — seated now; without a seat the server chooses the best free one. A name is not needed. */
export const WalkInRequest = z
  .strictObject({
    partySize: z.int().min(1).max(100),
    seat: z
      .discriminatedUnion('type', [
        z.strictObject({ type: z.literal('table'), id: z.uuid() }),
        z.strictObject({ type: z.literal('combination'), id: z.uuid() }),
      ])
      .optional(),
    guest: z
      .strictObject({
        name: z.string().trim().min(1).max(200).optional(),
        phone: z.string().trim().min(6).max(32).optional(),
      })
      .optional(),
    language: ReservationLanguage.optional(),
    note: z.string().trim().min(1).max(1000).optional(),
    override: OverrideRequest.optional(),
  })
  .refine((walkIn) => walkIn.guest?.phone === undefined || walkIn.guest.name !== undefined, {
    message: 'a phone number needs a name',
    path: ['guest', 'name'],
  });
export type WalkInRequest = z.infer<typeof WalkInRequest>;
