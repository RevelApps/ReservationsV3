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
  /** DR-191 (K): the dates it is offered, both inclusive; absent = no limit. */
  validFrom?: string;
  validUntil?: string;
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
/** DR-191 (K): `from` leaves out a type whose period ended before that date (it can no longer be booked). */
export async function activeReservationTypes(
  trx: Transaction<DB>,
  locationId: string,
  from?: string,
): Promise<PublicReservationType[]> {
  const rows = await trx
    .selectFrom('reservation_type')
    .select(['id', 'name', 'translations'])
    .where('location_id', '=', locationId)
    .where('active', '=', true)
    // DR-191 (K): a staff-only type is never offered to guests.
    .where('visibility', '=', 'public')
    .orderBy('position')
    .orderBy('id')
    .execute();
  const rules = await typeAvailabilities(trx, locationId);
  const live = rows.filter((row) => {
    const until = rules.get(row.id)?.validUntil;
    return !from || !until || until >= from;
  });
  return live.map((row) => ({
    id: row.id,
    name: row.name,
    translations: (row.translations ?? {}) as PublicReservationType['translations'],
    weekdays: (rules.get(row.id)?.days ?? []).map((day) => day.weekday),
    // DR-191 (K): only when set, so a type without a period looks to a guest exactly as before.
    ...(rules.get(row.id)?.validFrom ? { validFrom: rules.get(row.id)!.validFrom! } : {}),
    ...(rules.get(row.id)?.validUntil ? { validUntil: rules.get(row.id)!.validUntil! } : {}),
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
  from?: string,
): Promise<PublicReservationType[] | null> {
  if (!askReservationType) return null;
  const types = await activeReservationTypes(trx, locationId, from);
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
  // DR-191 (K): the period lives on the type itself.
  let periods = trx
    .selectFrom('reservation_type')
    .select([
      'id',
      sql<string | null>`to_char(valid_from, 'YYYY-MM-DD')`.as('from'),
      sql<string | null>`to_char(valid_until, 'YYYY-MM-DD')`.as('until'),
    ])
    .where('location_id', '=', locationId)
    .where((eb) => eb.or([eb('valid_from', 'is not', null), eb('valid_until', 'is not', null)]));
  if (typeIds) periods = periods.where('id', 'in', typeIds);
  const [zoneRows, dayRows, periodRows] = await Promise.all([
    zones.orderBy('zone_id').execute(),
    days.orderBy('weekday').execute(),
    periods.execute(),
  ]);
  const map = new Map<string, ReservationTypeAvailability>();
  const of = (id: string) => {
    let entry = map.get(id);
    if (!entry) map.set(id, (entry = { zoneIds: [], days: [] }));
    return entry;
  };
  for (const row of zoneRows) of(row.reservation_type_id).zoneIds.push(row.zone_id);
  for (const row of periodRows) Object.assign(of(row.id), { validFrom: row.from, validUntil: row.until });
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
  return rule && (rule.zoneIds.length > 0 || rule.days.length > 0 || rule.validFrom || rule.validUntil)
    ? rule
    : undefined;
}

/**
 * The name of a reservation's type as the guest may see it (the guest's
 * manage page; decision B13), or null. DR-191 (K): a staff-only type's name
 * is internal, so a guest never gets it, also when staff gave the guest's own
 * booking that type.
 */
export async function reservationTypeName(
  trx: Transaction<DB>,
  locationId: string,
  id: string | null,
): Promise<string | null> {
  if (id === null) return null;
  const row = await trx
    .selectFrom('reservation_type')
    .select(['name', 'visibility'])
    .where('location_id', '=', locationId)
    .where('id', '=', id)
    .executeTakeFirst();
  return row?.visibility === 'public' ? row.name : null;
}

/** How many active types the location has (switching the widget question on needs one; FEAT-003 P2). */
export async function countActiveReservationTypes(trx: Transaction<DB>, locationId: string): Promise<number> {
  const row = await trx
    .selectFrom('reservation_type')
    .select(sql<number>`count(*)::int`.as('n'))
    .where('location_id', '=', locationId)
    .where('active', '=', true)
    // DR-191 (K): a staff-only type is no choice for a guest, so it does not count.
    .where('visibility', '=', 'public')
    .executeTakeFirstOrThrow();
  return row.n;
}

/**
 * DR-191 (K): a type a guest chooses must be one the booking page may offer.
 * A staff-only type does not exist for a guest, also in a hand-made request:
 * the same 422 `reservationTypeId` `unknown` as an unknown id. Only the
 * guest's own choice is checked — a package's type (chosen by the business)
 * and the type a reservation already carries (manage page) stay as they are.
 *
 * `packages` (review round 2): availability and holds carry no gift card
 * code, yet the widget asks them with the package's type once a code was
 * accepted. There a staff-only type that a package of this location books
 * with is accepted, as the booking with the code accepts it; the booking
 * itself still refuses it without the code.
 */
export async function refuseStaffType(
  trx: Transaction<DB>,
  locationId: string,
  typeId: string | null | undefined,
  options: { packages?: boolean } = {},
): Promise<void> {
  if (!typeId) return;
  const row = await trx
    .selectFrom('reservation_type')
    .select('visibility')
    .where('location_id', '=', locationId)
    .where('id', '=', typeId)
    .executeTakeFirst();
  if (row?.visibility !== 'staff') return;
  if (options.packages && (await packageBooksWith(trx, locationId, typeId))) return;
  throw ApiError.validation([{ field: 'reservationTypeId', code: 'unknown' }]);
}

/**
 * Whether a package books with this type here: a package of this location
 * with the type, or this location's link to a shared package while head
 * office allows links (DR-174 h; the same sources as the code check). An
 * archived package still counts while a card sold from it is active (a card
 * used up, expired or cancelled no longer is): the code check gives such a
 * card its type too
 * (review round 3).
 */
async function packageBooksWith(trx: Transaction<DB>, locationId: string, typeId: string): Promise<boolean> {
  const live = sql<boolean>`(p.archived_at IS NULL OR EXISTS (
    SELECT 1 FROM gift_card c WHERE c.product_id = p.id AND c.status = 'active'))`;
  const own = await trx
    .selectFrom('gift_card_product as p')
    .select('p.id')
    .where('p.location_id', '=', locationId)
    .where('p.kind', '=', 'package')
    .where('p.reservation_type_id', '=', typeId)
    .where(live)
    .executeTakeFirst();
  if (own) return true;
  const linked = await trx
    .selectFrom('gift_card_product_location_type as l')
    .innerJoin('gift_card_product as p', 'p.id', 'l.product_id')
    .select('p.id')
    .where('l.location_id', '=', locationId)
    .where('l.reservation_type_id', '=', typeId)
    .where('p.location_id', 'is', null)
    .where('p.kind', '=', 'package')
    .where('p.locations_may_link_type', '=', true)
    .where(live)
    .executeTakeFirst();
  return linked !== undefined;
}
