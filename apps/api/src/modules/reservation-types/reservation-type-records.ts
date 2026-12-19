import type { ReservationTypeAvailability } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import type { DB } from '../../database/db.generated';
import type { TypeRule } from '../constraints/constraint-engine';

/**
 * Reservation types (block B29; RES-015; FEAT-003) for the modules that read
 * them: the reservation write path checks a type here, the public booking page
 * lists the guest's choices here. Pure reads inside the caller's transaction.
 */

export interface PublicReservationType {
  id: string;
  name: string;
  /** FEAT-019: the guest page shows the name in the guest's language when the restaurant wrote one. */
  translations: Record<string, { name?: string }>;
  /** FEAT-020: the weekdays (ISO 1–7) it is offered on; empty = every day. */
  weekdays: number[];
}

/**
 * A type for a reservation of this location: it must be one of the location's
 * types (422 `unknown`), and switched on (422 `inactive`) unless `allowInactive`
 * — the booking page accepts a type switched off after the guest chose it
 * (FEAT-003 § 7).
 */
export async function checkReservationType(
  trx: Transaction<DB>,
  locationId: string,
  id: string,
  options: { allowInactive: boolean },
): Promise<void> {
  const type = await trx
    .selectFrom('reservation_type')
    .select('active')
    .where('location_id', '=', locationId)
    .where('id', '=', id)
    .executeTakeFirst();
  if (!type) throw ApiError.validation([{ field: 'reservationTypeId', code: 'unknown' }]);
  if (!type.active && !options.allowInactive) {
    throw ApiError.validation([{ field: 'reservationTypeId', code: 'inactive' }]);
  }
}

/** The active types of the location in its order: names only, never a colour (C6). */
export async function activeReservationTypes(
  trx: Transaction<DB>,
  locationId: string,
): Promise<PublicReservationType[]> {
  const rows = await trx
    .selectFrom('reservation_type')
    .select(['id', 'name', 'translations'])
    .where('location_id', '=', locationId)
    .where('active', '=', true)
    .orderBy('position')
    .orderBy('id')
    .execute();
  const rules = await typeAvailabilities(trx, locationId);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    translations: (row.translations ?? {}) as PublicReservationType['translations'],
    weekdays: (rules.get(row.id)?.days ?? []).map((day) => day.weekday),
  }));
}

/**
 * What the booking page asks (FEAT-003 C1, C2, C7): the types to choose from
 * while the location asks for one and has an active type; null otherwise, and
 * then the page and the booking are exactly as without types.
 */
export async function askedReservationTypes(
  trx: Transaction<DB>,
  locationId: string,
  askReservationType: boolean,
): Promise<PublicReservationType[] | null> {
  if (!askReservationType) return null;
  const types = await activeReservationTypes(trx, locationId);
  return types.length > 0 ? types : null;
}

/**
 * FEAT-020: the zones, weekdays and arrival windows of every type of the
 * location that has any, by type id. A type without rows has no entry: no
 * restriction.
 */
export async function typeAvailabilities(
  trx: Transaction<DB>,
  locationId: string,
  typeIds?: string[],
): Promise<Map<string, ReservationTypeAvailability>> {
  if (typeIds && typeIds.length === 0) return new Map();
  let zones = trx
    .selectFrom('reservation_type_zone')
    .select(['reservation_type_id', 'zone_id'])
    .where('location_id', '=', locationId);
  let days = trx
    .selectFrom('reservation_type_day')
    .select([
      'reservation_type_id',
      'weekday',
      sql<string | null>`to_char(arrival_from, 'HH24:MI')`.as('from'),
      sql<string | null>`to_char(arrival_until, 'HH24:MI')`.as('until'),
    ])
    .where('location_id', '=', locationId);
  if (typeIds) {
    zones = zones.where('reservation_type_id', 'in', typeIds);
    days = days.where('reservation_type_id', 'in', typeIds);
  }
  const [zoneRows, dayRows] = await Promise.all([
    zones.orderBy('zone_id').execute(),
    days.orderBy('weekday').execute(),
  ]);
  const map = new Map<string, ReservationTypeAvailability>();
  const of = (id: string) => {
    let entry = map.get(id);
    if (!entry) map.set(id, (entry = { zoneIds: [], days: [] }));
    return entry;
  };
  for (const row of zoneRows) of(row.reservation_type_id).zoneIds.push(row.zone_id);
  for (const row of dayRows) {
    of(row.reservation_type_id).days.push({ weekday: row.weekday, from: row.from, until: row.until });
  }
  return map;
}

/**
 * The engine's rule of one type of the location (FEAT-020), or undefined
 * without a type or when the type has no restriction. An unknown type is 422
 * `reservationTypeId` `unknown`, as everywhere a type is named.
 */
export async function typeRuleOf(
  trx: Transaction<DB>,
  locationId: string,
  typeId: string | null | undefined,
): Promise<TypeRule | undefined> {
  if (!typeId) return undefined;
  const exists = await trx
    .selectFrom('reservation_type')
    .select('id')
    .where('location_id', '=', locationId)
    .where('id', '=', typeId)
    .executeTakeFirst();
  if (!exists) throw ApiError.validation([{ field: 'reservationTypeId', code: 'unknown' }]);
  const rule = (await typeAvailabilities(trx, locationId, [typeId])).get(typeId);
  return rule && (rule.zoneIds.length > 0 || rule.days.length > 0) ? rule : undefined;
}

/**
 * ZC item 8: the fixed stay of a type in minutes, or null without a type or
 * when the type follows the usual stay rule. The caller has checked the type.
 */
export async function typeDurationOf(
  trx: Transaction<DB>,
  locationId: string,
  typeId: string | null | undefined,
): Promise<number | null> {
  if (!typeId) return null;
  const row = await trx
    .selectFrom('reservation_type')
    .select('duration_minutes')
    .where('location_id', '=', locationId)
    .where('id', '=', typeId)
    .executeTakeFirst();
  return row?.duration_minutes ?? null;
}

/** The name of a reservation's type (the guest's manage page; decision B13), or null. */
export async function reservationTypeName(
  trx: Transaction<DB>,
  locationId: string,
  id: string | null,
): Promise<string | null> {
  if (id === null) return null;
  const row = await trx
    .selectFrom('reservation_type')
    .select('name')
    .where('location_id', '=', locationId)
    .where('id', '=', id)
    .executeTakeFirst();
  return row?.name ?? null;
}

/** How many active types the location has (switching the widget question on needs one; FEAT-003 P2). */
export async function countActiveReservationTypes(trx: Transaction<DB>, locationId: string): Promise<number> {
  const row = await trx
    .selectFrom('reservation_type')
    .select(sql<number>`count(*)::int`.as('n'))
    .where('location_id', '=', locationId)
    .where('active', '=', true)
    .executeTakeFirstOrThrow();
  return row.n;
}
