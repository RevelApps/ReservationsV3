import type { Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import { isOtherLocationColumn } from './dictionary.ts';

/**
 * DR-194 (D1, the central filter), the lead's design decision after the Codex review of 0c6faf66:
 * a bookings column of another location never reaches a row. The guarantee is
 * a central filter where a mapping is applied to rows — the dry run (also the
 * columns of a linked file of the batch) and the commit (queued or resumed) —
 * whatever the mapping came from: the stored flag, a template, a mapping
 * saved before D1 or a sibling file. The checks at the API's entry points
 * (422) are early feedback only.
 */

/** The import's location as the filter compares it: its own name and the other names of the organisation. */
export interface JobLocation {
  name: string | null;
  others: readonly string[];
}

/**
 * Read once per job or batch, in a transaction of its own at the
 * organisation's level (a location's context sees only its own location):
 * only the names, only of this organisation. Call it before or after the
 * caller's transaction, never inside one (Codex review of 0c6faf66, point 3:
 * a second connection per running transaction can exhaust the pool).
 */
export function jobLocationOf(
  db: Database,
  scope: { organisationId: string; locationId: string },
): Promise<JobLocation> {
  return withTenantContext(db, { organisationId: scope.organisationId }, async (trx) => {
    const rows = await trx
      .selectFrom('location')
      .select(['id', 'name'])
      .where('organisation_id', '=', scope.organisationId)
      .execute();
    return {
      name: rows.find((row) => row.id === scope.locationId)?.name ?? null,
      others: rows.filter((row) => row.id !== scope.locationId).map((row) => row.name),
    };
  });
}

/** The columns of these that are a bookings column of another location. */
export function otherLocationColumns(columns: readonly string[], location: JobLocation): Set<string> {
  return new Set(columns.filter((column) => isOtherLocationColumn(column, location)));
}

/** The filter: the mapped columns without a bookings column of another location. */
export function withoutOtherLocation<T extends { sourceColumn: string }>(
  columns: readonly T[],
  location: JobLocation,
): T[] {
  return columns.filter((column) => !isOtherLocationColumn(column.sourceColumn, location));
}

/**
 * The bookings columns of another location that the job's mapping in force,
 * or that of a file of its batch, gives a field — read in the caller's
 * transaction (no second connection). Empty: nothing to stop.
 */
export async function mappedOtherLocationColumns(
  trx: Transaction<DB>,
  importJobId: string,
  location: JobLocation,
): Promise<string[]> {
  const job = await trx.selectFrom('import_job').select(['batch_id']).where('id', '=', importJobId).executeTakeFirst();
  const mapped = await trx
    .selectFrom('import_mapping as m')
    .innerJoin('import_job as j', (join) =>
      join.onRef('j.id', '=', 'm.import_job_id').onRef('j.mapping_version', '=', 'm.mapping_version'),
    )
    .select('m.source_column')
    .where('m.target_field', 'is not', null)
    .where((eb) =>
      job?.batch_id
        ? eb.or([eb('j.id', '=', importJobId), eb('j.batch_id', '=', job.batch_id)])
        : eb('j.id', '=', importJobId),
    )
    .execute();
  return [
    ...otherLocationColumns(
      mapped.map((row) => row.source_column),
      location,
    ),
  ];
}
