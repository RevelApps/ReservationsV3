import type { CapacitySettings, UpdateCapacitySettingsRequest } from '@guestit/contracts';
import { minutesOf, toLocal } from '@guestit/backend';
import type { Transaction } from 'kysely';
import { ApiError, type ErrorDetail } from '../../common/api-error';
import type { DB } from '../../database/db.generated';
import type { CapacityBooking, CapacitySettings as RuleSettings } from '../constraints/capacity-rules';
import type { Occupancy } from '../constraints/constraint-engine';
import { occurrenceOf } from '../reservations/reservation-records';
import { type DateException, serviceAt, serviceKey, wallClock, type WeekService } from '../services/service-rules';

/**
 * Reading capacity settings and live bookings (block B12). Times are HH:MM;
 * instants are UTC. A live booking is a reservation with status `confirmed`
 * or `request` (decision B14) or a hold that is neither consumed, released
 * nor past its expiry (T11; DR-04): an expired hold stops counting at once,
 * before the release job runs. A visit given free early (visit status done,
 * block B13) counts until it left.
 */

export const DEFAULT_CAPACITY = {
  serviceCap: null,
  arrivalSlotMinutes: 15,
  arrivalMaxPerSlot: null,
  overbookingEnabled: false,
  holdMinutes: 10,
  softMinimumExtraSeats: null,
} as const;

const hhmm = (value: string) => value.slice(0, 5);

export async function loadCapacitySettings(trx: Transaction<DB>, locationId: string): Promise<CapacitySettings> {
  const [row, windows] = await Promise.all([
    trx.selectFrom('location_capacity_settings').selectAll().where('location_id', '=', locationId).executeTakeFirst(),
    trx
      .selectFrom('arrival_window')
      .select(['weekday', 'start_time', 'end_time', 'max_guests'])
      .where('location_id', '=', locationId)
      .orderBy('weekday')
      .orderBy('position')
      .execute(),
  ]);
  const arrivalWindows = windows.map((window) => ({
    weekday: window.weekday,
    from: hhmm(window.start_time),
    to: hhmm(window.end_time),
    maxGuests: window.max_guests,
  }));
  if (!row) return { locationId, ...DEFAULT_CAPACITY, arrivalWindows, version: 0 };
  return {
    locationId,
    serviceCap: row.service_cap,
    arrivalSlotMinutes: row.arrival_slot_minutes as CapacitySettings['arrivalSlotMinutes'],
    arrivalMaxPerSlot: row.arrival_max_per_slot,
    overbookingEnabled: row.overbooking_enabled,
    holdMinutes: row.hold_minutes,
    softMinimumExtraSeats: row.soft_minimum_extra_seats,
    arrivalWindows,
    version: row.version,
  };
}

export const toRuleSettings = (settings: CapacitySettings): RuleSettings => ({
  serviceCap: settings.serviceCap,
  arrivalSlotMinutes: settings.arrivalSlotMinutes,
  arrivalMaxPerSlot: settings.arrivalMaxPerSlot,
  overbookingEnabled: settings.overbookingEnabled,
  arrivalWindows: settings.arrivalWindows,
  softMinimumExtraSeats: settings.softMinimumExtraSeats,
});

/** Meaning the contract cannot check: ordered windows that do not overlap on one weekday. */
export function validateCapacitySettings(body: UpdateCapacitySettingsRequest): void {
  const details: ErrorDetail[] = [];
  body.arrivalWindows.forEach((window, index) => {
    if (minutesOf(window.to) < minutesOf(window.from)) {
      details.push({ field: `arrivalWindows.${index}.to`, code: 'before_from' });
      return;
    }
    const clash = body.arrivalWindows.some(
      (other, otherIndex) =>
        otherIndex < index &&
        other.weekday === window.weekday &&
        minutesOf(other.from) <= minutesOf(window.to) &&
        minutesOf(window.from) <= minutesOf(other.to),
    );
    if (clash) details.push({ field: `arrivalWindows.${index}`, code: 'overlap' });
  });
  if (details.length > 0) throw ApiError.validation(details);
}

export interface LiveBookings {
  bookings: CapacityBooking[];
  occupancies: Occupancy[];
}

/**
 * Every live booking whose arrival lies in [from, to): reservations with
 * their active assignment, and live holds. The caller holds the capacity lock.
 */
export async function loadLiveBookings(
  trx: Transaction<DB>,
  locationId: string,
  timeZone: string,
  services: WeekService[],
  exceptions: DateException[],
  window: { from: Date; to: Date },
  now: Date,
): Promise<LiveBookings> {
  const [reservations, holds] = await Promise.all([
    trx
      .selectFrom('reservation as r')
      .leftJoin('table_assignment as a', (join) =>
        join.onRef('a.reservation_id', '=', 'r.id').on('a.active', '=', true),
      )
      .select([
        'r.id',
        'r.start_at',
        'r.duration_min',
        'r.party_size',
        'r.zone_id',
        'a.table_id',
        'a.combination_id',
        'a.starts_at as assigned_from',
        'a.ends_at as assigned_until',
        'r.left_at',
      ])
      .where('r.location_id', '=', locationId)
      .where('r.booking_status', 'in', ['confirmed', 'request'])
      .where('r.start_at', '>=', window.from)
      .where('r.start_at', '<', window.to)
      .execute(),
    trx
      .selectFrom('capacity_hold')
      .select(['id', 'start_at', 'duration_min', 'party_size', 'zone_id', 'table_id', 'combination_id'])
      .where('location_id', '=', locationId)
      .where('consumed_at', 'is', null)
      .where('released_at', 'is', null)
      .where('expires_at', '>', now)
      .where('start_at', '>=', window.from)
      .where('start_at', '<', window.to)
      .execute(),
  ]);
  const bookings: CapacityBooking[] = [];
  const occupancies: Occupancy[] = [];
  const add = (
    id: string,
    start: Date,
    minutes: number,
    partySize: number,
    zoneId: string,
    seatId: string | null,
    occupied?: { from: Date; until: Date },
  ) => {
    const local = toLocal(start, timeZone);
    const classification = serviceAt(local.date, local.time, services, exceptions);
    const endsAt = new Date(start.getTime() + minutes * 60_000);
    bookings.push({
      id,
      partySize,
      startsAt: start,
      endsAt,
      zoneId,
      seatId,
      serviceKey: classification ? serviceKey(classification.day) : null,
      date: local.date,
      time: local.time,
    });
    if (seatId) {
      occupancies.push({
        reservationId: id,
        seatId,
        startsAt: occupied?.from ?? start,
        endsAt: occupied?.until ?? endsAt,
      });
    }
  };
  for (const row of reservations) {
    const seatId = row.table_id ?? row.combination_id ?? null;
    const start = new Date(row.start_at);
    // A visit given free before its planned end frees seats and table from then on (RES-006; block B13).
    const plannedEnd = start.getTime() + row.duration_min * 60_000;
    const left = row.left_at ? new Date(row.left_at).getTime() : null;
    const minutes =
      left !== null && left < plannedEnd ? Math.max(1, Math.ceil((left - start.getTime()) / 60_000)) : row.duration_min;
    add(
      row.id,
      start,
      minutes,
      row.party_size,
      row.zone_id,
      seatId,
      seatId && row.assigned_from && row.assigned_until
        ? {
            from: new Date(row.assigned_from),
            until: new Date(Math.min(new Date(row.assigned_until).getTime(), start.getTime() + minutes * 60_000)),
          }
        : undefined,
    );
  }
  for (const row of holds) {
    add(
      row.id,
      new Date(row.start_at),
      row.duration_min,
      row.party_size,
      row.zone_id,
      row.table_id ?? row.combination_id ?? null,
    );
  }
  return { bookings, occupancies };
}

/**
 * The arrival of a guest at the door now (block B17 waitlist, shared since
 * block B18 with walk-ins): the instant read on the location's own clock
 * (never the server's), rounded down to the arrival slot, with the
 * occurrence when the hour repeats (ADR 0016).
 */
export async function arrivalNow(
  trx: Transaction<DB>,
  locationId: string,
  instant: Date,
): Promise<{ date: string; time: string; occurrence?: 'first' | 'second'; timeZone: string }> {
  const zone = (
    await trx.selectFrom('location').select('timezone').where('id', '=', locationId).executeTakeFirstOrThrow()
  ).timezone;
  const local = toLocal(instant, zone);
  const step = (await loadCapacitySettings(trx, locationId)).arrivalSlotMinutes;
  const minutes = minutesOf(local.time);
  const time = wallClock(local.date, minutes - (minutes % step)).time;
  const occurrence = occurrenceOf(instant, zone);
  return { date: local.date, time, ...(occurrence ? { occurrence } : {}), timeZone: zone };
}
