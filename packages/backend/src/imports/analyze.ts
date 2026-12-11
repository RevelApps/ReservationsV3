import type {
  AiSourceRecognition,
  ImportAiOutcome,
  ImportAiRejection,
  ImportFailure,
  ImportMapping,
  ImportSourceType,
  JobScope,
  ValueMapping,
} from '@guestit/contracts';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import type { Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { ObjectStore } from '../files/object-store.ts';
import type { AiUsage, ImportAiProvider } from './ai.ts';
import { estimateCostMicros } from './anthropic.ts';
import { ImportFileError } from './errors.ts';
import { type ColumnChoice, evaluateMapping, validateProposal } from './mapping.ts';
import { assertMasked, buildAiRequest } from './masking.ts';
import { discoverSchema } from './schema.ts';
import { loadTemplates, recordTemplateUse } from './template-store.ts';
import { fingerprintOf, matchTemplate, mergeChoices, type TemplateMatch } from './templates.ts';
import { readSource, type SourceDocument } from './source.ts';

/**
 * The analysis of one import job (block B23; worker job `import.analyze`):
 * read the stored file, discover its schema, ask the AI layer for a mapping
 * proposal when one is configured, validate that proposal deterministically
 * and store it as mapping version 1 (append-only). Without an AI provider, or
 * when its answer is rejected or the call fails, no proposal is stored and
 * the mapping is manual (AIMIG-003). A file that cannot be read fails the job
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
  /** FEAT-025: the estimated cost of one AI call in millionths of a dollar (default: the price table). */
  costOf?: (usage: AiUsage) => number | null;
}

export type ImportAnalysisOutcome = 'analyzed' | 'failed' | 'skipped';

export async function analyzeImport(
  deps: ImportAnalysisDeps,
  scope: JobScope,
  importJobId: string,
): Promise<ImportAnalysisOutcome> {
  const { db, logger } = deps;
  const fields = { importJobId, organisationId: scope.organisationId };
  const job = await withTenantContext(db, scope, (trx) =>
    trx
      .selectFrom('import_job as j')
      .innerJoin('import_source as s', 's.import_job_id', 'j.id')
      .innerJoin('organisation as o', 'o.id', 'j.organisation_id')
      .select([
        'j.id',
        'j.location_id',
        'j.status',
        'j.version',
        'j.mapping_version',
        's.file_ref',
        's.source_type',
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
  if (!deps.store) throw new Error('import analysis needs object storage (OBJECT_STORAGE_*)');
  const bytes = await deps.store.get('quarantine', job.file_ref);
  if (!bytes) return fail(deps, scope, job, 'file_missing');

  let document: SourceDocument;
  try {
    document = readSource(bytes, job.source_type as ImportSourceType);
  } catch (error) {
    if (error instanceof ImportFileError) return fail(deps, scope, job, error.failure);
    throw error;
  }
  const schema = discoverSchema(document);

  // FEAT-025: a learned template of the organisation — the same columns need no AI call at all.
  const print = fingerprintOf(document.header);
  const stored = await withTenantContext(db, scope, (trx) => loadTemplates(trx, scope.organisationId, print));
  const matched: TemplateMatch | null = matchTemplate(document.header, print, stored.exact, stored.candidates);

  let outcome: ImportAiOutcome = 'off';
  let rejection: ImportAiRejection | null = null;
  let mapping: ImportMapping | null = null;
  let source: AiSourceRecognition | null = null;
  const usages: AiUsage[] = [];
  let proposal: { choices: ColumnChoice[]; valueMappings: ValueMapping[] } | null = null;
  if (deps.ai && matched?.match !== 'exact') {
    const { request, names } = buildAiRequest(document, schema);
    // Throws before anything is sent when a value slipped through the masking.
    assertMasked(request);
    let answer: unknown;
    try {
      answer = await deps.ai.propose(request, (usage) => usages.push(usage));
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
      } else {
        outcome = 'rejected';
        rejection = result.rejection;
        logger.warn('import AI answer rejected; the mapping is manual', { ...fields, rejection });
      }
    }
  }

  const options = { country: job.country, version: job.mapping_version + 1 };
  if (matched) {
    // Known columns follow the approved template; new columns keep the AI's proposal or wait for the person.
    const merged = mergeChoices(document.header, matched, proposal);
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
    mapping = evaluateMapping(document, schema, proposal.choices, proposal.valueMappings, 'ai', options);
  }

  const now = deps.now();
  const saved = await withTenantContext(db, scope, async (trx) => {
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
      },
      now,
    );
    return true;
  });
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

/** FEAT-025: one append-only row per AI call, with its tokens and estimated cost (never content). */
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
): Promise<ImportAnalysisOutcome> {
  const now = deps.now();
  await withTenantContext(deps.db, scope, async (trx) => {
    const updated = await trx
      .updateTable('import_job')
      .set({ status: 'failed', failure, updated_at: now, version: job.version + 1 })
      .where('id', '=', job.id)
      .where('version', '=', job.version)
      .executeTakeFirst();
    if (Number(updated.numUpdatedRows) === 1)
      await auditImport(trx, scope, job, 'import.analysis_failed', { failure }, now);
  });
  deps.logger.info('import analysis failed: the file cannot be read', { importJobId: job.id, failure });
  return 'failed';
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
