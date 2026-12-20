import type { Database } from '../database/database.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import { isBookingsColumn, isOtherLocationColumn } from './dictionary.ts';

/**
 * DR-194 (D1; Codex review of 3cc150ad, point 1): the columns of a file that
 * are a bookings column of another location, computed from the column names
 * and the job's location — never from a flag stored with the analysis, which
 * a job analysed before D1 does not have. Read at the organisation's level
 * (a location's context sees only its own location): only the names, only of
 * this organisation. No query when no column is a bookings column.
 */
export async function otherLocationColumnsOf(
  db: Database,
  scope: { organisationId: string; locationId: string },
  columns: readonly string[],
): Promise<Set<string>> {
  if (!columns.some(isBookingsColumn)) return new Set();
  const locations = await withTenantContext(db, { organisationId: scope.organisationId }, (trx) =>
    trx.selectFrom('location').select(['id', 'name']).where('organisation_id', '=', scope.organisationId).execute(),
  );
  const location = {
    name: locations.find((row) => row.id === scope.locationId)?.name ?? null,
    others: locations.filter((row) => row.id !== scope.locationId).map((row) => row.name),
  };
  return new Set(columns.filter((column) => isOtherLocationColumn(column, location)));
}
