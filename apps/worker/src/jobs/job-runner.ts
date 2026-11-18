import { Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import {
  autoCheckout,
  createBoss,
  createDatabase,
  type Database,
  EmailDelivery,
  ensureAuditPartitions,
  releaseExpiredHolds,
  checkOutDueReservations,
  guestRetention,
  guestRetentionFromEnv,
  idempotencyPurgeFromEnv,
  purgeIdempotency,
  trialLifecycle,
  trialLifecycleFromEnv,
  type JobHandlers,
  JobRuntime,
  retentionFromEnv,
  retentionReport,
  smtpTransport,
  dispatchDueNotifications,
  JobQueue,
  NotificationSender,
  ATTACHMENT_SCAN_RETRY,
  attachmentPurgeFromEnv,
  clamdScanner,
  type MalwareScanner,
  objectStoreConfigFromEnv,
  purgeAttachments,
  s3ObjectStore,
  ScannerUnavailableError,
  scanAttachment,
  scannerUrlFromEnv,
} from '@guestit/backend';
import { createErrorReporter, createLogger, type Logger } from '@guestit/observability/node';

/**
 * Runs the background jobs of the catalogue (block B07; decision T6) when the
 * worker has a database (DATABASE_URL, the application login). Without it the
 * worker starts idle, as in the smoke test and the image check.
 *
 * Configuration (docs/operations/DEPLOYMENT-AND-OPERATIONS.md):
 * APP_BASE_URL (links in staff emails), PUBLIC_BOOKING_BASE_URL (the guest's
 * manage link in guest messages, block B22b), EMAIL_PROVIDER=smtp with
 * SMTP_URL and EMAIL_FROM_ADDRESS (locally the mail catcher; the production
 * provider follows DR-06 — until then email jobs fail, retry, show in the
 * notification log and raise an alert),
 * RETENTION_AUDIT_MONTHS, RETENTION_PLATFORM_AUDIT_MONTHS, and for guests
 * (block B08) RETENTION_GUEST_MONTHS, RETENTION_GUEST_START and
 * RETENTION_GUEST_ANONYMISE (off unless `on`; DR-09, DR-52), and
 * IDEMPOTENCY_PURGE (block B15; off unless `on`: only reports), and for the
 * trial lifecycle (block B28b) TRIAL_DELETION and REGISTRATION_PURGE (off
 * unless `on`: only report; DR-81 b, DR-09), and for attachments (block B30)
 * OBJECT_STORAGE_* and MALWARE_SCANNER_URL — without them a scan job fails and
 * retries, the file staying in quarantine (fail closed) — and ATTACHMENT_PURGE
 * (off unless `on`: only reports; DR-91 d).
 */
@Injectable()
export class JobRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private runtime: JobRuntime | undefined;
  private db: Database | undefined;
  private readonly logger: Logger = createLogger({ service: 'worker', level: process.env.LOG_LEVEL });

  async onApplicationBootstrap(): Promise<void> {
    const env = process.env;
    if (!env.DATABASE_URL) {
      this.logger.warn('no DATABASE_URL: job runtime not started', { operation: 'job.runtime', outcome: 'idle' });
      return;
    }
    if (!env.APP_BASE_URL) throw new Error('APP_BASE_URL is required for the links in emails');
    const retention = retentionFromEnv(env);
    const guestRetentionConfig = guestRetentionFromEnv(env);
    const idempotencyPurgeConfig = idempotencyPurgeFromEnv(env);
    const trialConfig = trialLifecycleFromEnv(env);
    const storeConfig = objectStoreConfigFromEnv(env);
    const store = storeConfig ? s3ObjectStore(storeConfig) : null;
    const scannerUrl = scannerUrlFromEnv(env);
    const scanner: MalwareScanner = scannerUrl
      ? clamdScanner(scannerUrl)
      : {
          scan: () => Promise.reject(new ScannerUnavailableError('MALWARE_SCANNER_URL is not configured')),
        };
    const attachmentPurgeConfig = attachmentPurgeFromEnv(env);
    const transport =
      env.EMAIL_PROVIDER === 'smtp' && env.SMTP_URL
        ? smtpTransport(env.SMTP_URL, env.EMAIL_FROM_ADDRESS || 'no-reply@localhost')
        : null;
    const db = createDatabase(env.DATABASE_URL, { maxConnections: 5 });
    this.db = db;
    const delivery = new EmailDelivery(db, transport, { appBaseUrl: env.APP_BASE_URL, now: () => new Date() });
    const notifications = new NotificationSender(db, transport, {
      publicBaseUrl: env.PUBLIC_BOOKING_BASE_URL ?? '',
      now: () => new Date(),
    });
    const boss = createBoss({ connectionString: env.DATABASE_URL, role: 'consumer' });
    const queue = new JobQueue(boss);
    const handlers: JobHandlers = {
      emailDeliver: (payload) => delivery.deliver(payload.outboxId),
      auditPartitions: () => ensureAuditPartitions(db, this.logger),
      retentionReport: () => retentionReport(db, retention, new Date(), this.logger),
      guestRetention: () => guestRetention(db, guestRetentionConfig, new Date(), this.logger),
      autoCheckout: () => autoCheckout(db, new Date(), this.logger, checkOutDueReservations),
      holdExpiry: () => releaseExpiredHolds(db, new Date(), this.logger),
      idempotencyPurge: () => purgeIdempotency(db, idempotencyPurgeConfig, new Date(), this.logger),
      notificationSend: (payload, context) =>
        notifications.deliver(context.scope!, payload.notificationId, context.attempt),
      notificationDispatch: () => dispatchDueNotifications(db, queue, new Date(), this.logger),
      trialLifecycle: () => trialLifecycle(db, queue, trialConfig, new Date(), this.logger, store),
      attachmentScan: (payload, context) => {
        if (!store) throw new ScannerUnavailableError('OBJECT_STORAGE_* is not configured');
        return scanAttachment(
          { db, store, scanner, logger: this.logger, now: () => new Date() },
          context.scope!,
          payload.attachmentId,
          { number: context.attempt, last: context.attempt >= ATTACHMENT_SCAN_RETRY.retryLimit },
        );
      },
      attachmentPurge: () => purgeAttachments({ db, store, logger: this.logger }, attachmentPurgeConfig, new Date()),
    };
    this.runtime = new JobRuntime(boss, handlers, {
      logger: this.logger,
      reporter: createErrorReporter({ dsn: env.ERROR_MONITORING_DSN, logger: this.logger }),
    });
    await this.runtime.start();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.runtime?.stop();
    await this.db?.destroy();
  }

  get started(): boolean {
    return this.runtime !== undefined;
  }
}
