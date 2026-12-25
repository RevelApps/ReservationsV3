import { minutesOf, weekdayOf } from '@guestit/backend';
import { serviceAt, serviceKey, type WeekService } from '../services/service-rules';
import type { Candidate, World } from './constraint-engine';

/**
 * The capacity rules (block B12; CAP-001, CAP-002, CAP-004, CAP-005;
 * PRODUCT-DECISIONS §4; registers DR-21, DR-58, DR-60), part of the one
 * constraint engine: the service limit, arrival pacing and zone capacity.
 * Table occupancy stays in the engine itself (CAP-003). Pure functions; the
 * capacity service supplies every live booking under the capacity lock.
 *
 * A booking is a live reservation (status `confirmed` or `request`, decision
 * B14) or a hold that is neither consumed, released nor expired (T11).
 */

export interface CapacityBooking {
  /** The reservation or hold id; the candidate's own reservation and hold are ignored. */
  id: string;
  partySize: number;
  startsAt: Date;
  endsAt: Date;
  zoneId: string;
  /** The table or combination it holds, or null without a table. */
  seatId: string | null;
  /** serviceDay|serviceId of the service its arrival belongs to (any channel), or null outside every service. */
  serviceKey: string | null;
  /** The arrival on the location's wall clock (calendar date and time). */
  date: string;
  time: string;
}

export interface ArrivalWindowRule {
  weekday: number;
  /** Both ends inclusive, HH:MM. */
  from: string;
  to: string;
  maxGuests: number;
}

export interface CapacitySettings {
  /** The limit of services with capacity `inherit`; null = none. */
  serviceCap: number | null;
  arrivalSlotMinutes: number;
  /** Arriving guests per slot; null = no pacing. */
  arrivalMaxPerSlot: number | null;
  /** The overbooking master switch (CAP-004). */
  overbookingEnabled: boolean;
  /** In position order. */
  arrivalWindows: ArrivalWindowRule[];
  /** DR-198: the soft online minimum, the empty seats it allows; null or absent = off. */
  softMinimumExtraSeats?: number | null;
}

export interface CapacityInput {
  settings: CapacitySettings;
  bookings: CapacityBooking[];
}

/**
 * The codes staff may override with `reservation.overbook` and a reason
 * (CAP-007); since FEAT-020 also the reservation type's day, time and zone
 * rules (register DR-139) and, since DR-191 (A), the service's zones — the
 * zone rules of the type and the service are the only zone limits that can
 * be overridden. Since DR-207 staff may also seat a party on purpose at a
 * table that is too small (`too-small`); a table in use never. Since DR-210
 * `too-small` needs `table.assign` only: it is a choice of table, not of a rule.
 */
export const OVERRIDABLE = [
  'outside-service',
  'arrival-cap',
  'service-cap',
  'type-day',
  'type-time',
  'type-zone',
  'service-zone',
  // DR-191 (T): a blocked table, for staff only (never online); the block itself stays.
  'blocked',
  // DR-191 (K): an arrival date outside the reservation type's period.
  'type-period',
  // DR-207: a table staff choose on purpose for a party it is too small for; it also waives the seat's
  // online setting and the zone's seats for that party. Never online, never proposed. DR-210: only for the
  // table staff name; when the server chooses the table it has no effect.
  'too-small',
] as const;
export type OverridableCode = (typeof OVERRIDABLE)[number];

const MINUTE = 60_000;

const ownIds = (candidate: Candidate) =>
  new Set([candidate.reservationId, candidate.holdId].filter((id): id is string => id !== undefined));

/**
 * The service limit (CAP-001): every guest whose arrival belongs to the same
 * operational service, whatever the channel; a guest of an earlier service
 * does not count (acceptance 4). Null when the limit does not apply.
 */
export function serviceLoad(
  world: World,
  capacity: CapacityInput,
  candidate: Candidate,
): { key: string; limit: number; load: number } | null {
  const classification = serviceAt(candidate.date, candidate.time, world.services, world.exceptions);
  if (!classification) return null;
  const limit = serviceLimit(classification.day.service, capacity.settings);
  if (limit === null) return null;
  const key = serviceKey(classification.day);
  const own = ownIds(candidate);
  const load = capacity.bookings
    .filter((booking) => booking.serviceKey === key && !own.has(booking.id))
    .reduce((sum, booking) => sum + booking.partySize, 0);
  return { key, limit, load };
}

/** The guest limit of one service (CAP-001): its own, none, or the location's (`inherit`); null = no limit. */
export function serviceLimit(service: Pick<WeekService, 'capacity'>, settings: Pick<CapacitySettings, 'serviceCap'>) {
  const rule = service.capacity;
  return rule.mode === 'own' ? rule.value : rule.mode === 'unlimited' ? null : settings.serviceCap;
}

/**
 * The arrival bucket of a moment (prototype `capBucket`): an arrival window of
 * that weekday wins; otherwise the fixed slot anchored on the hour.
 */
export function arrivalBucket(
  settings: CapacitySettings,
  date: string,
  time: string,
): { from: number; to: number; max: number } | null {
  const minute = minutesOf(time);
  const weekday = weekdayOf(date);
  const window = settings.arrivalWindows.find(
    (rule) => rule.weekday === weekday && minute >= minutesOf(rule.from) && minute <= minutesOf(rule.to),
  );
  if (window) return { from: minutesOf(window.from), to: minutesOf(window.to), max: window.maxGuests };
  if (settings.arrivalMaxPerSlot === null) return null;
  const from = Math.floor(minute / settings.arrivalSlotMinutes) * settings.arrivalSlotMinutes;
  return { from, to: from + settings.arrivalSlotMinutes - 1, max: settings.arrivalMaxPerSlot };
}

/** Arriving guests in the candidate's bucket on the same calendar date (CAP-005). */
export function arrivalLoad(
  capacity: CapacityInput,
  candidate: Candidate,
): { from: number; to: number; max: number; load: number } | null {
  const bucket = arrivalBucket(capacity.settings, candidate.date, candidate.time);
  if (!bucket) return null;
  const own = ownIds(candidate);
  const load = capacity.bookings
    .filter((booking) => {
      if (own.has(booking.id) || booking.date !== candidate.date) return false;
      const minute = minutesOf(booking.time);
      return minute >= bucket.from && minute <= bucket.to;
    })
    .reduce((sum, booking) => sum + booking.partySize, 0);
  return { ...bucket, load };
}

/** The seats of a zone: its live tables (prototype `zoneStoelen`). */
export const zoneSeats = (world: World, zoneId: string) =>
  world.tables
    .filter((table) => table.zoneId === zoneId && !table.archived)
    .reduce((sum, table) => sum + table.seats, 0);

/**
 * The zone limit (CAP-002, CAP-004): its seats; for a booking without a table
 * plus the zone's margin when the master switch is on (DR-21). A table is
 * never overbooked.
 */
export function zoneLimit(world: World, capacity: CapacityInput, zoneId: string, withTable: boolean): number {
  const seats = zoneSeats(world, zoneId);
  if (withTable || !capacity.settings.overbookingEnabled) return seats;
  const margin = world.zones.find((zone) => zone.id === zoneId)?.overbookPct ?? 0;
  return seats + Math.floor((seats * margin) / 100);
}

/**
 * The highest number of guests in the zone at the same time during the
 * candidate's stay plus turn time, with and without a table (prototype
 * `zoneBelasting`): two parties one after the other at one table do not use
 * its seats twice.
 */
export function zoneLoad(world: World, capacity: CapacityInput, candidate: Candidate, zoneId: string): number {
  const turn = world.turnMinutes * MINUTE;
  const from = candidate.startsAt.getTime();
  const to = from + candidate.durationMinutes * MINUTE + turn;
  const own = ownIds(candidate);
  const relevant = capacity.bookings.filter(
    (booking) =>
      booking.zoneId === zoneId &&
      !own.has(booking.id) &&
      from < booking.endsAt.getTime() + turn &&
      booking.startsAt.getTime() < to,
  );
  const points = [
    from,
    ...relevant.map((booking) => booking.startsAt.getTime()).filter((start) => start > from && start < to),
  ];
  let peak = 0;
  for (const point of points) {
    const load = relevant.reduce(
      (sum, booking) =>
        booking.startsAt.getTime() <= point && point < booking.endsAt.getTime() + turn ? sum + booking.partySize : sum,
      0,
    );
    if (load > peak) peak = load;
  }
  return peak;
}

/**
 * Does the zone carry the candidate? A change that stays in its zone and does
 * not grow (the same or a smaller party, within its old stay) uses nothing
 * extra, so giving an existing reservation a table always works (prototype
 * `zoneRuimte`; TABLE-004).
 */
export function zoneFits(
  world: World,
  capacity: CapacityInput,
  candidate: Candidate,
  zoneId: string,
  withTable: boolean,
): boolean {
  const previous =
    candidate.reservationId === undefined
      ? undefined
      : capacity.bookings.find((booking) => booking.id === candidate.reservationId);
  if (previous && previous.zoneId === zoneId && candidate.partySize <= previous.partySize) {
    const end = candidate.startsAt.getTime() + candidate.durationMinutes * MINUTE;
    if (candidate.startsAt.getTime() >= previous.startsAt.getTime() && end <= previous.endsAt.getTime()) return true;
  }
  return (
    zoneLoad(world, capacity, candidate, zoneId) + candidate.partySize <= zoneLimit(world, capacity, zoneId, withTable)
  );
}
