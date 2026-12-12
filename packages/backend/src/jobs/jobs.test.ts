import type { Logger } from '@guestit/observability/node';
import { runWithCorrelationId } from '@guestit/observability/node';
import type { Transaction } from 'kysely';
import type { PgBoss } from 'pg-boss';
import { describe, expect, it, vi } from 'vitest';
import type { DB } from '../database/db.generated.ts';
import { deadLetterQueue, JOBS } from './catalogue.ts';
import { JobQueue } from './queue.ts';
import { type JobHandlers, JobRuntime } from './runtime.ts';

// Block B07: the job envelope, the catalogue rules and the runtime wrapper,
// with a stand-in for pg-boss (the database behaviour is covered by the api
// integration suite).

const trx = { executeQuery: vi.fn() } as unknown as Transaction<DB>;
const OUTBOX = '0192f0a0-0000-7000-8000-0000000000e1';

function fakeBoss() {
  const sent: { name: string; data: unknown; options: Record<string, unknown> }[] = [];
  const workers = new Map<string, (jobs: unknown[]) => Promise<unknown>>();
  const boss = {
    on: vi.fn(),
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    createQueue: vi.fn(async () => undefined),
    updateQueue: vi.fn(async () => undefined),
    schedule: vi.fn(async () => undefined),
    send: vi.fn(async (name: string, data: unknown, options: Record<string, unknown>) => {
      sent.push({ name, data, options });
      return 'job-1';
    }),
    work: vi.fn(async (name: string, _options: unknown, handler: (jobs: unknown[]) => Promise<unknown>) => {
      workers.set(name, handler);
      return name;
    }),
  };
  return { boss: boss as unknown as PgBoss, raw: boss, sent, workers };
}

function captureLogger() {
  const lines: { level: string; message: string; fields: Record<string, unknown> }[] = [];
  const log =
    (level: string) =>
    (message: string, fields: Record<string, unknown> = {}) =>
      lines.push({ level, message, fields });
  const logger = {
    level: 'trace',
    fatal: log('fatal'),
    error: log('error'),
    warn: log('warn'),
    info: log('info'),
    debug: log('debug'),
    trace: log('trace'),
  } as unknown as Logger;
  return { logger, lines };
}

describe('the catalogue', () => {
  it('names every job once, with a bounded backoff and payloads of ids only', () => {
    const names = Object.values(JOBS).map((job) => job.name);
    expect(new Set(names).size).toBe(names.length);
    for (const job of Object.values(JOBS)) {
      expect(job.retry.retryLimit).toBeGreaterThan(0);
      expect(job.retry.retryDelayMax).toBeGreaterThanOrEqual(job.retry.retryDelay);
      expect(deadLetterQueue(job.name)).toBe(`dead.${job.name}`);
    }
    expect(JOBS.emailDeliver.payload.safeParse({ outboxId: OUTBOX, email: 'x@y.z' }).success).toBe(false);
  });
});

describe('JobQueue (transactional enqueue)', () => {
  it('writes through the caller’s transaction, validates the payload and carries the correlation id', async () => {
    const { boss, sent } = fakeBoss();
    const queue = new JobQueue(boss);
    await runWithCorrelationId('corr-1', () =>
      queue.enqueue(trx, 'emailDeliver', { payload: { outboxId: OUTBOX }, singletonKey: OUTBOX }),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]!.name).toBe('email.deliver');
    expect(sent[0]!.data).toEqual({ payload: { outboxId: OUTBOX }, correlationId: 'corr-1' });
    expect(sent[0]!.options.singletonKey).toBe(OUTBOX);
    expect(typeof (sent[0]!.options.db as { executeSql?: unknown }).executeSql).toBe('function');
  });

  it('refuses an invalid payload before anything is written', async () => {
    const { boss, sent } = fakeBoss();
    await expect(
      new JobQueue(boss).enqueue(trx, 'emailDeliver', { payload: { outboxId: 'not-a-uuid' } }),
    ).rejects.toThrow();
    expect(sent).toEqual([]);
  });
});

describe('JobRuntime', () => {
  async function started(handlers: Partial<JobHandlers> = {}) {
    const fake = fakeBoss();
    const { logger, lines } = captureLogger();
    const reporter = { captureException: vi.fn() };
    const all: JobHandlers = {
      emailDeliver: vi.fn(async () => 'sent'),
      auditPartitions: vi.fn(async () => 0),
      retentionReport: vi.fn(async () => []),
      guestRetention: vi.fn(async () => []),
      autoCheckout: vi.fn(async () => []),
      holdExpiry: vi.fn(async () => ({ released: 0 })),
      ...handlers,
    } as JobHandlers;
    const runtime = new JobRuntime(fake.boss, all, { logger, reporter, schedules: true });
    await runtime.start();
    return { ...fake, lines, reporter, runtime, handlers: all };
  }

  it('creates every queue with its dead-letter queue and schedules the maintenance jobs (UTC)', async () => {
    const { raw } = await started();
    expect(raw.createQueue).toHaveBeenCalledWith(
      'email.deliver',
      expect.objectContaining({ deadLetter: 'dead.email.deliver', retryBackoff: true, policy: 'stately' }),
    );
    expect(raw.schedule).toHaveBeenCalledWith('audit.partitions', '15 2 * * *', { payload: {} }, { tz: 'UTC' });
    expect(raw.schedule).toHaveBeenCalledWith('retention.report', '30 2 * * *', { payload: {} }, { tz: 'UTC' });
    expect(raw.schedule).toHaveBeenCalledWith('guest.retention', '45 2 * * *', { payload: {} }, { tz: 'UTC' });
    // Block B36 (DR-100 c): the SMS usage months are closed daily; a missed run closes them the next day.
    expect(raw.schedule).toHaveBeenCalledWith('sms.usage-close', '20 2 * * *', { payload: {} }, { tz: 'UTC' });
    // FEAT-025 P2: the shop's unfinished orders are re-checked every five minutes.
    expect(raw.schedule).toHaveBeenCalledWith('gift_card_order.sweep', '*/5 * * * *', { payload: {} }, { tz: 'UTC' });
    // FEAT-026: due campaigns are picked up every minute; each campaign's batches run as their own job.
    expect(raw.schedule).toHaveBeenCalledWith('marketing.dispatch', '* * * * *', { payload: {} }, { tz: 'UTC' });
    expect(raw.createQueue).toHaveBeenCalledWith(
      'marketing.campaign-send',
      expect.objectContaining({ deadLetter: 'dead.marketing.campaign-send', policy: 'stately' }),
    );
    // FEAT-026 P3 (DR-177): automations are evaluated hourly, each location as its own singleton job.
    expect(raw.schedule).toHaveBeenCalledWith(
      'marketing.automation-sweep',
      '7 * * * *',
      { payload: {} },
      { tz: 'UTC' },
    );
    expect(raw.createQueue).toHaveBeenCalledWith(
      'marketing.automation-run',
      expect.objectContaining({ deadLetter: 'dead.marketing.automation-run', policy: 'stately' }),
    );
    expect(raw.createQueue).toHaveBeenCalledWith(
      'sms.usage-close',
      expect.objectContaining({ deadLetter: 'dead.sms.usage-close' }),
    );
  });

  it('block B25: the worker never registers the api jobs; an api runtime registers only them (DR-103 a)', async () => {
    const { raw } = await started();
    const worked = raw.work.mock.calls.map((call) => call[0]);
    expect(worked).toContain('email.deliver');
    expect(worked).not.toContain('import.commit');
    expect(worked).not.toContain('import.rollback');
    // FEAT-025 P2: the shop order's settle job needs the payment provider, which only the api holds.
    expect(worked).not.toContain('gift_card_order.settle');
    expect(worked).toContain('gift_card_order.sweep');
    // FEAT-026: campaigns are sent by the worker, through the one notification path.
    expect(worked).toContain('marketing.dispatch');
    expect(worked).toContain('marketing.campaign-send');
    expect(worked).toContain('marketing.automation-sweep');
    expect(worked).toContain('marketing.automation-run');

    const fake = fakeBoss();
    const { logger } = captureLogger();
    const api = new JobRuntime(
      fake.boss,
      {
        importCommit: vi.fn(async () => 'committed'),
        importRollback: vi.fn(async () => 'rolled_back'),
        giftCardOrderSettle: vi.fn(async () => 'issued'),
      },
      { logger, reporter: { captureException: vi.fn() }, process: 'api' },
    );
    await api.start();
    const apiWorked = fake.raw.work.mock.calls.map((call) => call[0]);
    // Each with its dead-letter watcher (the alert).
    expect(apiWorked.sort()).toEqual([
      'dead.gift_card_order.settle',
      'dead.import.commit',
      'dead.import.rollback',
      'gift_card_order.settle',
      'import.commit',
      'import.rollback',
    ]);
    expect(fake.raw.schedule).not.toHaveBeenCalled();
    // Both still create every queue, so either process can enqueue first.
    expect(fake.raw.createQueue).toHaveBeenCalledWith('import.commit', expect.objectContaining({ policy: 'stately' }));
    expect(fake.raw.createQueue).toHaveBeenCalledWith('email.deliver', expect.anything());
  });

  it('runs a job under its correlation id and logs one line without the payload', async () => {
    const { workers, lines, handlers, runtime } = await started();
    await workers.get('email.deliver')!([
      { id: 'j1', retryCount: 0, data: { payload: { outboxId: OUTBOX }, correlationId: 'corr-9' } },
    ]);
    expect(handlers.emailDeliver).toHaveBeenCalledWith({ outboxId: OUTBOX }, { jobId: 'j1', attempt: 0 });
    const line = lines.find((l) => l.message === 'job completed')!;
    expect(line.fields).toMatchObject({ operation: 'job.email.deliver', outcome: 'completed', jobId: 'j1' });
    expect(JSON.stringify(lines)).not.toContain(OUTBOX);
    expect(runtime.metrics()['email.deliver']).toEqual({ completed: 1, failed: 0, deadLettered: 0 });
  });

  it('a failing job is logged with a scrubbed message and rethrown so pg-boss retries it', async () => {
    const { workers, lines } = await started({
      emailDeliver: vi.fn(async () => {
        throw new Error('550 mailbox unavailable for jan@example.test');
      }),
    });
    await expect(
      workers.get('email.deliver')!([{ id: 'j2', retryCount: 3, data: { payload: { outboxId: OUTBOX } } }]),
    ).rejects.toThrow();
    const line = lines.find((l) => l.message === 'job failed')!;
    expect(line.fields).toMatchObject({ outcome: 'failed', attempt: 3 });
    expect(JSON.stringify(lines)).not.toContain('jan@example.test');
  });

  it('a malformed payload never reaches the handler', async () => {
    const { workers, handlers } = await started();
    await expect(workers.get('email.deliver')!([{ id: 'j3', retryCount: 0, data: { payload: {} } }])).rejects.toThrow();
    expect(handlers.emailDeliver).not.toHaveBeenCalled();
  });

  it('a dead-lettered job raises an alert', async () => {
    const { workers, reporter, lines, runtime } = await started();
    await workers.get('dead.email.deliver')!([{ id: 'j4', retryCount: 0, data: { payload: { outboxId: OUTBOX } } }]);
    expect(reporter.captureException).toHaveBeenCalledWith(expect.objectContaining({ name: 'JobDeadLettered' }), {
      operation: 'job.email.deliver.dead_letter',
    });
    expect(lines.find((l) => l.message === 'job dead-lettered')!.fields).toMatchObject({ alert: true });
    expect(runtime.metrics()['email.deliver']?.deadLettered).toBe(1);
  });
});
