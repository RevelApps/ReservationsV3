import type { JobScope } from '@guestit/contracts';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import type { Database } from '../database/database.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { ScanOutcome } from './attachment-jobs.ts';
import { ScannerUnavailableError, type MalwareScanner } from './malware-scanner.ts';
import type { ObjectStore } from './object-store.ts';

/**
 * The malware scan of one widget image (FEAT-021 part (b); DR-146, DR-158),
 * with the attachment scan's rules (block B30): fail closed, so an image is
 * copied to the clean area and marked `clean` only on a clean verdict; malware
 * marks it `infected` (audited) and it stays in quarantine; when the scanner
 * cannot judge it the job retries, and after the last attempt it is `failed`.
 * An already scanned or unknown image is left alone (idempotent).
 */
export async function scanWidgetAsset(
  deps: { db: Database; store: ObjectStore; scanner: MalwareScanner; logger: Logger; now: () => Date },
  scope: JobScope,
  assetId: string,
  attempt: { number: number; last: boolean },
): Promise<ScanOutcome> {
  const { db, store, scanner, logger } = deps;
  const row = await withTenantContext(db, scope, (trx) =>
    trx
      .selectFrom('widget_asset')
      .select(['id', 'location_id', 'storage_key', 'scan_status'])
      .where('id', '=', assetId)
      .where('organisation_id', '=', scope.organisationId)
      .executeTakeFirst(),
  );
  if (!row || row.scan_status !== 'quarantined') return 'skipped';
  const fields = { operation: 'widget_asset.scan', assetId, attempt: attempt.number };

  const settle = (status: 'infected' | 'failed', detail: string, action: string, after: Record<string, unknown>) =>
    withTenantContext(db, scope, async (trx) => {
      await trx
        .updateTable('widget_asset')
        .set({ scan_status: status, scan_detail: detail.slice(0, 200), scanned_at: deps.now() })
        .where('id', '=', assetId)
        .where('scan_status', '=', 'quarantined')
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
          entity_type: 'widget_asset',
          entity_id: assetId,
          before_json: null,
          after_json: JSON.stringify(after),
          reason: null,
          correlation_id: currentCorrelationId() ?? null,
        })
        .execute();
    });

  let verdict;
  try {
    const bytes = await store.get('quarantine', row.storage_key);
    if (!bytes) throw new ScannerUnavailableError('the quarantined object is missing');
    verdict = await scanner.scan(bytes);
  } catch (error) {
    const reason = error instanceof ScannerUnavailableError ? error.message : 'scan error';
    if (!attempt.last) {
      logger.warn('widget image scan not possible; it stays in quarantine and is retried', {
        ...fields,
        outcome: 'retry',
      });
      throw error;
    }
    await settle('failed', reason, 'widget.image_scan_failed', { reason: reason.slice(0, 200) });
    logger.error('widget image scan failed after the last attempt; it stays in quarantine', {
      ...fields,
      outcome: 'failed',
    });
    return 'failed';
  }

  if (!verdict.clean) {
    await settle('infected', verdict.signature, 'widget.image_rejected', { signature: verdict.signature });
    logger.warn('widget image rejected by the malware scan', { ...fields, outcome: 'infected' });
    return 'infected';
  }

  await store.copy('quarantine', 'clean', row.storage_key);
  await withTenantContext(db, scope, (trx) =>
    trx
      .updateTable('widget_asset')
      .set({ scan_status: 'clean', scan_detail: null, scanned_at: deps.now() })
      .where('id', '=', assetId)
      .where('scan_status', '=', 'quarantined')
      .execute(),
  );
  await store.remove('quarantine', row.storage_key);
  logger.info('widget image scanned clean and released', { ...fields, outcome: 'clean' });
  return 'clean';
}
