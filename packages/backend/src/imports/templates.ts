import { createHash } from 'node:crypto';
import { TargetField, TEMPLATE_PARTIAL_MIN, ValueMapping } from '@guestit/contracts';
import { z } from 'zod';
import { checkValueMappings, type ColumnChoice } from './mapping.ts';
import { isHeldValue } from './normalise.ts';

/**
 * Learning templates (FEAT-027; DR-178 e, h). Pure: no database. A template
 * is the approved mapping of one file structure, identified by a fingerprint
 * of its normalised column names — never by values. A file with the same
 * columns (in any order, any case) reuses it without an AI call; a file whose
 * columns mostly overlap reuses the known columns and leaves the rest to the
 * AI layer or the person (structural drift).
 */

/** Case, accents' composition, surrounding and repeated spaces do not make a different column. */
export function normaliseColumn(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface Fingerprint {
  fingerprint: string;
  /** The normalised column names, sorted and unique. */
  columns: string[];
}

export function fingerprintOf(header: readonly string[]): Fingerprint {
  const columns = [...new Set(header.map(normaliseColumn))].sort();
  const fingerprint = createHash('sha256').update(columns.join('\u001f')).digest('hex');
  return { fingerprint, columns };
}

/** What a stored template holds; parsed again on every read (stored data is checked like any input). */
export const TemplateEntries = z.array(
  z.object({ sourceColumn: z.string().min(1).max(200), targetField: TargetField.nullable() }),
);
export type TemplateEntries = z.infer<typeof TemplateEntries>;
export const TemplateValueMappings = z.array(ValueMapping);

export interface StoredTemplate {
  id: string;
  version: number;
  columns: readonly string[];
  entries: TemplateEntries;
  valueMappings: readonly ValueMapping[];
  platform: string | null;
}

export interface TemplateMatch {
  template: StoredTemplate;
  match: 'exact' | 'partial';
  /** The file's columns the template knows (by normalised name). */
  known: Set<string>;
  /** A choice for every known column, under the file's own column name. */
  choices: Map<string, ColumnChoice>;
  valueMappings: ValueMapping[];
}

/** Jaccard overlap of two sets of normalised names. */
export function overlap(a: readonly string[], b: readonly string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  let shared = 0;
  for (const name of left) if (right.has(name)) shared += 1;
  const union = left.size + right.size - shared;
  return union === 0 ? 0 : shared / union;
}

/**
 * The best template for a file: the exact fingerprint first, otherwise the
 * candidate with the largest overlap of at least TEMPLATE_PARTIAL_MIN.
 */
export function matchTemplate(
  header: readonly string[],
  print: Fingerprint,
  exact: StoredTemplate | null,
  candidates: readonly StoredTemplate[],
): TemplateMatch | null {
  let chosen: StoredTemplate | null = exact;
  let match: 'exact' | 'partial' = 'exact';
  if (!chosen) {
    let best = 0;
    for (const candidate of candidates) {
      const score = overlap(print.columns, candidate.columns);
      if (score >= TEMPLATE_PARTIAL_MIN && score > best) {
        best = score;
        chosen = candidate;
      }
    }
    match = 'partial';
  }
  if (!chosen) return null;

  const byName = new Map(chosen.entries.map((entry) => [normaliseColumn(entry.sourceColumn), entry.targetField]));
  const known = new Set<string>();
  const choices = new Map<string, ColumnChoice>();
  const targets = new Set<string>();
  for (const column of header) {
    const key = normaliseColumn(column);
    if (!byName.has(key) || choices.has(column)) continue;
    const target = byName.get(key) ?? null;
    // A file with two columns that normalise alike: the target goes to the first only.
    if (target && targets.has(target)) continue;
    if (target) targets.add(target);
    known.add(column);
    choices.set(column, { sourceColumn: column, targetField: target, confidence: 1, rationale: null });
  }
  if (known.size === 0) return null;
  const columnOf = new Map(header.map((column) => [normaliseColumn(column), column]));
  const valueMappings = chosen.valueMappings.flatMap((mapping) => {
    const column = columnOf.get(normaliseColumn(mapping.sourceColumn));
    return column && known.has(column) ? [{ ...mapping, sourceColumn: column }] : [];
  });
  // Only value mappings that still fit the chosen fields (the allowlist of values).
  const fitting = valueMappings.filter((mapping) => checkValueMappings([...choices.values()], [mapping]));
  return { template: chosen, match, known, choices, valueMappings: fitting };
}

/**
 * The template's choices merged over the AI layer's (a known column always
 * follows the approved template; a new column keeps the AI's proposal) or,
 * without an AI proposal, unmapped for the person to choose.
 */
export function mergeChoices(
  header: readonly string[],
  matched: TemplateMatch,
  ai: { choices: readonly ColumnChoice[]; valueMappings: readonly ValueMapping[] } | null,
): { choices: ColumnChoice[]; valueMappings: ValueMapping[] } {
  const fromAi = new Map(ai?.choices.map((choice) => [choice.sourceColumn, choice]) ?? []);
  const taken = new Set(
    [...matched.choices.values()].flatMap((choice) => (choice.targetField ? [choice.targetField] : [])),
  );
  const choices = header.map((column): ColumnChoice => {
    const known = matched.choices.get(column);
    if (known) return known;
    const proposed = fromAi.get(column);
    // An AI target the template already gives to another column is dropped: one column per field.
    if (proposed?.targetField && !taken.has(proposed.targetField)) return proposed;
    return { sourceColumn: column, targetField: null, confidence: null, rationale: null };
  });
  const aiValues = (ai?.valueMappings ?? []).filter((mapping) => !matched.known.has(mapping.sourceColumn));
  // A value the AI's answer held for the person (DR-178 i) stays held.
  const valueMappings = [...matched.valueMappings, ...aiValues].filter(
    (mapping) => isHeldValue(mapping) || checkValueMappings(choices, [mapping]),
  );
  return { choices, valueMappings };
}
