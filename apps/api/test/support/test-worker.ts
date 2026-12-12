import { Writable } from 'node:stream';
import {
  createBoss,
  createDatabase,
  type Database,
  EmailDelivery,
  ensureAuditPartitions,
  JobRuntime,
  type MailMessage,
  type MailTransport,
  retentionReport,
  DEFAULT_RETENTION,
  DEFAULT_GUEST_RETENTION,
  guestRetention,
  autoCheckout,
  releaseExpiredHolds,
  giftCardSweep,
  giftCardOrderSweep,
  dispatchMarketingCampaigns,
  sendCampaignBatch,
  sweepMarketingAutomations,
  runMarketingAutomations,
  DEFAULT_SMS_PRICE_MILLIS,
  NotificationPlanner,
  checkOutDueReservations,
  purgeIdempotency,
  dispatchDueNotifications,
  JobQueue,
  NotificationSender,
  trialLifecycle,
  type TrialLifecycleConfig,
  ATTACHMENT_SCAN_RETRY,
  type MalwareScanner,
  type ObjectStore,
  purgeAttachments,
  ScannerUnavailableError,
  scanAttachment,
  scanMenuFile,
  scanWidgetAsset,
  type ExternalRestaurantProvider,
  externalSyncJob,
  externalSyncSweep,
  closeSmsUsage,
  type SmsMessage,
  type SmsTransport,
  analyzeImport,
  dryRunImport,
  type ImportAiProvider,
} from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { vi } from 'vitest';
import { TEST_ENCRYPTION_KEY } from './test-keys';

/** Captures emails instead of sending them; can refuse chosen recipients (SMTP failure). */
export class FakeMailTransport implements MailTransport {
  readonly sent: MailMessage[] = [];
  /** Block B36: the message id answered for each sent e-mail, in the order of `sent`. */
  readonly messageIds: string[] = [];
  readonly refuse = new Set<string>();

  send(message: MailMessage): Promise<{ messageId: string }> {
    if (this.refuse.has(message.to)) return Promise.reject(new Error(`550 mailbox unavailable for ${message.to}`));
    this.sent.push(message);
    const messageId = `<fake-${this.sent.length}-${Date.now().toString(36)}@mail.test>`;
    this.messageIds.push(messageId);
    return Promise.resolve({ messageId });
  }

  to(address: string): MailMessage[] {
    return this.sent.filter((message) => message.to === address);
  }
}

/**
 * Block B36: the SMS provider in tests — records each message and answers a
 * message id like the simulated provider; `down` makes it fail (an outage).
 */
export class FakeSmsTransport implements SmsTransport {
  readonly available = true;
  readonly provider = 'simulated';
  /** FEAT-026 P2: like the simulated provider, the default sender is reply-capable. */
  readonly replyCapable = true;
  readonly sent: (SmsMessage & { messageId: string })[] = [];
  down = false;
  private counter = 0;

  send(message: SmsMessage): Promise<{ messageId: string }> {
    if (this.down) return Promise.reject(new Error('503 provider unavailable'));
    this.counter += 1;
    const messageId = `sim-sms-test-${Date.now().toString(36)}-${this.counter}`;
    this.sent.push({ ...message, messageId });
    return Promise.resolve({ messageId });
  }

  to(phone: string): (SmsMessage & { messageId: string })[] {
    return this.sent.filter((message) => message.to === phone);
  }
}

export const APP_BASE_URL = 'https://staff.guestit.test';
export const PUBLIC_BASE_URL = 'https://book.guestit.test';

/** The token in an email's link fragment (`#token=…`). */
export function linkToken(message: MailMessage): string {
  const match = /#token=([A-Za-z0-9_-]{43})/.exec(message.text);
  if (!match) throw new Error('no link token in the email');
  return match[1]!;
}

/**
 * The worker's job runtime in-process (block B07): the same catalogue,
 * handlers and pg-boss settings as apps/worker, a fake mail transport, a
 * captured log and a spy error reporter. Polls every half second.
 */
export interface TestAttachmentDeps {
  store: ObjectStore;
  scanner?: MalwareScanner;
  purge?: boolean;
  /** The attempt from which a scan counts as the last one (default: the catalogue's retry limit). */
  lastAttempt?: number;
}

export async function startTestWorker(
  url: string,
  options: {
    now?: () => Date;
    trial?: TrialLifecycleConfig;
    attachments?: TestAttachmentDeps;
    /** Block B34: the switch and the provider (default off, none). */
    external?: { enabled: boolean; provider: ExternalRestaurantProvider | null };
    /** Block B36: an SMS provider (default none: every SMS is logged as unavailable). */
    sms?: SmsTransport;
    /** Block B23: the import file store and the AI provider (default: none, AI off). */
    imports?: { store: ObjectStore; ai?: ImportAiProvider | null; sharedPhoneThreshold?: number };
  } = {},
) {
  const logs: string[] = [];
  const destination = new Writable({
    write(chunk, _encoding, done) {
      logs.push(String(chunk));
      done();
    },
  });
  const logger = createLogger({ service: 'worker', level: 'trace', destination });
  const reporter = { captureException: vi.fn() };
  const transport = new FakeMailTransport();
  const db: Database = createDatabase(url, { maxConnections: 4 });
  const now = options.now ?? (() => new Date());
  const delivery = new EmailDelivery(db, transport, { appBaseUrl: APP_BASE_URL, now });
  const boss = createBoss({ connectionString: url, role: 'consumer', max: 4 });
  const notifications = new NotificationSender(db, transport, {
    publicBaseUrl: PUBLIC_BASE_URL,
    now,
    encryptionKey: TEST_ENCRYPTION_KEY,
    ...(options.sms ? { sms: options.sms } : {}),
  });
  const queue = new JobQueue(boss);
  const planner = new NotificationPlanner(queue, { sms: Boolean(options.sms) });
  const runtime = new JobRuntime(
    boss,
    {
      emailDeliver: (payload) => delivery.deliver(payload.outboxId),
      auditPartitions: () => ensureAuditPartitions(db, logger),
      retentionReport: () => retentionReport(db, DEFAULT_RETENTION, now(), logger),
      guestRetention: () => guestRetention(db, DEFAULT_GUEST_RETENTION, now(), logger),
      autoCheckout: () => autoCheckout(db, now(), logger, checkOutDueReservations),
      holdExpiry: () => releaseExpiredHolds(db, now(), logger),
      giftCardSweep: () => giftCardSweep(db, queue, now(), logger),
      giftCardOrderSweep: () => giftCardOrderSweep(db, queue, now(), logger),
      marketingDispatch: () => dispatchMarketingCampaigns(db, queue, now(), logger),
      marketingCampaignSend: (payload, context) =>
        sendCampaignBatch(db, planner, context.scope!, payload.campaignId, now(), logger, {
          publicBaseUrl: PUBLIC_BASE_URL,
          replyCapable: true,
          priceMillis: DEFAULT_SMS_PRICE_MILLIS,
        }),
      marketingAutomationSweep: () => sweepMarketingAutomations(db, queue, now(), logger),
      marketingAutomationRun: (_payload, context) =>
        runMarketingAutomations(db, context.scope!, now(), logger, { smsAvailable: Boolean(options.sms) }),
      idempotencyPurge: () => purgeIdempotency(db, { delete: false }, now(), logger),
      notificationSend: (payload, context) =>
        notifications.deliver(context.scope!, payload.notificationId, context.attempt),
      notificationDispatch: () => dispatchDueNotifications(db, queue, now(), logger),
      smsUsageClose: () => closeSmsUsage(db, now(), logger),
      trialLifecycle: () =>
        trialLifecycle(
          db,
          queue,
          options.trial ?? { delete: false, purgeRegistrations: false },
          now(),
          logger,
          options.attachments?.store ?? null,
        ),
      attachmentScan: (payload, context) => {
        const deps = options.attachments;
        if (!deps) throw new ScannerUnavailableError('no object store in this test');
        const scanner = deps.scanner ?? {
          scan: () => Promise.reject(new ScannerUnavailableError('no scanner in this test')),
        };
        const last = deps.lastAttempt ?? ATTACHMENT_SCAN_RETRY.retryLimit;
        return scanAttachment({ db, store: deps.store, scanner, logger, now }, context.scope!, payload.attachmentId, {
          number: context.attempt,
          last: context.attempt >= last,
        });
      },
      menuFileScan: (payload, context) => {
        const deps = options.attachments;
        if (!deps) throw new ScannerUnavailableError('no object store in this test');
        const scanner = deps.scanner ?? {
          scan: () => Promise.reject(new ScannerUnavailableError('no scanner in this test')),
        };
        const last = deps.lastAttempt ?? ATTACHMENT_SCAN_RETRY.retryLimit;
        return scanMenuFile({ db, store: deps.store, scanner, logger, now }, context.scope!, payload, {
          number: context.attempt,
          last: context.attempt >= last,
        });
      },
      widgetAssetScan: (payload, context) => {
        const deps = options.attachments;
        if (!deps) throw new ScannerUnavailableError('no object store in this test');
        const scanner = deps.scanner ?? {
          scan: () => Promise.reject(new ScannerUnavailableError('no scanner in this test')),
        };
        const last = deps.lastAttempt ?? ATTACHMENT_SCAN_RETRY.retryLimit;
        return scanWidgetAsset({ db, store: deps.store, scanner, logger, now }, context.scope!, payload.assetId, {
          number: context.attempt,
          last: context.attempt >= last,
        });
      },
      attachmentPurge: () =>
        purgeAttachments(
          { db, store: options.attachments?.store ?? null, logger },
          { delete: options.attachments?.purge ?? false },
          now(),
        ),
      importAnalyze: (payload, context) =>
        analyzeImport(
          { db, store: options.imports?.store ?? null, ai: options.imports?.ai ?? null, logger, now },
          context.scope!,
          payload.importJobId,
        ),
      importDryRun: (payload, context) =>
        dryRunImport(
          {
            db,
            store: options.imports?.store ?? null,
            logger,
            now,
            sharedPhoneThreshold: options.imports?.sharedPhoneThreshold ?? 3,
          },
          context.scope!,
          payload.importJobId,
        ),
      externalSyncSweep: () => externalSyncSweep(db, queue, { enabled: options.external?.enabled ?? false }, logger),
      externalSyncLink: (payload, context) =>
        externalSyncJob(
          { db, provider: options.external?.provider ?? null, logger, now },
          { enabled: options.external?.enabled ?? false },
          context.scope,
          payload.linkId,
        ),
    },
    { logger, reporter, pollingIntervalSeconds: 0.5, schedules: false },
  );
  await runtime.start();
  return {
    boss,
    runtime,
    db,
    delivery,
    notifications,
    queue,
    transport,
    logs,
    reporter,
    async stop() {
      await runtime.stop();
      await db.destroy();
    },
  };
}

/** Waits until `check` passes (jobs run asynchronously). */
export async function eventually<T>(check: () => Promise<T> | T, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      return await check();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw lastError;
}
