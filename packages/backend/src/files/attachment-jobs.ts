import type { JobScope } from '@guestit/contracts';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import { sql } from 'kysely';
import type { Database } from '../database/database.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import { ScannerUnavailableError, type MalwareScanner } from './malware-scanner.ts';
import type { ObjectStore } from './object-store.ts';

/**
 * The malware scan of one attachment (block B30; decision T12; DR-91), run by
 * the worker for the job enqueued with the upload. Fail closed:
 *   - clean: the object is copied to the clean area, then the row says
 *     `clean` (only then can it be downloaded), then the quarantine copy goes;
 *   - malware found: the row says `infected` with the signature and stays
 *     locked in quarantine (removed only by the purge job, DR-91 d); audited;
 *   - the scanner cannot judge it: the job fails and retries with back-off;
 *     after the last attempt the row says `failed`. Nothing is ever released
 *     without a clean verdict.
 * A deleted, already scanned or unknown attachment is left alone (idempotent).
 */
export type ScanOutcome = 'clean' | 'infected' | 'failed' | 'skipped';

export async function scanAttachment(
  deps: { db: Database; store: ObjectStore; scanner: MalwareScanner; logger: Logger; now: () => Date },
  scope: JobScope,
  attachmentId: string,
  attempt: { number: number; last: boolean },
): Promise<ScanOutcome> {
  const { db, store, scanner, logger } = deps;
  const row = await withTenantContext(db, scope, (trx) =>
    trx
      .selectFrom('reservation_attachment')
      .select(['id', 'storage_key', 'scan_status', 'deleted_at', 'reservation_id'])
      .where('id', '=', attachmentId)
      .where('organisation_id', '=', scope.organisationId)
      .executeTakeFirst(),
  );
  if (!row || row.scan_status !== 'quarantined' || row.deleted_at) return 'skipped';
  const fields = { operation: 'attachment.scan', attachmentId, attempt: attempt.number };

  let verdict;
  try {
    const bytes = await store.get('quarantine', row.storage_key);
    if (!bytes) throw new ScannerUnavailableError('the quarantined object is missing');
    verdict = await scanner.scan(bytes);
  } catch (error) {
    const reason = error instanceof ScannerUnavailableError ? error.message : 'scan error';
    if (!attempt.last) {
      logger.warn('attachment scan not possible; it stays in quarantine and is retried', {
        ...fields,
        outcome: 'retry',
      });
      throw error;
    }
    await withTenantContext(db, scope, async (trx) => {
      await trx
        .updateTable('reservation_attachment')
        .set({ scan_status: 'failed', scan_detail: reason.slice(0, 200), scanned_at: deps.now() })
        .where('id', '=', attachmentId)
        .where('scan_status', '=', 'quarantined')
        .execute();
      await audit(trx, scope, row, 'attachment.scan_failed', { reason: reason.slice(0, 200) }, deps.now());
    });
    logger.error('attachment scan failed after the last attempt; it stays in quarantine', {
      ...fields,
      outcome: 'failed',
    });
    return 'failed';
  }

  if (!verdict.clean) {
    await withTenantContext(db, scope, async (trx) => {
      await trx
        .updateTable('reservation_attachment')
        .set({ scan_status: 'infected', scan_detail: verdict.signature, scanned_at: deps.now() })
        .where('id', '=', attachmentId)
        .where('scan_status', '=', 'quarantined')
        .execute();
      await audit(trx, scope, row, 'attachment.rejected', { signature: verdict.signature }, deps.now());
    });
    logger.warn('attachment rejected by the malware scan', { ...fields, outcome: 'infected' });
    return 'infected';
  }

  await store.copy('quarantine', 'clean', row.storage_key);
  const released = await withTenantContext(db, scope, async (trx) => {
    const updated = await trx
      .updateTable('reservation_attachment')
      .set({ scan_status: 'clean', scan_detail: null, scanned_at: deps.now() })
      .where('id', '=', attachmentId)
      .where('scan_status', '=', 'quarantined')
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    return Number(updated.numUpdatedRows) === 1;
  });
  if (!released) {
    // Deleted while it was being scanned: it never becomes downloadable; the purge job removes both copies.
    return 'skipped';
  }
  await store.remove('quarantine', row.storage_key);
  logger.info('attachment scanned clean and released', { ...fields, outcome: 'clean' });
  return 'clean';
}

async function audit(
  trx: Parameters<Parameters<typeof withTenantContext>[2]>[0],
  scope: JobScope,
  row: { id: string; reservation_id: string },
  action: string,
  after: Record<string, unknown>,
  now: Date,
): Promise<void> {
  const location = await trx
    .selectFrom('reservation_attachment')
    .select('location_id')
    .where('id', '=', row.id)
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('audit_event')
    .values({
      organisation_id: scope.organisationId,
      location_id: location.location_id,
      actor_type: 'system',
      actor_id: null,
      occurred_at: now,
      action,
      entity_type: 'attachment',
      entity_id: row.id,
      before_json: null,
      after_json: JSON.stringify({ reservationId: row.reservation_id, ...after }),
      reason: null,
      correlation_id: currentCorrelationId() ?? null,
    })
    .execute();
}

/**
 * Stored objects of deleted and infected attachments (block B30; DR-91 d).
 * Only with ATTACHMENT_PURGE=on are they removed from storage (both areas)
 * and the rows marked purged; without it the job only reports how many are
 * due — a data-deleting job, switched on by the product owner's written
 * approval (CLAUDE.md § 5).
 */
export interface AttachmentPurgeConfig {
  delete: boolean;
}

export function attachmentPurgeFromEnv(env: Record<string, string | undefined>): AttachmentPurgeConfig {
  return { delete: env.ATTACHMENT_PURGE === 'on' };
}

export async function purgeAttachments(
  deps: { db: Database; store: ObjectStore | null; logger: Logger },
  config: AttachmentPurgeConfig,
  now: Date,
): Promise<{ due: number; purged: number }> {
  const { rows } = await sql<{ id: string; storage_key: string }>`
    SELECT id, storage_key FROM app_attachments_due_for_purge(500)`.execute(deps.db);
  if (!config.delete || !deps.store) {
    deps.logger.info('attachment objects due for removal', {
      operation: 'attachment.purge',
      outcome: 'reported',
      count: rows.length,
    });
    return { due: rows.length, purged: 0 };
  }
  let purged = 0;
  for (const row of rows) {
    await deps.store.remove('quarantine', row.storage_key);
    await deps.store.remove('clean', row.storage_key);
    const { rows: marked } = await sql<{ ok: boolean }>`
      SELECT app_mark_attachment_purged(${row.id}::uuid, ${now}::timestamptz) AS ok`.execute(deps.db);
    if (marked[0]?.ok) purged += 1;
  }
  deps.logger.info('attachment objects removed', { operation: 'attachment.purge', outcome: 'deleted', count: purged });
  return { due: rows.length, purged };
}
