import { z } from 'zod';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';
import { TableAttribute } from '../floor/floor.ts';

/**
 * Capacity settings and holds of one location (block B12; CAP-001, CAP-004,
 * CAP-005, CAP-009; registers DR-04, DR-21, DR-60). Routes under
 * /orgs/{orgId}/locations/{locationId}:
 *   GET/PUT /capacity-settings          capacity.modify
 *   POST /holds · DELETE /holds/{id}    reservation.create
 * The capacity check itself runs in the server for every write (CLAUDE.md §7).
 */

const Instant = z.iso.datetime({ offset: true });

/** Arriving guests between two times (both inclusive) on one weekday; replaces the slot pacing inside it. */
export const ArrivalWindow = z.strictObject({
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  weekday: z.int().min(1).max(7),
  from: LocalTimeOfDay,
  to: LocalTimeOfDay,
  maxGuests: z.int().min(1).max(10_000),
});
export type ArrivalWindow = z.infer<typeof ArrivalWindow>;

const SettingsFields = {
  /** The limit of every service with capacity `inherit`; null = no limit. */
  serviceCap: z.int().min(1).max(100_000).nullable(),
  arrivalSlotMinutes: z.union([
    z.literal(5),
    z.literal(10),
    z.literal(15),
    z.literal(20),
    z.literal(30),
    z.literal(60),
  ]),
  /** Arriving guests per slot; null = no pacing. */
  arrivalMaxPerSlot: z.int().min(1).max(10_000).nullable(),
  /** The overbooking master switch: zone margins apply only when on (CAP-004; DR-21). */
  overbookingEnabled: z.boolean(),
  /** How long a hold claims capacity (DR-04; default 10). */
  holdMinutes: z.int().min(1).max(60),
  arrivalWindows: z.array(ArrivalWindow).max(70),
};

/**
 * DR-198 (FEAT-038): the soft online minimum. Null = off: online, a table's
 * minimum party is hard (DR-58). A number = online, a party may sit below a
 * minimum when no seat that takes it by its own minimum is free, leaving at
 * most this many seats empty.
 */
const SoftMinimumExtraSeats = z.int().min(1).max(4).nullable();

/** The full set, with the version last read (0 while the defaults apply). */
export const UpdateCapacitySettingsRequest = z.strictObject({
  ...SettingsFields,
  /** Left out = unchanged. */
  softMinimumExtraSeats: SoftMinimumExtraSeats.optional(),
  version: z.int().min(0),
});
export type UpdateCapacitySettingsRequest = z.infer<typeof UpdateCapacitySettingsRequest>;

export const CapacitySettings = z.object({
  locationId: z.uuid(),
  ...SettingsFields,
  /** Absent in an older answer = off. */
  softMinimumExtraSeats: SoftMinimumExtraSeats.default(null),
  version: z.int().min(0),
});
export type CapacitySettings = z.infer<typeof CapacitySettings>;

/**
 * Hold capacity while a booking is completed (T11). Exactly one of `seatId`
 * (a table or combination) and `zoneId` (no table yet). The arrival is a
 * local date and time in the location's zone (ADR 0016).
 */
export const CreateHoldRequest = z
  .strictObject({
    date: LocalDateString,
    time: LocalTimeOfDay,
    occurrence: z.enum(['first', 'second']).optional(),
    partySize: z.int().min(1).max(1000),
    channel: z.enum(['online', 'counter']).optional(),
    seatId: z.uuid().optional(),
    zoneId: z.uuid().optional(),
    /** Default: the stay the location's rules assign. */
    durationMinutes: z.int().min(1).max(1440).optional(),
    requiredAttributes: z.array(TableAttribute).max(3).optional(),
  })
  .refine((body) => (body.seatId === undefined) !== (body.zoneId === undefined), {
    message: 'give exactly one of seatId and zoneId',
    path: ['seatId'],
  });
export type CreateHoldRequest = z.infer<typeof CreateHoldRequest>;

export const Hold = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  businessDate: LocalDateString,
  startAt: Instant,
  durationMinutes: z.int(),
  partySize: z.int(),
  zoneId: z.uuid(),
  seatId: z.uuid().nullable(),
  channel: z.enum(['online', 'counter']),
  /** The hold stops counting at this instant. */
  expiresAt: Instant,
});
export type Hold = z.infer<typeof Hold>;
