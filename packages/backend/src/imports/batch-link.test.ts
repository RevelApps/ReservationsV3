import { describe, expect, it } from 'vitest';
import { linkBatch } from './batch-link.ts';
import type { SourceDocument } from './source.ts';

const doc = (header: string[], rows: string[][]): SourceDocument => ({
  sourceType: 'csv',
  encoding: 'utf-8',
  sheet: null,
  header,
  rows,
});

const reservations = doc(
  ['Klant', 'Datum', 'Personen'],
  [
    ['K-1', '2026-10-14', '2'],
    ['K-9', '2026-10-14', '4'],
  ],
);
const reservationColumns = [
  { sourceColumn: 'Klant', targetField: 'reservation.guestRef' as const },
  { sourceColumn: 'Datum', targetField: 'reservation.date' as const },
  { sourceColumn: 'Personen', targetField: 'reservation.partySize' as const },
];
const guests = {
  document: doc(
    ['Nr', 'Naam', 'E-mail'],
    [
      ['K-1', 'Fenna Bakker', 'fenna@example.test'],
      ['K-2', 'Joris Smit', ''],
    ],
  ),
  columns: [
    { sourceColumn: 'Nr', targetField: 'guest.externalId' as const },
    { sourceColumn: 'Naam', targetField: 'guest.name' as const },
    { sourceColumn: 'E-mail', targetField: 'guest.email' as const },
  ],
};

describe('linking the files of a batch (FEAT-027)', () => {
  it('a guest number brings the name and e-mail from the guests file; an unknown number stays empty', () => {
    const result = linkBatch(reservations, reservationColumns, [guests]);
    expect(result.linked).toBe(1);
    expect(result.document.header).toEqual([
      'Klant',
      'Datum',
      'Personen',
      'guest.name (linked)',
      'guest.email (linked)',
    ]);
    expect(result.document.rows).toEqual([
      ['K-1', '2026-10-14', '2', 'Fenna Bakker', 'fenna@example.test'],
      ['K-9', '2026-10-14', '4', '', ''],
    ]);
    expect(result.columns.slice(3)).toEqual([
      { sourceColumn: 'guest.name (linked)', targetField: 'guest.name' },
      { sourceColumn: 'guest.email (linked)', targetField: 'guest.email' },
    ]);
  });

  it('never overwrites a field the file maps itself; without a key column nothing changes', () => {
    const own = linkBatch(
      doc(['Klant', 'Naam'], [['K-1', 'Eigen naam']]),
      [
        { sourceColumn: 'Klant', targetField: 'guest.externalId' },
        { sourceColumn: 'Naam', targetField: 'guest.name' },
      ],
      [guests],
    );
    expect(own.document.rows).toEqual([['K-1', 'Eigen naam', 'fenna@example.test']]);
    const none = linkBatch(reservations, reservationColumns.slice(1), [guests]);
    expect(none.document).toBe(reservations);
    expect(none.linked).toBe(0);
  });
});
