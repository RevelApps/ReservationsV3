import { SOURCE_THRESHOLD, SourceSchema, type ValueMapping } from '@guestit/contracts';
import type { Selectable, Transaction } from 'kysely';
import type { DB, ImportTemplate } from '../database/db.generated.ts';
import { isHeldValue } from './normalise.ts';
import {
  type Fingerprint,
  fingerprintOf,
  type StoredTemplate,
  TemplateEntries,
  type TemplateMatch,
  TemplateValueMappings,
} from './templates.ts';

/**
 * The learned templates in the database (FEAT-027; DR-178 e, h). Every query
 * is filtered by the organisation as well as by row-level security; templates
 * never cross organisations. Builder queries only — no SQL from text.
 */

/** How many active templates of an organisation are compared for a partial match. */
const CANDIDATES = 200;

/** A stored row as a template; null when its stored entries no longer pass the checks. */
export function storedTemplate(row: Selectable<ImportTemplate>): StoredTemplate | null {
  const entries = TemplateEntries.safeParse(row.entries_json);
  const values = TemplateValueMappings.safeParse(row.value_mappings_json);
  if (!entries.success || !values.success) return null;
  return {
    id: row.id,
    version: row.version,
    columns: row.columns,
    entries: entries.data,
    valueMappings: values.data,
    platform: row.source_platform,
  };
}

/** The active template with this fingerprint, and the candidates that share at least one column. */
export async function loadTemplates(
  trx: Transaction<DB>,
  organisationId: string,
  print: Fingerprint,
): Promise<{ exact: StoredTemplate | null; candidates: StoredTemplate[] }> {
  const exactRow = await trx
    .selectFrom('import_template')
    .selectAll()
    .where('organisation_id', '=', organisationId)
    .where('fingerprint', '=', print.fingerprint)
    .where('status', '=', 'active')
    .executeTakeFirst();
  const exact = exactRow ? storedTemplate(exactRow) : null;
  if (exact) return { exact, candidates: [] };
  const rows = await trx
    .selectFrom('import_template')
    .selectAll()
    .where('organisation_id', '=', organisationId)
    .where('status', '=', 'active')
    // One array parameter (the shared-column test), not a list of values.
    .where((eb) => eb('columns', '&&', eb.val(print.columns)))
    .orderBy('updated_at', 'desc')
    .limit(CANDIDATES)
    .execute();
  return { exact: null, candidates: rows.flatMap((row) => storedTemplate(row) ?? []) };
}

/** Marks the job with the template it used and counts the use. */
export async function recordTemplateUse(
  trx: Transaction<DB>,
  jobId: string,
  matched: TemplateMatch,
  now: Date,
): Promise<void> {
  await trx
    .updateTable('import_job')
    .set({
      template_id: matched.template.id,
      template_match: matched.match,
      template_matched_columns: matched.known.size,
    })
    .where('id', '=', jobId)
    .execute();
  await trx
    .updateTable('import_template')
    .set((eb) => ({ uses: eb('uses', '+', 1), last_used_at: now }))
    .where('id', '=', matched.template.id)
    .execute();
}

export type LearnOutcome =
  | { learned: false; reason: 'nothing_mapped' | 'unchanged' | 'concurrent' }
  | { learned: true; templateId: string; version: number; replaced: string | null };

/**
 * Learns the committed job's mapping in force as a template (FEAT-027 § 5):
 * column names, target fields and value mappings only. The same mapping again
 * changes nothing; a different mapping for the same structure retires the
 * active version and adds the next. Never fails the commit: a concurrent
 * commit of the same structure that learned first wins.
 */
export async function learnTemplate(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  jobId: string,
  now: Date,
): Promise<LearnOutcome> {
  const job = await trx
    .selectFrom('import_job as j')
    .innerJoin('import_source as s', 's.import_job_id', 'j.id')
    .select(['j.mapping_version', 'j.source_platform', 'j.source_confidence', 's.schema_json'])
    .where('j.organisation_id', '=', scope.organisationId)
    .where('j.id', '=', jobId)
    .executeTakeFirstOrThrow();
  const schema = SourceSchema.safeParse(job.schema_json);
  if (!schema.success || job.mapping_version < 1) return { learned: false, reason: 'nothing_mapped' };
  const rows = await trx
    .selectFrom('import_mapping')
    .select(['source_column', 'target_field', 'value_mappings_json'])
    .where('organisation_id', '=', scope.organisationId)
    .where('import_job_id', '=', jobId)
    .where('mapping_version', '=', job.mapping_version)
    .orderBy('position')
    .execute();
  const entries = TemplateEntries.safeParse(
    rows.map((row) => ({ sourceColumn: row.source_column, targetField: row.target_field })),
  );
  if (!entries.success || !entries.data.some((entry) => entry.targetField !== null)) {
    return { learned: false, reason: 'nothing_mapped' };
  }
  // A value held for a person (DR-178 i) is no mapping: a template never learns it.
  const valueMappings = rows
    .flatMap((row) => row.value_mappings_json as unknown as ValueMapping[])
    .filter((mapping) => !isHeldValue(mapping));
  const print = fingerprintOf(schema.data.columns.map((column) => column.name));
  const platform =
    job.source_platform && Number(job.source_confidence ?? 0) >= SOURCE_THRESHOLD ? job.source_platform : null;

  const active = await trx
    .selectFrom('import_template')
    .selectAll()
    .where('organisation_id', '=', scope.organisationId)
    .where('fingerprint', '=', print.fingerprint)
    .where('status', '=', 'active')
    .forUpdate()
    .executeTakeFirst();
  if (active && sameMapping(active, entries.data, valueMappings)) {
    return { learned: false, reason: 'unchanged' };
  }
  if (active) {
    await trx
      .updateTable('import_template')
      .set({ status: 'retired', retired_at: now, updated_at: now, row_version: active.row_version + 1 })
      .where('id', '=', active.id)
      .execute();
  }
  const last = await trx
    .selectFrom('import_template')
    .select((eb) => eb.fn.max('version').as('version'))
    .where('organisation_id', '=', scope.organisationId)
    .where('fingerprint', '=', print.fingerprint)
    .executeTakeFirst();
  const version = Number(last?.version ?? 0) + 1;
  const inserted = await trx
    .insertInto('import_template')
    .values({
      organisation_id: scope.organisationId,
      location_id: scope.locationId,
      fingerprint: print.fingerprint,
      version,
      columns: print.columns,
      entries_json: JSON.stringify(entries.data),
      value_mappings_json: JSON.stringify(valueMappings),
      source_platform: platform,
      learned_from_job_id: jobId,
      created_at: now,
      updated_at: now,
    })
    .onConflict((oc) => oc.doNothing())
    .returning('id')
    .executeTakeFirst();
  if (!inserted) return { learned: false, reason: 'concurrent' };
  return { learned: true, templateId: inserted.id, version, replaced: active?.id ?? null };
}

function sameMapping(
  row: Selectable<ImportTemplate>,
  entries: TemplateEntries,
  valueMappings: readonly ValueMapping[],
): boolean {
  const stored = storedTemplate(row);
  if (!stored) return false;
  // Compared field by field: jsonb does not keep the order of an object's keys.
  const entryKey = (list: TemplateEntries) => JSON.stringify(list.map((e) => [e.sourceColumn, e.targetField]).sort());
  const valueKey = (list: readonly ValueMapping[]) =>
    JSON.stringify(list.map((v) => [v.sourceColumn, v.sourceValue, v.targetValue]).sort());
  return entryKey(stored.entries) === entryKey(entries) && valueKey(stored.valueMappings) === valueKey(valueMappings);
}

/**
 * A rolled-back import unlearns its template (FEAT-027): the active version
 * it taught is retired, so a wrong mapping is not reused. Earlier versions
 * stay retired; the next commit learns again.
 */
export async function retireLearnedFrom(
  trx: Transaction<DB>,
  organisationId: string,
  jobId: string,
  now: Date,
): Promise<string | null> {
  const retired = await trx
    .updateTable('import_template')
    .set((eb) => ({ status: 'retired', retired_at: now, updated_at: now, row_version: eb('row_version', '+', 1) }))
    .where('organisation_id', '=', organisationId)
    .where('learned_from_job_id', '=', jobId)
    .where('status', '=', 'active')
    .returning('id')
    .executeTakeFirst();
  return retired?.id ?? null;
}
