import type { OpeningHoursBlock } from '@guestit/contracts';
import type { Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';

/**
 * DR-191 (2): the opening hours a location shows its guests, read and written
 * in the caller's tenant scope (row-level security). Display only: nothing
 * that decides availability reads them — times to book come from the
 * services and their exceptions alone.
 */

/** Ordered as guests read them: by weekday, then opening time. */
export function sortedHours(blocks: readonly OpeningHoursBlock[]): OpeningHoursBlock[] {
  return [...blocks].sort((a, b) => a.weekday - b.weekday || a.opens.localeCompare(b.opens));
}

/** The opening hours of the given locations, ordered as guests read them. */
export async function openingHoursOf(
  trx: Transaction<DB>,
  locationIds: string[],
): Promise<Map<string, OpeningHoursBlock[]>> {
  const found = new Map<string, OpeningHoursBlock[]>();
  if (locationIds.length === 0) return found;
  const rows = await trx
    .selectFrom('location_opening_hours')
    .select(['location_id', 'weekday', 'opens', 'closes', 'closes_next_day'])
    .where('location_id', 'in', locationIds)
    .orderBy('location_id')
    .orderBy('weekday')
    .orderBy('opens')
    .execute();
  for (const row of rows) {
    const list = found.get(row.location_id) ?? [];
    list.push({
      weekday: row.weekday,
      opens: String(row.opens).slice(0, 5),
      closes: String(row.closes).slice(0, 5),
      closesNextDay: row.closes_next_day,
    });
    found.set(row.location_id, list);
  }
  return found;
}

/** Replaces the week's blocks of one location (the contract has refused overlaps). */
export async function replaceOpeningHours(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
  blocks: readonly OpeningHoursBlock[],
): Promise<void> {
  await trx.deleteFrom('location_opening_hours').where('location_id', '=', locationId).execute();
  if (blocks.length === 0) return;
  await trx
    .insertInto('location_opening_hours')
    .values(
      blocks.map((block) => ({
        organisation_id: organisationId,
        location_id: locationId,
        weekday: block.weekday,
        opens: block.opens,
        closes: block.closes,
        closes_next_day: block.closesNextDay,
      })),
    )
    .execute();
}
