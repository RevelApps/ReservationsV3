import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import type { DB } from '../../database/db.generated';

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
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    translations: (row.translations ?? {}) as PublicReservationType['translations'],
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
