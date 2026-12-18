import { describe, expect, it } from 'vitest';
import { type FillProfile, markNotFilled } from './fill.ts';
import { birthdayOf, normaliseDate, normaliseDateTime } from './normalise.ts';
import { groupRows, type MappedColumn, parseRows } from './rows.ts';
import { readSource } from './source.ts';

// DR-189: values that do not reach the guest (notice not_filled) and how
// dates are read (ISO always, day first for the rest, never month first).
// Invented data only.

const csv = (lines: string[][]) => readSource(Buffer.from(lines.map((l) => l.join(';')).join('\n')), 'csv');
const columns = (pairs: [string, string][]): MappedColumn[] =>
  pairs.map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }) as MappedColumn);

describe('DR-189: dates are ISO or day first, never month first', () => {
  it.each([
    ['1980-12-31', '1980-12-31'],
    ['1980/12/31', '1980-12-31'],
    ['31-12-1980', '1980-12-31'],
    ['31/12/1980', '1980-12-31'],
    ['31.12.1980', '1980-12-31'],
    // Ambiguous: day first.
    ['05/04/1980', '1980-04-05'],
    ['05-04-1980', '1980-04-05'],
  ])('date %s → %s', (raw, date) => expect(normaliseDate(raw)).toBe(date));

  it('a date that can only be month first is unreadable, never another day', () => {
    expect(normaliseDate('12/31/1980')).toBeNull();
    expect(normaliseDate('12-31-1980')).toBeNull();
  });

  it.each([
    ['1980-12-31 10:00', '1980-12-31 10:00'],
    ['1980-12-31T10:00', '1980-12-31 10:00'],
    ['1980-12-31T10:00:00Z', '1980-12-31T10:00:00.000Z'],
    ['31-12-1980 10:00', '1980-12-31 10:00'],
    ['31/12/1980', '1980-12-31 00:00'],
  ])('date and time %s → %s', (raw, value) => expect(normaliseDateTime(raw)).toBe(value));

  it('a date and time that can only be month first is unreadable', () => {
    expect(normaliseDateTime('12/31/1980 10:00')).toBeNull();
  });

  it.each([
    ['1980-12-31', '12-31'],
    ['1980-12-31 10:00', '12-31'],
    ['31-12-1980', '12-31'],
    ['31/12/1980', '12-31'],
    ['05/04/1980', '04-05'],
  ])('birthday %s → %s', (raw, birthday) => expect(birthdayOf(raw)).toBe(birthday));

  it('a birthday that can only be month first is unreadable', () => {
    expect(birthdayOf('12/31/1980')).toBeNull();
  });

  it('in a row: an unreadable birthday or last activity is a notice, the row imports', () => {
    const rows = parseRows(
      csv([
        ['Name', 'Email', 'Birthdate', 'Updated at'],
        ['Ada', 'ada@example.test', '12/31/1980', '12/31/2025 10:00'],
        ['Bob', 'bob@example.test', '31/12/1980', '31-12-2025 10:00'],
        ['Cas', 'cas@example.test', '1980-12-31', '2025-12-31T10:00'],
      ]),
      columns([
        ['Name', 'guest.name'],
        ['Email', 'guest.email'],
        ['Birthdate', 'guest.birthday'],
        ['Updated at', 'guest.lastActivityAt'],
      ]),
      [],
      'NL',
    );
    expect(rows[0]!.issues).toEqual([
      { field: 'guest.birthday', code: 'ignored_value' },
      { field: 'guest.lastActivityAt', code: 'ignored_value' },
    ]);
    expect(rows[0]!.values).toMatchObject({ birthday: null, lastActivityAt: null });
    for (const row of rows.slice(1)) {
      expect(row.issues).toEqual([]);
      expect(row.values).toMatchObject({ birthday: '12-31', lastActivityAt: '2025-12-31 10:00' });
    }
  });
});

describe('DR-189: values the fill rule leaves out are marked not_filled', () => {
  const COLUMNS = columns([
    ['Name', 'guest.name'],
    ['Email', 'guest.email'],
    ['Phone', 'guest.phone'],
    ['Last name', 'guest.lastName'],
    ['Country', 'guest.country'],
    ['Notes', 'guest.notes'],
    ['Wine', 'guest.noteField'],
    ['Tags', 'guest.tags'],
    ['Updated at', 'guest.lastActivityAt'],
    ['Optin', 'guest.marketingConsent'],
  ]);
  const document = csv([
    ['Name', 'Email', 'Phone', 'Last name', 'Country', 'Notes', 'Wine', 'Tags', 'Updated at', 'Optin'],
    // Anna exists: same name and country; another last name and notes; her own last activity stays.
    ['Anna', 'anna@example.test', '', 'Vries', 'NL', 'Vaste gast', '', 'VIP', '2020-01-01', 'yes'],
    // Bram is new: his first row creates him; the second fills the empty phone, its other notes and
    // last activity are left out; tags are merged (never left out).
    ['Bram', 'bram@example.test', '', 'Bakker', 'BE', '', 'Rood', '', '2021-01-01', ''],
    ['Bram', 'bram@example.test', '+31612345678', 'bakker', 'BE', 'Andere notitie', '', 'Wijn', '2022-01-01', ''],
    // Carla's group waits for a decision: nothing is marked.
    ['Carla', 'carla@example.test', '', 'Claes', 'NL', 'x', '', '', '', ''],
  ]);
  const rows = parseRows(document, COLUMNS, [], 'NL');
  const groups = groupRows(rows, 3);
  const anna: FillProfile = {
    name: 'Anna',
    email: 'anna@example.test',
    phone: null,
    language: null,
    notes: 'Al een notitie',
    salutation: null,
    firstName: null,
    lastName: 'de Vries',
    companyName: null,
    country: 'nl',
    birthday: null,
    invoice: null,
    existed: true,
  };
  markNotFilled(
    rows,
    groups,
    (group) =>
      group === groups[0]
        ? { kind: 'existing', profile: anna }
        : group === groups[3]
          ? { kind: 'pending' }
          : { kind: 'new' },
    false,
  );
  const notFilled = (i: number) =>
    rows[i]!.issues.filter((issue) => issue.code === 'not_filled').map((issue) => issue.field);

  it('an existing profile keeps what it has; the file says which values did not reach it', () => {
    // The consent is not a profile field, so not this rule: no not_filled for it.
    expect(notFilled(0)).toEqual(['guest.notes', 'guest.lastName', 'guest.lastActivityAt']);
  });

  it('a later row of a new guest fills only what the first left empty', () => {
    expect(notFilled(1)).toEqual([]);
    expect(notFilled(2)).toEqual(['guest.notes', 'guest.lastActivityAt']);
  });

  it('a group waiting for a decision is not marked', () => {
    expect(notFilled(3)).toEqual([]);
  });

  it('the dietary line fills the notes first: later note lines are left out only when it is imported', () => {
    const dietaryRows = (included: boolean) => {
      const parsed = parseRows(
        csv([
          ['Name', 'Email', 'Notes', 'Diet'],
          ['Dirk', 'dirk@example.test', '', 'Noten'],
          ['Dirk', 'dirk@example.test', 'Raamtafel', ''],
        ]),
        columns([
          ['Name', 'guest.name'],
          ['Email', 'guest.email'],
          ['Notes', 'guest.notes'],
          ['Diet', 'guest.dietary'],
        ]),
        [],
        'NL',
      );
      markNotFilled(parsed, groupRows(parsed, 3), () => ({ kind: 'new' }), included);
      return parsed[1]!.issues;
    };
    expect(dietaryRows(true)).toEqual([{ field: 'guest.notes', code: 'not_filled' }]);
    expect(dietaryRows(false)).toEqual([]);
  });

  it('a block reaches only the profile its own row creates: a fill never blocks a guest', () => {
    const parsed = parseRows(
      csv([
        ['Name', 'Email', 'Blocked'],
        ['Eva', 'eva@example.test', 'no'],
        ['Eva', 'eva@example.test', 'yes'],
        ['Finn', 'finn@example.test', 'yes'],
      ]),
      columns([
        ['Name', 'guest.name'],
        ['Email', 'guest.email'],
        ['Blocked', 'guest.blocked'],
      ]),
      [],
      'NL',
    );
    markNotFilled(parsed, groupRows(parsed, 3), () => ({ kind: 'new' }), false);
    expect(parsed.map((row) => row.issues)).toEqual([[], [{ field: 'guest.blocked', code: 'not_filled' }], []]);
  });

  it('the notice never blocks the row', () => {
    expect(rows.every((row) => row.issues.every((issue) => issue.code === 'not_filled'))).toBe(true);
  });
});
