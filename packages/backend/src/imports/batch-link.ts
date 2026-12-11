import type { TargetField } from '@guestit/contracts';
import type { SourceDocument } from './source.ts';

/**
 * Linking the files of one batch (FEAT-025; DR-164 c): a reservations file
 * that names its guest only by a number (`reservation.guestRef` or
 * `guest.externalId`) gets the guest's details from another file of the same
 * upload that lists guests by that number (`guest.externalId`). The details
 * are added as extra columns, so the usual checks, matching and preview see
 * them exactly like columns of the file itself. Only guest fields the file
 * does not map itself are added; nothing is overwritten. Pure.
 */
export interface LinkedColumn {
  sourceColumn: string;
  targetField: TargetField;
}

export interface BatchSibling {
  document: SourceDocument;
  columns: readonly LinkedColumn[];
}

const LINKABLE: readonly TargetField[] = [
  'guest.name',
  'guest.firstName',
  'guest.lastName',
  'guest.email',
  'guest.phone',
  'guest.language',
  'guest.notes',
  'guest.tags',
];

export const LINKED_SUFFIX = ' (linked)';

export function linkBatch(
  document: SourceDocument,
  columns: readonly LinkedColumn[],
  siblings: readonly BatchSibling[],
): { document: SourceDocument; columns: LinkedColumn[]; linked: number } {
  const keyColumn =
    columns.find((c) => c.targetField === 'reservation.guestRef') ??
    columns.find((c) => c.targetField === 'guest.externalId');
  const unchanged = { document, columns: [...columns], linked: 0 };
  if (!keyColumn) return unchanged;
  const keyIndex = document.header.indexOf(keyColumn.sourceColumn);
  if (keyIndex < 0) return unchanged;
  const own = new Set(columns.map((c) => c.targetField));
  const wanted = LINKABLE.filter((field) => !own.has(field));
  if (wanted.length === 0) return unchanged;

  // externalId → field → value, the first file and row that gives a value wins.
  const details = new Map<string, Map<TargetField, string>>();
  const found = new Set<TargetField>();
  for (const sibling of siblings) {
    const id = sibling.columns.find((c) => c.targetField === 'guest.externalId');
    const idIndex = id ? sibling.document.header.indexOf(id.sourceColumn) : -1;
    if (idIndex < 0) continue;
    const fields = wanted.flatMap((field) => {
      const column = sibling.columns.find((c) => c.targetField === field);
      const index = column ? sibling.document.header.indexOf(column.sourceColumn) : -1;
      return index < 0 ? [] : [{ field, index }];
    });
    if (fields.length === 0) continue;
    for (const row of sibling.document.rows) {
      const key = (row[idIndex] ?? '').trim();
      if (key === '') continue;
      const entry = details.get(key) ?? new Map<TargetField, string>();
      for (const { field, index } of fields) {
        const value = (row[index] ?? '').trim();
        if (value !== '' && !entry.has(field)) {
          entry.set(field, value);
          found.add(field);
        }
      }
      details.set(key, entry);
    }
  }
  const added = wanted.filter((field) => found.has(field));
  if (added.length === 0) return unchanged;

  let linked = 0;
  const rows = document.rows.map((row) => {
    const entry = details.get((row[keyIndex] ?? '').trim());
    if (entry && entry.size > 0) linked += 1;
    return [...row, ...added.map((field) => entry?.get(field) ?? '')];
  });
  const names = added.map((field) => `${field}${LINKED_SUFFIX}`);
  return {
    document: { ...document, header: [...document.header, ...names], rows },
    columns: [...columns, ...added.map((field, i) => ({ sourceColumn: names[i]!, targetField: field }))],
    linked,
  };
}
