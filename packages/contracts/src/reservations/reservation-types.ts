import { z } from 'zod';
import { translationsOf } from '../common/translations.ts';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';
import { HexColour } from '../settings/settings.ts';

/**
 * Reservation types and colours (block B29; RES-015; FEAT-003; decision B13;
 * register DR-78). Each location keeps its own list (FEAT-003 O2): what the
 * guest comes for, one per reservation, with a colour only the team sees.
 *
 *   GET  /orgs/{orgId}/locations/{locationId}/reservation-types              (reservation.read)
 *   POST /…/reservation-types · PUT/DELETE /…/reservation-types/{id}         (settings.modify)
 *   PUT  /…/reservation-types/order                                          (settings.modify)
 *   GET  /…/reports/reservation-types?from&to                                (report.read)
 *
 * Since FEAT-020 (register DR-139, DR-151) a type may limit the zones it sits
 * in and the weekdays and arrival times it is booked on (`availability`); the
 * one constraint engine applies them on every channel. Editing them never
 * changes a reservation.
 *
 * ZC item 8: a type may fix the stay (`durationMinutes`): a new booking with
 * the type, and a stay recomputed for it, lasts that long unless the booking
 * names its own length. Editing it never changes a reservation.
 *
 * A type that was never used may be deleted; a used one answers 409
 * RESERVATION_TYPE_IN_USE and is switched off instead (DR-78 c). The guest's
 * payloads (public-booking.ts) carry names only, never a colour (C6).
 */

/** FEAT-019 item 4: the name the guest sees, per language; empty = the stored name. */
export const ReservationTypeTranslations = translationsOf({ name: z.string().trim().max(60) });
export type ReservationTypeTranslations = z.infer<typeof ReservationTypeTranslations>;

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** One weekday a type may be booked on (ISO 1–7, Monday = 1), with an optional arrival window, both ends inclusive. */
export const ReservationTypeDay = z
  .strictObject({
    weekday: z.int().min(1).max(7),
    /** Null: from the day's first arrival. */
    from: LocalTimeOfDay.nullable(),
    /** Null: until the day's last arrival. */
    until: LocalTimeOfDay.nullable(),
  })
  .refine((day) => day.from === null || day.until === null || minutesOf(day.from) < minutesOf(day.until), {
    message: 'from before until',
    path: ['until'],
  });
export type ReservationTypeDay = z.infer<typeof ReservationTypeDay>;

/**
 * FEAT-020: where and when the type can be booked. An empty list is no
 * restriction: no zones = every zone, no days = every day.
 */
export const ReservationTypeAvailability = z
  .strictObject({
    zoneIds: z.array(z.uuid()).max(100),
    days: z.array(ReservationTypeDay).max(7),
    /**
     * DR-191 (K): the dates the type is offered, both inclusive, on the location's
     * calendar (the arrival's local date); null = no limit on that side. Left out
     * on a save keeps the stored period.
     */
    validFrom: LocalDateString.nullable().optional(),
    validUntil: LocalDateString.nullable().optional(),
  })
  .refine((a) => new Set(a.zoneIds).size === a.zoneIds.length, { message: 'each zone once', path: ['zoneIds'] })
  .refine((a) => !a.validFrom || !a.validUntil || a.validFrom <= a.validUntil, {
    message: 'validFrom on or before validUntil',
    path: ['validUntil'],
  })
  .refine((a) => new Set(a.days.map((d) => d.weekday)).size === a.days.length, {
    message: 'each weekday once',
    path: ['days'],
  });
export type ReservationTypeAvailability = z.infer<typeof ReservationTypeAvailability>;

/**
 * DR-191 (K): `public` (default) — offered to guests and staff; `staff` — never on
 * the public booking page or in public availability, always in the staff form.
 */
export const ReservationTypeVisibility = z.enum(['public', 'staff']);
export type ReservationTypeVisibility = z.infer<typeof ReservationTypeVisibility>;

const TypeFields = {
  name: z.string().trim().min(1).max(60),
  /** Shown to staff only; stored in upper case. */
  colour: HexColour,
  /** Off: hidden from the booking page and from new reservations; stays on the reservations that have it. */
  active: z.boolean(),
};

/**
 * ZC item 8: the stay of a booking with this type, in minutes, when the
 * booking names no length of its own; null = the location's usual stay rule.
 */
export const ReservationTypeDuration = z.int().min(15).max(720).nullable();

const RequestFields = {
  ...TypeFields,
  translations: ReservationTypeTranslations.optional(),
  /** FEAT-020: left out = unchanged (a new type: no restriction). */
  availability: ReservationTypeAvailability.optional(),
  /** ZC item 8: left out = unchanged (a new type: null, the usual rule). */
  durationMinutes: ReservationTypeDuration.optional(),
  /** DR-191 (K): left out = `public` for a new type, unchanged on a save. */
  visibility: ReservationTypeVisibility.optional(),
};
export const CreateReservationTypeRequest = z.strictObject(RequestFields);
export type CreateReservationTypeRequest = z.infer<typeof CreateReservationTypeRequest>;
export const UpdateReservationTypeRequest = z.strictObject({ ...RequestFields, version: z.int().min(1) });
export type UpdateReservationTypeRequest = z.infer<typeof UpdateReservationTypeRequest>;
/** Every type of the location, in the new order. */
export const ReorderReservationTypesRequest = z.strictObject({ ids: z.array(z.uuid()).min(1).max(100) });
export type ReorderReservationTypesRequest = z.infer<typeof ReorderReservationTypesRequest>;

export const ReservationType = z.object({
  id: z.uuid(),
  ...TypeFields,
  translations: ReservationTypeTranslations,
  availability: ReservationTypeAvailability,
  /** ZC item 8: the type's fixed stay; null = the usual stay rule. Optional for older servers. */
  durationMinutes: ReservationTypeDuration.optional(),
  visibility: ReservationTypeVisibility,
  position: z.int(),
  /** How many reservations carry the type (any status); above 0 it can no longer be deleted. */
  usage: z.int(),
  version: z.int().min(1),
});
export type ReservationType = z.infer<typeof ReservationType>;
export const ReservationTypeList = z.object({ items: z.array(ReservationType) });
export type ReservationTypeList = z.infer<typeof ReservationTypeList>;

/** The filter value for reservations without a type (GET /reservations?type=none). */
export const NO_RESERVATION_TYPE = 'none';
export const ReservationTypeFilter = z.union([z.uuid(), z.literal(NO_RESERVATION_TYPE)]);

export const MAX_TYPE_REPORT_DAYS = 90;
const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

/**
 * Counts per type over a period of business dates (FEAT-003 P6; DR-78 a):
 * both ends inclusive, at most 90 days. Cancelled bookings are left out.
 */
export const ReservationTypeCountsQuery = z
  .strictObject({ from: LocalDateString, to: LocalDateString })
  .refine((q) => daysBetween(q.from, q.to) >= 0, { message: 'from ≤ to', path: ['to'] })
  .refine((q) => daysBetween(q.from, q.to) < MAX_TYPE_REPORT_DAYS, {
    message: `at most ${MAX_TYPE_REPORT_DAYS} days`,
    path: ['to'],
  });
export type ReservationTypeCountsQuery = z.infer<typeof ReservationTypeCountsQuery>;

export const ReservationTypeCounts = z.object({
  from: LocalDateString,
  to: LocalDateString,
  /** Every booking of the period that was not cancelled. */
  total: z.int(),
  /** Every type of the location (also those switched off or without bookings), in its order; then "no type". */
  items: z.array(
    z.object({
      /** Null: the reservations without a type. */
      reservationTypeId: z.uuid().nullable(),
      name: z.string().nullable(),
      colour: HexColour.nullable(),
      active: z.boolean(),
      count: z.int(),
    }),
  ),
});
export type ReservationTypeCounts = z.infer<typeof ReservationTypeCounts>;
