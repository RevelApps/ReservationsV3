import { addDays, boundaryInstant } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { loadCapacitySettings, loadLiveBookings, toRuleSettings } from '../capacity/capacity-records';
import { loadWorldRange } from '../constraints/constraints.service';
import { loadReservationSettings } from '../reservations/reservation-records';
import { typeDurationOf, typeRuleOf } from '../reservation-types/reservation-type-records';
import type { ChannelKey } from '../services/service-rules';
import type { AvailabilityInput } from './availability-rules';

/**
 * Reading the availability input for the dates first…last in one go (block
 * B14): the floor, services and stay rules, the capacity and reservation
 * settings, and every live booking — reservations with status confirmed or
 * request and live holds — around the range. Read without the capacity lock:
 * availability is indicative, the write path decides (decision T11).
 */
export async function loadAvailabilityInput(
  trx: Transaction<DB>,
  scope: TenantContext,
  first: string,
  last: string,
  query: { partySize: number; channel: ChannelKey; type?: string },
  now: Date,
): Promise<AvailabilityInput> {
  const locationId = scope.locationId!;
  const loaded = await loadWorldRange(trx, scope, first, last, []);
  const { services, exceptions } = loaded.world;
  const typeRule = await typeRuleOf(trx, locationId, query.type);
  // ZC item 8: a type with a fixed stay is offered at that stay only.
  const typeDuration = await typeDurationOf(trx, locationId, query.type);
  const [capacity, reservation, live] = await Promise.all([
    loadCapacitySettings(trx, locationId),
    loadReservationSettings(trx, locationId),
    loadLiveBookings(
      trx,
      locationId,
      loaded.timeZone,
      services,
      exceptions,
      {
        from: boundaryInstant(addDays(first, -2), '00:00', loaded.timeZone),
        to: boundaryInstant(addDays(last, 3), '00:00', loaded.timeZone),
      },
      now,
    ),
  ]);
  return {
    world: {
      ...loaded.world,
      occupancies: live.occupancies,
      capacity: { settings: toRuleSettings(capacity), bookings: live.bookings },
    },
    stay: loaded.stay,
    timeZone: loaded.timeZone,
    now,
    channel: query.channel,
    partySize: query.partySize,
    settings: reservation,
    slotMinutes: capacity.arrivalSlotMinutes,
    ...(typeRule ? { typeRule } : {}),
    ...(typeDuration !== null ? { typeDurationMinutes: typeDuration } : {}),
  };
}

/**
 * Everything availability depends on, per location, as one string: row counts
 * and the sum of the row versions (every update raises a version, and a sum
 * does not depend on the order transactions commit in, unlike a timestamp),
 * the live holds at `now` (an expiring hold changes availability without a
 * write), and the rows that have no version route yet. Any mutation that
 * touches capacity changes it, so a cached answer is used only while nothing
 * changed. The cache is never authoritative (decision T11).
 */
export async function availabilityFingerprint(trx: Transaction<DB>, locationId: string, now: Date): Promise<string> {
  const versioned = (table: string) =>
    sql<string>`(SELECT count(*) || ':' || coalesce(sum(version), 0) FROM ${sql.table(table)} WHERE location_id = ${locationId})`;
  const counted = (table: string) =>
    sql<string>`(SELECT count(*)::text FROM ${sql.table(table)} WHERE location_id = ${locationId})`;
  const { rows } = await sql<{ fingerprint: string }>`
    SELECT concat_ws('|',
      ${versioned('reservation')},
      ${versioned('zone')},
      ${versioned('floor_table')},
      ${versioned('table_combination')},
      ${versioned('table_block')},
      ${versioned('service')},
      ${versioned('service_exception')},
      ${versioned('location_service_settings')},
      ${versioned('location_capacity_settings')},
      ${versioned('reservation_type')},
      ${counted('service_channel_policy')},
      ${counted('service_exception_shift')},
      ${counted('stay_party_rule')},
      ${counted('stay_custom_rule')},
      ${counted('arrival_window')},
      ${counted('combination_table')},
      (SELECT count(*) || ':' || count(*) FILTER (WHERE active) FROM table_assignment WHERE location_id = ${locationId}),
      (SELECT count(*) || ':' || count(consumed_at) || ':' || count(released_at) || ':'
              || count(*) FILTER (WHERE consumed_at IS NULL AND released_at IS NULL AND expires_at > ${now})
         FROM capacity_hold WHERE location_id = ${locationId}),
      (SELECT coalesce(row_to_json(s)::text, '') FROM location_reservation_settings s WHERE location_id = ${locationId}),
      (SELECT coalesce(row_to_json(o)::text, '') FROM organisation_settings o
         WHERE o.organisation_id = (SELECT organisation_id FROM location WHERE id = ${locationId})),
      (SELECT timezone || ':' || version FROM location WHERE id = ${locationId})
    ) AS fingerprint`.execute(trx);
  return rows[0]!.fingerprint;
}
