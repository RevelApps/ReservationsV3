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

/**
 * Codex review of 68096c27: the commit worker holds the files its dry run
 * read for the whole transaction that checks their versions and writes the
 * batch — its own job FOR UPDATE, the other files FOR SHARE — taken in id
 * order, the order a remap takes the files of its batch (`lockBatch`), so
 * the two never wait on each other in a circle. A remap waits for the batch
 * to be written; the next batch sees the new version and stops. Call it
 * before any other lock on these rows in the transaction.
 */
export async function lockDependencies(trx: Transaction<DB>, importJobId: string): Promise<void> {
  const job = await trx.selectFrom('import_job').select('counts_json').where('id', '=', importJobId).executeTakeFirst();
  const ids = [...new Set([importJobId, ...(dependenciesOf(job?.counts_json) ?? []).map((d) => d.jobId)])].sort();
  for (const id of ids) {
    const query = trx.selectFrom('import_job').select('id').where('id', '=', id);
    await (id === importJobId ? query.forUpdate() : query.forShare()).execute();
  }
}

/**
 * A remap takes every file of the job's batch FOR UPDATE, in id order (see
 * `lockDependencies`), and says whether one of them is being committed
 * (queued or running): a file of that batch is then not remapped.
 */
export async function lockBatch(trx: Transaction<DB>, importJobId: string): Promise<{ committing: boolean }> {
  const job = await trx.selectFrom('import_job').select('batch_id').where('id', '=', importJobId).executeTakeFirst();
  const rows = job?.batch_id
    ? await trx
        .selectFrom('import_job')
        .select(['id', 'status'])
        .where('batch_id', '=', job.batch_id)
        .orderBy('id')
        .forUpdate()
        .execute()
    : await trx.selectFrom('import_job').select(['id', 'status']).where('id', '=', importJobId).forUpdate().execute();
  return { committing: rows.some((row) => row.status === 'committing') };
}
