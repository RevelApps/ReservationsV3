import { Inject, Injectable } from '@nestjs/common';
import {
  ImportTypeChoice,
  type CommitImportRequest,
  type GuestAction,
  type ImportJob,
  type ImportReconciliation,
  type ImportReport,
  type ImportReportRow,
  type ImportRowResult,
  ImportPreview,
  type ImportSourceType,
  type ImportJobStatus,
  type OccupancyChoice,
  RECONCILIATION_ITEMS,
  type ReservationAction,
  type ResumeImportRequest,
  type RollbackImportRequest,
  type RollbackRowResult,
  type RowIssue,
  type Salutation,
  type TargetField,
  pickLocale,
} from '@guestit/contracts';
import {
  JobQueue,
  type ConsentContacts,
  consentInstant,
  consentOptOuts,
  optOutBars,
  emailKey,
  sameContact,
  normalisePhone,
  learnTemplate,
  retireLearnedFrom,
  type RowPlan,
  type RowValues,
  exportHeaders,
  importedInstant,
  DIETARY_LABEL,
  jobLocationOf,
  type JobLocation,
  lockDependencies,
} from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { csv } from '../../common/csv';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { GuestMergeService } from '../guests/guest-merge.service';
import { GuestService, type ImportedGuestFields } from '../guests/guest.service';
import { ReservationsService } from '../reservations/reservations.service';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import type { RequestContext } from '../tenancy/request-context';
import {
  COMMIT_STATES,
  commitBlocker,
  commitParts,
  assertNotErased,
  sourceErasedRefused,
  type CommitColumns,
  provenanceCounts,
} from './import-commit.records';
import { ImportService, otherLocationRefused } from './import.service';

/** Rows per transaction: an interrupted commit or rollback loses at most one batch, which is redone. */
export const COMMIT_BATCH = 200;
/** Rows listed in the JSON report; the CSV has every row. */
const REPORT_ROWS = 1000;
/** The Dutch label of the dietary line in the guest's notes (register DR-102 a). */
/** A committed or committing job of the same file (rolled back ones do not count). */
const DUPLICATE_STATES = ['committing', 'committed', 'interrupted', 'rolling_back', 'rollback_incomplete'];

type Result = { result: ImportRowResult; code: string | null; guestId: string | null; reservationId: string | null };

/**
 * The commit of an import, its rollback and its report (block B25;
 * AIMIG-010..013, IMPORT-006..009; ADR 0006; register DR-103).
 *
 * Commands (the api routes): commit, resume and rollback check the job's
 * version and status, record who and when, audit, and queue the job in the
 * same transaction. The work (the `import.commit` and `import.rollback`
 * jobs, run by the api itself — DR-103 a) carries out the stored plans of
 * the previewed dry run in batches: each batch is one transaction, each row
 * a savepoint, and every row and every provenance row records its outcome,
 * so a resumed job continues with the rows not done — never twice.
 *
 * Every write goes through the domain services: guests through GuestService
 * and GuestMergeService, reservations through ReservationsService's import
 * mode (one capacity check, one assignment write path; DR-103 c). Nothing is
 * sent to guests (DR-103 b). The rollback reverts exactly what provenance
 * records, each only while its version is the one the import left;
 * otherwise it is skipped and reported.
 */
@Injectable()
export class ImportCommitService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(JobQueue) private readonly jobs: JobQueue | null,
    @Inject(ImportService) private readonly imports: ImportService,
    @Inject(ReservationsService) private readonly reservations: ReservationsService,
    @Inject(GuestService) private readonly guests: GuestService,
    @Inject(GuestMergeService) private readonly merges: GuestMergeService,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
  ) {
    super(database);
  }

  // ------------------------------------------------------------- commands

  /**
   * Starts the commit of the previewed dry run (AIMIG-010): every decision
   * taken (409 IMPORT_NOT_READY otherwise); the same file committed before
   * needs `confirmDuplicate` (409 DUPLICATE_IMPORT).
   */
  async commit(scope: TenantContext, id: string, body: CommitImportRequest, userId: string): Promise<ImportJob> {
    const locationId = locationOf(scope);
    // DR-194 (D1, the central filter): the location, read before the transaction.
    const location = await jobLocationOf(this.db, { organisationId: scope.organisationId, locationId });
    await this.inScope(scope, async (trx) => {
      const job = await this.lockJob(trx, scope, id);
      if (job.version !== body.version) throw stale();
      await assertNotErased(trx, id);
      if (COMMIT_STATES.has(job.status)) throw ApiError.conflict('IMPORT_COMMITTED', 'This import was committed.');
      if (job.status === 'validating' || job.status === 'analyzing') {
        throw ApiError.conflict('IMPORT_BUSY', 'The import is being processed.');
      }
      if (job.status !== 'validated' || job.dry_run === 0) {
        throw ApiError.conflict('IMPORT_NOT_READY', 'Run the dry run and decide every exception first.');
      }
      // DR-194 (D1): the rows as the dry run read them, and never a bookings column of another location (early
      // feedback; the worker checks again before every batch).
      await this.refuseUnsound(trx, id, location);
      const pending = await trx
        .selectFrom('import_record')
        .select('id')
        .where('import_job_id', '=', id)
        .where('run', '=', job.dry_run)
        .where((eb) => eb.or([eb('guest_action', '=', 'pending'), eb('reservation_action', '=', 'pending')]))
        .limit(1)
        .executeTakeFirst();
      if (pending) throw ApiError.conflict('IMPORT_NOT_READY', 'Some rows still wait for a decision.');
      // The commit carries out the merges decided in the dry run: whoever commits needs guest.merge too.
      const merges = await trx
        .selectFrom('import_record')
        .select('id')
        .where('import_job_id', '=', id)
        .where('run', '=', job.dry_run)
        .where('guest_action', '=', 'merge')
        .limit(1)
        .executeTakeFirst();
      if (merges) {
        const decision = await this.permissions.decide(userId, 'guest.merge', {
          organisationId: scope.organisationId,
          locationId,
        });
        if (decision !== 'granted') throw ApiError.forbidden();
      }
      const earlier = await trx
        .selectFrom('import_source as s')
        .innerJoin('import_job as j', 'j.id', 's.import_job_id')
        .select('j.id')
        .where('s.location_id', '=', locationId)
        .where('s.file_hash', '=', job.file_hash)
        // FEAT-027: another sheet or table of the same file is not the same import.
        .where((eb) => (job.part === null ? eb('s.part', 'is', null) : eb('s.part', '=', job.part)))
        .where('j.id', '!=', id)
        .where('j.status', 'in', DUPLICATE_STATES)
        .limit(1)
        .executeTakeFirst();
      if (earlier && !body.confirmDuplicate) {
        throw ApiError.conflict('DUPLICATE_IMPORT', 'This file was imported before; confirm to import it again.');
      }
      const now = this.clock.now();
      await trx
        .updateTable('import_job')
        .set({
          status: 'committing',
          commit_run: job.dry_run,
          resume_cursor: 0,
          committed_by: userId,
          duplicate_confirmed_by: earlier ? userId : null,
          commit_started_at: now,
          commit_finished_at: null,
          stop_reason: null,
          reconciliation_json: null,
          updated_at: now,
          version: job.version + 1,
        })
        .where('id', '=', id)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId,
          actorType: 'staff',
          actorId: userId,
          action: 'import.started',
          entityType: 'import_job',
          entityId: id,
          before: { status: job.status },
          after: { status: 'committing', run: job.dry_run, duplicateOf: earlier?.id ?? null },
        },
        now,
      );
      await this.enqueue(trx, scope, 'importCommit', id);
    });
    return this.imports.get(scope, id);
  }

  /** Continues an interrupted commit with the rows not done (AIMIG-013). */
  async resume(scope: TenantContext, id: string, body: ResumeImportRequest, userId: string): Promise<ImportJob> {
    const location = await jobLocationOf(this.db, {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    await this.inScope(scope, async (trx) => {
      const job = await this.lockJob(trx, scope, id);
      if (job.version !== body.version) throw stale();
      await assertNotErased(trx, id);
      if (job.status === 'committing') throw ApiError.conflict('IMPORT_BUSY', 'The commit is running.');
      if (job.status !== 'interrupted') {
        throw ApiError.conflict('IMPORT_NOT_INTERRUPTED', 'Only an interrupted commit can be resumed.');
      }
      // DR-194 (D1): a commit is resumed only as its dry run read the files, and never with a bookings column of
      // another location.
      await this.refuseUnsound(trx, id, location);
      const now = this.clock.now();
      await trx
        .updateTable('import_job')
        .set({ status: 'committing', stop_reason: null, updated_at: now, version: job.version + 1 })
        .where('id', '=', id)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: locationOf(scope),
          actorType: 'staff',
          actorId: userId,
          action: 'import.resumed',
          entityType: 'import_job',
          entityId: id,
          before: { status: job.status, resumeCursor: job.resume_cursor },
          after: { status: 'committing' },
        },
        now,
      );
      await this.enqueue(trx, scope, 'importCommit', id);
    });
    return this.imports.get(scope, id);
  }

  /**
   * Starts the rollback (AIMIG-012; ADR 0006) with a reason: of a committed
   * or interrupted commit, or again after an incomplete rollback.
   */
  async rollback(scope: TenantContext, id: string, body: RollbackImportRequest, userId: string): Promise<ImportJob> {
    await this.inScope(scope, async (trx) => {
      const job = await this.lockJob(trx, scope, id);
      if (job.version !== body.version) throw stale();
      if (job.status === 'committing' || job.status === 'rolling_back') {
        throw ApiError.conflict('IMPORT_BUSY', 'The import is being processed.');
      }
      if (job.status === 'rolled_back') throw ApiError.conflict('IMPORT_ROLLED_BACK', 'This import was rolled back.');
      if (!['committed', 'interrupted', 'rollback_incomplete'].includes(job.status)) {
        throw ApiError.conflict('IMPORT_NOT_COMMITTED', 'Only a committed import can be rolled back.');
      }
      const now = this.clock.now();
      await trx
        .updateTable('import_job')
        .set({
          status: 'rolling_back',
          rolled_back_by: userId,
          rollback_reason: body.reason,
          rollback_started_at: now,
          rollback_finished_at: null,
          stop_reason: null,
          updated_at: now,
          version: job.version + 1,
        })
        .where('id', '=', id)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: locationOf(scope),
          actorType: 'staff',
          actorId: userId,
          action: 'import.rollback_started',
          entityType: 'import_job',
          entityId: id,
          before: { status: job.status },
          after: { status: 'rolling_back' },
          reason: body.reason,
        },
        now,
      );
      await this.enqueue(trx, scope, 'importRollback', id);
    });
    return this.imports.get(scope, id);
  }

  // ------------------------------------------------------------- the work

  /**
   * The `import.commit` job: the rows of the committed run not done yet, in
   * row order, a batch per transaction. `stopAfterBatches` stops early as an
   * interruption would and `batchSize` makes batches smaller (both for
   * tests); a job that is not `committing` does nothing.
   */
  async runCommit(
    scope: TenantContext,
    id: string,
    options: BatchOptions = {},
  ): Promise<'committed' | 'interrupted' | 'noop'> {
    let batches = 0;
    // DR-194 (D1, the central filter): the location, read once per commit, outside its transactions.
    const location = await jobLocationOf(this.db, {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    for (;;) {
      const outcome = await this.inScope(scope, (trx) => this.commitBatch(trx, scope, id, location, options.batchSize));
      if (outcome !== 'more') return outcome;
      batches += 1;
      if (options.stopAfterBatches !== undefined && batches >= options.stopAfterBatches) {
        await this.stop(scope, id, 'committing', 'interrupted', 'stopped');
        return 'interrupted';
      }
    }
  }

  /** The `import.rollback` job: provenance not rolled back yet, newest first, a batch per transaction. */
  async runRollback(
    scope: TenantContext,
    id: string,
    options: BatchOptions = {},
  ): Promise<'rolled_back' | 'rollback_incomplete' | 'noop'> {
    let batches = 0;
    for (;;) {
      const outcome = await this.inScope(scope, (trx) => this.rollbackBatch(trx, scope, id, options.batchSize));
      if (outcome !== 'more') return outcome;
      batches += 1;
      if (options.stopAfterBatches !== undefined && batches >= options.stopAfterBatches) {
        await this.stop(scope, id, 'rolling_back', 'rollback_incomplete', 'stopped');
        return 'rollback_incomplete';
      }
    }
  }

  /**
   * A commit or rollback job that failed for good (its last attempt): the job
   * is marked interrupted or incomplete so a person can resume or retry.
   */
  async stopAfterFailure(scope: TenantContext, id: string, phase: 'commit' | 'rollback'): Promise<void> {
    if (phase === 'commit') await this.stop(scope, id, 'committing', 'interrupted', 'failed_after_retries');
    else await this.stop(scope, id, 'rolling_back', 'rollback_incomplete', 'failed_after_retries');
  }

  private async stop(scope: TenantContext, id: string, from: string, to: string, reason: string): Promise<void> {
    await this.inScope(scope, async (trx) => {
      const job = await this.lockJob(trx, scope, id);
      if (job.status !== from) return;
      const now = this.clock.now();
      await trx
        .updateTable('import_job')
        .set({ status: to, stop_reason: reason, updated_at: now, version: job.version + 1 })
        .where('id', '=', id)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: locationOf(scope),
          actorType: 'system',
          actorId: null,
          action: to === 'interrupted' ? 'import.interrupted' : 'import.rollback_incomplete',
          entityType: 'import_job',
          entityId: id,
          before: { status: from },
          after: { status: to, reason },
        },
        now,
      );
    });
  }

  private async commitBatch(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    location: JobLocation,
    batchSize = COMMIT_BATCH,
  ): Promise<'more' | 'committed' | 'interrupted' | 'noop'> {
    // Codex review of 68096c27: the files the dry run read are held until this batch is written (a remap waits).
    await lockDependencies(trx, id);
    const job = await this.lockJob(trx, scope, id);
    if (job.status !== 'committing' || job.commit_run === null || !job.committed_by) return 'noop';
    const run = job.commit_run;
    const records = await trx
      .selectFrom('import_record')
      .select(['id', 'row_number', 'group_key', 'normalised_json', 'plan_json', 'occurrence'])
      .where('import_job_id', '=', id)
      .where('run', '=', run)
      .where('result', 'is', null)
      .orderBy('row_number')
      .limit(batchSize)
      .execute();
    // Nothing left to write: the commit completes, whatever changed since (Codex review of 68096c27).
    if (records.length === 0) {
      await this.finishCommit(trx, scope, job);
      return 'committed';
    }
    // DR-194 (D1, the central filter): the central filter of the commit. Its rows were planned with the mapping in force (and the
    // files of its batch); one that gives a bookings column of another location a field — saved before D1, a
    // commit queued or resumed since — is not carried out: the commit stops before the next row, interrupted.
    // A file of the batch remapped since the dry run, or a dry run from before its dependencies were recorded:
    // the stored rows may hold what the mapping no longer gives (dry_run_stale).
    const unsound = await commitBlocker(trx, id, location);
    if (unsound) {
      const now = this.clock.now();
      await trx
        .updateTable('import_job')
        .set({ status: 'interrupted', stop_reason: unsound, updated_at: now, version: job.version + 1 })
        .where('id', '=', id)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: locationOf(scope),
          actorType: 'system',
          actorId: null,
          action: 'import.interrupted',
          entityType: 'import_job',
          entityId: id,
          before: { status: 'committing' },
          after: { status: 'interrupted', reason: unsound },
        },
        now,
      );
      return 'interrupted';
    }
    const actor: AuditActor = { actorType: 'staff', actorId: job.committed_by };
    const context: CommitContext = {
      job,
      actor,
      ctx: { userId: job.committed_by, scope, reach: 'all' },
      occupancy: (job.occupancy_choice ?? 'without_table') as OccupancyChoice,
      imported: await this.importedNumbers(trx, scope, records),
    };
    for (const record of records) {
      await sql`SAVEPOINT import_row`.execute(trx);
      let outcome: Result;
      try {
        outcome = await this.commitRow(trx, scope, context, record);
        await sql`RELEASE SAVEPOINT import_row`.execute(trx);
      } catch (error) {
        await sql`ROLLBACK TO SAVEPOINT import_row`.execute(trx);
        outcome = { result: 'error', code: codeOf(error), guestId: null, reservationId: null };
      }
      await trx
        .updateTable('import_record')
        .set({
          result: outcome.result,
          result_code: outcome.code,
          guest_id: outcome.guestId,
          reservation_id: outcome.reservationId,
          entity_type: outcome.reservationId ? 'reservation' : outcome.guestId ? 'guest' : null,
          entity_id: outcome.reservationId ?? outcome.guestId,
          updated_at: this.clock.now(),
        })
        .where('id', '=', record.id)
        .execute();
    }
    await trx
      .updateTable('import_job')
      .set({ resume_cursor: records[records.length - 1]!.row_number, updated_at: this.clock.now() })
      .where('id', '=', id)
      .execute();
    return 'more';
  }

  private async refuseUnsound(trx: Transaction<DB>, id: string, location: JobLocation): Promise<void> {
    const unsound = await commitBlocker(trx, id, location);
    if (unsound === 'source_erased') throw sourceErasedRefused();
    if (unsound === 'dry_run_stale') {
      throw ApiError.conflict('IMPORT_DRY_RUN_STALE', 'A file of this import changed since the dry run: run it again.');
    }
    if (unsound) throw otherLocationRefused();
  }

  /** One row: its guest, then its reservation, exactly as the stored plan says. */
  private async commitRow(
    trx: Transaction<DB>,
    scope: TenantContext,
    context: CommitContext,
    record: CommitRecord,
  ): Promise<Result> {
    const values = record.normalised_json as unknown as RowValues;
    const plan = (record.plan_json as unknown as RowPlan['plan']) ?? null;
    if (!plan) return { result: 'error', code: 'no_plan', guestId: null, reservationId: null };
    // DR-194, final Codex review of 190009de, point 2: the row's guest was anonymised after the dry run, which
    // erased the row's values (eraseGuestTraces); nothing is carried out.
    if (Object.keys(values ?? {}).length === 0) {
      return { result: 'error', code: 'guest_anonymised', guestId: null, reservationId: null };
    }
    const guest = await this.commitGuest(trx, scope, context, record, values, plan.guest);
    // DR-187: only a profile this import created gets the file's consent (never a profile that existed),
    // and only from a row that supplies the profile's own email (review 2026-12-19; sameContact).
    if (plan.guest.action === 'new' && guest.guestId && values.marketingConsent === true) {
      const email = await this.profileEmail(trx, scope, guest.guestId);
      if (sameContact(values.email, email)) {
        await this.recordFileConsent(trx, scope, context, guest.guestId, 'marketing', values.marketingConsentAt, {
          emails: [emailKey(email!)],
          phones: [],
        });
      }
    }
    // DR-189 (the DR-187 rules): a source's SMS opt-in is for marketing SMS (Zenchef "SMS optin market"), kind
    // marketing_sms; kind sms (every SMS) is for STOP replies and staff only. Only from a row that supplies the
    // profile's own phone (ownPhone).
    if (plan.guest.action === 'new' && guest.guestId && values.smsConsent === true) {
      const phone = await this.ownPhone(trx, scope, guest.guestId, values.phone);
      if (phone) {
        await this.recordFileConsent(trx, scope, context, guest.guestId, 'marketing_sms', values.smsConsentAt ?? null, {
          emails: [],
          phones: [phone],
        });
      }
    }
    // DR-194: consent to review requests, under the same rules (a new profile, the row's own contact, yes only).
    if (plan.guest.action === 'new' && guest.guestId && values.reviewEmailConsent === true) {
      const email = await this.profileEmail(trx, scope, guest.guestId);
      if (sameContact(values.email, email)) {
        await this.recordFileConsent(
          trx,
          scope,
          context,
          guest.guestId,
          'review_email',
          values.reviewEmailConsentAt ?? null,
          { emails: [emailKey(email!)], phones: [] },
        );
      }
    }
    if (plan.guest.action === 'new' && guest.guestId && values.reviewSmsConsent === true) {
      const phone = await this.ownPhone(trx, scope, guest.guestId, values.phone);
      if (phone) {
        await this.recordFileConsent(
          trx,
          scope,
          context,
          guest.guestId,
          'review_sms',
          values.reviewSmsConsentAt ?? null,
          { emails: [], phones: [phone] },
        );
      }
    }
    const reservation = plan.reservation;
    if (reservation.action === 'duplicate') return { result: 'duplicate', code: 'in_file', ...ids(guest, null) };
    if (reservation.action === 'error') return { result: 'error', code: 'invalid', ...ids(guest, null) };
    if (reservation.action === 'skip') {
      return {
        result: 'skipped',
        code: plan.guest.action === 'skip' ? 'guest_skipped' : 'occupancy_clash',
        ...ids(guest, null),
      };
    }
    if (reservation.action === 'create' || reservation.action === 'create_without_table') {
      const number = values.externalId;
      if (number && (context.imported.has(number) || (await this.importedBefore(trx, scope, number)))) {
        return { result: 'duplicate', code: 'already_imported', ...ids(guest, null) };
      }
      const created = await this.commitReservation(trx, scope, context, record, values, plan, guest.guestId);
      if (!created) return { result: 'skipped', code: 'occupancy_clash', ...ids(guest, null) };
      return { result: 'created', code: null, ...ids(guest, created) };
    }
    // No reservation in the row: the guest decides the result.
    if (guest.made === 'created') return { result: 'created', code: null, ...ids(guest, null) };
    if (guest.made === 'updated' || guest.made === 'merged')
      return { result: 'updated', code: null, ...ids(guest, null) };
    if (plan.guest.action === 'skip') return { result: 'skipped', code: 'guest_skipped', ...ids(guest, null) };
    return { result: 'skipped', code: 'no_change', ...ids(guest, null) };
  }

  private async commitGuest(
    trx: Transaction<DB>,
    scope: TenantContext,
    context: CommitContext,
    record: CommitRecord,
    values: RowValues,
    plan: RowPlan['plan']['guest'],
  ): Promise<{ guestId: string | null; made: 'created' | 'updated' | 'merged' | null }> {
    const { job, actor } = context;
    const organisationId = scope.organisationId;
    const dietaryLine = plan.dietary && values.dietary ? `${DIETARY_LABEL} ${values.dietary}` : null;
    const fields: ImportedGuestFields = {
      name: values.name,
      email: values.email,
      phone: values.phone,
      language: pickLocale(values.language ? [values.language] : []),
      tags: values.tags,
      notes: values.notes,
      blocked: values.blocked ?? false,
      // DR-189 (records of a dry run made before DR-189 lack these keys).
      salutation: (values.salutation ?? null) as Salutation | null,
      firstName: values.firstName ?? null,
      lastName: values.lastName ?? null,
      companyName: values.companyName ?? null,
      // DR-189 (part 2): the birthday is stored as `MM-DD`, never with a year.
      country: values.country ?? null,
      birthday: values.birthday
        ? { month: Number(values.birthday.slice(0, 2)), day: Number(values.birthday.slice(3, 5)) }
        : null,
      invoiceDetails: values.invoiceDetails ?? null,
    };
    switch (plan.action as GuestAction) {
      case 'new': {
        const earlier = await this.groupGuest(trx, job, record.group_key);
        if (earlier) {
          // A later row of the group fills what the first row left empty (never overwrites).
          const filled = await this.guests.fillImported(
            trx,
            organisationId,
            earlier,
            { ...fields, dietaryLine },
            actor,
            job.id,
          );
          if (filled) await this.recordFill(trx, scope, job, record, earlier, filled);
          return { guestId: earlier, made: null };
        }
        const notes = [values.notes, dietaryLine].filter(Boolean).join('\n') || null;
        // DR-189: the file's last activity of the guest, when it has one (otherwise the moment of the import).
        const lastActivityAt = values.lastActivityAt
          ? await this.fileMoment(trx, context, values.lastActivityAt)
          : undefined;
        // DR-194: customer since, when the file's date is in the past (an unreadable one was a notice).
        const customerSince = values.customerSince
          ? consentInstant(values.customerSince, await this.zone(trx, context), this.clock.now())
          : null;
        const created = await this.guests.createImported(
          trx,
          organisationId,
          { ...fields, notes, lastActivityAt, customerSince },
          actor,
          job.id,
        );
        await this.importedHistory(trx, scope, context, created.id, values, plan);
        await this.provenance(trx, scope, job, record, {
          entityType: 'guest',
          entityId: created.id,
          action: 'created',
          externalId: values.guestExternalId,
          after: null,
          before: null,
          versionAfter: created.version,
        });
        return { guestId: created.id, made: 'created' };
      }
      case 'existing':
        return { guestId: plan.guestId, made: null };
      case 'update': {
        const filled = await this.guests.fillImported(
          trx,
          organisationId,
          plan.guestId!,
          { ...fields, notes: plan.fill.includes('notes') ? values.notes : null, dietaryLine },
          actor,
          job.id,
        );
        if (!filled) return { guestId: plan.guestId, made: null };
        await this.recordFill(trx, scope, job, record, plan.guestId!, filled);
        return { guestId: plan.guestId, made: 'updated' };
      }
      case 'merge': {
        const earlier = await this.groupGuest(trx, job, record.group_key);
        if (earlier) return { guestId: earlier, made: null };
        const versions = await trx
          .selectFrom('guest')
          .select(['id', 'version'])
          .where('organisation_id', '=', organisationId)
          .where('id', 'in', [plan.guestId!, plan.mergeGuestId!])
          .execute();
        const version = (guestId: string) => versions.find((v) => v.id === guestId)?.version ?? 0;
        const { mergeId, survivor } = await this.merges.mergeWithin(trx, context.ctx, plan.guestId!, {
          sourceGuestId: plan.mergeGuestId!,
          version: version(plan.guestId!),
          sourceVersion: version(plan.mergeGuestId!),
          reason: `Import ${job.id}: merge decided in the dry run`,
        });
        await this.provenance(trx, scope, job, record, {
          entityType: 'guest',
          entityId: survivor.id,
          action: 'merged',
          externalId: null,
          before: null,
          after: { sourceGuestId: plan.mergeGuestId },
          versionAfter: survivor.version,
          mergeId,
        });
        return { guestId: survivor.id, made: 'merged' };
      }
      default:
        // contact_only, skip, none: no profile; the contact stays on the reservation.
        return { guestId: null, made: null };
    }
  }

  private async commitReservation(
    trx: Transaction<DB>,
    scope: TenantContext,
    context: CommitContext,
    record: CommitRecord,
    values: RowValues,
    plan: RowPlan['plan'],
    guestId: string | null,
  ): Promise<string | null> {
    const r = plan.reservation;
    if (!r.at || !r.endsAt || !r.businessDate || !values.date || !values.time || !r.partySize) {
      throw ApiError.validation([{ field: 'reservation', code: 'incomplete_plan' }]);
    }
    const startsAt = new Date(r.at);
    const status = (r.status ?? 'confirmed') as 'confirmed' | 'request' | 'cancelled' | 'no_show';
    const input = {
      importJobId: context.job.id,
      date: values.date,
      time: values.time,
      occurrence: r.occurrence,
      startsAt,
      businessDate: r.businessDate,
      durationMinutes: Math.max(1, Math.round((new Date(r.endsAt).getTime() - startsAt.getTime()) / 60_000)),
      partySize: r.partySize,
      status,
      history: r.history,
      seatId: r.action === 'create' ? r.tableId : null,
      zoneId: r.zoneId,
      guestId,
      contact: values.name ? { name: values.name, email: values.email, phone: values.phone } : null,
      language: pickLocale(values.language ? [values.language] : []) ?? 'nl',
      note: values.note,
      tags: values.reservationTags,
      cancelledAt:
        status === 'cancelled' ? cancelledAt(values.cancelledAt, startsAt, r.history, this.clock.now()) : null,
      reservationTypeId: chosenType(context.job.type_choice_json, values.time),
    };
    // FEAT-040: a booking that loses its table says in its note which one it had.
    const noted =
      values.keepTableName && values.areaOrTable && !r.history
        ? { note: [`Tafel in Zenchef: ${values.areaOrTable}`, values.note].filter(Boolean).join(' | ').slice(0, 1000) }
        : {};
    let created = await this.reservations.importWithin(
      trx,
      scope,
      input.seatId ? input : { ...input, ...noted },
      context.actor,
    );
    if ('clash' in created) {
      // The table was taken since the dry run: the dry run's choice decides (DR-103 c).
      if (context.occupancy === 'skip') return null;
      created = await this.reservations.importWithin(trx, scope, { ...input, ...noted, seatId: null }, context.actor);
      if ('clash' in created) return null;
    }
    await this.provenance(trx, scope, context.job, record, {
      entityType: 'reservation',
      entityId: created.id,
      action: 'created',
      externalId: values.externalId,
      before: null,
      after: null,
      versionAfter: created.version,
    });
    return created.id;
  }

  private async finishCommit(trx: Transaction<DB>, scope: TenantContext, job: JobRow): Promise<void> {
    const reconciliation = await this.reconcile(trx, job);
    const now = this.clock.now();
    await trx
      .updateTable('import_job')
      .set({
        status: 'committed',
        commit_finished_at: now,
        reconciliation_json: JSON.stringify(reconciliation),
        stop_reason: null,
        updated_at: now,
        version: job.version + 1,
      })
      .where('id', '=', job.id)
      .execute();
    const made = await provenanceCounts(trx, job.id);
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        actorType: 'staff',
        actorId: job.committed_by,
        action: 'import.committed',
        entityType: 'import_job',
        entityId: job.id,
        before: { status: 'committing' },
        after: {
          status: 'committed',
          guestsCreated: made('guest', 'created'),
          guestsUpdated: made('guest', 'updated'),
          guestsMerged: made('guest', 'merged'),
          reservationsCreated: made('reservation', 'created'),
          differences: reconciliation.differences,
        },
      },
      now,
    );
    // FEAT-027 (DR-178 e): the committed mapping becomes a learned template of the organisation.
    const learned = await learnTemplate(
      trx,
      { organisationId: scope.organisationId, locationId: locationOf(scope) },
      job.id,
      now,
    );
    if (learned.learned) {
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: locationOf(scope),
          actorType: 'staff',
          actorId: job.committed_by,
          action: 'import.template_learned',
          entityType: 'import_template',
          entityId: learned.templateId,
          before: learned.replaced ? { replaced: learned.replaced } : undefined,
          after: { version: learned.version, importJobId: job.id },
        },
        now,
      );
    }
  }

  /**
   * Source totals against what was written (IMPORT-008): the rows of the
   * run and what their plans called for, against the rows done and the
   * provenance of this job.
   */
  private async reconcile(trx: Transaction<DB>, job: JobRow): Promise<ImportReconciliation> {
    const records = await trx
      .selectFrom('import_record')
      .select(['result', 'group_key', 'guest_action', 'reservation_action', 'plan_json'])
      .where('import_job_id', '=', job.id)
      .where('run', '=', job.commit_run!)
      .execute();
    const groups = (action: string) =>
      new Set(records.filter((r) => r.guest_action === action).map((r) => r.group_key ?? '')).size;
    const updatedProfiles = new Set(
      records
        .filter((r) => r.guest_action === 'update')
        .map((r) => (r.plan_json as unknown as RowPlan['plan']).guest.guestId),
    ).size;
    const expected: Record<(typeof RECONCILIATION_ITEMS)[number], number> = {
      rows: records.length,
      guests_created: groups('new'),
      guests_updated: updatedProfiles,
      guests_merged: groups('merge'),
      reservations_created: records.filter(
        (r) => r.reservation_action === 'create' || r.reservation_action === 'create_without_table',
      ).length,
    };
    const made = await provenanceCounts(trx, job.id);
    const updatedRows = await trx
      .selectFrom('provenance')
      .select('entity_id')
      .distinct()
      .where('import_job_id', '=', job.id)
      .where('entity_type', '=', 'guest')
      .where('action', '=', 'updated')
      .execute();
    const actual: typeof expected = {
      rows: records.filter((r) => r.result !== null).length,
      guests_created: made('guest', 'created'),
      guests_updated: updatedRows.length,
      guests_merged: made('guest', 'merged'),
      reservations_created: made('reservation', 'created'),
    };
    const items = RECONCILIATION_ITEMS.map((item) => ({ item, expected: expected[item], actual: actual[item] }));
    return {
      checkedAt: this.clock.now().toISOString(),
      items,
      differences: items.filter((i) => i.expected !== i.actual).length,
    };
  }

  private async rollbackBatch(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    batchSize = COMMIT_BATCH,
  ): Promise<'more' | 'rolled_back' | 'rollback_incomplete' | 'noop'> {
    const job = await this.lockJob(trx, scope, id);
    if (job.status !== 'rolling_back' || !job.rolled_back_by) return 'noop';
    const items = await trx
      .selectFrom('provenance')
      .selectAll()
      .where('import_job_id', '=', id)
      .where('rolled_back_at', 'is', null)
      .orderBy('id', 'desc')
      .limit(batchSize)
      .execute();
    if (items.length === 0) return this.finishRollback(trx, scope, job);
    const actor: AuditActor = { actorType: 'staff', actorId: job.rolled_back_by };
    const ctx: RequestContext = { userId: job.rolled_back_by, scope, reach: 'all' };
    for (const item of items) {
      await sql`SAVEPOINT import_row`.execute(trx);
      let result: RollbackRowResult;
      let code: string | null;
      try {
        ({ result, code } = await this.rollbackItem(trx, scope, job, item, actor, ctx));
        await sql`RELEASE SAVEPOINT import_row`.execute(trx);
      } catch (error) {
        await sql`ROLLBACK TO SAVEPOINT import_row`.execute(trx);
        result = 'error';
        code = codeOf(error);
      }
      const now = this.clock.now();
      await trx
        .updateTable('provenance')
        .set({ rolled_back_at: now, rollback_result: result, rollback_code: code })
        .where('id', '=', item.id)
        .execute();
      const record = await trx
        .selectFrom('import_record')
        .select(['rollback_result'])
        .where('id', '=', item.import_record_id)
        .executeTakeFirstOrThrow();
      if (worse(result, record.rollback_result as RollbackRowResult | null)) {
        await trx
          .updateTable('import_record')
          .set({ rollback_result: result, rollback_code: code, updated_at: now })
          .where('id', '=', item.import_record_id)
          .execute();
      }
    }
    return 'more';
  }

  private async rollbackItem(
    trx: Transaction<DB>,
    scope: TenantContext,
    job: JobRow,
    item: ProvenanceRow,
    actor: AuditActor,
    ctx: RequestContext,
  ): Promise<{ result: RollbackRowResult; code: string | null }> {
    if (item.entity_type === 'reservation') {
      const result = await this.reservations.voidImported(
        trx,
        scope,
        item.entity_id,
        item.version_after,
        actor,
        job.id,
      );
      return { result, code: result === 'skipped' ? 'reservation_changed' : null };
    }
    if (item.action === 'created') {
      const result = await this.guests.archiveImported(
        trx,
        scope.organisationId,
        item.entity_id,
        item.version_after,
        job.id,
        actor,
      );
      // DR-187: a profile that stays live keeps no consent of this import (review 2026-12-19). DR-194 (j), Codex
      // round 2, point 3: an archived one neither. Its yes would otherwise stay the latest event of its email or
      // number, and the opt-out checks of the organisation (smsOptedOut, consentOptOuts) read archived profiles too.
      await this.guests.withdrawImportedConsent(trx, scope.organisationId, item.entity_id, actor, job.id);
      return { result, code: result === 'skipped' ? 'guest_changed' : null };
    }
    if (item.action === 'updated') {
      const result = await this.guests.revertImportedFill(
        trx,
        scope.organisationId,
        item.entity_id,
        item.version_after,
        (item.before_json ?? {}) as Record<string, unknown>,
        actor,
        job.id,
      );
      return { result, code: result === 'skipped' ? 'guest_changed' : null };
    }
    try {
      await this.merges.undoWithin(trx, ctx, item.merge_id!, `Rollback of import ${job.id}`);
      return { result: 'reverted', code: null };
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.code === 'MERGE_CHANGED_SINCE' ||
          error.code === 'MERGE_ALREADY_UNDONE' ||
          // ZC item 1: a merge audited before the late-cancellation counter is skipped and reported.
          error.code === 'MERGE_UNDO_LEGACY')
      ) {
        return { result: 'skipped', code: 'merge_changed' };
      }
      throw error;
    }
  }

  private async finishRollback(
    trx: Transaction<DB>,
    scope: TenantContext,
    job: JobRow,
  ): Promise<'rolled_back' | 'rollback_incomplete'> {
    const failed = await trx
      .selectFrom('provenance')
      .select('id')
      .where('import_job_id', '=', job.id)
      .where('rollback_result', '=', 'error')
      .limit(1)
      .executeTakeFirst();
    const status = failed ? 'rollback_incomplete' : 'rolled_back';
    const now = this.clock.now();
    // DR-194: what the import brought besides profiles goes with it: allergies and the source's history.
    await trx
      .deleteFrom('guest_allergy')
      .where('organisation_id', '=', scope.organisationId)
      .where('import_job_id', '=', job.id)
      .where('confirmed_at', 'is', null)
      .execute();
    await trx
      .updateTable('guest_location_data')
      .set((eb) => ({
        imported_bookings: null,
        imported_no_show: null,
        imported_source: null,
        imported_job_id: null,
        version: eb('version', '+', 1),
        updated_at: now,
      }))
      .where('organisation_id', '=', scope.organisationId)
      .where('imported_job_id', '=', job.id)
      .execute();
    await trx
      .updateTable('import_job')
      .set({
        status,
        rollback_finished_at: now,
        stop_reason: failed ? 'row_errors' : null,
        updated_at: now,
        version: job.version + 1,
      })
      .where('id', '=', job.id)
      .execute();
    const counts = await trx
      .selectFrom('provenance')
      .select(['rollback_result', (eb) => eb.fn.countAll<string>().as('n')])
      .where('import_job_id', '=', job.id)
      .groupBy('rollback_result')
      .execute();
    const count = (key: string) => Number(counts.find((c) => c.rollback_result === key)?.n ?? 0);
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        actorType: 'staff',
        actorId: job.rolled_back_by,
        action: 'import.rolled_back',
        entityType: 'import_job',
        entityId: job.id,
        before: { status: 'rolling_back' },
        after: {
          status,
          reverted: count('reverted'),
          skipped: count('skipped'),
          unchanged: count('unchanged'),
          failed: count('error'),
        },
        reason: job.rollback_reason ?? undefined,
      },
      now,
    );
    // FEAT-027: a rolled-back import unlearns the template it taught, so a wrong mapping is not reused.
    const unlearned = await retireLearnedFrom(trx, scope.organisationId, job.id, now);
    if (unlearned) {
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: locationOf(scope),
          actorType: 'staff',
          actorId: job.rolled_back_by,
          action: 'import.template_retired',
          entityType: 'import_template',
          entityId: unlearned,
          before: { status: 'active' },
          after: { status: 'retired', importJobId: job.id, cause: 'rollback' },
        },
        now,
      );
    }
    return status;
  }

  // --------------------------------------------------------------- report

  /** The import report (IMPORT-PIPELINE § Import report); rows that did not simply go through. */
  async report(scope: TenantContext, id: string): Promise<ImportReport> {
    // The location, read before the transaction: `resumable` checks it as the resume does.
    const location = await jobLocationOf(this.db, {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    return this.inScope(scope, async (trx) => {
      const job = await this.jobForReport(trx, scope, id);
      const run = job.commit_run ?? job.dry_run;
      const notThrough = trx
        .selectFrom('import_record')
        .where('import_job_id', '=', id)
        .where('run', '=', run)
        .where((eb) =>
          eb.or([
            eb('result', 'in', ['skipped', 'duplicate', 'error']),
            eb('rollback_result', 'in', ['skipped', 'error']),
            // Not committed yet: the reservations its plan leaves out.
            eb.and([eb('result', 'is', null), eb('reservation_action', 'in', ['skip', 'duplicate', 'error'])]),
          ]),
        );
      const rows = await notThrough
        .select([
          'row_number',
          'guest_action',
          'reservation_action',
          'result',
          'result_code',
          'rollback_result',
          'rollback_code',
          'plan_json',
          'normalised_json',
          (eb) =>
            eb
              .exists(
                eb
                  .selectFrom('provenance as p')
                  .innerJoin('reservation as r', 'r.id', 'p.entity_id')
                  .select('p.id')
                  .whereRef('p.import_job_id', '=', 'import_record.import_job_id')
                  .whereRef('p.import_record_id', '=', 'import_record.id')
                  .where('p.entity_type', '=', 'reservation')
                  .where('p.rollback_result', 'in', ['skipped', 'error'])
                  .where('r.booking_status', '!=', 'cancelled'),
              )
              .as('kept'),
        ])
        .orderBy('row_number')
        .limit(REPORT_ROWS)
        .execute();
      const total = await notThrough.select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow();
      const parts = await commitParts(trx, job, location);
      const mapping = await trx
        .selectFrom('import_mapping')
        .select(['source_column', 'target_field'])
        .where('import_job_id', '=', id)
        .where('mapping_version', '=', job.mapping_version)
        .orderBy('position')
        .execute();
      const started = job.commit_started_at;
      const ended = job.commit_finished_at ?? (job.status === 'committing' ? this.clock.now() : null);
      return {
        importId: id,
        filename: job.filename,
        sourceType: job.source_type as ImportSourceType,
        fileHash: job.file_hash,
        status: job.status as ImportJobStatus,
        mapping: {
          version: job.mapping_version,
          entries: mapping.map((m) => ({
            sourceColumn: m.source_column,
            targetField: m.target_field as TargetField | null,
          })),
        },
        preview: job.dry_run > 0 && job.counts_json ? ImportPreview.parse(job.counts_json) : null,
        commit: parts.commit,
        durationSeconds:
          started && ended ? Math.max(0, Math.round((ended.getTime() - started.getTime()) / 1000)) : null,
        reconciliation: parts.reconciliation,
        rollback: parts.rollback,
        rows: rows.map(reportRow),
        rowsTotal: Number(total.n),
      };
    });
  }

  /**
   * The report as CSV: every row of the run with its plan and its outcome —
   * codes only, never the guests' data; formula injection guarded (csv()).
   */
  async reportCsv(scope: TenantContext, id: string, userId: string): Promise<{ filename: string; body: Buffer }> {
    return this.inScope(scope, async (trx) => {
      const job = await this.jobForReport(trx, scope, id);
      // FEAT-019 item 8: the headers in the language of the staff member who downloads it.
      const user = await trx.selectFrom('user_').select('locale').where('id', '=', userId).executeTakeFirst();
      const locale = pickLocale(user ? [user.locale] : []) ?? 'nl';
      const rows = await trx
        .selectFrom('import_record')
        .select([
          'row_number',
          'guest_action',
          'reservation_action',
          'result',
          'result_code',
          'rollback_result',
          'rollback_code',
        ])
        .where('import_job_id', '=', id)
        .where('run', '=', job.commit_run ?? job.dry_run)
        .orderBy('row_number')
        .execute();
      const columns = ['row', 'guest_action', 'reservation_action', 'result', 'code', 'rollback', 'rollback_code'];
      const body = csv(
        columns,
        rows.map((r) => ({
          row: r.row_number,
          guest_action: r.guest_action,
          reservation_action: r.reservation_action,
          result: r.result,
          code: r.result_code,
          rollback: r.rollback_result,
          rollback_code: r.rollback_code,
        })),
        exportHeaders(locale, 'importReport', columns),
      );
      return { filename: `import-report-${id}.csv`, body };
    });
  }

  // -------------------------------------------------------------- helpers

  private async jobForReport(trx: Transaction<DB>, scope: TenantContext, id: string) {
    const job = await trx
      .selectFrom('import_job as j')
      .innerJoin('import_source as s', 's.import_job_id', 'j.id')
      .select([
        'j.id',
        'j.status',
        'j.filename',
        'j.source_type',
        'j.mapping_version',
        'j.dry_run',
        'j.counts_json',
        's.file_hash',
        ...JOB_COMMIT_COLUMNS,
      ])
      .where('j.organisation_id', '=', scope.organisationId)
      .where('j.location_id', '=', locationOf(scope))
      .where('j.id', '=', id)
      .executeTakeFirst();
    if (!job) throw ApiError.notFound();
    if (job.dry_run === 0) throw ApiError.conflict('IMPORT_NO_DRY_RUN', 'Run the dry run first.');
    return job;
  }

  private async lockJob(trx: Transaction<DB>, scope: TenantContext, id: string): Promise<JobRow> {
    const job = await trx
      .selectFrom('import_job as j')
      .innerJoin('import_source as s', 's.import_job_id', 'j.id')
      .select([
        'j.id',
        'j.status',
        'j.version',
        'j.dry_run',
        'j.resume_cursor',
        'j.occupancy_choice',
        'j.type_choice_json',
        'j.mapping_version',
        's.file_hash',
        's.part',
        ...JOB_COMMIT_COLUMNS,
      ])
      .where('j.organisation_id', '=', scope.organisationId)
      .where('j.location_id', '=', locationOf(scope))
      .where('j.id', '=', id)
      .forUpdate('j')
      .executeTakeFirst();
    if (!job) throw ApiError.notFound();
    return job;
  }

  /**
   * DR-189: when something in the file happened (the last activity). The
   * file's date in the past, read in the location's time zone when it has
   * none; otherwise (no date, unreadable, in the future) the moment of the import.
   */
  private async fileMoment(trx: Transaction<DB>, context: CommitContext, value: string | null): Promise<Date> {
    const now = this.clock.now();
    if (!value) return now;
    context.fileZone ??= (
      await trx
        .selectFrom('location')
        .select('timezone')
        .where('id', '=', locationOf(context.ctx.scope))
        .executeTakeFirstOrThrow()
    ).timezone;
    return importedInstant(value, context.fileZone, now);
  }

  private async enqueue(
    trx: Transaction<DB>,
    scope: TenantContext,
    key: 'importCommit' | 'importRollback',
    id: string,
  ): Promise<void> {
    if (!this.jobs) throw new Error('the job queue is not configured');
    await this.jobs.enqueue(trx, key, {
      scope: { organisationId: scope.organisationId, locationId: locationOf(scope) },
      payload: { importJobId: id },
      singletonKey: id,
    });
  }

  /** The profile an earlier row of the same group got (the first row of a group creates or merges it). */
  private async groupGuest(trx: Transaction<DB>, job: JobRow, group: string | null): Promise<string | null> {
    if (!group) return null;
    const earlier = await trx
      .selectFrom('import_record')
      .select('guest_id')
      .where('import_job_id', '=', job.id)
      .where('run', '=', job.commit_run!)
      .where('group_key', '=', group)
      .where('guest_id', 'is not', null)
      .limit(1)
      .executeTakeFirst();
    return earlier?.guest_id ?? null;
  }

  /**
   * DR-187: records the file's yes, dated by the file when that date is in the
   * past (consentInstant), otherwise by the moment of the import. A yes never
   * overrides an opt-out of the same email or number on any profile (review
   * 2026-12-19; consentOptOuts), unless the file dates it after that no
   * (DR-194, Codex review of e960dd01, point 1: dated ones are checked too):
   * it is then not recorded, and the dry run gave the row `consent_opted_out`.
   */
  private async recordFileConsent(
    trx: Transaction<DB>,
    scope: TenantContext,
    context: CommitContext,
    guestId: string,
    kind: 'marketing' | 'marketing_sms' | 'review_email' | 'review_sms',
    value: string | null,
    contacts: ConsentContacts,
  ): Promise<void> {
    const now = this.clock.now();
    const at = value ? consentInstant(value, await this.zone(trx, context), now) : null;
    // DR-194 (h), the lead 2026-12-20: a review yes against the review opt-outs of its contact.
    const optOuts = await consentOptOuts(
      trx,
      scope.organisationId,
      contacts,
      kind === 'review_email' || kind === 'review_sms' ? 'review' : 'marketing',
    );
    for (const optedOutAt of [...optOuts.emails.values(), ...optOuts.phones.values()]) {
      if (optOutBars(at, optedOutAt)) return;
    }
    await this.guests.recordImportedConsent(
      trx,
      scope.organisationId,
      guestId,
      kind,
      at ?? now,
      context.actor,
      context.job.id,
    );
  }

  /** The location's time zone, read once per batch (DR-187: a consent date without an offset is local). */
  private async zone(trx: Transaction<DB>, context: CommitContext): Promise<string> {
    context.zone ??= (
      await trx
        .selectFrom('location')
        .select('timezone')
        .where('id', '=', locationOf(context.ctx.scope))
        .executeTakeFirstOrThrow()
    ).timezone;
    return context.zone;
  }

  /** DR-187: the email of the profile a row's consent would reach, as stored after the row's own fill. */
  private async profileEmail(trx: Transaction<DB>, scope: TenantContext, guestId: string): Promise<string | null> {
    const row = await trx
      .selectFrom('guest')
      .select('email')
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', guestId)
      .executeTakeFirst();
    return row?.email ?? null;
  }

  /**
   * DR-189: the profile's phone when it is the row's phone, else null. The
   * profile stores the number in E.164, read in the organisation's country
   * (DR-52); a number the row gives that cannot be read that way is not the
   * profile's.
   */
  private async ownPhone(
    trx: Transaction<DB>,
    scope: TenantContext,
    guestId: string,
    phone: string | null,
  ): Promise<string | null> {
    if (!phone) return null;
    const row = await trx
      .selectFrom('guest')
      .innerJoin('organisation', 'organisation.id', 'guest.organisation_id')
      .select(['guest.phone', 'organisation.country'])
      .where('guest.organisation_id', '=', scope.organisationId)
      .where('guest.id', '=', guestId)
      .executeTakeFirst();
    if (!row?.phone) return null;
    const read = normalisePhone(phone, row.country);
    return read.ok && read.e164 === row.phone ? row.phone : null;
  }

  /**
   * DR-194: what a new profile gets besides its fields: the source's own
   * booking count and no-show flag at the import's location (kept apart from
   * our counts, as given) and, only with the dry run's dietary permission, the
   * allergies, unconfirmed. Both name the import, whose rollback removes them.
   */
  private async importedHistory(
    trx: Transaction<DB>,
    scope: TenantContext,
    context: CommitContext,
    guestId: string,
    values: RowValues,
    plan: RowPlan['plan']['guest'],
  ): Promise<void> {
    const { job } = context;
    const bookings = values.importedBookings ?? null;
    const noShow = values.importedNoShow ?? null;
    if (bookings !== null || noShow !== null) {
      const platform = await trx
        .selectFrom('import_job')
        .select('source_platform')
        .where('id', '=', job.id)
        .executeTakeFirst();
      const imported = {
        imported_bookings: bookings,
        imported_no_show: noShow,
        imported_source: platform?.source_platform ?? null,
        imported_job_id: job.id,
      };
      await trx
        .insertInto('guest_location_data')
        .values({
          guest_id: guestId,
          organisation_id: scope.organisationId,
          location_id: locationOf(scope),
          ...imported,
        })
        .onConflict((oc) => oc.columns(['guest_id', 'location_id']).doUpdateSet(imported))
        .execute();
    }
    const allergens = values.allergens ?? [];
    if (plan.allergy && (allergens.length > 0 || values.allergyText)) {
      await trx
        .insertInto('guest_allergy')
        .values({
          guest_id: guestId,
          organisation_id: scope.organisationId,
          allergens,
          text: values.allergyText ?? null,
          source: 'import',
          import_job_id: job.id,
        })
        .onConflict((oc) => oc.column('guest_id').doNothing())
        .execute();
    }
  }

  /** A reservation with this number already imported into the location and not rolled back. */
  private async importedBefore(trx: Transaction<DB>, scope: TenantContext, externalId: string): Promise<boolean> {
    const found = await trx
      .selectFrom('provenance')
      .select('id')
      .where('organisation_id', '=', scope.organisationId)
      .where('location_id', '=', locationOf(scope))
      .where('entity_type', '=', 'reservation')
      .where('external_id', '=', externalId)
      .where('rolled_back_at', 'is', null)
      .limit(1)
      .executeTakeFirst();
    return found !== undefined;
  }

  /**
   * The numbers of this batch whose reservation an earlier import made and the guest still has: not rolled back, or
   * left as it is by the rollback because staff changed it since (or its rollback failed). The same file again must
   * not make a second one (review 2026-12-24, 83-1). One scan per batch, because the index on the number covers only
   * what was not rolled back; those are read here too, so a rollback that ends during the batch opens no gap.
   */
  private async importedNumbers(
    trx: Transaction<DB>,
    scope: TenantContext,
    records: readonly CommitRecord[],
  ): Promise<Set<string>> {
    const numbers = records.flatMap(
      (record) => (record.normalised_json as Partial<RowValues> | null)?.externalId ?? [],
    );
    if (numbers.length === 0) return new Set();
    const found = await trx
      .selectFrom('provenance as p')
      .select('p.external_id')
      .where('p.organisation_id', '=', scope.organisationId)
      .where('p.location_id', '=', locationOf(scope))
      .where('p.entity_type', '=', 'reservation')
      .where('p.external_id', 'in', numbers)
      .where((eb) =>
        eb.or([
          eb('p.rolled_back_at', 'is', null),
          eb.and([
            eb('p.rollback_result', 'in', ['skipped', 'error']),
            eb.exists(eb.selectFrom('reservation as r').select('r.id').whereRef('r.id', '=', 'p.entity_id')),
          ]),
        ]),
      )
      .execute();
    return new Set(found.flatMap((row) => row.external_id ?? []));
  }

  /**
   * One provenance row per profile the job filled: the values before stay
   * those before the first fill. A profile this job created keeps its one
   * `created` row with the new version, so its rollback still archives it.
   */
  private async recordFill(
    trx: Transaction<DB>,
    scope: TenantContext,
    job: JobRow,
    record: CommitRecord,
    guestId: string,
    filled: { before: Record<string, unknown>; after: Record<string, unknown>; version: number },
  ): Promise<void> {
    const own = await trx
      .updateTable('provenance')
      .set({ version_after: filled.version })
      .where('import_job_id', '=', job.id)
      .where('entity_type', '=', 'guest')
      .where('entity_id', '=', guestId)
      .where('action', '=', 'created')
      .where('rolled_back_at', 'is', null)
      .returning('id')
      .execute();
    if (own.length > 0) return;
    const existing = await trx
      .selectFrom('provenance')
      .select(['id', 'before_json', 'after_json'])
      .where('import_job_id', '=', job.id)
      .where('entity_type', '=', 'guest')
      .where('entity_id', '=', guestId)
      .where('action', '=', 'updated')
      .where('rolled_back_at', 'is', null)
      .executeTakeFirst();
    if (!existing) {
      await this.provenance(trx, scope, job, record, {
        entityType: 'guest',
        entityId: guestId,
        action: 'updated',
        externalId: null,
        before: filled.before,
        after: filled.after,
        versionAfter: filled.version,
      });
      return;
    }
    await trx
      .updateTable('provenance')
      .set({
        before_json: JSON.stringify({ ...filled.before, ...(existing.before_json as Record<string, unknown>) }),
        after_json: JSON.stringify({ ...(existing.after_json as Record<string, unknown>), ...filled.after }),
        version_after: filled.version,
      })
      .where('id', '=', existing.id)
      .execute();
  }

  private async provenance(
    trx: Transaction<DB>,
    scope: TenantContext,
    job: JobRow,
    record: CommitRecord,
    entry: {
      entityType: 'guest' | 'reservation';
      entityId: string;
      action: 'created' | 'updated' | 'merged';
      externalId: string | null;
      before: Record<string, unknown> | null;
      after: Record<string, unknown> | null;
      versionAfter: number;
      mergeId?: string;
    },
  ): Promise<void> {
    await trx
      .insertInto('provenance')
      .values({
        organisation_id: scope.organisationId,
        location_id: locationOf(scope),
        import_job_id: job.id,
        import_record_id: record.id,
        source_row: record.row_number,
        entity_type: entry.entityType,
        entity_id: entry.entityId,
        action: entry.action,
        external_system: entry.externalId ? 'import' : null,
        external_id: entry.externalId,
        mapping_version: job.mapping_version,
        before_json: entry.before ? JSON.stringify(entry.before) : null,
        after_json: entry.after ? JSON.stringify(entry.after) : null,
        version_after: entry.versionAfter,
        merge_id: entry.mergeId ?? null,
        created_at: this.clock.now(),
      })
      .execute();
  }
}

/** Test seams of the job runs: stop as an interruption would, smaller batches. */
interface BatchOptions {
  stopAfterBatches?: number;
  batchSize?: number;
}

const JOB_COMMIT_COLUMNS = [
  'j.commit_run',
  'j.committed_by',
  'j.commit_started_at',
  'j.commit_finished_at',
  'j.stop_reason',
  'j.reconciliation_json',
  'j.rolled_back_by',
  'j.rollback_reason',
  'j.rollback_started_at',
  'j.rollback_finished_at',
] as const;

type JobRow = CommitColumns & {
  /** FEAT-040: the reservation types chosen for the list. */
  type_choice_json?: unknown;
  version: number;
  dry_run: number;
  resume_cursor: number;
  occupancy_choice: string | null;
  mapping_version: number;
  file_hash: string;
  part: string | null;
};

/** FEAT-040: the type chosen for the list, by the arrival's local time. */
function chosenType(json: unknown, time: string): string | null {
  if (!json) return null;
  const choice = ImportTypeChoice.parse(json);
  return time < choice.splitAt ? choice.beforeTypeId : choice.fromTypeId;
}

interface CommitContext {
  job: JobRow;
  /** The location's time zone, read once per batch when a date from the file needs it (DR-189). */
  fileZone?: string;
  actor: AuditActor;
  ctx: RequestContext;
  occupancy: OccupancyChoice;
  /** The numbers of this batch that an earlier import already made (importedNumbers). */
  imported: ReadonlySet<string>;
  /** The location's time zone, read once per batch when a consent date needs it (DR-187). */
  zone?: string;
}

interface CommitRecord {
  id: string;
  row_number: number;
  group_key: string | null;
  normalised_json: unknown;
  plan_json: unknown;
  occurrence: string | null;
}

type ProvenanceRow = {
  id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  version_after: number;
  before_json: unknown;
  merge_id: string | null;
  import_record_id: string;
};

/** DR-194: review consent checks no opt-out of other profiles (a withdrawal is respected when sending). */

function ids(guest: { guestId: string | null }, reservationId: string | null) {
  return { guestId: guest.guestId, reservationId };
}

/** A row's error as a code: the API error's code, never its message or data. */
function codeOf(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = error.details?.[0]?.code;
    const raw = (error.code === 'validation_failed' && detail ? detail : error.code).toLowerCase();
    const code = raw.replace(/[^a-z_]/g, '_').slice(0, 60);
    return code || 'error';
  }
  return 'unexpected_error';
}

const SEVERITY: Record<RollbackRowResult, number> = { unchanged: 0, reverted: 1, skipped: 2, error: 3 };
function worse(next: RollbackRowResult, current: RollbackRowResult | null): boolean {
  return current === null || SEVERITY[next] > SEVERITY[current];
}

/**
 * When a cancelled reservation was cancelled: the file's moment when it
 * carries an offset (never read in the server's zone; ADR 0016), otherwise
 * the arrival for history and the commit's time for a future booking.
 */
function cancelledAt(value: string | null, startsAt: Date, history: boolean, now: Date): Date {
  if (value && /(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    const at = new Date(value);
    if (!Number.isNaN(at.getTime())) return at;
  }
  return history ? startsAt : now;
}

function reportRow(r: {
  row_number: number;
  guest_action: string;
  reservation_action: string;
  result: string | null;
  result_code: string | null;
  rollback_result: string | null;
  rollback_code: string | null;
  plan_json: unknown;
  normalised_json: unknown;
  kept: unknown;
}): ImportReportRow {
  const plan = r.plan_json as { issues?: RowIssue[] } | null;
  // An anonymised guest's row keeps no values (eraseGuestTraces).
  const values = r.normalised_json as Partial<RowValues>;
  const { date = null, time = null, partySize = null, name = null } = values;
  return {
    rowNumber: r.row_number,
    guestAction: r.guest_action as GuestAction,
    reservationAction: r.reservation_action as ReservationAction,
    result: r.result as ImportRowResult | null,
    code: r.result_code,
    rollback: r.rollback_result as RollbackRowResult | null,
    rollbackCode: r.rollback_code,
    issues: plan?.issues ?? [],
    booking: date || time || partySize !== null ? { date, time, partySize, name } : null,
    kept: r.kept === true,
  };
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The import was changed meanwhile; reload and try again.');
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('import routes are location-scoped');
  return scope.locationId;
}
