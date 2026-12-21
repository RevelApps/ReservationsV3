import type { ImportProgress, ImportReconciliation, ImportRollback } from '@guestit/contracts';
import { heldDependencies, jobErased, type JobLocation, mappedOtherLocationColumns } from '@guestit/backend';
import type { Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';
import { ApiError } from '../../common/api-error';

/**
 * Reading the commit of an import job (block B25; AIMIG-010..013,
 * IMPORT-006..009): its progress, its reconciliation and its rollback, from
 * the job, its records and its provenance. Shared by the import screen's
 * job detail and the report.
 */

/** The statuses from the commit on: the mapping, the dry run and its decisions are fixed. */
export const COMMIT_STATES = new Set([
  'committing',
  'committed',
  'interrupted',
  'rolling_back',
  'rolled_back',
  'rollback_incomplete',
]);

/** The job columns these readers need. */
export interface CommitColumns {
  id: string;
  commit_run: number | null;
  committed_by: string | null;
  commit_started_at: Date | null;
  commit_finished_at: Date | null;
  stop_reason: string | null;
  reconciliation_json: unknown;
  rolled_back_by: string | null;
  rollback_reason: string | null;
  rollback_started_at: Date | null;
  rollback_finished_at: Date | null;
  status: string;
}

export async function commitParts(
  trx: Transaction<DB>,
  row: CommitColumns,
  location: JobLocation | null,
): Promise<{
  commit: ImportProgress | null;
  reconciliation: ImportReconciliation | null;
  rollback: ImportRollback | null;
}> {
  if (row.commit_run === null || !row.commit_started_at) return { commit: null, reconciliation: null, rollback: null };
  return {
    commit: await progressOf(trx, row, location),
    reconciliation: (row.reconciliation_json as ImportReconciliation | null) ?? null,
    rollback: await rollbackOf(trx, row),
  };
}

/**
 * DR-194 (D1): why the stored rows of a commit may not be carried out, or
 * null — the one check of the commit worker, the resume and `resumable`
 * (Codex review of 1e57fef0: they must never disagree). Stale: a file the dry
 * run read was remapped since, or the dry run predates the record. Other
 * location: the mappings it read give a bookings column of another location
 * a field, by the location's names now. Read in the caller's transaction.
 */
export async function commitBlocker(
  trx: Transaction<DB>,
  jobId: string,
  location: JobLocation,
): Promise<'source_erased' | 'dry_run_stale' | 'other_location_column' | null> {
  // DR-194, Codex delta on cf2ee44a, point 1: a job whose rows anonymisation erased is never carried out further.
  if (await sourceErased(trx, jobId)) return 'source_erased';
  const dependencies = await heldDependencies(trx, jobId);
  if (!dependencies) return 'dry_run_stale';
  if ((await mappedOtherLocationColumns(trx, dependencies, location)).length > 0) return 'other_location_column';
  return null;
}

/**
 * Whether an interrupted commit can be resumed: exactly what the resume
 * checks after its status. Without the location (a caller that never sees
 * an interrupted job), false.
 */
/** DR-194: whether anonymising a guest erased rows of this job (import_job.erased_at). */
export async function sourceErased(trx: Transaction<DB>, jobId: string): Promise<boolean> {
  const row = await trx.selectFrom('import_job').select('erased_at').where('id', '=', jobId).executeTakeFirst();
  return Boolean(row?.erased_at);
}

/**
 * DR-194 (k), the central rule of erasure: the job row FOR UPDATE, then 409 IMPORT_SOURCE_ERASED when anonymising
 * a guest erased it or a file of its batch. Called by every request that reads the source or writes results,
 * inside the transaction that writes.
 */
export async function assertNotErased(trx: Transaction<DB>, jobId: string): Promise<void> {
  if (await jobErased(trx, jobId)) throw sourceErasedRefused();
}

/** 409 IMPORT_SOURCE_ERASED: the job's source holds an anonymised guest; a new upload is the way on. */
export function sourceErasedRefused(): ApiError {
  return ApiError.conflict(
    'IMPORT_SOURCE_ERASED',
    'A guest of this file was anonymised: this import can no longer be run. Upload the file again.',
  );
}

export async function canResume(
  trx: Transaction<DB>,
  row: { id: string; status: string },
  location: JobLocation | null,
): Promise<boolean> {
  if (row.status !== 'interrupted' || !location) return false;
  return (await commitBlocker(trx, row.id, location)) === null;
}

export async function progressOf(
  trx: Transaction<DB>,
  row: CommitColumns,
  location: JobLocation | null,
): Promise<ImportProgress> {
  const results = await trx
    .selectFrom('import_record')
    .select(['result', (eb) => eb.fn.countAll<string>().as('n')])
    .where('import_job_id', '=', row.id)
    .where('run', '=', row.commit_run!)
    .groupBy('result')
    .execute();
  const count = (keys: (string | null)[]) =>
    results.filter((r) => keys.includes(r.result)).reduce((sum, r) => sum + Number(r.n), 0);
  const made = await provenanceCounts(trx, row.id);
  const stopped = row.status === 'interrupted' || row.status === 'committing';
  return {
    run: row.commit_run!,
    total: count([null, 'created', 'updated', 'skipped', 'duplicate', 'error']),
    done: count(['created', 'updated', 'skipped', 'duplicate', 'error']),
    guests: { created: made('guest', 'created'), updated: made('guest', 'updated'), merged: made('guest', 'merged') },
    reservations: { created: made('reservation', 'created') },
    skipped: count(['skipped', 'duplicate']),
    failed: count(['error']),
    committedBy: row.committed_by,
    startedAt: row.commit_started_at!.toISOString(),
    finishedAt: row.commit_finished_at?.toISOString() ?? null,
    stopReason: stopped ? row.stop_reason : null,
    resumable: await canResume(trx, row, location),
  };
}

/** What the import wrote, per entity and action, counted from its provenance (rolled back or not). */
export async function provenanceCounts(
  trx: Transaction<DB>,
  jobId: string,
  options: { live?: boolean } = {},
): Promise<(entity: string, action: string) => number> {
  let query = trx
    .selectFrom('provenance')
    .select(['entity_type', 'action', (eb) => eb.fn.countAll<string>().as('n')])
    .where('import_job_id', '=', jobId);
  if (options.live) query = query.where('rolled_back_at', 'is', null);
  const rows = await query.groupBy(['entity_type', 'action']).execute();
  return (entity, action) => Number(rows.find((r) => r.entity_type === entity && r.action === action)?.n ?? 0);
}

async function rollbackOf(trx: Transaction<DB>, row: CommitColumns): Promise<ImportRollback | null> {
  if (!row.rollback_started_at || row.rollback_reason === null) return null;
  const results = await trx
    .selectFrom('provenance')
    .select(['rollback_result', (eb) => eb.fn.countAll<string>().as('n')])
    .where('import_job_id', '=', row.id)
    .where('rollback_result', 'is not', null)
    .groupBy('rollback_result')
    .execute();
  const count = (key: string) => Number(results.find((r) => r.rollback_result === key)?.n ?? 0);
  return {
    reason: row.rollback_reason,
    rolledBackBy: row.rolled_back_by,
    startedAt: row.rollback_started_at.toISOString(),
    finishedAt: row.rollback_finished_at?.toISOString() ?? null,
    reverted: count('reverted'),
    skipped: count('skipped'),
    unchanged: count('unchanged'),
    failed: count('error'),
    stopReason: row.status === 'rollback_incomplete' ? row.stop_reason : null,
  };
}
