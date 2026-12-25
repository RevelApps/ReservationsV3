import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  AiSourceRecognition,
  IMPORT_LIMITS,
  ImportNote,
  SOURCE_THRESHOLD,
  type DryRunImportRequest,
  EXCEPTION_CAUSES,
  type ExceptionCause,
  type ExceptionItem,
  type IdentityResolution,
  type ImportExceptions,
  type ImportExceptionsQuery,
  ImportPreview,
  type OccupancyChoice,
  type ResolveImportRequest,
  type RowIssue,
  type ImportAiOutcome,
  type ImportAiRejection,
  type ImportFailure,
  type ImportJob,
  type ImportJobList,
  type ImportJobStatus,
  type ImportJobSummary,
  type ImportMapping,
  type ImportSourceType,
  type MapImportRequest,
  type MappingEntry,
  type MappingIssue,
  missingFields,
  MULTI_COLUMN_FIELDS,
  SourceSchema,
  type TargetField,
  type ValueMapping,
} from '@guestit/contracts';
import {
  checkValueMappings,
  isHeldValue,
  type ColumnChoice,
  computePreview,
  FILL_NOTICES,
  type FillRow,
  type GroupDecision,
  type GroupStart,
  importedInstant,
  loadFillProfiles,
  markNotFilled,
  mergedFillProfile,
  noticesOf,
  planRow,
  type RecordFacts,
  type RowValues,
  categoriesOf,
  detectUpload,
  evaluateMapping,
  expandZip,
  partsOf,
  pdfPages,
  readServiceList,
  ServiceListError,
  ImportFileError,
  insertMapping,
  JobQueue,
  type ObjectStore,
  loadDocument,
  NeedsExtractionError,
  jobLocationOf,
  type JobLocation,
  DEPENDENCIES_KEY,
  dependenciesOf,
  lockBatch,
  otherLocationColumns,
} from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { z } from 'zod';
import { jsonBuildObject } from 'kysely/helpers/postgres';
import { checkReservationType } from '../reservation-types/reservation-type-records';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { PermissionChecker } from '../tenancy/access';
import { assertNotErased, COMMIT_STATES, commitParts, sourceErasedRefused } from './import-commit.records';
import { ScopedRepository } from '../tenancy/scoped-repository';

export const IMPORT_STORE = Symbol('IMPORT_STORE');

/** The jobs listed on the import screen. */
const LIST_LIMIT = 50;

/**
 * Import jobs (block B23; AIMIG-001..004; DR-101). Upload: the bytes decide
 * the format (old .xls is refused), the file goes to private storage and the
 * job and its source are written in one transaction. Analyze: queues the
 * worker job; the AI layer runs only there. Map: a person's mapping, checked
 * against the allowlist and the file's columns and on the sample, stored as
 * a new append-only mapping version. Every mutation is version-checked and
 * audited; out of scope is 404. Nothing here creates a guest or a reservation.
 */
@Injectable()
export class ImportService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(JobQueue) private readonly jobs: JobQueue | null,
    @Inject(IMPORT_STORE) private readonly store: ObjectStore | null,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
  ) {
    super(database);
  }

  /**
   * The upload (block B23; FEAT-027 part 4): the bytes decide the format. A
   * ZIP file's entries, a workbook's sheets with data and the tables of an
   * HTML, Word or SQL file each become a job of one batch; several files
   * uploaded together join a batch with `batchId`. Nothing is read further
   * here: the analysis does that in the worker.
   */
  async upload(
    scope: TenantContext,
    bytes: Buffer,
    filename: string | null,
    userId: string,
    options: { batchId?: string; group?: boolean; serviceList?: boolean } = {},
  ): Promise<ImportJob> {
    const locationId = locationOf(scope);
    const store = this.storeOrOff();
    if (bytes.length === 0) throw problem(HttpStatus.UNPROCESSABLE_ENTITY, 'IMPORT_EMPTY', 'The file is empty.');
    const name = cleanFilename(filename);
    const kind = detectUpload(bytes, name);
    if (kind === 'doc') {
      throw problem(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'IMPORT_DOC',
        'Old Word files (.doc) cannot be read; save the file as .docx or PDF and upload it again.',
      );
    }
    if (kind === 'unknown') {
      throw problem(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'IMPORT_TYPE', 'This kind of file cannot be imported.');
    }

    if (options.serviceList) await refuseOtherThanServiceList(bytes, kind);

    // The files: the upload itself, or a ZIP file's entries (each judged by its own bytes).
    let files: { name: string | null; bytes: Buffer; type: ImportSourceType }[];
    let notes: ImportNote[] = [];
    if (kind === 'zip') {
      let expanded;
      try {
        expanded = expandZip(bytes);
      } catch (error) {
        if (error instanceof ImportFileError) {
          throw problem(HttpStatus.UNPROCESSABLE_ENTITY, 'IMPORT_ZIP', 'The ZIP file cannot be opened safely.');
        }
        throw error;
      }
      notes = expanded.notes;
      let unusable = 0;
      files = expanded.files.flatMap((file) => {
        const type = detectUpload(file.bytes, file.name);
        if (type === 'zip' || type === 'doc' || type === 'unknown') {
          unusable += 1;
          return [];
        }
        return [{ name: file.name, bytes: file.bytes, type }];
      });
      if (unusable > 0) {
        const skipped = notes.find((note) => note.code === 'zip_entry_skipped');
        notes = [
          ...notes.filter((note) => note.code !== 'zip_entry_skipped'),
          { code: 'zip_entry_skipped', count: (skipped?.count ?? 0) + unusable },
        ];
      }
      if (files.length === 0) {
        throw problem(HttpStatus.UNPROCESSABLE_ENTITY, 'IMPORT_ZIP_EMPTY', 'The ZIP file holds no file to import.');
      }
    } else files = [{ name, bytes, type: kind }];

    // The parts: one job per sheet, table or SQL table (at most IMPORT_LIMITS.parts).
    const parts: { file: (typeof files)[number]; part: string | null; label: string | null }[] = [];
    for (const file of files) {
      const found = await partsOf(file.bytes, file.type).catch(() => null);
      const inZip = kind === 'zip' ? file.name : null;
      if (found) for (const part of found) parts.push({ file, part, label: inZip ? `${inZip} › ${part}` : part });
      else parts.push({ file, part: null, label: inZip });
    }
    const jobs = parts.slice(0, IMPORT_LIMITS.parts);

    const now = this.clock.now();
    const grouped = Boolean(options.batchId || options.group) || jobs.length > 1 || kind === 'zip';
    const stored: string[] = [];
    let firstId: string | null = null;
    try {
      await this.inScope(scope, async (trx) => {
        let batchId: string | null = null;
        let index = 0;
        if (options.batchId) {
          const batch = await trx
            .selectFrom('import_batch')
            .select('id')
            .where('organisation_id', '=', scope.organisationId)
            .where('location_id', '=', locationId)
            .where('id', '=', options.batchId)
            .executeTakeFirst();
          if (!batch) throw invalid('IMPORT_BATCH', 'batchId', 'This upload does not exist.');
          batchId = batch.id;
          // DR-194 (k), Codex delta on e5b4df9b, point 3: no file joins a batch that anonymisation erased (the
          // batch's jobs FOR UPDATE in id order, as erasure locks them).
          const members = await trx
            .selectFrom('import_job')
            .select('erased_at')
            .where('batch_id', '=', batchId)
            .orderBy('id')
            .forUpdate()
            .execute();
          if (members.some((m) => m.erased_at !== null)) throw sourceErasedRefused();
          const count = await trx
            .selectFrom('import_job')
            .select((eb) => eb.fn.countAll<string>().as('n'))
            .where('batch_id', '=', batchId)
            .executeTakeFirstOrThrow();
          index = Number(count.n);
        } else if (grouped) {
          const batch = await trx
            .insertInto('import_batch')
            .values({
              organisation_id: scope.organisationId,
              location_id: locationId,
              kind: kind === 'zip' ? 'zip' : jobs.length > 1 ? 'parts' : 'files',
              filename: name,
              created_by: userId,
              created_at: now,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          batchId = batch.id;
        }
        for (const [k, job] of jobs.entries()) {
          const { rows } = await sql<{ id: string }>`SELECT app_uuid_v7() AS id`.execute(trx);
          const id = rows[0]!.id;
          firstId ??= id;
          const key = `imports/org/${scope.organisationId}/loc/${locationId}/${id}`;
          await store.put('quarantine', key, job.file.bytes, 'application/octet-stream');
          stored.push(key);
          const hash = createHash('sha256').update(job.file.bytes).digest('hex');
          const part = batchId ? (job.label ?? (options.batchId || options.group ? name : null)) : null;
          await trx
            .insertInto('import_job')
            .values({
              id,
              organisation_id: scope.organisationId,
              location_id: locationId,
              created_by: userId,
              source_type: job.file.type,
              filename: job.file.name ? cleanFilename(job.file.name) : name,
              status: 'uploaded',
              batch_id: batchId,
              batch_part: part ? part.slice(0, 200) : null,
              batch_index: batchId ? index + k : null,
              created_at: now,
              updated_at: now,
            })
            .execute();
          await trx
            .insertInto('import_source')
            .values({
              organisation_id: scope.organisationId,
              location_id: locationId,
              import_job_id: id,
              source_type: job.file.type,
              file_ref: key,
              file_hash: hash,
              size_bytes: job.file.bytes.length,
              part: job.part,
              notes_json: JSON.stringify(k === 0 ? notes : []),
              created_at: now,
            })
            .execute();
          await this.audit.tenant(
            trx,
            {
              organisationId: scope.organisationId,
              locationId,
              actorType: 'staff',
              actorId: userId,
              action: 'import.uploaded',
              entityType: 'import_job',
              entityId: id,
              after: {
                sourceType: job.file.type,
                sizeBytes: job.file.bytes.length,
                sha256: hash,
                filename: name,
                batchId,
                part: job.part,
              },
            },
            now,
          );
        }
      });
    } catch (error) {
      // Never leave a stored file without its job.
      for (const key of stored) await store.remove('quarantine', key).catch(() => undefined);
      throw error;
    }
    return this.get(scope, firstId!);
  }

  /**
   * FEAT-027 (DR-178 b): the person allows this document's original content to
   * be sent to the AI layer, once, for this import; the analysis runs again.
   */
  async extract(scope: TenantContext, id: string, version: number, userId: string): Promise<ImportJob> {
    const locationId = locationOf(scope);
    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, id, true);
      checkVersion(row.version, version);
      if (row.status !== 'awaiting_consent') {
        throw ApiError.conflict('IMPORT_STATUS', 'This import is not waiting for permission to read a document.');
      }
      await trx
        .updateTable('import_job')
        .set({
          status: 'analyzing',
          extraction_consent_by: userId,
          extraction_consent_at: now,
          updated_at: now,
          version: row.version + 1,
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
          action: 'import.extraction_consented',
          entityType: 'import_job',
          entityId: id,
          before: { status: row.status },
          after: { status: 'analyzing', sourceType: row.source_type },
        },
        now,
      );
      if (!this.jobs) throw new Error('the job queue is not configured');
      await this.jobs.enqueue(trx, 'importAnalyze', {
        scope: { organisationId: scope.organisationId, locationId },
        payload: { importJobId: id },
        singletonKey: id,
      });
      return this.detail(trx, await this.row(trx, scope, id));
    });
  }

  /** FEAT-027: stop an import before its commit; nothing has been written, the history stays. */
  async cancel(scope: TenantContext, id: string, version: number, userId: string): Promise<ImportJob> {
    const locationId = locationOf(scope);
    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, id, true);
      checkVersion(row.version, version);
      refuseCommitted(row.status);
      if (!CANCELLABLE.has(row.status)) {
        throw ApiError.conflict('IMPORT_STATUS', 'This import can no longer be cancelled.');
      }
      await trx
        .updateTable('import_job')
        .set({
          status: 'cancelled',
          cancelled_by: userId,
          cancelled_at: now,
          updated_at: now,
          version: row.version + 1,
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
          action: 'import.cancelled',
          entityType: 'import_job',
          entityId: id,
          before: { status: row.status },
          after: { status: 'cancelled' },
        },
        now,
      );
      return this.detail(trx, await this.row(trx, scope, id));
    });
  }

  async list(scope: TenantContext): Promise<ImportJobList> {
    const locationId = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const rows = await this.rows(trx, scope)
        .where('j.location_id', '=', locationId)
        .orderBy('j.created_at', 'desc')
        .orderBy('j.id', 'desc')
        .limit(LIST_LIMIT)
        .execute();
      const batches = await this.batchJobs(
        trx,
        rows.flatMap((row) => (row.batch_id ? [row.batch_id] : [])),
      );
      const items: ImportJobSummary[] = [];
      for (const row of rows) items.push(summaryOf(row, await this.sameFileAs(trx, row), batches));
      return { items };
    });
  }

  async get(scope: TenantContext, id: string): Promise<ImportJob> {
    // DR-194 (D1): the location, read before the transaction — `resumable` checks it as the resume does.
    const location = await jobLocationOf(this.db, {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    return this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, id);
      return this.detail(trx, row, location);
    });
  }

  async analyze(scope: TenantContext, id: string, version: number, userId: string): Promise<ImportJob> {
    const locationId = locationOf(scope);
    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, id, true);
      checkVersion(row.version, version);
      refuseCommitted(row.status);
      await assertNotErased(trx, id);
      if (row.status === 'analyzing') throw ApiError.conflict('IMPORT_BUSY', 'The file is being analysed.');
      if (row.status === 'failed') {
        throw ApiError.conflict('IMPORT_FAILED', 'This file could not be read; upload a corrected file.');
      }
      if (row.status === 'validating') throw ApiError.conflict('IMPORT_BUSY', 'The dry run is running.');
      if (!['uploaded', 'analyzed', 'mapped', 'validated'].includes(row.status)) {
        throw ApiError.conflict('IMPORT_STATUS', 'This import can no longer be analysed.');
      }
      await trx
        .updateTable('import_job')
        .set({ status: 'analyzing', updated_at: now, version: row.version + 1 })
        .where('id', '=', id)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId,
          actorType: 'staff',
          actorId: userId,
          action: 'import.analysis_requested',
          entityType: 'import_job',
          entityId: id,
          before: { status: row.status },
          after: { status: 'analyzing' },
        },
        now,
      );
      if (!this.jobs) throw new Error('the job queue is not configured');
      await this.jobs.enqueue(trx, 'importAnalyze', {
        scope: { organisationId: scope.organisationId, locationId },
        payload: { importJobId: id },
        singletonKey: id,
      });
      return this.detail(trx, await this.row(trx, scope, id));
    });
  }

  async map(scope: TenantContext, id: string, body: MapImportRequest, userId: string): Promise<ImportJob> {
    const locationId = locationOf(scope);
    const store = this.storeOrOff();
    const before = await this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, id);
      checkVersion(row.version, body.version);
      refuseCommitted(row.status);
      // DR-194 (k): never load the source of an erased job (checked again under the write lock).
      await assertNotErased(trx, id);
      if (!MAPPABLE.has(row.status)) {
        throw ApiError.conflict('IMPORT_NOT_ANALYZED', 'Map the columns once the file has been analysed.');
      }
      return row;
    });
    const schema = SourceSchema.parse(before.schema_json);
    const columns = schema.columns.map((column) => column.name);
    // DR-194 (D1): a bookings column of another location can only be ignored, also by hand. Codex review of
    // 3cc150ad: computed again from the names and the job's location, also for a job analysed before the flag.
    const otherLocation = otherLocationColumns(
      columns,
      await jobLocationOf(this.db, { organisationId: scope.organisationId, locationId }),
    );
    for (const column of schema.columns) if (column.otherLocation) otherLocation.add(column.name);

    // The person's choices: known columns, each once; a target field at most once; value mappings that fit.
    const chosen = new Map<string, TargetField | null>();
    const targets = new Set<string>();
    for (const mapping of body.mappings) {
      if (!columns.includes(mapping.sourceColumn)) {
        throw invalid('IMPORT_UNKNOWN_COLUMN', 'mappings', 'The file has no such column.');
      }
      if (chosen.has(mapping.sourceColumn)) {
        throw invalid('IMPORT_DUPLICATE_COLUMN', 'mappings', 'Each column can be mapped once.');
      }
      if (mapping.targetField && otherLocation.has(mapping.sourceColumn)) {
        throw invalid(
          'IMPORT_OTHER_LOCATION_COLUMN',
          'mappings',
          'The bookings of another location can only be left out of this import.',
        );
      }
      if (mapping.targetField) {
        // DR-189 (part 2): only a note-line field may take several columns.
        if (targets.has(mapping.targetField) && !MULTI_COLUMN_FIELDS.includes(mapping.targetField)) {
          throw invalid('IMPORT_DUPLICATE_TARGET', 'mappings', 'Each field can be the target of one column only.');
        }
        targets.add(mapping.targetField);
      }
      chosen.set(mapping.sourceColumn, mapping.targetField);
    }
    const current = await this.inScope(scope, (trx) => this.mappingRows(trx, id, before.mapping_version));
    const proposed = new Map(current.map((row) => [row.source_column, row]));
    const choices: (ColumnChoice & { keptAi: boolean; keptOrigin: 'ai' | 'template' | null })[] = columns.map(
      (column) => {
        const target = chosen.get(column) ?? null;
        const ai = proposed.get(column);
        // An AI or template proposal the person kept stays marked as such (FEAT-027: templates too).
        const keptAi = Boolean(
          ai && (ai.origin === 'ai' || ai.origin === 'template') && ai.target_field === target && target !== null,
        );
        return {
          sourceColumn: column,
          targetField: target,
          confidence: keptAi && ai!.confidence !== null ? Number(ai!.confidence) : null,
          rationale: keptAi ? ai!.rationale : null,
          keptAi,
          keptOrigin: keptAi ? (ai!.origin as 'ai' | 'template') : null,
        };
      },
    );
    if (!checkValueMappings(choices, body.valueMappings)) {
      throw invalid(
        'IMPORT_VALUE_MAPPING',
        'valueMappings',
        'A value can only be mapped onto an allowed value of a status, language, salutation or guest status column.',
      );
    }

    // The checks on the sample read the stored file again: the same readers as the analysis.
    let document;
    try {
      document = await loadDocument(store, before);
    } catch (error) {
      if (error instanceof ImportFileError || error instanceof NeedsExtractionError) document = null;
      else throw error;
    }
    if (!document)
      throw ApiError.conflict('IMPORT_FILE_MISSING', 'The uploaded file is no longer available; upload it again.');
    const nextVersion = before.mapping_version + 1;
    // DR-178 (i), Codex review of 47f3fb14: a value the AI's answer held for the person keeps waiting while
    // the column keeps its field, until the person maps that value.
    const given = new Set(
      body.valueMappings.map((m) => `${m.sourceColumn}\u0000${m.sourceValue.trim().toLowerCase()}`),
    );
    const held = current.flatMap((row) =>
      row.target_field !== null && chosen.get(row.source_column) === row.target_field
        ? (row.value_mappings_json as unknown as ValueMapping[]).filter(
            (m) => isHeldValue(m) && !given.has(`${m.sourceColumn}\u0000${m.sourceValue.trim().toLowerCase()}`),
          )
        : [],
    );
    const evaluated = evaluateMapping(document, schema, choices, [...body.valueMappings, ...held], 'manual', {
      country: before.country,
      version: nextVersion,
    });
    const mapping: ImportMapping = {
      ...evaluated,
      entries: evaluated.entries.map((entry, index) =>
        choices[index]!.keptOrigin ? { ...entry, origin: choices[index]!.keptOrigin! } : entry,
      ),
    };

    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      // DR-194 (D1; Codex review of 68096c27): the files of the batch are held, in the commit worker's order, and
      // none is remapped while a file of the batch is queued or committing (its dry run read them).
      if ((await lockBatch(trx, id)).committing) {
        throw ApiError.conflict(
          'IMPORT_BATCH_COMMITTING',
          'A file of this upload is being imported; change the mapping once it is done.',
        );
      }
      const row = await this.row(trx, scope, id, true);
      // Checked again under the row lock: another save or an analysis may have finished in between.
      checkVersion(row.version, body.version);
      await assertNotErased(trx, id);
      if (row.mapping_version !== before.mapping_version || !MAPPABLE.has(row.status)) {
        throw stale();
      }
      await insertMapping(
        trx,
        { organisationId: scope.organisationId, locationId },
        id,
        mapping,
        row.model_version,
        userId,
        now,
      );
      await trx
        .updateTable('import_job')
        .set({ status: 'mapped', mapping_version: nextVersion, updated_at: now, version: row.version + 1 })
        .where('id', '=', id)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId,
          actorType: 'staff',
          actorId: userId,
          action: 'import.mapped',
          entityType: 'import_job',
          entityId: id,
          before: { mappingVersion: row.mapping_version },
          after: {
            mappingVersion: nextVersion,
            mapped: mapping.entries.filter((entry) => entry.targetField).length,
            // Codex review of 609fae2b, point 3: a value held for the person is no mapping.
            valueMappings: mapping.valueMappings.filter((value) => !isHeldValue(value)).length,
            missing: mapping.missing,
          },
        },
        now,
      );
      return this.detail(trx, await this.row(trx, scope, id));
    });
  }

  // ------------------------------------------------------ dry run (block B24)

  /**
   * Queues the dry run (AIMIG-005..009; DR-102): validation, identity
   * resolution and the plan of every row, in the worker. Allergy and dietary
   * values are included only with `dietary`, which needs `import.dietary`
   * (Organisation Admin) and is recorded on the job with who, when and the
   * lawful basis; without it the column is skipped.
   */
  async dryRun(scope: TenantContext, id: string, body: DryRunImportRequest, userId: string): Promise<ImportJob> {
    const locationId = locationOf(scope);
    if (body.dietary) {
      const decision = await this.permissions.decide(userId, 'import.dietary', {
        organisationId: scope.organisationId,
        locationId,
      });
      if (decision === 'out_of_scope') throw ApiError.notFound();
      if (decision !== 'granted') throw ApiError.forbidden();
    }
    const now = this.clock.now();
    // DR-194 (D1, the central filter): the location, read before the transaction (no second connection inside it).
    const location = await jobLocationOf(this.db, { organisationId: scope.organisationId, locationId });
    return this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, id, true);
      checkVersion(row.version, body.version);
      refuseCommitted(row.status);
      // DR-194, Codex delta on cf2ee44a, point 1: never a dry run of a source whose guest was anonymised.
      await assertNotErased(trx, id);
      if (row.status === 'analyzing' || row.status === 'validating') {
        throw ApiError.conflict('IMPORT_BUSY', 'The import is being processed.');
      }
      if (row.status === 'failed') {
        throw ApiError.conflict('IMPORT_FAILED', 'This file could not be read; upload a corrected file.');
      }
      if (row.status !== 'mapped' && row.status !== 'validated') {
        throw ApiError.conflict('IMPORT_NOT_MAPPED', 'Save the mapping before the dry run.');
      }
      const mapping = await this.mappingRows(trx, id, row.mapping_version);
      const mapped = mapping.flatMap((m) => (m.target_field ? [m.target_field as TargetField] : []));
      if (mapped.length === 0 || missingFields(mapped).length > 0) {
        throw ApiError.conflict('IMPORT_MAPPING_INCOMPLETE', 'Map the mandatory fields before the dry run.');
      }
      refuseOtherLocation(location, mapping);
      for (const typeId of [body.types?.beforeTypeId, body.types?.fromTypeId]) {
        if (typeId) await checkReservationType(trx, locationId, typeId, { allowInactive: false });
      }
      await trx
        .updateTable('import_job')
        .set({
          status: 'validating',
          // Left out: the choice of the run before stays.
          ...(body.types === undefined ? {} : { type_choice_json: body.types ? JSON.stringify(body.types) : null }),
          occupancy_choice: body.occupancy,
          dietary_lawful_basis: body.dietary?.lawfulBasis ?? null,
          dietary_note: body.dietary?.note ?? null,
          dietary_granted_by: body.dietary ? userId : null,
          dietary_granted_at: body.dietary ? now : null,
          updated_at: now,
          version: row.version + 1,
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
          action: 'import.dry_run_requested',
          entityType: 'import_job',
          entityId: id,
          before: { status: row.status },
          after: {
            status: 'validating',
            occupancy: body.occupancy,
            ...(body.types === undefined ? {} : { types: body.types }),
            // The permission for special-category data: who gives it is the actor; the basis, never a value.
            dietaryLawfulBasis: body.dietary?.lawfulBasis ?? null,
          },
        },
        now,
      );
      if (!this.jobs) throw new Error('the job queue is not configured');
      await this.jobs.enqueue(trx, 'importDryRun', {
        scope: { organisationId: scope.organisationId, locationId },
        payload: { importJobId: id },
        singletonKey: id,
      });
      return this.detail(trx, await this.row(trx, scope, id));
    });
  }

  /** The rows of the latest dry run that have a cause, grouped by cause (AIMIG-007). */
  async exceptions(scope: TenantContext, id: string, query: ImportExceptionsQuery): Promise<ImportExceptions> {
    return this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, id);
      const run = await this.currentRun(trx, id, row.status);
      let records = trx
        .selectFrom('import_record')
        .select(['id', 'row_number', 'causes', 'group_key', 'normalised_json', 'facts_json', 'plan_json', 'occurrence'])
        .where('import_job_id', '=', id)
        .where('run', '=', run)
        .where('row_number', '>', query.after ?? 0)
        .orderBy('row_number')
        .limit(query.limit + 1);
      const cause = query.cause;
      records = cause
        ? records.where((eb) => eb('causes', '@>', eb.val([cause])))
        : records.where((eb) => eb(eb.fn<number>('cardinality', ['causes']), '>', 0));
      const found = await records.execute();
      const page = found.slice(0, query.limit);
      const groups = [...new Set(page.map((r) => r.group_key).filter((g): g is string => g !== null))];
      const candidates =
        groups.length === 0
          ? []
          : await trx
              .selectFrom('entity_resolution_candidate as c')
              .innerJoin('guest as g', 'g.id', 'c.candidate_guest_id')
              .select([
                'c.group_key',
                'c.candidate_guest_id',
                'c.signals',
                'c.decision',
                'c.resolution',
                'g.name',
                'g.email',
                'g.phone',
              ])
              .where('c.import_job_id', '=', id)
              .where('c.run', '=', run)
              .where('c.group_key', 'in', groups)
              .orderBy('c.candidate_guest_id')
              .execute();
      const items: ExceptionItem[] = page.map((record) => {
        const causes = record.causes as ExceptionCause[];
        const cause = query.cause ?? EXCEPTION_CAUSES.find((c) => causes.includes(c))!;
        const values = record.normalised_json as unknown as RowValues;
        const facts = record.facts_json as unknown as RecordFacts;
        const plan = record.plan_json as unknown as { issues?: RowIssue[] };
        const identity = cause === 'identity_conflict' || cause === 'identity_ambiguous';
        const own = identity ? candidates.filter((c) => c.group_key === record.group_key) : [];
        return {
          recordId: record.id,
          rowNumber: record.row_number,
          cause,
          issues: plan.issues ?? [],
          group: record.group_key,
          contact:
            values.name || values.email || values.phone
              ? { name: values.name, email: values.email, phone: values.phone }
              : null,
          reservation:
            // `!= null`: an anonymised guest's row keeps no values (eraseGuestTraces).
            values.date || values.time || values.partySize != null
              ? { date: values.date, time: values.time, partySize: values.partySize, areaOrTable: values.areaOrTable }
              : null,
          candidates: own.map((c) => ({
            guestId: c.candidate_guest_id,
            name: c.name,
            email: c.email,
            phone: c.phone,
            signals: c.signals as ('email' | 'phone')[],
            decision: c.decision as ExceptionItem['candidates'][number]['decision'],
          })),
          resolution: (own[0]?.resolution as IdentityResolution | null | undefined) ?? null,
          occurrences:
            facts.readings.length === 2 ? facts.readings.map((r) => ({ occurrence: r.occurrence!, at: r.at })) : [],
          occurrence: (record.occurrence as 'first' | 'second' | null) ?? null,
        };
      });
      return { run, items, next: found.length > query.limit ? page[page.length - 1]!.row_number : null };
    });
  }

  /**
   * A person's decisions on the latest dry run (AIMIG-006): which profile a
   * group belongs to, a new profile, skipping it, or merging two existing
   * profiles (`guest.merge`; carried out by the commit, never here), and the
   * occurrence of an ambiguous time. The rows concerned are planned again
   * with the same planning step as the dry run; nothing outside the import
   * changes.
   */
  async resolve(scope: TenantContext, id: string, body: ResolveImportRequest, userId: string): Promise<ImportJob> {
    const locationId = locationOf(scope);
    if (body.decisions.some((d) => d.kind === 'identity' && d.resolution === 'merge')) {
      const decision = await this.permissions.decide(userId, 'guest.merge', {
        organisationId: scope.organisationId,
        locationId,
      });
      if (decision === 'out_of_scope') throw ApiError.notFound();
      if (decision !== 'granted') throw ApiError.forbidden();
    }
    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      const row = await this.row(trx, scope, id, true);
      checkVersion(row.version, body.version);
      // DR-194, Codex delta on cf2ee44a, point 3: the erased rows are not planned again (409, never a 500).
      await assertNotErased(trx, id);
      const run = await this.currentRun(trx, id, row.status);
      const job = await trx
        .selectFrom('import_job')
        .select(['occupancy_choice', 'dietary_lawful_basis', 'counts_json'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      const options = {
        occupancy: (job.occupancy_choice ?? 'without_table') as OccupancyChoice,
        dietary: job.dietary_lawful_basis !== null,
      };
      const groups = new Map<string, GroupDecision>();
      const times = new Map<string, 'first' | 'second'>();
      for (const decision of body.decisions) {
        if (decision.kind === 'identity') {
          if (groups.has(decision.group))
            throw invalid('IMPORT_DUPLICATE_DECISION', 'decisions', 'One decision per group.');
          groups.set(decision.group, {
            resolution: decision.resolution,
            guestId: decision.guestId,
            mergeGuestId: decision.mergeGuestId,
          });
        } else {
          if (times.has(decision.recordId))
            throw invalid('IMPORT_DUPLICATE_DECISION', 'decisions', 'One decision per row.');
          times.set(decision.recordId, decision.occurrence);
        }
      }

      for (const [group, decision] of groups) {
        const candidates = await trx
          .selectFrom('entity_resolution_candidate')
          .select(['id', 'candidate_guest_id', 'decision'])
          .where('import_job_id', '=', id)
          .where('run', '=', run)
          .where('group_key', '=', group)
          .execute();
        const open = candidates.length > 0 && candidates.every((c) => c.decision !== 'auto_merged');
        if (!open) throw invalid('IMPORT_UNKNOWN_GROUP', 'decisions', 'This group needs no decision.');
        const ids = new Set(candidates.map((c) => c.candidate_guest_id));
        const wantsOne = decision.resolution === 'link' || decision.resolution === 'merge';
        const valid =
          (wantsOne ? decision.guestId !== null && ids.has(decision.guestId) : decision.guestId === null) &&
          (decision.resolution === 'merge'
            ? decision.mergeGuestId !== null &&
              ids.has(decision.mergeGuestId) &&
              decision.mergeGuestId !== decision.guestId
            : decision.mergeGuestId === null);
        if (!valid)
          throw invalid('IMPORT_INVALID_DECISION', 'decisions', 'Choose one of the profiles this row points at.');
        const chosen = new Set([decision.guestId, decision.mergeGuestId].filter(Boolean));
        for (const candidate of candidates) {
          await trx
            .updateTable('entity_resolution_candidate')
            .set({
              decision: chosen.has(candidate.candidate_guest_id) ? 'merged_by_user' : 'rejected',
              resolution: decision.resolution,
              decided_by: userId,
              decided_at: now,
            })
            .where('id', '=', candidate.id)
            .execute();
        }
      }

      const recordIds = [...times.keys()];
      const affected = await trx
        .selectFrom('import_record')
        .select([
          'id',
          'row_number',
          'group_key',
          'normalised_json',
          'facts_json',
          'plan_json',
          'occurrence',
          'version',
        ])
        .where('import_job_id', '=', id)
        .where('run', '=', run)
        .where((eb) => {
          const ors = [];
          if (groups.size > 0) ors.push(eb('group_key', 'in', [...groups.keys()]));
          if (recordIds.length > 0) ors.push(eb('id', 'in', recordIds));
          return eb.or(ors);
        })
        .execute();
      const found = new Set(affected.map((r) => r.id));
      if (recordIds.some((r) => !found.has(r)))
        throw invalid('IMPORT_UNKNOWN_ROW', 'decisions', 'No such row in this dry run.');
      const reissued = await this.markDecided(trx, scope, affected, groups, options.dietary, now);
      for (const record of affected) {
        const facts = record.facts_json as unknown as RecordFacts;
        const occurrence = times.get(record.id) ?? (record.occurrence as 'first' | 'second' | null);
        if (times.has(record.id) && facts.readings.length !== 2) {
          throw invalid('IMPORT_INVALID_DECISION', 'decisions', 'This row has one reading of its time.');
        }
        const previous = record.plan_json as unknown as {
          issues?: RowIssue[];
          entities: { guest: boolean; reservation: boolean };
          guest: { action: string; guestId: string | null; mergeGuestId: string | null };
        };
        const decision =
          (record.group_key ? groups.get(record.group_key) : undefined) ??
          (await this.storedDecision(trx, id, run, record.group_key, previous.guest));
        const values = record.normalised_json as unknown as RowValues;
        const issues = reissued.get(record.id) ?? previous.issues ?? [];
        const planned = planRow(
          {
            rowNumber: record.row_number,
            values,
            issues,
            hasGuest: previous.entities.guest,
            hasReservation: previous.entities.reservation,
            group: record.group_key,
            facts,
            decision,
            occurrence,
          },
          options,
        );
        await trx
          .updateTable('import_record')
          .set({
            occurrence,
            guest_action: planned.guestAction,
            reservation_action: planned.reservationAction,
            causes: planned.causes,
            plan_json: JSON.stringify({ ...planned.plan, issues, entities: previous.entities }),
            issues: issues.map((issue) => issue.code),
            updated_at: now,
            version: record.version + 1,
          })
          .where('id', '=', record.id)
          .execute();
      }

      // DR-189: the notices again over the whole run (a decision can add or remove them).
      const stored = await trx
        .selectFrom('import_record')
        .select('plan_json')
        .where('import_job_id', '=', id)
        .where('run', '=', run)
        .execute();
      const fixed = job.counts_json as unknown as ImportPreview;
      const notices = noticesOf(
        stored.map((r) => ((r.plan_json as unknown as { issues?: RowIssue[] } | null)?.issues ?? []) as RowIssue[]),
      );
      const preview = await computePreview(trx, id, run, { ...fixed, notices });
      await trx
        .updateTable('import_job')
        .set({
          // DR-194 (D1, the dry run's dependencies): the record of what the dry run read stays.
          counts_json: JSON.stringify({ ...preview, [DEPENDENCIES_KEY]: dependenciesOf(job.counts_json) }),
          updated_at: now,
          version: row.version + 1,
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
          action: 'import.resolved',
          entityType: 'import_job',
          entityId: id,
          after: {
            run,
            identity: groups.size,
            merges: [...groups.values()].filter((d) => d.resolution === 'merge').length,
            times: times.size,
            pending: preview.pending,
          },
        },
        now,
      );
      return this.detail(trx, await this.row(trx, scope, id));
    });
  }

  /**
   * DR-189: the notice not_filled of the decided
   * groups, again, now that it is known which profile each fills (as the dry
   * run does for a group it matched): nothing is dropped silently. The parse's
   * not_filled on a second email or phone stays (DR-194 (j)). A new
   * guest starts from its first row; a link fills the chosen profile; a merge
   * takes no values from the file; a skip leaves the group out (no notices).
   * Returns the new issue lists by record id.
   */
  private async markDecided(
    trx: Transaction<DB>,
    scope: TenantContext,
    affected: {
      id: string;
      row_number: number;
      group_key: string | null;
      normalised_json: unknown;
      facts_json: unknown;
      plan_json: unknown;
    }[],
    groups: Map<string, GroupDecision>,
    dietary: boolean,
    now: Date,
  ): Promise<Map<string, RowIssue[]>> {
    const decided = affected
      .filter((r) => r.group_key !== null && groups.has(r.group_key))
      .sort((a, b) => a.row_number - b.row_number);
    const reissued = new Map<string, RowIssue[]>();
    if (decided.length === 0) return reissued;
    const ids = [...groups.values()].flatMap((d) => [d.guestId, d.mergeGuestId].filter((g): g is string => !!g));
    const profiles = await loadFillProfiles(trx, scope.organisationId, ids);
    const location = await trx
      .selectFrom('location')
      .select('timezone')
      .where('id', '=', locationOf(scope))
      .executeTakeFirstOrThrow();
    const rows: FillRow[] = decided.map((r) => {
      const plan = r.plan_json as { issues?: RowIssue[]; entities: { guest: boolean } };
      const sources = (r.facts_json as RecordFacts).fill;
      // DR-194 (j), Codex round 2, point 6: a not_filled on the second email or phone that the fill did not make
      // is the parse's (useAlternatives: the guest has another value), so it stays. The fill marks those fields
      // only when the second value became the row's own (fromAlternative); then the parse marked none.
      const fromParse = (issue: RowIssue) =>
        (issue.field === 'guest.emailAlt' && !sources?.fromAlternative.email) ||
        (issue.field === 'guest.phoneAlt' && !sources?.fromAlternative.phone);
      return {
        values: r.normalised_json as RowValues,
        issues: (plan.issues ?? []).filter((issue) => !FILL_NOTICES.includes(issue.code) || fromParse(issue)),
        hasGuest: plan.entities.guest,
        sources,
      };
    });
    markNotFilled(
      rows,
      decided.map((r) => r.group_key),
      (group): GroupStart => {
        const decision = groups.get(group)!;
        const target = decision.guestId ? profiles.get(decision.guestId) : undefined;
        if (decision.resolution === 'new') return { kind: 'new' };
        if (decision.resolution === 'link' && target) return { kind: 'existing', profile: target };
        const source = decision.mergeGuestId ? profiles.get(decision.mergeGuestId) : undefined;
        if (decision.resolution === 'merge' && target && source) {
          return { kind: 'existing', profile: mergedFillProfile(target, source), fills: false };
        }
        return { kind: 'pending' };
      },
      { dietary, instantOf: (value) => importedInstant(value, location.timezone, now).getTime() },
    );
    decided.forEach((r, i) =>
      reissued.set(
        r.id,
        rows[i]!.issues.filter(
          (issue, at, all) => all.findIndex((other) => other.field === issue.field && other.code === issue.code) === at,
        ),
      ),
    );
    return reissued;
  }

  /** The latest dry run, while its preview is current. */
  private async currentRun(trx: Transaction<DB>, id: string, status: string): Promise<number> {
    refuseCommitted(status);
    if (status === 'validating') throw ApiError.conflict('IMPORT_BUSY', 'The dry run is running.');
    if (status !== 'validated') throw ApiError.conflict('IMPORT_NO_DRY_RUN', 'Run the dry run first.');
    const job = await trx.selectFrom('import_job').select('dry_run').where('id', '=', id).executeTakeFirstOrThrow();
    return job.dry_run;
  }

  /** A group's decision taken earlier, from its candidates and the row's plan. */
  private async storedDecision(
    trx: Transaction<DB>,
    id: string,
    run: number,
    group: string | null,
    guest: { guestId: string | null; mergeGuestId: string | null },
  ): Promise<GroupDecision | null> {
    if (!group) return null;
    const candidate = await trx
      .selectFrom('entity_resolution_candidate')
      .select('resolution')
      .where('import_job_id', '=', id)
      .where('run', '=', run)
      .where('group_key', '=', group)
      .limit(1)
      .executeTakeFirst();
    if (!candidate?.resolution) return null;
    return {
      resolution: candidate.resolution as IdentityResolution,
      guestId: guest.guestId,
      mergeGuestId: guest.mergeGuestId,
    };
  }

  // ---------------------------------------------------------------- reading

  private rows(trx: Transaction<DB>, scope: TenantContext) {
    return trx
      .selectFrom('import_job as j')
      .innerJoin('import_source as s', 's.import_job_id', 'j.id')
      .innerJoin('organisation as o', 'o.id', 'j.organisation_id')
      .leftJoin('import_template as t', 't.id', 'j.template_id')
      .select([
        'j.id',
        'j.organisation_id',
        'j.location_id',
        'j.status',
        'j.filename',
        'j.source_type',
        'j.failure',
        'j.ai_outcome',
        'j.ai_provider',
        'j.model_version',
        'j.ai_rejection',
        'j.mapping_version',
        'j.analyzed_at',
        'j.dry_run',
        'j.counts_json',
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
        'j.created_at',
        'j.version',
        's.size_bytes',
        's.file_hash',
        's.file_ref',
        's.part',
        's.extracted_ref',
        's.notes_json',
        'j.batch_id',
        'j.batch_part',
        'j.batch_index',
        'j.extraction_json',
        'j.extraction_consent_at',
        's.schema_json',
        'o.country',
        'j.source_json',
        'j.template_id',
        'j.template_match',
        'j.template_matched_columns',
        't.version as template_version',
        't.source_platform as template_platform',
        // FEAT-027: the job's AI calls, summed (tokens and the estimated cost in millionths of a dollar).
        (eb) =>
          eb
            .selectFrom('import_ai_call as c')
            .whereRef('c.import_job_id', '=', 'j.id')
            .select((e) =>
              jsonBuildObject({
                calls: e.fn.countAll<number>(),
                input: e.fn.coalesce(e.fn.sum<number>('c.input_tokens'), e.lit(0)),
                output: e.fn.coalesce(e.fn.sum<number>('c.output_tokens'), e.lit(0)),
                cost: e.fn.sum<string | null>('c.cost_micros'),
              }).as('usage'),
            )
            .as('ai_usage'),
      ])
      .where('j.organisation_id', '=', scope.organisationId);
  }

  private async row(trx: Transaction<DB>, scope: TenantContext, id: string, forUpdate = false) {
    let query = this.rows(trx, scope).where('j.id', '=', id).where('j.location_id', '=', locationOf(scope));
    if (forUpdate) query = query.forUpdate('j');
    const row = await query.executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row;
  }

  private mappingRows(trx: Transaction<DB>, id: string, version: number) {
    return trx
      .selectFrom('import_mapping')
      .selectAll()
      .where('import_job_id', '=', id)
      .where('mapping_version', '=', version)
      .orderBy('position')
      .execute();
  }

  /** The newest earlier job of the location with the same file (AI-MIGRATION-ARCHITECTURE § 10). */
  private async sameFileAs(trx: Transaction<DB>, row: JobRow): Promise<string | null> {
    const earlier = await trx
      .selectFrom('import_source as s')
      .innerJoin('import_job as j', 'j.id', 's.import_job_id')
      .select('j.id')
      .where('s.location_id', '=', row.location_id)
      .where('s.file_hash', '=', row.file_hash)
      // FEAT-027: another part of the same upload is not "the same file again".
      .$if(row.batch_id !== null, (q) =>
        q.where((eb) => eb.or([eb('j.batch_id', 'is', null), eb('j.batch_id', '!=', row.batch_id!)])),
      )
      .where('j.created_at', '<', row.created_at)
      .orderBy('j.created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    return earlier?.id ?? null;
  }

  /** FEAT-027: the jobs of each batch, in order (one query for a whole list). */
  private async batchJobs(trx: Transaction<DB>, ids: readonly string[]): Promise<BatchJobs> {
    const map: BatchJobs = new Map();
    if (ids.length === 0) return map;
    const rows = await trx
      .selectFrom('import_job')
      .select(['id', 'batch_id', 'batch_part', 'status'])
      .where('batch_id', 'in', [...new Set(ids)])
      .orderBy('batch_index')
      .execute();
    for (const row of rows) {
      const list = map.get(row.batch_id!) ?? [];
      list.push({ id: row.id, part: row.batch_part, status: row.status as ImportJobStatus });
      map.set(row.batch_id!, list);
    }
    return map;
  }

  /** `location`: only `get` passes it; the steps before the commit never return an interrupted job. */
  private async detail(trx: Transaction<DB>, row: JobRow, location: JobLocation | null = null): Promise<ImportJob> {
    const batches = await this.batchJobs(trx, row.batch_id ? [row.batch_id] : []);
    const summary = summaryOf(row, await this.sameFileAs(trx, row), batches);
    const schema = row.schema_json ? SourceSchema.parse(row.schema_json) : null;
    let mapping: ImportMapping | null = null;
    if (row.mapping_version > 0) {
      const rows = await this.mappingRows(trx, row.id, row.mapping_version);
      const entries: MappingEntry[] = rows.map((m) => ({
        sourceColumn: m.source_column,
        targetField: m.target_field as TargetField | null,
        confidence: m.confidence === null ? null : Number(m.confidence),
        level: m.level as MappingEntry['level'],
        origin: m.origin === 'manual' || m.origin === 'template' ? m.origin : 'ai',
        rationale: m.rationale,
        sampleValid: m.sample_valid === null ? null : Number(m.sample_valid),
        issues: m.issues as MappingIssue[],
      }));
      // A value held for the person (DR-178 i) is not a value mapping: the column's unmapped_value shows it waits.
      const valueMappings = rows
        .flatMap((m) => m.value_mappings_json as unknown as ValueMapping[])
        .filter((m) => !isHeldValue(m));
      mapping = {
        version: row.mapping_version,
        origin: rows.some((m) => m.accepted_by !== null)
          ? 'manual'
          : rows.every((m) => m.origin === 'template')
            ? 'template'
            : 'ai',
        entries,
        valueMappings,
        missing: missingFields(entries.flatMap((entry) => (entry.targetField ? [entry.targetField] : []))),
      };
    }
    // Parsed, not cast: what the API sends is the preview's own fields (the dry run's record stays internal).
    const preview = row.dry_run > 0 && row.counts_json ? ImportPreview.parse(row.counts_json) : null;
    // FEAT-027 (DR-178 g): what the file holds; configuration is reported, not imported.
    const categories = schema
      ? categoriesOf(
          schema.columns.map((column) => column.name),
          row.part ?? row.batch_part,
          mapping?.entries.flatMap((entry) => (entry.targetField ? [entry.targetField] : [])) ?? [],
          summary.source?.categories ?? [],
        )
      : null;
    return { ...summary, categories, schema, mapping, preview, ...(await commitParts(trx, row, location)) };
  }

  private storeOrOff(): ObjectStore {
    if (!this.store) {
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'server',
        'IMPORT_UNAVAILABLE',
        'Import is not available: file storage is not configured.',
      );
    }
    return this.store;
  }
}

/**
 * FEAT-040 (DR-200): before anything is stored. Another file never becomes a
 * job here, so it can never end up waiting to be sent to the AI layer.
 */
async function refuseOtherThanServiceList(bytes: Buffer, kind: string): Promise<void> {
  const other = () =>
    problem(HttpStatus.UNPROCESSABLE_ENTITY, 'IMPORT_NOT_SERVICE_LIST', 'This is not a printed Zenchef service list.');
  if (kind !== 'pdf') throw other();
  try {
    if (readServiceList(await pdfPages(bytes)) === null) throw other();
  } catch (error) {
    if (error instanceof ServiceListError) {
      throw error.reason === 'layout'
        ? problem(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'IMPORT_SERVICE_LIST_LAYOUT',
            'The list is laid out in a way that is not known. Nothing was imported.',
          )
        : problem(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'IMPORT_SERVICE_LIST_TOTALS',
            'The list was not read completely: it does not add up to the totals printed on it. Nothing was imported.',
          );
    }
    if (error instanceof ImportFileError) {
      throw error.failure === 'no_records'
        ? problem(HttpStatus.UNPROCESSABLE_ENTITY, 'IMPORT_EMPTY', 'The list has no reservations.')
        : other();
    }
    throw error;
  }
}

/** States in which the mapping can be saved: after analysis, and again after a dry run (to correct it). */
const MAPPABLE = new Set(['analyzed', 'mapped', 'validated']);
/** FEAT-027: an import can be stopped until its commit starts. */
const CANCELLABLE = new Set([
  'uploaded',
  'analyzing',
  'analyzed',
  'mapped',
  'validating',
  'validated',
  'awaiting_consent',
  'failed',
]);

/** Block B25: once the commit started, the mapping, the dry run and its decisions are fixed. */
function refuseCommitted(status: string): void {
  if (COMMIT_STATES.has(status)) {
    throw ApiError.conflict('IMPORT_COMMITTED', 'This import was committed; its mapping and preview are fixed.');
  }
}

type JobRow = Awaited<ReturnType<ReturnType<ImportService['rows']>['executeTakeFirstOrThrow']>>;

type BatchJobs = Map<string, { id: string; part: string | null; status: ImportJobStatus }[]>;

function summaryOf(row: JobRow, sameFileAs: string | null, batches: BatchJobs = new Map()): ImportJobSummary {
  return {
    id: row.id,
    organisationId: row.organisation_id,
    locationId: row.location_id,
    status: row.status as ImportJobStatus,
    filename: row.filename,
    sourceType: row.source_type as ImportSourceType,
    fileSize: row.size_bytes,
    fileHash: row.file_hash,
    sameFileAs,
    failure: row.failure as ImportFailure | null,
    ai: {
      outcome: row.ai_outcome as ImportAiOutcome,
      provider: row.ai_provider,
      modelVersion: row.model_version,
      rejection: row.ai_rejection as ImportAiRejection | null,
      usage: {
        calls: Number(row.ai_usage?.calls ?? 0),
        inputTokens: Number(row.ai_usage?.input ?? 0),
        outputTokens: Number(row.ai_usage?.output ?? 0),
        costUsd: row.ai_usage?.cost == null ? null : Number(row.ai_usage.cost) / 1_000_000,
      },
    },
    source: sourceOf(row.source_json),
    template: templateOf(row),
    batch: row.batch_id
      ? { id: row.batch_id, part: row.batch_part, index: row.batch_index ?? 0, jobs: batches.get(row.batch_id) ?? [] }
      : null,
    notes: notesOf(row.notes_json),
    extraction: extractionOf(row),
    createdAt: row.created_at.toISOString(),
    analyzedAt: row.analyzed_at?.toISOString() ?? null,
    version: row.version,
  };
}

function notesOf(json: unknown): ImportNote[] {
  const parsed = z.array(ImportNote).safeParse(json);
  return parsed.success ? parsed.data : [];
}

/** FEAT-027: the document extraction — waiting for consent, consented, or what it found. */
function extractionOf(row: JobRow): ImportJobSummary['extraction'] {
  if (!row.extraction_json && !row.extraction_consent_at) return null;
  const stored = z
    .object({ pages: z.int().nullable(), records: z.int().nullable(), unsupported: z.array(z.string()) })
    .partial()
    .safeParse(row.extraction_json ?? {});
  const data = stored.success ? stored.data : {};
  return {
    consentedAt: row.extraction_consent_at?.toISOString() ?? null,
    pages: data.pages ?? null,
    records: data.records ?? null,
    unsupported: (data.unsupported ?? []).map((text) => text.slice(0, 100)).slice(0, 20),
  };
}

/** FEAT-027: the learned template the analysis used, with how many of the file's columns it knew. */
function templateOf(row: JobRow): ImportJobSummary['template'] {
  if (!row.template_id || !row.template_match || row.template_version === null) return null;
  const schema = SourceSchema.safeParse(row.schema_json);
  return {
    id: row.template_id,
    version: row.template_version,
    match: row.template_match as 'exact' | 'partial',
    matchedColumns: row.template_matched_columns ?? 0,
    totalColumns: schema.success ? schema.data.columns.length : 0,
    platform: row.template_platform,
  };
}

/** FEAT-027: the stored recognition, re-checked; below SOURCE_THRESHOLD the platform shows as unknown. */
function sourceOf(json: unknown): ImportJobSummary['source'] {
  const parsed = AiSourceRecognition.safeParse(json);
  if (!parsed.success) return null;
  const recognised = parsed.data.platform && parsed.data.confidence >= SOURCE_THRESHOLD ? parsed.data.platform : null;
  return { ...parsed.data, recognised };
}

/** The file's own name without a path, without control characters, at most 200 characters. */
export function cleanFilename(raw: string | null): string | null {
  if (!raw) return null;
  const name = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .split(/[\\/]/)
    .pop()!
    .trim()
    .slice(0, 200);
  return name === '' ? null : name;
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('imports need a location scope');
  return scope.locationId;
}

function checkVersion(actual: number, given: number): void {
  if (actual !== given) throw stale();
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The import was changed meanwhile; reload and try again.');
}

function problem(status: HttpStatus, code: string, message: string): ApiError {
  return new ApiError(status, 'validation', code, message, [{ field: 'file', code }]);
}

function invalid(code: string, field: string, message: string): ApiError {
  return new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'validation', code, message, [{ field, code }]);
}

/**
 * DR-194 (D1; Codex review of 3cc150ad, point 1): a mapping that gives a
 * bookings column of another location a field is refused (422), also one
 * saved before D1 — early feedback; the guarantee is the central filter of the
 * dry run and the commit (DR-194 k). Computed from the column names and the
 * job's location, read before the caller's transaction.
 */
export function refuseOtherLocation(
  location: JobLocation,
  mapping: readonly { source_column: string; target_field: string | null }[],
): void {
  const given = mapping.filter((m) => m.target_field !== null).map((m) => m.source_column);
  if (otherLocationColumns(given, location).size > 0) throw otherLocationRefused();
}

export function otherLocationRefused(): ApiError {
  return invalid(
    'IMPORT_OTHER_LOCATION_COLUMN',
    'mappings',
    'The bookings of another location can only be left out of this import.',
  );
}
