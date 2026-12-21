import type { Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';

/**
 * DR-194 (k), the central rule of erasure (Codex delta on 7fce66e0; the lead,
 * 2026-12-21): whether anonymising a guest erased this import job (or a file
 * of its batch), read with the job row FOR UPDATE. Every path that reads a
 * job's source or writes its results calls it inside the transaction that
 * writes, after the work and before the write; eraseGuestTraces takes the
 * same lock before it redacts and marks. So whoever comes second sees the
 * marker and writes nothing. One job row per call; callers that lock several
 * jobs do so in id order (lockDependencies, lockBatch, eraseGuestTraces).
 */
export async function jobErased(trx: Transaction<DB>, jobId: string): Promise<boolean> {
  const row = await trx
    .selectFrom('import_job')
    .select('erased_at')
    .where('id', '=', jobId)
    .forUpdate()
    .executeTakeFirst();
  return Boolean(row?.erased_at);
}
