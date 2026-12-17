import { z } from 'zod';

/**
 * Every background job, declared once (block B07; decision T6). A job is
 * either a tenant job (its data carries an explicit scope, checked before the
 * handler runs; block B04) or a platform job (no tenant: email delivery,
 * maintenance). Payloads hold ids, never personal data or secrets: pg-boss
 * stores them in its tables.
 *
 * Retries back off exponentially; a job that keeps failing moves to its
 * dead-letter queue (`dead.<name>`), where the runtime raises an alert.
 */

export interface RetryPolicy {
  /** Attempts after the first one. */
  retryLimit: number;
  /** Seconds before the first retry; doubled each time (with jitter). */
  retryDelay: number;
  /** Upper bound of the delay, seconds. */
  retryDelayMax: number;
  /** A run that takes longer counts as failed, seconds. */
  expireInSeconds: number;
}

export interface JobDefinition<P extends z.ZodType = z.ZodType> {
  name: string;
  scope: 'tenant' | 'platform';
  payload: P;
  retry: RetryPolicy;
  /**
   * `stately`: at most one queued and one active job per singleton key, so a
   * second enqueue for the same thing is dropped (pg-boss queue policy).
   */
  policy: 'standard' | 'stately';
  /** A cron expression (UTC) for scheduled jobs. */
  schedule?: string;
  /**
   * The process that runs the job: the worker (default), or the api (block
   * B25; register DR-103 a) for a job that must write through the api's
   * domain services. Each process registers only its own jobs.
   */
  process?: 'worker' | 'api';
}

const DEFAULT_RETRY: RetryPolicy = { retryLimit: 5, retryDelay: 30, retryDelayMax: 3600, expireInSeconds: 900 };

/** About a day of attempts (30 s doubling to an hour) before a scan is given up as `failed` (block B30). */
export const ATTACHMENT_SCAN_RETRY: RetryPolicy = {
  retryLimit: 30,
  retryDelay: 30,
  retryDelayMax: 3600,
  expireInSeconds: 300,
};

/** Keeps the literal scope, so enqueueing a tenant job requires a scope (queue.ts). */
function define<P extends z.ZodType, S extends JobDefinition['scope'], R extends 'worker' | 'api' = 'worker'>(
  definition: JobDefinition<P> & { scope: S; process?: R },
): JobDefinition<P> & { scope: S; process?: R } {
  return definition;
}

export const JOBS = {
  /** Sends one email of the outbox (registers DR-40, DR-48). Enqueued with the row. */
  emailDeliver: define({
    name: 'email.deliver',
    scope: 'platform',
    payload: z.strictObject({ outboxId: z.uuid() }),
    retry: { retryLimit: 8, retryDelay: 30, retryDelayMax: 3600, expireInSeconds: 120 },
    policy: 'stately',
  }),
  /**
   * Sends one guest message (block B22b; DR-74). Enqueued in the transaction
   * of the change for a message due at once, by the dispatch sweep for a
   * later one. A failed send never touches the reservation; it retries with
   * backoff and is shown in the notification log.
   */
  notificationSend: define({
    name: 'notification.send',
    scope: 'tenant',
    payload: z.strictObject({ notificationId: z.uuid() }),
    retry: { retryLimit: 8, retryDelay: 30, retryDelayMax: 3600, expireInSeconds: 120 },
    policy: 'stately',
  }),
  /**
   * Enqueues the guest messages that have come due (reminders; DR-74 e). A
   * reminder can be months ahead, longer than a waiting pg-boss job is kept,
   * so it waits as a row and this sweep enqueues it when due.
   */
  notificationDispatch: define({
    name: 'notification.dispatch',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: { retryLimit: 2, retryDelay: 10, retryDelayMax: 30, expireInSeconds: 50 },
    policy: 'stately',
    schedule: '* * * * *',
  }),
  /**
   * FEAT-026 (DR-165): claims the campaigns whose next batch is due (a five-minute lease) and enqueues one
   * `marketing.campaign-send` each, in the same transaction.
   */
  marketingDispatch: define({
    name: 'marketing.dispatch',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: { retryLimit: 2, retryDelay: 10, retryDelayMax: 30, expireInSeconds: 50 },
    policy: 'stately',
    schedule: '* * * * *',
  }),
  /**
   * FEAT-026 (DR-165, O4, O5): one batch of a campaign — the snapshot on the first run, then at most the
   * organisation's rate per minute queued through the one notification path; waits out the quiet hours.
   * Singleton per campaign; idempotent.
   */
  marketingCampaignSend: define({
    name: 'marketing.campaign-send',
    scope: 'tenant',
    payload: z.strictObject({ campaignId: z.uuid() }),
    retry: { retryLimit: 3, retryDelay: 30, retryDelayMax: 300, expireInSeconds: 240 },
    policy: 'stately',
  }),
  /**
   * FEAT-026 P3 (DR-177): hourly, lists the locations with a marketing automation switched on and enqueues one
   * `marketing.automation-run` each, in the same transaction.
   */
  marketingAutomationSweep: define({
    name: 'marketing.automation-sweep',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: { retryLimit: 2, retryDelay: 30, retryDelayMax: 120, expireInSeconds: 240 },
    policy: 'stately',
    schedule: '7 * * * *',
  }),
  /**
   * FEAT-026 P3 (DR-177): evaluates a location's automations once per local date inside their send window and
   * creates the day's runs (sent by `marketing.campaign-send`), one recipient per guest per automation per
   * occurrence. Singleton per location; idempotent.
   */
  marketingAutomationRun: define({
    name: 'marketing.automation-run',
    scope: 'tenant',
    payload: z.strictObject({}),
    retry: { retryLimit: 3, retryDelay: 60, retryDelayMax: 600, expireInSeconds: 300 },
    policy: 'stately',
  }),
  /**
   * Block B36 (SYS-005; DR-100 c): closes the SMS usage of the previous month
   * from the 5th on; daily, so a missed run closes it the next day.
   */
  smsUsageClose: define({
    name: 'sms.usage-close',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: { retryLimit: 3, retryDelay: 60, retryDelayMax: 600, expireInSeconds: 300 },
    policy: 'stately',
    schedule: '20 2 * * *',
  }),
  /**
   * FEAT-025 P1 slice 3 (DR-170): per location, settles the packages booked through the widget (redeemed
   * when the guest arrived, released when the booking was cancelled), expires cards past their last day in
   * the location's business calendar and queues the reminder 30 days ahead. Idempotent.
   */
  giftCardSweep: define({
    name: 'gift_card.sweep',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: { retryLimit: 2, retryDelay: 30, retryDelayMax: 120, expireInSeconds: 240 },
    policy: 'stately',
    schedule: '*/10 * * * *',
  }),
  /**
   * FEAT-025 P2 (ADR 0020, Proposed): finds the online shop's unfinished orders (open, or paid without a
   * card) older than two minutes and queues one `gift_card_order.settle` per order, so a missed exchange call
   * is caught and an unpaid order expires. Never touches an issued order. Idempotent.
   */
  giftCardOrderSweep: define({
    name: 'gift_card_order.sweep',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: { retryLimit: 2, retryDelay: 30, retryDelayMax: 120, expireInSeconds: 240 },
    policy: 'stately',
    schedule: '*/5 * * * *',
  }),
  /**
   * FEAT-025 P2: settles one shop order — asks the payment provider for its status and issues the card at most
   * once, or marks the order cancelled, expired or failed. Runs in the api, which holds the provider and the
   * one issue path. Singleton per order.
   */
  giftCardOrderSettle: define({
    name: 'gift_card_order.settle',
    scope: 'tenant',
    payload: z.strictObject({ orderId: z.uuid() }),
    retry: { retryLimit: 3, retryDelay: 60, retryDelayMax: 600, expireInSeconds: 120 },
    policy: 'stately',
    process: 'api',
  }),
  /** Keeps audit partitions three months ahead. */
  auditPartitions: define({
    name: 'audit.partitions',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: DEFAULT_RETRY,
    policy: 'standard',
    schedule: '15 2 * * *',
  }),
  /** Reports what the retention rules would remove; deletes nothing (DR-09, DR-48). */
  retentionReport: define({
    name: 'retention.report',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: DEFAULT_RETRY,
    policy: 'standard',
    schedule: '30 2 * * *',
  }),
  /**
   * Guest retention (block B08; decision B9): reports the guests due per
   * organisation; anonymises only with RETENTION_GUEST_ANONYMISE=on (DR-09, DR-52).
   */
  guestRetention: define({
    name: 'guest.retention',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: DEFAULT_RETRY,
    policy: 'standard',
    schedule: '45 2 * * *',
  }),
  /**
   * Auto-checkout (block B09; register DR-54): seated reservations past their
   * planned end plus the location's margin. Acts on reservations from block B13.
   */
  autoCheckout: define({
    name: 'services.auto-checkout',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: { retryLimit: 2, retryDelay: 30, retryDelayMax: 120, expireInSeconds: 240 },
    policy: 'stately',
    schedule: '*/5 * * * *',
  }),
  /**
   * Hold expiry (block B12; T11; register DR-04): records the release of holds
   * past their expiry. Expired holds stop counting at once, without this job.
   */
  holdExpiry: define({
    name: 'capacity.hold-expiry',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: { retryLimit: 2, retryDelay: 10, retryDelayMax: 30, expireInSeconds: 50 },
    policy: 'stately',
    schedule: '* * * * *',
  }),
  /**
   * Stored idempotent answers past their 24 hours (block B15): counts them, and
   * deletes them only with IDEMPOTENCY_PURGE=on (a data-deleting job: the
   * product owner's approval switches it on, CLAUDE.md §5).
   */
  idempotencyPurge: define({
    name: 'idempotency.purge',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: DEFAULT_RETRY,
    policy: 'stately',
    schedule: '20 * * * *',
  }),
  /**
   * The malware scan of one attachment (block B30; decision T12; DR-91),
   * enqueued in the upload's transaction. Retries with back-off while the
   * scanner is unavailable (the file stays in quarantine); after the last
   * attempt the attachment is marked `failed`, never released.
   */
  attachmentScan: define({
    name: 'attachment.scan',
    scope: 'tenant',
    payload: z.strictObject({ attachmentId: z.uuid() }),
    retry: ATTACHMENT_SCAN_RETRY,
    policy: 'stately',
  }),
  /**
   * The malware scan of one widget image (FEAT-021 part (b); DR-146, DR-158),
   * enqueued in the upload's transaction; the same rules as an attachment: an
   * image is shown only after a clean verdict.
   */
  widgetAssetScan: define({
    name: 'widget_asset.scan',
    scope: 'tenant',
    payload: z.strictObject({ assetId: z.uuid() }),
    retry: ATTACHMENT_SCAN_RETRY,
    policy: 'stately',
  }),
  /**
   * FEAT-024 P9 (DR-161 ab): the malware scan of a menu card's PDF, enqueued
   * in the upload's transaction; the attachment rules — guests see a file
   * only after a clean verdict. The storage key names the file scanned, so a
   * file replaced meanwhile is never marked by an older scan.
   */
  menuFileScan: define({
    name: 'menu.scan',
    scope: 'tenant',
    payload: z.strictObject({ menuId: z.uuid(), storageKey: z.string().min(1).max(300) }),
    retry: ATTACHMENT_SCAN_RETRY,
    policy: 'stately',
  }),
  /**
   * Stored objects of deleted and infected attachments (block B30; DR-91 d):
   * reports them, and removes them only with ATTACHMENT_PURGE=on (a
   * data-deleting job: the product owner's written approval switches it on).
   */
  attachmentPurge: define({
    name: 'attachment.purge',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: DEFAULT_RETRY,
    policy: 'stately',
    schedule: '35 * * * *',
  }),
  /**
   * The trial lifecycle (block B28b; decisions B5, B9; DR-81 b, DR-83): moves
   * trials to grace, read-only and deletion-due, sends the administrators'
   * notices, and reports what is due for deletion. It deletes only with
   * TRIAL_DELETION=on (stale sign-ups only with REGISTRATION_PURGE=on): a
   * data-deleting job, switched on by the product owner's written approval
   * after the legal review (DR-09; CLAUDE.md § 5).
   */
  trialLifecycle: define({
    name: 'trial.lifecycle',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: DEFAULT_RETRY,
    policy: 'stately',
    schedule: '7 * * * *',
  }),
  /**
   * External restaurant data (block B34; ADR 0015; DR-02, DR-98 d): the
   * hourly sweep enqueues one sync per verified link — only with
   * EXTERNAL_DATA=on, the production switch `reservations.external_data`;
   * off, it only logs.
   */
  externalSyncSweep: define({
    name: 'external.sync-sweep',
    scope: 'platform',
    payload: z.strictObject({}),
    retry: DEFAULT_RETRY,
    policy: 'stately',
    schedule: '25 * * * *',
  }),
  /**
   * Synchronises one verified link: reference data, products, revenue
   * (block B34). A transport error fails the run, which keeps its checkpoint
   * and resumes on the next attempt (back-off); repeated failure ends in the
   * dead-letter queue, which raises an alert. One per link at a time.
   */
  externalSyncLink: define({
    name: 'external.sync-link',
    scope: 'tenant',
    payload: z.strictObject({ linkId: z.uuid() }),
    retry: { retryLimit: 6, retryDelay: 60, retryDelayMax: 3600, expireInSeconds: 900 },
    policy: 'stately',
  }),
  /**
   * The analysis of one uploaded import file (block B23; AIMIG-001..003):
   * schema discovery, the masked AI proposal when a provider is configured,
   * deterministic validation. A file that cannot be read fails the import
   * job without a retry; storage and database errors are retried. One per
   * import job at a time.
   */
  importAnalyze: define({
    name: 'import.analyze',
    scope: 'tenant',
    payload: z.strictObject({ importJobId: z.uuid() }),
    retry: { retryLimit: 3, retryDelay: 30, retryDelayMax: 600, expireInSeconds: 300 },
    policy: 'stately',
  }),
  /**
   * Block B24 (AIMIG-005..009; DR-102): the dry run of one import job —
   * validation, identity resolution and the plan of every row; writes only
   * import records and resolution candidates. Stately: one dry run per job at
   * a time; the api enqueues it in the same transaction that sets
   * `validating`.
   */
  importDryRun: define({
    name: 'import.dry-run',
    scope: 'tenant',
    payload: z.strictObject({ importJobId: z.uuid() }),
    retry: { retryLimit: 3, retryDelay: 30, retryDelayMax: 600, expireInSeconds: 600 },
    policy: 'stately',
  }),
  /**
   * Block B25 (AIMIG-010..013; DR-103 a): the commit of one import job — the
   * plans of its dry run written in batches through the domain services, each
   * batch its own transaction, so an interrupted commit resumes. Runs in the api.
   */
  importCommit: define({
    name: 'import.commit',
    scope: 'tenant',
    payload: z.strictObject({ importJobId: z.uuid() }),
    retry: { retryLimit: 3, retryDelay: 30, retryDelayMax: 600, expireInSeconds: 3600 },
    policy: 'stately',
    process: 'api',
  }),
  /** Block B25 (ADR 0006): the version-safe rollback of one committed import job. Runs in the api. */
  importRollback: define({
    name: 'import.rollback',
    scope: 'tenant',
    payload: z.strictObject({ importJobId: z.uuid() }),
    retry: { retryLimit: 3, retryDelay: 30, retryDelayMax: 600, expireInSeconds: 3600 },
    policy: 'stately',
    process: 'api',
  }),
} as const;

export type JobKey = keyof typeof JOBS;
/** Jobs the api runs (block B25); every other job runs in the worker. */
export type ApiJobKey = { [K in JobKey]: (typeof JOBS)[K] extends { process?: 'api' } ? K : never }[JobKey];
export type WorkerJobKey = Exclude<JobKey, ApiJobKey>;
export const jobProcess = (definition: JobDefinition): 'worker' | 'api' => definition.process ?? 'worker';
export type JobPayload<K extends JobKey> = z.infer<(typeof JOBS)[K]['payload']>;

export const deadLetterQueue = (name: string) => `dead.${name}`;
