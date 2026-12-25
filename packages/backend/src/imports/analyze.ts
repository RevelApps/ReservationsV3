import type {
  AiSourceRecognition,
  ImportAiOutcome,
  ImportAiRejection,
  ImportFailure,
  ImportMapping,
  ImportSourceType,
  JobScope,
  TargetField,
  ValueMapping,
} from '@guestit/contracts';
import { ImportNote, MULTI_COLUMN_FIELDS, TARGET_FIELD_KEYS } from '@guestit/contracts';
import { z } from 'zod';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import type { Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import { jobErased } from './erasure.ts';
import type { ObjectStore } from '../files/object-store.ts';
import type { AiUsage, ImportAiProvider } from './ai.ts';
import { estimateCostMicros } from './anthropic.ts';
import {
  bookingsForLocation,
  dictionaryChoices,
  isBookingsColumn,
  isOtherLocationColumn,
  isZenchefGuestExport,
  recognisedSource,
  serviceListChoices,
  ZENCHEF_BUILTIN_TEMPLATE,
} from './dictionary.ts';
import { ImportFileError, NeedsExtractionError } from './errors.ts';
import { importAiSwitchOn } from './ai-switch.ts';
import { type ColumnChoice, evaluateMapping, keepGuestFile, validateProposal } from './mapping.ts';
import { assertMasked, buildAiRequest } from './masking.ts';
import { discoverSchema } from './schema.ts';
import { loadTemplates, recordTemplateUse } from './template-store.ts';
import { fingerprintOf, matchTemplate, mergeChoices, type TemplateMatch } from './templates.ts';
import type { SourceDocument } from './source.ts';
import { extractedKey, loadDocument } from './document-store.ts';
import { documentFromExtraction, type ExtractedDocument, extractionRequest, PAGE_COLUMN } from './extraction.ts';

/**
 * The analysis of one import job (block B23; worker job `import.analyze`):
 * read the stored file, discover its schema, ask the AI layer for a mapping
 * proposal when one is configured, validate that proposal deterministically
 * and store it as mapping version 1 (append-only). Without an AI provider, or
 * when its answer is rejected or the call fails, no proposal is stored and
 * the mapping is manual (AIMIG-003); an invalid value mapping alone only drops
 * that value mapping (register DR-178 i). A file that cannot be read fails the job
 * once, without a retry; a database or storage error is retried.
 *
 * Never logs a value from the file: only ids, counts and outcomes.
 */
export interface ImportAnalysisDeps {
  db: Database;
  store: ObjectStore | null;
  ai: ImportAiProvider | null;
  logger: Logger;
  now: () => Date;
  /** FEAT-027: the estimated cost of one AI call in millionths of a dollar (default: the price table). */
  costOf?: (usage: AiUsage) => number | null;
  /** FEAT-027 (DR-178 b): documents may be sent to the AI layer, with consent (documentsAllowedFromEnv). */
  documents?: boolean;
}

export type ImportAnalysisOutcome = 'analyzed' | 'failed' | 'skipped';

export async function analyzeImport(
  given: ImportAnalysisDeps,
  scope: JobScope,
  importJobId: string,
): Promise<ImportAnalysisOutcome> {
  let deps = given;
  const { db, logger } = deps;
  const fields = { importJobId, organisationId: scope.organisationId };
  const job = await withTenantContext(db, scope, (trx) =>
    trx
      .selectFrom('import_job as j')
      .innerJoin('import_source as s', 's.import_job_id', 'j.id')
      .innerJoin('organisation as o', 'o.id', 'j.organisation_id')
      .innerJoin('location as l', 'l.id', 'j.location_id')
      .select([
        'j.id',
        'l.name as location_name',
        'j.location_id',
        'j.status',
        'j.version',
        'j.mapping_version',
        's.file_ref',
        's.source_type',
        's.part',
        's.extracted_ref',
        's.notes_json',
        'j.extraction_consent_at',
        'o.country',
      ])
      .where('j.id', '=', importJobId)
      .executeTakeFirst(),
  );
  if (!job || job.status !== 'analyzing') {
    logger.info('import analysis skipped: the job is not waiting for analysis', {
      ...fields,
      status: job?.status ?? null,
    });
    return 'skipped';
  }
  // DR-194, Codex delta on cf2ee44a, point 1: anonymising a guest erased rows of this job; its source is never
  // read again (the request is refused too; this is a run queued before).
  const erased = await withTenantContext(db, scope, (trx) =>
    trx.selectFrom('import_job').select('erased_at').where('id', '=', importJobId).executeTakeFirst(),
  );
  if (erased?.erased_at) return fail(deps, scope, job, 'file_missing');
  // FEAT-027 part 7: the platform's AI import switch — off means no AI call at all.
  if ((deps.ai || deps.documents) && !(await importAiSwitchOn(db))) {
    logger.info('import AI switched off by Guestit: the mapping is manual', fields);
    deps = { ...deps, ai: null, documents: false };
  }
  if (!deps.store) throw new Error('import analysis needs object storage (OBJECT_STORAGE_*)');
  const usages: AiUsage[] = [];
  const meter = (usage: AiUsage) => usages.push(usage);
  let document: SourceDocument | null;
  let extracted: ExtractedDocument | null = null;
  let extractedRef: string | null = null;
  try {
    document = await loadDocument(deps.store, job);
  } catch (error) {
    if (error instanceof ImportFileError) return fail(deps, scope, job, error.failure);
    if (!(error instanceof NeedsExtractionError)) throw error;
    // FEAT-027 (DR-178 b): a document without a table — only the AI layer can read it, with consent.
    const ai = deps.ai;
    if (!deps.documents || !ai?.extract) return fail(deps, scope, job, 'document_ai_off');
    if (!job.extraction_consent_at) return awaitConsent(deps, scope, job);
    const bytes = await deps.store.get('quarantine', job.file_ref);
    if (!bytes) return fail(deps, scope, job, 'file_missing');
    // The extraction answer is read only by documentFromExtraction (strict schema, allowlist).
    let reading: unknown = null;
    try {
      reading = await ai.extract(
        extractionRequest(bytes, job.source_type as ImportSourceType, TARGET_FIELD_KEYS),
        meter,
      );
    } catch (failure) {
      if (failure instanceof ImportFileError) return fail(deps, scope, job, failure.failure, usages);
      logger.warn('import document extraction failed', { ...fields, error: (failure as Error).name });
    }
    extracted = documentFromExtraction(reading, job.source_type as ImportSourceType);
    if (!extracted) return fail(deps, scope, job, 'extraction_failed', usages);
    document = extracted.document;
    extractedRef = extractedKey(job.file_ref);
    await deps.store.put(
      'quarantine',
      extractedRef,
      Buffer.from(JSON.stringify({ header: document.header, rows: document.rows })),
      'application/json',
    );
  }
  if (!document) return fail(deps, scope, job, 'file_missing');
  const schema = discoverSchema(document);
  const notes = mergeNotes(job.notes_json, [...(document.notes ?? []), ...(extracted?.notes ?? [])]);
  // DR-194 (Codex delta review, point 2): the names of the organisation's other locations, to never guess
  // which location a "Bookings number <location>" column is about.
  // Read at the organisation's level: a location's context sees only its own location (row-level security);
  // only the names, only of this organisation.
  const otherLocations = (
    await withTenantContext(db, { organisationId: scope.organisationId }, (trx) =>
      trx
        .selectFrom('location')
        .select('name')
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '!=', job.location_id)
        .execute(),
    )
  ).map((row) => row.name);
  const location = { name: job.location_name, others: otherLocations };
  let ambiguousBookings = 0;
  // DR-194 (D1): the bookings columns that are not this location's are marked; they can only be ignored.
  schema.columns = schema.columns.map((column) =>
    isOtherLocationColumn(column.name, location) ? { ...column, otherLocation: true } : column,
  );

  // FEAT-027: a learned template of the organisation — the same columns need no AI call at all.
  // DR-194 (l), Alex 2026-12-21: the standard Zenchef guest export is mapped by the built-in template, without
  // any AI call and before a template the organisation learned (which may carry an earlier AI answer).
  // FEAT-040: a printed service list has fixed columns too.
  const serviceList = document.serviceList !== undefined;
  const builtin = !extracted && (serviceList || isZenchefGuestExport(document.header));
  const print = fingerprintOf(document.header);
  const stored = builtin
    ? { exact: null, candidates: [] }
    : await withTenantContext(db, scope, (trx) => loadTemplates(trx, scope.organisationId, print));
  // An extracted document is already in target fields: no template, no mapping call.
  const matched: TemplateMatch | null =
    extracted || builtin ? null : matchTemplate(document.header, print, stored.exact, stored.candidates);

  let outcome: ImportAiOutcome = 'off';
  let rejection: ImportAiRejection | null = null;
  let mapping: ImportMapping | null = null;
  let source: AiSourceRecognition | null = null;
  let proposal: { choices: ColumnChoice[]; valueMappings: ValueMapping[] } | null = null;
  if (extracted) {
    outcome = 'proposed';
    source = extracted.source;
    proposal = {
      choices: document.header.map((column) => {
        const field = column === PAGE_COLUMN ? null : (column as TargetField);
        return {
          sourceColumn: column,
          targetField: field,
          confidence: field ? (extracted.confidence.get(field) ?? null) : null,
          rationale: null,
        };
      }),
      valueMappings: [],
    };
  } else if (deps.ai && !builtin && matched?.match !== 'exact') {
    const { request, names } = buildAiRequest(document, schema);
    // Throws before anything is sent when a value slipped through the masking.
    assertMasked(request);
    let answer: unknown;
    try {
      answer = await deps.ai.propose(request, meter);
    } catch (error) {
      logger.warn('import AI call failed; the mapping is manual', { ...fields, error: (error as Error).name });
      outcome = 'unavailable';
    }
    if (outcome !== 'unavailable') {
      const result = validateProposal(answer, names, document.header);
      if (result.ok) {
        outcome = 'proposed';
        source = result.source;
        proposal = { choices: result.choices, valueMappings: result.valueMappings };
        // DR-178 (i): only the count — never a value, a target value or a column name.
        if (result.droppedValueMappings > 0) {
          logger.warn('import AI value mappings dropped as invalid; those values wait for the person', {
            ...fields,
            droppedValueMappings: result.droppedValueMappings,
          });
        }
        // A guest file stays a guest file; an approved template's own choices are left as they are.
        if (!matched) proposal = keepGuestFile(proposal);
      } else {
        outcome = 'rejected';
        rejection = result.rejection;
        logger.warn('import AI answer rejected; the mapping is manual', { ...fields, rejection });
      }
    }
  }

  // DR-194: the deterministic header pass, also without the AI. Known column names get their field;
  // an AI choice for another column with that field is dropped (one column per field).
  // DR-194: only for a file recognised as a known export by its columns; any other file keeps its proposal (or none).
  if (!extracted && matched?.match !== 'exact' && recognisedSource(document.header)) {
    proposal = withDictionary(proposal, dictionaryChoices(document.header, { locationName: job.location_name }));
    source ??= recognisedSource(document.header);
  }
  if (serviceList) {
    outcome = 'template';
    proposal = { choices: serviceListChoices(), valueMappings: [] };
    source = {
      platform: 'Zenchef',
      confidence: 1,
      evidence: ['the headings and totals of a printed Zenchef service list'],
      ambiguities: [],
      categories: ['guests', 'reservations'],
    };
  } else if (builtin) {
    // DR-194 (l): the built-in template is the whole proposal: no AI value mappings, every value is read by the
    // normaliser's own rules; the source is Zenchef by the header alone.
    outcome = 'template';
    const recognised = recognisedSource(document.header)!;
    source = { ...recognised, evidence: [...recognised.evidence, `built-in template ${ZENCHEF_BUILTIN_TEMPLATE}`] };
  }
  // DR-194 (Codex review, point 4): a bookings column of another location is never this location's, also when
  // the AI chose it for a file the header pass did not recognise.
  if (proposal) {
    const recomputed = bookingsForLocation(proposal, location);
    proposal = { choices: recomputed.choices, valueMappings: recomputed.valueMappings };
    ambiguousBookings = recomputed.ambiguous;
  }

  const options = { country: job.country, version: job.mapping_version + 1 };
  if (matched) {
    // Known columns follow the approved template; new columns keep the AI's proposal or wait for the person.
    // DR-194 (Codex review, point 4): the organisation's template may come from another location.
    // Codex delta review, point 1: recomputed for this location, so the template's own count of another
    // location, or its note line, never carries over.
    const merged = bookingsForLocation(mergeChoices(document.header, matched, proposal), location);
    ambiguousBookings = merged.ambiguous;
    if (matched.match === 'exact') outcome = 'template';
    const evaluated = evaluateMapping(document, schema, merged.choices, merged.valueMappings, 'ai', options);
    const fromAi = new Set(proposal?.choices.flatMap((c) => (c.targetField ? [c.sourceColumn] : [])) ?? []);
    mapping = {
      ...evaluated,
      origin: matched.match === 'exact' || !proposal ? 'template' : 'ai',
      entries: evaluated.entries.map((entry) =>
        matched.known.has(entry.sourceColumn)
          ? // A column the person chose not to import is a decision, not something to review.
            { ...entry, origin: 'template' as const, level: entry.targetField ? entry.level : ('high' as const) }
          : fromAi.has(entry.sourceColumn)
            ? entry
            : { ...entry, origin: proposal ? ('ai' as const) : ('template' as const) },
      ),
    };
  } else if (proposal) {
    mapping = evaluateMapping(
      document,
      schema,
      proposal.choices,
      proposal.valueMappings,
      builtin ? 'template' : 'ai',
      options,
    );
    if (extracted) {
      // The page column is a reference for the person, not something to review.
      mapping = {
        ...mapping,
        entries: mapping.entries.map((entry) =>
          entry.sourceColumn === PAGE_COLUMN ? { ...entry, level: 'high' as const } : entry,
        ),
      };
    }
  }

  const now = deps.now();
  let erasedMeanwhile = false;
  const saved = await withTenantContext(db, scope, async (trx) => {
    // DR-194 (k), the central rule: under the job's lock, after the work and before the write.
    if (await jobErased(trx, job.id)) {
      erasedMeanwhile = true;
      return false;
    }
    const updated = await trx
      .updateTable('import_job')
      .set({
        status: 'analyzed',
        ai_enabled: deps.ai !== null,
        ai_outcome: outcome,
        ai_provider: deps.ai?.name ?? null,
        model_version: deps.ai?.modelVersion ?? null,
        ai_rejection: rejection,
        mapping_version: mapping ? mapping.version : job.mapping_version,
        source_platform: source?.platform ?? null,
        source_confidence: source ? source.confidence.toFixed(3) : null,
        source_json: source ? JSON.stringify(source) : null,
        ...(extracted
          ? {
              extraction_json: JSON.stringify({
                pages: null,
                records: extracted.records,
                unsupported: extracted.unsupported,
              }),
            }
          : {}),
        analyzed_at: now,
        updated_at: now,
        version: job.version + 1,
      })
      .where('id', '=', job.id)
      .where('version', '=', job.version)
      .where('status', '=', 'analyzing')
      .executeTakeFirst();
    if (Number(updated.numUpdatedRows) !== 1) return false;
    await trx
      .updateTable('import_source')
      .set({
        encoding: schema.encoding,
        sheet: schema.sheet,
        record_count: schema.recordCount,
        schema_json: JSON.stringify(schema),
        // DR-194 (Codex delta review, point 2): the preview says why a bookings column was not imported.
        notes_json: JSON.stringify(
          ambiguousBookings > 0
            ? mergeNotes(notes, [{ code: 'bookings_location_ambiguous', count: ambiguousBookings }])
            : notes.filter((note) => note.code !== 'bookings_location_ambiguous'),
        ),
        ...(extractedRef ? { extracted_ref: extractedRef } : {}),
      })
      .where('import_job_id', '=', job.id)
      .execute();
    await insertAiCalls(trx, { ...scope, locationId: job.location_id }, job.id, deps, usages, now);
    if (matched) await recordTemplateUse(trx, job.id, matched, now);
    if (mapping) {
      await insertMapping(
        trx,
        { ...scope, locationId: job.location_id },
        job.id,
        mapping,
        deps.ai?.modelVersion ?? null,
        null,
        now,
      );
    }
    await auditImport(
      trx,
      scope,
      job,
      'import.analyzed',
      {
        recordCount: schema.recordCount,
        columns: schema.columns.length,
        aiOutcome: outcome,
        aiRejection: rejection,
        mappingVersion: mapping?.version ?? null,
        templateId: matched?.template.id ?? null,
        templateMatch: matched?.match ?? null,
        builtinTemplate: builtin ? ZENCHEF_BUILTIN_TEMPLATE : null,
      },
      now,
    );
    return true;
  });
  if (erasedMeanwhile) return fail(deps, scope, job, 'file_missing');
  if (!saved) {
    logger.info('import analysis discarded: the job changed meanwhile', fields);
    return 'skipped';
  }
  logger.info('import analysed', {
    ...fields,
    records: schema.recordCount,
    columns: schema.columns.length,
    aiOutcome: outcome,
    templateMatch: matched?.match ?? null,
  });
  return 'analyzed';
}

/** FEAT-027: one append-only row per AI call, with its tokens and estimated cost (never content). */
export async function insertAiCalls(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  importJobId: string,
  deps: Pick<ImportAnalysisDeps, 'ai' | 'costOf'>,
  usages: readonly AiUsage[],
  now: Date,
): Promise<void> {
  if (usages.length === 0) return;
  const costOf = deps.costOf ?? ((usage: AiUsage) => estimateCostMicros(usage));
  await trx
    .insertInto('import_ai_call')
    .values(
      usages.map((usage) => {
        const cost = costOf(usage);
        return {
          organisation_id: scope.organisationId,
          location_id: scope.locationId,
          import_job_id: importJobId,
          purpose: usage.purpose,
          provider: deps.ai?.name ?? 'unknown',
          model: usage.model.slice(0, 80),
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          cache_read_tokens: usage.cacheReadTokens,
          cache_write_tokens: usage.cacheWriteTokens,
          cost_micros: cost === null ? null : String(cost),
          duration_ms: Math.max(0, Math.round(usage.durationMs)),
          outcome: usage.outcome,
          inference_geo: usage.inferenceGeo?.slice(0, 40) ?? null,
          created_at: now,
        };
      }),
    )
    .execute();
}

/** Stores one mapping version: one row per column, in the file's order (append-only). */
export async function insertMapping(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  importJobId: string,
  mapping: ImportMapping,
  modelVersion: string | null,
  acceptedBy: string | null,
  now: Date,
): Promise<void> {
  if (mapping.entries.length === 0) return;
  await trx
    .insertInto('import_mapping')
    .values(
      mapping.entries.map((entry, position) => ({
        organisation_id: scope.organisationId,
        location_id: scope.locationId,
        import_job_id: importJobId,
        mapping_version: mapping.version,
        position,
        source_column: entry.sourceColumn,
        target_field: entry.targetField,
        value_mappings_json: JSON.stringify(mapping.valueMappings.filter((v) => v.sourceColumn === entry.sourceColumn)),
        confidence: entry.confidence === null ? null : entry.confidence.toFixed(3),
        level: entry.level,
        origin: entry.origin,
        rationale: entry.rationale,
        sample_valid: entry.sampleValid === null ? null : entry.sampleValid.toFixed(3),
        issues: entry.issues,
        model_version: entry.origin === 'ai' ? modelVersion : null,
        accepted_by: acceptedBy,
        accepted_at: acceptedBy ? now : null,
        created_at: now,
      })),
    )
    .execute();
}

async function fail(
  deps: ImportAnalysisDeps,
  scope: JobScope,
  job: { id: string; location_id: string; version: number },
  failure: ImportFailure,
  usages: readonly AiUsage[] = [],
): Promise<ImportAnalysisOutcome> {
  const now = deps.now();
  await withTenantContext(deps.db, scope, async (trx) => {
    const updated = await trx
      .updateTable('import_job')
      .set({ status: 'failed', failure, updated_at: now, version: job.version + 1 })
      .where('id', '=', job.id)
      .where('version', '=', job.version)
      .where('status', '=', 'analyzing')
      .executeTakeFirst();
    if (Number(updated.numUpdatedRows) === 1) {
      // FEAT-027: a failed extraction still cost tokens; they are recorded.
      await insertAiCalls(trx, { ...scope, locationId: job.location_id }, job.id, deps, usages, now);
      await auditImport(trx, scope, job, 'import.analysis_failed', { failure }, now);
    }
  });
  deps.logger.info('import analysis failed: the file cannot be read', { importJobId: job.id, failure });
  return 'failed';
}

/** FEAT-027 (DR-178 b): the document waits for the person's permission to send it to the AI layer. */
async function awaitConsent(
  deps: ImportAnalysisDeps,
  scope: JobScope,
  job: { id: string; location_id: string; version: number },
): Promise<ImportAnalysisOutcome> {
  const now = deps.now();
  await withTenantContext(deps.db, scope, async (trx) => {
    const updated = await trx
      .updateTable('import_job')
      .set({
        status: 'awaiting_consent',
        extraction_json: JSON.stringify({ pages: null, records: null, unsupported: [] }),
        updated_at: now,
        version: job.version + 1,
      })
      .where('id', '=', job.id)
      .where('version', '=', job.version)
      .where('status', '=', 'analyzing')
      .executeTakeFirst();
    if (Number(updated.numUpdatedRows) === 1) await auditImport(trx, scope, job, 'import.awaiting_consent', {}, now);
  });
  deps.logger.info('import document waits for consent to extraction', { importJobId: job.id });
  return 'analyzed';
}

/** Upload notes (ZIP) and reader notes; a code counted again replaces the earlier count. */
function mergeNotes(stored: unknown, found: readonly ImportNote[]): ImportNote[] {
  const parsed = z.array(ImportNote).safeParse(stored);
  const byCode = new Map((parsed.success ? parsed.data : []).map((note) => [note.code, note]));
  for (const note of found) byCode.set(note.code, note);
  return [...byCode.values()];
}

export async function auditImport(
  trx: Transaction<DB>,
  scope: JobScope,
  job: { id: string; location_id: string },
  action: string,
  after: Record<string, unknown>,
  now: Date,
): Promise<void> {
  await trx
    .insertInto('audit_event')
    .values({
      organisation_id: scope.organisationId,
      location_id: job.location_id,
      actor_type: 'system',
      actor_id: null,
      occurred_at: now,
      action,
      entity_type: 'import_job',
      entity_id: job.id,
      before_json: null,
      after_json: JSON.stringify(after),
      reason: null,
      correlation_id: currentCorrelationId() ?? null,
    })
    .execute();
}

/**
 * DR-194: the AI layer's proposal (or none) with the deterministic header pass
 * laid over it: a column the pass knows takes its field; another column the
 * AI gave that field loses it (except a note-line field, which takes several);
 * the AI's value mappings stay only for columns whose field did not change.
 */
export function withDictionary(
  proposal: { choices: ColumnChoice[]; valueMappings: ValueMapping[] } | null,
  known: readonly ColumnChoice[],
): { choices: ColumnChoice[]; valueMappings: ValueMapping[] } | null {
  const fixed = new Set(known.flatMap((choice) => (choice.targetField ? [choice.targetField] : [])));
  if (fixed.size === 0) return proposal;
  const fromAi = new Map(proposal?.choices.map((choice) => [choice.sourceColumn, choice]) ?? []);
  const choices = known.map((choice): ColumnChoice => {
    if (choice.targetField) return choice;
    // DR-194 (Codex review, point 4): a bookings column the pass did not give this location stays not imported.
    if (isBookingsColumn(choice.sourceColumn)) return choice;
    const ai = fromAi.get(choice.sourceColumn);
    if (!ai?.targetField || (fixed.has(ai.targetField) && !MULTI_COLUMN_FIELDS.includes(ai.targetField))) {
      return { sourceColumn: choice.sourceColumn, targetField: null, confidence: null, rationale: null };
    }
    return ai;
  });
  const fieldOf = new Map(choices.map((choice) => [choice.sourceColumn, choice.targetField]));
  const valueMappings = (proposal?.valueMappings ?? []).filter(
    (mapping) =>
      fieldOf.get(mapping.sourceColumn) !== null &&
      fieldOf.get(mapping.sourceColumn) === fromAi.get(mapping.sourceColumn)?.targetField,
  );
  return { choices, valueMappings };
}
