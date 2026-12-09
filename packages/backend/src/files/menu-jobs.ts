import type { JobScope } from '@guestit/contracts';
import type { Transaction } from 'kysely';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { ScanOutcome } from './attachment-jobs.ts';
import { ScannerUnavailableError, type MalwareScanner } from './malware-scanner.ts';
import type { ObjectStore } from './object-store.ts';

/**
 * The malware scan of a menu card's PDF (FEAT-024 P9; register DR-161 ab),
 * with the attachment scan's rules (block B30): fail closed — the file is
 * copied to the clean area and marked `clean` only on a clean verdict;
 * malware marks it `infected` (audited) and it stays in quarantine; when the
 * scanner cannot judge it the job retries, and after the last attempt it is
 * `failed`. A card whose file was replaced since (another storage key), or
 * that is already scanned or unknown, is left alone (idempotent).
 */
export async function scanMenuFile(
  deps: { db: Database; store: ObjectStore; scanner: MalwareScanner; logger: Logger; now: () => Date },
  scope: JobScope,
  job: { menuId: string; storageKey: string },
  attempt: { number: number; last: boolean },
): Promise<ScanOutcome> {
  const { db, store, scanner, logger } = deps;
  const { menuId, storageKey } = job;
  const row = await withTenantContext(db, scope, (trx) =>
    trx
      .selectFrom('location_menu')
      .select(['id', 'location_id', 'storage_key', 'scan_status'])
      .where('id', '=', menuId)
      .where('organisation_id', '=', scope.organisationId)
      .executeTakeFirst(),
  );
  if (!row || row.storage_key !== storageKey || row.scan_status !== 'quarantined') return 'skipped';
  const fields = { operation: 'menu.scan', menuId, attempt: attempt.number };

  const current = (trx: Transaction<DB>) =>
    trx
      .updateTable('location_menu')
      .where('id', '=', menuId)
      .where('storage_key', '=', storageKey)
      .where('scan_status', '=', 'quarantined');

  const settle = (status: 'infected' | 'failed', detail: string, action: string, after: Record<string, unknown>) =>
    withTenantContext(db, scope, async (trx) => {
      await current(trx)
        .set({ scan_status: status, scan_detail: detail.slice(0, 200), scanned_at: deps.now() })
        .execute();
      await trx
        .insertInto('audit_event')
        .values({
          organisation_id: scope.organisationId,
          location_id: row.location_id,
          actor_type: 'system',
          actor_id: null,
          occurred_at: deps.now(),
          action,
          entity_type: 'location_menu',
          entity_id: menuId,
          before_json: null,
          after_json: JSON.stringify(after),
          reason: null,
          correlation_id: currentCorrelationId() ?? null,
        })
        .execute();
    });

  let verdict;
  try {
    const bytes = await store.get('quarantine', storageKey);
    if (!bytes) throw new ScannerUnavailableError('the quarantined object is missing');
    verdict = await scanner.scan(bytes);
  } catch (error) {
    const reason = error instanceof ScannerUnavailableError ? error.message : 'scan error';
    if (!attempt.last) {
      logger.warn('menu file scan not possible; it stays in quarantine and is retried', {
        ...fields,
        outcome: 'retry',
      });
      throw error;
    }
    await settle('failed', reason, 'menu.file_scan_failed', { reason: reason.slice(0, 200) });
    logger.error('menu file scan failed after the last attempt; it stays in quarantine', {
      ...fields,
      outcome: 'failed',
    });
    return 'failed';
  }

  if (!verdict.clean) {
    await settle('infected', verdict.signature, 'menu.file_rejected', { signature: verdict.signature });
    logger.warn('menu file rejected by the malware scan', { ...fields, outcome: 'infected' });
    return 'infected';
  }

  await store.copy('quarantine', 'clean', storageKey);
  await withTenantContext(db, scope, (trx) =>
    current(trx).set({ scan_status: 'clean', scan_detail: null, scanned_at: deps.now() }).execute(),
  );
  await store.remove('quarantine', storageKey);
  logger.info('menu file scanned clean and released', { ...fields, outcome: 'clean' });
  return 'clean';
}
