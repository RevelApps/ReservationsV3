import { describe, expect, it } from 'vitest';
import { type FillProfile, markNotFilled } from './fill.ts';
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
    expect(row!.issues).toEqual([{ field: 'guest.status', code: 'tag_limit' }]);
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

describe('DR-189 review: never past 50 tags (guest_tags_check)', () => {
  const tagsOf = (n: number, prefix = 'tag') => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

  it("a file's own list past 50 keeps its first 50, with the notice tag_limit", () => {
    const [row] = parseRows(
      csv([
        ['Name', 'Tags'],
        ['Hans Hof', tagsOf(55).join(',')],
      ]),
      columnsOf([
        ['Name', 'guest.name'],
        ['Tags', 'guest.tags'],
      ]),
      [],
      'NL',
    );
    expect(row!.values.tags).toEqual(tagsOf(50));
    expect(row!.issues).toEqual([{ field: 'guest.tags', code: 'tag_limit' }]);
  });

  it('a fill into an existing profile keeps its tags and the first new ones up to 50; the rest are marked', () => {
    const rows = parseRows(
      csv([
        ['Name', 'Email', 'Tags'],
        ['Ivo Ivens', 'ivo@example.test', tagsOf(5, 'new').join(',')],
      ]),
      columnsOf([
        ['Name', 'guest.name'],
        ['Email', 'guest.email'],
        ['Tags', 'guest.tags'],
      ]),
      [],
      'NL',
    );
    const ivo = {
      name: 'Ivo Ivens',
      email: 'ivo@example.test',
      existed: true,
      lastActivity: null,
      blocked: false,
      tags: tagsOf(48),
    } as unknown as FillProfile;
    markNotFilled(rows, groupRows(rows, 3), () => ({ kind: 'existing', profile: ivo }), {
      dietary: false,
      instantOf: () => 0,
    });
    expect(rows[0]!.issues).toEqual([{ field: 'guest.tags', code: 'not_filled' }]);
  });
});

// Codex review of ea0d5ecf (salutation branch), points 1 and 2 — the professional contact by source identity,
// and never claimed by a row that cannot be imported. Invented data.
describe('professional contacts per source customer (Codex review of ea0d5ecf)', () => {
  it('a shared office email under two source customer ids with one phone goes to neither guest', () => {
    const columns = columnsOf([
      ['Guest ID', 'guest.externalId'],
      ['Name', 'guest.name'],
      ['Phone', 'guest.phone'],
      ['Professional email', 'guest.emailAlt'],
    ]);
    const rows = parseRows(
      csv([
        ['Guest ID', 'Name', 'Phone', 'Professional email'],
        ['K-1', 'Fien Fop', '0612340021', 'kantoor@example.test'],
        ['K-2', 'Gert Gal', '0612340021', 'kantoor@example.test'],
      ]),
      columns,
      [],
      'NL',
    );
    useAlternatives(rows, NOBODY);
    expect(rows.map((row) => row.values.email)).toEqual([null, null]);
    for (const row of rows) expect(row.issues).toContainEqual({ field: 'guest.emailAlt', code: 'shared_value' });
  });

  it("an invalid row does not take the guest's professional email from a valid one", () => {
    const header = ['Guest ID', 'Name', 'Professional email', 'Date', 'Time', 'Guests'];
    const rows = parseRows(
      csv([
        header,
        ['K-1', 'Hans Hop', 'hans.een@example.test', '2026-10-01', '19:00', ''],
        ['K-1', 'Hans Hop', 'hans.twee@example.test', '2026-10-02', '19:00', '2'],
      ]),
      columnsOf([
        ['Guest ID', 'guest.externalId'],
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
    expect(rows[1]!.values.email).toBe('hans.twee@example.test');
    expect(rows[1]!.issues).not.toContainEqual({ field: 'guest.emailAlt', code: 'not_filled' });
  });

  // Codex review of 851bf2b8, point 4: a row that cannot be imported does not count as the guest's own address.
  it("an invalid row's own email does not keep a valid row of the guest from its professional email", () => {
    const header = ['Guest ID', 'Name', 'Email', 'Professional email', 'Date', 'Time', 'Guests'];
    const rows = parseRows(
      csv([
        header,
        ['K-1', 'Iza Ijs', 'iza@example.test', '', '2026-10-01', '19:00', ''],
        ['K-1', 'Iza Ijs', '', 'iza.werk@example.test', '2026-10-02', '19:00', '2'],
      ]),
      columnsOf([
        ['Guest ID', 'guest.externalId'],
        ['Name', 'guest.name'],
        ['Email', 'guest.email'],
        ['Professional email', 'guest.emailAlt'],
        ['Date', 'reservation.date'],
        ['Time', 'reservation.time'],
        ['Guests', 'reservation.partySize'],
      ]),
      [],
      'NL',
    );
    useAlternatives(rows, NOBODY);
    expect(rows[1]!.values.email).toBe('iza.werk@example.test');
    expect(rows[1]!.issues).not.toContainEqual({ field: 'guest.emailAlt', code: 'not_filled' });
  });
});
