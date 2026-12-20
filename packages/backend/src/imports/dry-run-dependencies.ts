import type { Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';

/**
 * DR-194 (D1, the dry run's dependencies; Codex review of 368e3ab1): a dry
 * run records the mapping version of its own file and of every file of the
 * batch it read (the same set as `batchSiblings`: cancelled files are left
 * out). A commit or resume carries out the stored rows only while those
 * versions still hold; a remapped file of the batch, or a dry run from before
 * this record, needs a new dry run. Stored in the job's `counts_json` beside
 * the preview (internal: the API's preview does not show it); a rewrite that
 * loses it fails safe — a new dry run.
 */
export interface DryRunDependency {
  jobId: string;
  mappingVersion: number;
}

export const DEPENDENCIES_KEY = 'mappingVersions';

/** The dependencies a stored preview records; null for a dry run from before the record (or none). */
export function dependenciesOf(counts: unknown): DryRunDependency[] | null {
  if (!counts || typeof counts !== 'object') return null;
  const list = (counts as Record<string, unknown>)[DEPENDENCIES_KEY];
  if (!Array.isArray(list) || list.length === 0) return null;
  const valid = list.every(
    (d) =>
      d !== null &&
      typeof d === 'object' &&
      typeof (d as DryRunDependency).jobId === 'string' &&
      Number.isInteger((d as DryRunDependency).mappingVersion),
  );
  return valid ? (list as DryRunDependency[]) : null;
}

/**
 * The job's recorded dependencies when every one still holds (its file's
 * mapping version unchanged), else null: the stored rows need a new dry run.
 * Read in the caller's transaction.
 */
export async function heldDependencies(trx: Transaction<DB>, importJobId: string): Promise<DryRunDependency[] | null> {
  const job = await trx.selectFrom('import_job').select('counts_json').where('id', '=', importJobId).executeTakeFirst();
  const dependencies = dependenciesOf(job?.counts_json);
  if (!dependencies || !dependencies.some((d) => d.jobId === importJobId)) return null;
  const current = await trx
    .selectFrom('import_job')
    .select(['id', 'mapping_version'])
    .where(
      'id',
      'in',
      dependencies.map((d) => d.jobId),
    )
    .execute();
  const versions = new Map(current.map((row) => [row.id, row.mapping_version]));
  return dependencies.every((d) => versions.get(d.jobId) === d.mappingVersion) ? dependencies : null;
}
