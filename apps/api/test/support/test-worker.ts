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
  checkOutDueReservations,
  purgeIdempotency,
  dispatchDueNotifications,
  JobQueue,
  NotificationSender,
  trialLifecycle,
  type TrialLifecycleConfig,
} from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { vi } from 'vitest';

/** Captures emails instead of sending them; can refuse chosen recipients (SMTP failure). */
export class FakeMailTransport implements MailTransport {
  readonly sent: MailMessage[] = [];
  readonly refuse = new Set<string>();

  send(message: MailMessage): Promise<void> {
    if (this.refuse.has(message.to)) return Promise.reject(new Error(`550 mailbox unavailable for ${message.to}`));
    this.sent.push(message);
    return Promise.resolve();
  }

  to(address: string): MailMessage[] {
    return this.sent.filter((message) => message.to === address);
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
export async function startTestWorker(url: string, options: { now?: () => Date; trial?: TrialLifecycleConfig } = {}) {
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
  const notifications = new NotificationSender(db, transport, { publicBaseUrl: PUBLIC_BASE_URL, now });
  const queue = new JobQueue(boss);
  const runtime = new JobRuntime(
    boss,
    {
      emailDeliver: (payload) => delivery.deliver(payload.outboxId),
      auditPartitions: () => ensureAuditPartitions(db, logger),
      retentionReport: () => retentionReport(db, DEFAULT_RETENTION, now(), logger),
      guestRetention: () => guestRetention(db, DEFAULT_GUEST_RETENTION, now(), logger),
      autoCheckout: () => autoCheckout(db, now(), logger, checkOutDueReservations),
      holdExpiry: () => releaseExpiredHolds(db, now(), logger),
      idempotencyPurge: () => purgeIdempotency(db, { delete: false }, now(), logger),
      notificationSend: (payload, context) =>
        notifications.deliver(context.scope!, payload.notificationId, context.attempt),
      notificationDispatch: () => dispatchDueNotifications(db, queue, now(), logger),
      trialLifecycle: () =>
        trialLifecycle(db, queue, options.trial ?? { delete: false, purgeRegistrations: false }, now(), logger),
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
