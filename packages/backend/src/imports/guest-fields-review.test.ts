import { describe, expect, it } from 'vitest';
import { groupRows, type MappedColumn, parseRows, useAlternatives } from './rows.ts';
import { readSource } from './source.ts';

// DR-189, review 2026-12-19 (Codex on 063df7b, points A1-A5): each case failed
// before the fix. Invented data only.

const csv = (lines: string[][]) => readSource(Buffer.from(lines.map((l) => l.join(';')).join('\n')), 'csv');
const columnsOf = (pairs: [string, string][]): MappedColumn[] =>
  pairs.map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }) as MappedColumn);
const NOBODY = { emails: new Set<string>(), phones: new Set<string>() };

describe('DR-189 review: professional email and phone', () => {
  const columns = columnsOf([
    ['Guest ID', 'guest.externalId'],
    ['Name', 'guest.name'],
    ['Email', 'guest.email'],
    ['Phone', 'guest.phone'],
    ['Professional email', 'guest.emailAlt'],
  ]);
  const read = (lines: string[][]) => {
    const rows = parseRows(
      csv([['Guest ID', 'Name', 'Email', 'Phone', 'Professional email'], ...lines]),
      columns,
      [],
      'NL',
    );
    useAlternatives(rows, NOBODY);
    return rows;
  };

  it('A1: an office address that one guest gives beside a private one is shared with the next guest', () => {
    const rows = read([
      ['', 'Ada Aal', 'ada@example.test', '', 'office@example.test'],
      ['', 'Bob Bos', '', '0612340011', 'office@example.test'],
    ]);
    expect(rows[0]!.values.email).toBe('ada@example.test');
    expect(rows[1]!.values.email).toBeNull();
    expect(rows[1]!.issues).toEqual([{ field: 'guest.emailAlt', code: 'shared_value' }]);
  });

  it('A2: one source customer stays one guest; the professional address does not reach a guest with its own', () => {
    const rows = read([
      ['K-1', 'Cas Cop', 'cas@example.test', '', ''],
      ['K-1', 'Cas Cop', '', '', 'cas.work@example.test'],
    ]);
    expect(rows[1]!.values.email).toBeNull();
    expect(rows[1]!.issues).toEqual([{ field: 'guest.emailAlt', code: 'not_filled' }]);
    expect(groupRows(rows, 3)).toEqual(['g1', 'g1']);
  });

  it('A2: a guest keeps one professional address, its first; the same one in two of its rows is no shared one', () => {
    const rows = read([
      ['K-2', 'Dirk Dop', '', '', 'dirk.work@example.test'],
      ['K-2', 'Dirk Dop', '', '', 'dirk.work@example.test'],
      ['K-2', 'Dirk Dop', '', '', 'dirk.other@example.test'],
    ]);
    expect(rows.map((row) => row.values.email)).toEqual(['dirk.work@example.test', 'dirk.work@example.test', null]);
    expect(rows[2]!.issues).toEqual([{ field: 'guest.emailAlt', code: 'not_filled' }]);
    expect(groupRows(rows, 3)).toEqual(['g1', 'g1', 'g1']);
  });

  it('A3: a reservation row without a guest name gets no profile from a professional address', () => {
    const header = ['Name', 'Professional email', 'Date', 'Time', 'Guests'];
    const rows = parseRows(
      csv([header, ['', 'eva.work@example.test', '2026-10-01', '19:00', '2']]),
      columnsOf([
        ['Name', 'guest.name'],
        ['Professional email', 'guest.emailAlt'],
        ['Date', 'reservation.date'],
        ['Time', 'reservation.time'],
        ['Guests', 'reservation.partySize'],
      ]),
      [],
      'NL',
    );
    useAlternatives(rows, NOBODY);
    expect(rows[0]!.values.email).toBeNull();
    expect(rows[0]!.issues).toEqual([{ field: 'guest.emailAlt', code: 'ignored_value' }]);
    // No contact, so no guest group: the commit makes no profile, as the dry run says.
    expect(groupRows(rows, 3)).toEqual([null]);
  });
});

describe('DR-189 review: limits of the profile', () => {
  it('A4: the rating tag never takes a guest past 50 tags; it is left out with a notice', () => {
    const tags = Array.from({ length: 50 }, (_, i) => `tag${i + 1}`).join(',');
    const [row] = parseRows(
      csv([
        ['Name', 'Tags', 'Guest Status'],
        ['Fay Fok', tags, 'Excellent'],
      ]),
      columnsOf([
        ['Name', 'guest.name'],
        ['Tags', 'guest.tags'],
        ['Guest Status', 'guest.status'],
      ]),
      [],
      'NL',
    );
    expect(row!.values.tags).toHaveLength(50);
    expect(row!.values.tags).not.toContain('Excellent');
    expect(row!.issues).toEqual([{ field: 'guest.status', code: 'ignored_value' }]);
  });

  it('A5: the dietary line keeps room in the notes only when dietary import is on', () => {
    const read = (dietary: boolean) =>
      parseRows(
        csv([
          ['Name', 'Notes', 'Extra', 'Diet'],
          ['Gijs Groen', 'n'.repeat(3990), 'x', 'Gluten'],
        ]),
        columnsOf([
          ['Name', 'guest.name'],
          ['Notes', 'guest.notes'],
          ['Extra', 'guest.noteField'],
          ['Diet', 'guest.dietary'],
        ]),
        [],
        'NL',
        { dietary },
      )[0]!;
    const off = read(false);
    expect(off.issues).toEqual([]);
    expect(off.values.notes).toBe(`${'n'.repeat(3990)}\nExtra: x`);
    const on = read(true);
    expect(on.issues).toEqual([{ field: 'guest.noteField', code: 'too_long' }]);
  });
});
