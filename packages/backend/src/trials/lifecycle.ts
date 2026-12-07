import {
  DELETION_NOTICE_DAYS,
  type TrialNotice,
  type TrialStateName,
  TRIAL_ENDING_NOTICE_DAYS,
  pickLocale,
} from '@guestit/contracts';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { ObjectStore } from '../files/object-store.ts';
import type { JobQueue } from '../jobs/queue.ts';

/**
 * The trial lifecycle (block B28b; FEAT-002 ONB-008; decisions B5, B9;
 * register DR-81 b, DR-83). An hourly sweep moves every running trial along
 * `trial` → `grace` (at the trial's end) → `read_only` (at the grace period's
 * end) → `deletion_scheduled` (when the deletion date passes), and sends the
 * administrators' notices, each once. A sweep that was down catches up in one
 * step and sends only the notice of the state reached.
 *
 * Deletion is switched off unless TRIAL_DELETION=on (DR-81 b): while off the
 * sweep only reports, per organisation that is due, what would be removed.
 * Switching it on needs the legal review (DR-09) and written approval; the
 * database function refuses any organisation that is not due.
 *
 * Sign-ups that never became a restaurant are counted after 30 days and
 * removed only with REGISTRATION_PURGE=on (DR-81 interpretation 12).
 *
 * Since block B30 (DR-83 interpretation 11) a deletion first removes the
 * organisation's attachment files from object storage (both areas), then its
 * rows; with files but no storage configured the deletion is refused (the
 * job fails and retries), so no file outlives its organisation unseen.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** A sign-up that never became a restaurant is stale after this long. */
export const STALE_REGISTRATION_DAYS = 30;

export interface TrialLifecycleConfig {
  /** TRIAL_DELETION=on: remove the data of organisations whose deletion is due. */
  delete: boolean;
  /** REGISTRATION_PURGE=on: remove stale sign-ups. */
  purgeRegistrations: boolean;
}

export function trialLifecycleFromEnv(env: Record<string, string | undefined>): TrialLifecycleConfig {
  return { delete: env.TRIAL_DELETION === 'on', purgeRegistrations: env.REGISTRATION_PURGE === 'on' };
}

export interface OpenTrial {
  state: TrialStateName;
  trialEndsAt: Date;
  graceEndsAt: Date;
  deletionDueAt: Date;
  notices: Partial<Record<TrialNotice, string>>;
}

export interface TrialStep {
  /** The state to move to, when it changes. */
  state?: 'grace' | 'read_only' | 'deletion_scheduled';
  /** The notice to send now (at most one per sweep). */
  notice?: TrialNotice;
  /** Notices that are no longer worth sending because a later stage was reached; recorded as skipped. */
  skipped: TrialNotice[];
}

/** The pure decision for one trial at one instant (unit-tested; the sweep applies it). */
export function trialStep(trial: OpenTrial, now: Date, deletionOn: boolean): TrialStep {
  const t = now.getTime();
  const sent = (notice: TrialNotice) => trial.notices[notice] !== undefined;
  let state: TrialStateName = trial.state;
  if (state === 'trial' && t >= trial.trialEndsAt.getTime()) state = 'grace';
  if (state === 'grace' && t >= trial.graceEndsAt.getTime()) state = 'read_only';
  if (state === 'read_only' && t >= trial.deletionDueAt.getTime()) state = 'deletion_scheduled';
  const step: TrialStep = { skipped: [] };
  if (state !== trial.state) step.state = state as TrialStep['state'];

  const candidates: TrialNotice[] = [];
  if (state === 'trial' && t >= trial.trialEndsAt.getTime() - TRIAL_ENDING_NOTICE_DAYS * DAY_MS) {
    candidates.push('trial_ending');
  }
  if (state === 'grace') candidates.push('trial_ending', 'grace_started');
  if (state === 'read_only' || state === 'deletion_scheduled') {
    candidates.push('trial_ending', 'grace_started', 'read_only_started');
  }
  // Deletion notices only while deletion is switched on, and only before the date (DR-83 b).
  if (deletionOn && state === 'read_only') {
    for (const days of DELETION_NOTICE_DAYS) {
      if (t >= trial.deletionDueAt.getTime() - days * DAY_MS) candidates.push(`deletion_${days}` as TrialNotice);
    }
  }
  const unsent = candidates.filter((notice) => !sent(notice));
  if (unsent.length > 0) {
    step.notice = unsent[unsent.length - 1];
    step.skipped = unsent.slice(0, -1);
  }
  return step;
}

const EMAIL_OF: Record<TrialNotice, 'trial_ending' | 'trial_grace' | 'trial_read_only' | 'trial_deletion_notice'> = {
  trial_ending: 'trial_ending',
  grace_started: 'trial_grace',
  read_only_started: 'trial_read_only',
  deletion_30: 'trial_deletion_notice',
  deletion_7: 'trial_deletion_notice',
};

export interface TrialLifecycleResult {
  moved: number;
  notices: number;
  deletionDue: number;
  deleted: number;
  staleRegistrations: number;
}

export async function trialLifecycle(
  db: Database,
  queue: JobQueue,
  config: TrialLifecycleConfig,
  now: Date,
  logger: Logger,
  files: ObjectStore | null = null,
): Promise<TrialLifecycleResult> {
  const result: TrialLifecycleResult = { moved: 0, notices: 0, deletionDue: 0, deleted: 0, staleRegistrations: 0 };
  const { rows } = await sql<{ organisation_id: string }>`
    SELECT organisation_id FROM app_trials_open()`.execute(db);

  const failures: string[] = [];
  for (const { organisation_id: organisationId } of rows) {
    try {
      const outcome = await withTenantContext(db, { organisationId }, (trx) =>
        advance(trx, queue, organisationId, config.delete, now),
      );
      if (outcome.moved) result.moved += 1;
      if (outcome.notice) result.notices += 1;
      if (outcome.state !== 'deletion_scheduled') continue;
      result.deletionDue += 1;
      if (config.delete) await removeTrialFiles(db, organisationId, files);
      const tables = await deleteTrial(db, organisationId, now, config.delete);
      logger.info('trial deletion due', {
        operation: 'trial.deletion',
        outcome: config.delete ? 'deleted' : 'reported',
        organisationId,
        tables,
      });
      if (config.delete) result.deleted += 1;
    } catch (error) {
      // One organisation never blocks the others; the job still fails afterwards, so it is retried and seen.
      failures.push(organisationId);
      logger.error('trial lifecycle failed for an organisation', {
        operation: 'trial.lifecycle',
        outcome: 'failed',
        organisationId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const before = new Date(now.getTime() - STALE_REGISTRATION_DAYS * DAY_MS);
  const stale = await staleRegistrations(db, before, config.purgeRegistrations);
  result.staleRegistrations = stale;
  logger.info('trial lifecycle sweep', {
    operation: 'trial.lifecycle',
    outcome: 'done',
    moved: result.moved,
    notices: result.notices,
    deletionDue: result.deletionDue,
    deleted: result.deleted,
    staleRegistrations: stale,
    registrationsPurged: config.purgeRegistrations,
    failed: failures.length,
  });
  if (failures.length > 0) throw new Error(`trial lifecycle failed for ${failures.length} organisation(s)`);
  return result;
}

/** The stored attachment files of an organisation whose deletion is executed (block B30; DR-83 interpretation 11). */
async function removeTrialFiles(db: Database, organisationId: string, files: ObjectStore | null): Promise<void> {
  const rows = await withTenantContext(db, { organisationId }, (trx) =>
    trx
      .selectFrom('reservation_attachment')
      .select('storage_key')
      .where('organisation_id', '=', organisationId)
      .where('purged_at', 'is', null)
      .execute(),
  );
  if (rows.length === 0) return;
  if (!files) throw new Error('object storage is not configured: the attachment files of this trial cannot be removed');
  for (const row of rows) {
    await files.remove('quarantine', row.storage_key);
    await files.remove('clean', row.storage_key);
  }
}

/** Counts (execute false) or removes the data of one organisation whose deletion is due; per table. */
async function deleteTrial(db: Database, organisationId: string, now: Date, execute: boolean) {
  const rows = await db.transaction().execute(async (trx) => {
    const found = await sql<{ table_name: string; row_count: string }>`
      SELECT table_name, row_count FROM app_trial_delete(${organisationId}::uuid, ${now}::timestamptz, ${execute})`.execute(
      trx,
    );
    return found.rows;
  });
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.row_count)]));
}

/** Counts, or with purge removes, sign-ups that never became a restaurant and were made before the cut-off. */
async function staleRegistrations(db: Database, before: Date, purge: boolean): Promise<number> {
  return db.transaction().execute(async (trx) => {
    const found = await sql<{ n: number }>`
      SELECT app_registrations_stale(${before}::timestamptz, ${purge}) AS n`.execute(trx);
    return found.rows[0]?.n ?? 0;
  });
}

/** One trial in its own tenant: lock, decide on the fresh row, change, audit and queue the notice. */
async function advance(
  trx: Transaction<DB>,
  queue: JobQueue,
  organisationId: string,
  deletionOn: boolean,
  now: Date,
): Promise<{ moved: boolean; notice: boolean; state: string }> {
  const row = await trx
    .selectFrom('trial_state')
    .select(['state', 'trial_ends_at', 'grace_ends_at', 'deletion_due_at', 'notices', 'version'])
    .where('organisation_id', '=', organisationId)
    .forUpdate()
    .executeTakeFirst();
  if (!row || !row.trial_ends_at || !row.grace_ends_at || !row.deletion_due_at) {
    return { moved: false, notice: false, state: row?.state ?? 'active' };
  }
  if (!['trial', 'grace', 'read_only', 'deletion_scheduled'].includes(row.state)) {
    return { moved: false, notice: false, state: row.state };
  }
  const notices = (row.notices ?? {}) as Partial<Record<TrialNotice, string>>;
  const step = trialStep(
    {
      state: row.state as TrialStateName,
      trialEndsAt: new Date(row.trial_ends_at),
      graceEndsAt: new Date(row.grace_ends_at),
      deletionDueAt: new Date(row.deletion_due_at),
      notices,
    },
    now,
    deletionOn,
  );
  if (!step.state && !step.notice) return { moved: false, notice: false, state: row.state };

  const stamp = now.toISOString();
  const nextNotices = { ...notices };
  for (const skipped of step.skipped) nextNotices[skipped] = `skipped:${stamp}`;
  if (step.notice) nextNotices[step.notice] = stamp;
  const state = step.state ?? row.state;
  await trx
    .updateTable('trial_state')
    .set({ state, notices: JSON.stringify(nextNotices), version: row.version + 1 })
    .where('organisation_id', '=', organisationId)
    .execute();

  if (step.state) {
    await trx
      .insertInto('audit_event')
      .values({
        organisation_id: organisationId,
        location_id: null,
        actor_type: 'system',
        actor_id: null,
        occurred_at: now,
        action: `trial.${step.state === 'grace' ? 'grace_started' : step.state === 'read_only' ? 'read_only_started' : 'deletion_due'}`,
        entity_type: 'organisation',
        entity_id: organisationId,
        before_json: JSON.stringify({ state: row.state }),
        after_json: JSON.stringify({ state }),
        reason: null,
        correlation_id: currentCorrelationId() ?? null,
      })
      .execute();
  }

  if (step.notice) {
    const admins = await trx
      .selectFrom('membership as m')
      .innerJoin('role as r', 'r.id', 'm.role_id')
      .innerJoin('user_ as u', 'u.id', 'm.user_id')
      .select(['u.id', 'u.locale'])
      .where('m.organisation_id', '=', organisationId)
      .where('m.location_id', 'is', null)
      .where('m.status', '=', 'active')
      .where('r.key', '=', 'organisation_admin')
      .where('u.status', '=', 'active')
      .execute();
    for (const admin of admins) {
      const outbox = await trx
        .insertInto('email_outbox')
        .values({
          user_id: admin.id,
          organisation_id: organisationId,
          template: EMAIL_OF[step.notice],
          locale: pickLocale([admin.locale]) ?? 'nl',
          created_at: now,
          correlation_id: currentCorrelationId() ?? null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await queue.enqueue(trx, 'emailDeliver', { payload: { outboxId: outbox.id }, singletonKey: outbox.id });
    }
    await trx
      .insertInto('audit_event')
      .values({
        organisation_id: organisationId,
        location_id: null,
        actor_type: 'system',
        actor_id: null,
        occurred_at: now,
        action: 'trial.notice_sent',
        entity_type: 'organisation',
        entity_id: organisationId,
        before_json: null,
        after_json: JSON.stringify({ notice: step.notice, recipients: admins.length }),
        reason: null,
        correlation_id: currentCorrelationId() ?? null,
      })
      .execute();
  }
  return { moved: step.state !== undefined, notice: step.notice !== undefined, state };
}
