import {
  AiMappingProposal,
  AiSourceRecognition,
  type ImportAiRejection,
  IMPORT_LIMITS,
  MULTI_COLUMN_FIELDS,
  IMPORT_THRESHOLDS,
  type ImportMapping,
  type MappingEntry,
  type MappingIssue,
  type MappingOrigin,
  mappingLevel,
  missingFields,
  type SourceSchema,
  TARGET_FIELD_KEYS,
  type TargetField,
  targetSpec,
  type ValueMapping,
  VALUE_TARGETS,
} from '@guestit/contracts';
import { cellReader } from './dictionary.ts';
import { HELD_VALUE, KNOWN_VALUES, normaliseField, valueKey as aliasKey, valueMapsOf } from './normalise.ts';
import type { SourceDocument } from './source.ts';

/**
 * Deterministic validation (block B23; AI-MIGRATION-ARCHITECTURE § 4–5;
 * threats T17, T19). The AI answer is data: parsed against a strict schema,
 * every field against the allowlist, every column against the file. One
 * violation in the column mappings rejects the whole answer — nothing of it
 * is used and the mapping is manual. An invalid value mapping is the
 * exception (register DR-178 i): it alone is dropped and counted, and its
 * source value stays unmapped for the person. What passes is still only a
 * proposal: each entry is checked on the sample, and its level comes from
 * those checks.
 */

export interface ColumnChoice {
  sourceColumn: string;
  targetField: TargetField | null;
  confidence: number | null;
  rationale: string | null;
}

export type ProposalResult =
  | {
      ok: true;
      choices: ColumnChoice[];
      valueMappings: ValueMapping[];
      /** Value mappings dropped as invalid (DR-178 i); low-confidence ones are not counted. */
      droppedValueMappings: number;
      source: AiSourceRecognition | null;
    }
  | { ok: false; rejection: ImportAiRejection };

const ALLOWED = new Set<string>(TARGET_FIELD_KEYS);

/**
 * Validates an AI answer against the columns as they were sent (`sentNames`)
 * and translates them back to the file's columns.
 */
export function validateProposal(
  raw: unknown,
  sentNames: readonly string[],
  columns: readonly string[],
): ProposalResult {
  const parsed = AiMappingProposal.safeParse(raw);
  if (!parsed.success) return { ok: false, rejection: 'invalid_answer' };
  const proposal = parsed.data;
  const byName = new Map(sentNames.map((name, index) => [name, columns[index]!]));
  const choices = new Map<string, ColumnChoice>();
  const targets = new Set<string>();
  for (const mapping of proposal.mappings) {
    const column = byName.get(mapping.sourceColumn);
    if (column === undefined) return { ok: false, rejection: 'unknown_column' };
    if (!ALLOWED.has(mapping.targetField)) return { ok: false, rejection: 'unknown_field' };
    // DR-189 (part 2): a note-line field takes several columns.
    if (targets.has(mapping.targetField) && !MULTI_COLUMN_FIELDS.includes(mapping.targetField as TargetField))
      return { ok: false, rejection: 'duplicate_target' };
    if (choices.has(column)) return { ok: false, rejection: 'invalid_answer' };
    targets.add(mapping.targetField);
    choices.set(column, {
      sourceColumn: column,
      targetField: mapping.targetField as TargetField,
      confidence: mapping.confidence,
      rationale: mapping.rationale?.trim().slice(0, 300) || null,
    });
  }
  for (const name of proposal.unmapped) {
    if (!byName.has(name)) return { ok: false, rejection: 'unknown_column' };
  }
  // DR-178 (i): an invalid value mapping — a column that is not in the file or not mapped to a
  // value-mapped field, or a value outside that field's allowed values — is dropped on its own and
  // counted; its source value stays unmapped for the person. The rest of the answer stays.
  // Codex review of 609fae2b (points 1 and 2): the AI never decides a value a person has to. Per column and
  // source value (trimmed, case ignored, as the normaliser reads it): proposals that disagree — an invalid
  // target beside a valid one, or two different valid targets, in any order — and a proposal that maps a
  // canonical value onto another one (Cancelled -> confirmed) hold the value for the person.
  let droppedValueMappings = 0;
  const proposals = new Map<
    string,
    { sourceColumn: string; sourceValue: string; targets: Set<string>; held: boolean; sure: boolean }
  >();
  for (const mapping of proposal.valueMappings) {
    const column = byName.get(mapping.sourceColumn);
    const field = column === undefined ? undefined : choices.get(column)?.targetField;
    const allowed: readonly string[] | undefined = field
      ? VALUE_TARGETS[field as keyof typeof VALUE_TARGETS]
      : undefined;
    const valid = allowed !== undefined && allowed.includes(mapping.targetValue);
    if (!valid) droppedValueMappings += 1;
    // A value mapping of a column that is not value-mapped (or not in the file) is only dropped.
    if (!allowed) continue;
    const valueKey = mapping.sourceValue.trim().toLowerCase();
    const key = `${column!}\u0000${valueKey}`;
    const entry = proposals.get(key) ?? {
      sourceColumn: column!,
      sourceValue: mapping.sourceValue,
      targets: new Set<string>(),
      held: false,
      sure: false,
    };
    entry.targets.add(mapping.targetValue);
    if (!valid) entry.held = true;
    else {
      // Codex review of 4f42c459, point 1 (DR-194): a value the normaliser reads without the AI — a canonical
      // value or a built-in alias (Mx is none) — is never overridden by the AI.
      const known = KNOWN_VALUES[field as keyof typeof KNOWN_VALUES] as Readonly<Record<string, string>> | undefined;
      const deterministic = allowed.includes(valueKey) ? valueKey : known?.[aliasKey(mapping.sourceValue)];
      if (deterministic !== undefined && mapping.targetValue !== deterministic) entry.held = true;
    }
    // Codex review of 8fe13c48: one sure proposal is enough when every proposal of the value agrees.
    if (mapping.confidence >= IMPORT_THRESHOLDS.medium) entry.sure = true;
    proposals.set(key, entry);
  }
  const valueMappings: ValueMapping[] = [];
  const held: ValueMapping[] = [];
  for (const entry of proposals.values()) {
    const value = { sourceColumn: entry.sourceColumn, sourceValue: entry.sourceValue };
    if (entry.held || entry.targets.size > 1) held.push({ ...value, targetValue: HELD_VALUE });
    else if (entry.sure) valueMappings.push({ ...value, targetValue: [...entry.targets][0]! });
  }
  valueMappings.push(...held);
  // FEAT-027: the source recognition is checked on its own; an invalid one is dropped and the mapping stays.
  const recognition = AiSourceRecognition.safeParse(proposal.source);
  return {
    ok: true,
    source: recognition.success ? recognition.data : null,
    choices: columns.map(
      (column) => choices.get(column) ?? { sourceColumn: column, targetField: null, confidence: null, rationale: null },
    ),
    valueMappings,
    droppedValueMappings,
  };
}

const RESERVATION_CORE = new Set<TargetField>(['reservation.date', 'reservation.time', 'reservation.partySize']);
const GUEST_FILE_RATIONALE = 'A guest file has no reservations: no column is mapped to a reservation field.';

/**
 * A guest file stays a guest file. When no column of an AI proposal is a
 * reservation date, time or party size, the file holds no reservations (a
 * guest export such as Zenchef's) and the proposal keeps no reservation
 * field: a note becomes the guest note when that is still free, every other
 * reservation field becomes "do not import". Otherwise one stray column
 * (a no-show flag, a note, a reference) turns the file into a reservations
 * file whose every row lacks a date, a time and a party size. A person can
 * still map any column by hand.
 */
export function keepGuestFile<T extends { choices: ColumnChoice[]; valueMappings: ValueMapping[] }>(proposal: T): T {
  if (proposal.choices.some((choice) => choice.targetField && RESERVATION_CORE.has(choice.targetField))) {
    return proposal;
  }
  const taken = new Set(proposal.choices.flatMap((choice) => (choice.targetField ? [choice.targetField] : [])));
  const changed = new Set<string>();
  const choices = proposal.choices.map((choice): ColumnChoice => {
    if (!choice.targetField || targetSpec(choice.targetField).entity !== 'reservation') return choice;
    changed.add(choice.sourceColumn);
    if (choice.targetField === 'reservation.note' && !taken.has('guest.notes')) {
      taken.add('guest.notes');
      return { ...choice, targetField: 'guest.notes', rationale: GUEST_FILE_RATIONALE };
    }
    return { ...choice, targetField: null, confidence: null, rationale: GUEST_FILE_RATIONALE };
  });
  const valueMappings = proposal.valueMappings.filter((mapping) => !changed.has(mapping.sourceColumn));
  return { ...proposal, choices, valueMappings };
}

/** Manual value mappings: only for a value-mapped field of a mapped column, only to an allowed value. */
export function checkValueMappings(choices: readonly ColumnChoice[], valueMappings: readonly ValueMapping[]): boolean {
  const fieldOf = new Map(choices.map((choice) => [choice.sourceColumn, choice.targetField]));
  return valueMappings.every((mapping) => {
    const field = fieldOf.get(mapping.sourceColumn);
    const allowed = field ? VALUE_TARGETS[field as keyof typeof VALUE_TARGETS] : undefined;
    return Boolean(allowed?.includes(mapping.targetValue));
  });
}

/**
 * The mapping with its checks: type fit and the sample (the first
 * IMPORT_LIMITS.sampleRows rows) for every mapped column. An AI-unmapped
 * column is LOW (to be reviewed); a column a person chose not to import is not.
 */
export function evaluateMapping(
  document: SourceDocument,
  schema: SourceSchema,
  choices: readonly ColumnChoice[],
  valueMappings: readonly ValueMapping[],
  origin: MappingOrigin,
  options: { country: string; version: number },
): ImportMapping {
  const sample = document.rows.slice(0, IMPORT_LIMITS.sampleRows);
  // DR-194: a Zenchef export's empty marker is an empty cell.
  const readCell = cellReader(document.header);
  const maps = valueMapsOf(valueMappings);
  const entries: MappingEntry[] = choices.map((choice) => {
    const index = document.header.indexOf(choice.sourceColumn);
    const column = schema.columns[index];
    if (!choice.targetField || !column) {
      return {
        sourceColumn: choice.sourceColumn,
        targetField: null,
        confidence: null,
        level: origin === 'ai' ? 'low' : 'high',
        origin,
        rationale: choice.rationale,
        sampleValid: null,
        issues: [],
      };
    }
    const spec = targetSpec(choice.targetField);
    const issues: MappingIssue[] = [];
    if (column.inferredType !== 'empty' && !(spec.fits as readonly string[]).includes(column.inferredType)) {
      issues.push('type_mismatch');
    }
    const context = { country: options.country, values: maps.get(choice.sourceColumn) };
    let checked = 0;
    let valid = 0;
    let unmapped = false;
    for (const row of sample) {
      const value = readCell(row[index]);
      if (value === '') continue;
      const result = normaliseField(choice.targetField, value, context);
      if ('unmapped' in result) {
        unmapped = true;
        continue;
      }
      checked += 1;
      if (result.ok) valid += 1;
    }
    const sampleValid = checked === 0 ? (unmapped ? null : 1) : Math.round((valid / checked) * 1000) / 1000;
    if (sampleValid !== null && sampleValid < IMPORT_THRESHOLDS.mediumSample) issues.push('sample_invalid');
    if (unmapped) issues.push('unmapped_value');
    if (choice.confidence !== null && choice.confidence < IMPORT_THRESHOLDS.medium) issues.push('low_confidence');
    return {
      sourceColumn: choice.sourceColumn,
      targetField: choice.targetField,
      confidence: choice.confidence,
      level: mappingLevel(choice.confidence, sampleValid, issues),
      origin,
      rationale: choice.rationale,
      sampleValid,
      issues,
    };
  });
  const mapped = entries.flatMap((entry) => (entry.targetField ? [entry.targetField] : []));
  return {
    version: options.version,
    origin,
    entries,
    valueMappings: [...valueMappings],
    missing: missingFields(mapped),
  };
}
