import type { ValueMapping } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { simulatedImportAi } from './ai.ts';
import { validateProposal } from './mapping.ts';
import { buildAiRequest } from './masking.ts';
import { importedInstant, normaliseValue } from './normalise.ts';
import { type PlanInput, planRow } from './plan.ts';
import { alternativesOf, groupRows, type MappedColumn, parseRows, useAlternatives } from './rows.ts';
import { discoverSchema } from './schema.ts';
import { readSource } from './source.ts';

// DR-189 (part 1): the guest fields of a Zenchef guest export whose columns
// already exist on the profile — salutation, first and last name, company,
// the guest rating as a tag, a second email and phone, and the last
// activity. The SMS opt-in columns are in the file but not mapped. Invented
// data only.

const csv = (lines: string[][]) => readSource(Buffer.from(lines.map((l) => l.join(';')).join('\n')), 'csv');

const HEADER = [
  'First name',
  'Last name',
  'Civility',
  'Company',
  'Email',
  'Phone',
  'Professional email',
  'Professional phone',
  'Guest Status',
  'SMS optin market',
  'Registration date optin SMS',
  'Updated at',
];
const COLUMNS: MappedColumn[] = (
  [
    ['First name', 'guest.firstName'],
    ['Last name', 'guest.lastName'],
    ['Civility', 'guest.salutation'],
    ['Company', 'guest.companyName'],
    ['Email', 'guest.email'],
    ['Phone', 'guest.phone'],
    ['Professional email', 'guest.emailAlt'],
    ['Professional phone', 'guest.phoneAlt'],
    ['Guest Status', 'guest.status'],
    ['Updated at', 'guest.lastActivityAt'],
  ] as const
).map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }));
// No value mappings: Ms and Normal are known values (KNOWN_VALUES), with or without the AI.
const VALUES: ValueMapping[] = [];
const NOBODY = { emails: new Set<string>(), phones: new Set<string>() };

describe('DR-189: Zenchef guest fields in parseRows', () => {
  const rows = parseRows(
    csv([
      HEADER,
      [
        'Anna',
        'de Vries',
        'Ms',
        '',
        'anna@example.test',
        '0612345678',
        'anna.work@example.test',
        '',
        'Very good',
        'yes',
        '24-01-2026 08:06',
        '2020-03-01 10:00',
      ],
      ['Bram', 'Bakker', 'mr', 'Bakker BV', '', '', 'bram.work@example.test', '0201234567', 'Excellent', 'no', '', ''],
      ['Carla', 'Claes', '', '', 'carla@example.test', '', 'not-an-email', '', 'Normal', '', '', ''],
      ['Daan', 'Dekker', 'Dr', '', '', '', 'not-an-email', '', 'Issue', '', '', ''],
      ['Eva', 'Evers', '', '', 'eva@', '', 'eva.work@example.test', '', '', '', '', ''],
    ]),
    COLUMNS,
    VALUES,
    'NL',
  );
  useAlternatives(rows, NOBODY);

  it('reads salutation (Ms is mrs without a mapping), the name parts beside the full name and the date', () => {
    expect(rows[0]!.issues).toEqual([]);
    expect(rows[0]!.values).toMatchObject({
      name: 'Anna de Vries',
      firstName: 'Anna',
      lastName: 'de Vries',
      salutation: 'mrs',
      companyName: null,
      email: 'anna@example.test',
      phone: '+31612345678',
      tags: ['Very good'],
      lastActivityAt: '2020-03-01 10:00',
    });
  });

  it('the guest status becomes a tag; Normal (a known value: none) gives none', () => {
    expect(rows.map((row) => row.values.tags)).toEqual([['Very good'], ['Excellent'], [], ['Issue'], []]);
  });

  it('a row without its own email and phone takes the professional ones when unique; the company is kept', () => {
    expect(rows[1]!.issues).toEqual([]);
    expect(rows[1]!.alternative).toEqual({ email: 'bram.work@example.test', phone: '+31201234567' });
    expect(rows[1]!.values).toMatchObject({
      email: 'bram.work@example.test',
      phone: '+31201234567',
      companyName: 'Bakker BV',
      salutation: 'mr',
    });
  });

  it('a professional email is ignored when the row has its own, even an unreadable one', () => {
    expect(rows[2]!.issues).toEqual([]);
    expect(rows[2]!.values.email).toBe('carla@example.test');
    // An invalid own email never falls back to the professional one.
    expect(rows[4]!.issues).toEqual([{ field: 'guest.email', code: 'invalid_value' }]);
    expect(rows[4]!.values.email).toBeNull();
  });

  // DR-194: an unknown salutation is a notice (ignored_value); it is still listed as unmapped, so it can be mapped.
  it('an unknown salutation is left out with a notice and listed as unmapped; an unreadable second email is invalid', () => {
    expect(rows[3]!.issues).toEqual([
      { field: 'guest.salutation', code: 'ignored_value' },
      { field: 'guest.emailAlt', code: 'invalid_value' },
    ]);
    expect(rows[3]!.unmapped).toEqual([{ field: 'guest.salutation', value: 'Dr' }]);
  });

  it('a name part longer than its column is left out; the full name keeps it', () => {
    const long = 'A'.repeat(101);
    const [row] = parseRows(
      csv([
        ['First name', 'Last name'],
        [long, 'Bakker'],
      ]),
      COLUMNS.slice(0, 2),
      [],
      'NL',
    );
    expect(row!.values).toMatchObject({ name: `${long} Bakker`, firstName: null, lastName: 'Bakker' });
  });
});

describe('DR-189: value normalisation of the new fields', () => {
  const NL = { country: 'NL' };

  it('salutation: canonical and known values without a mapping; the column mapping wins; others unmapped', () => {
    expect(normaliseValue('salutation', 'MR', NL)).toEqual({ ok: true, value: 'mr' });
    for (const [value, target] of [
      ['Mr', 'mr'],
      ['M.', 'mr'],
      ['Mister', 'mr'],
      ['Meneer', 'mr'],
      ['Dhr.', 'mr'],
      ['Mrs', 'mrs'],
      ['Ms', 'mrs'],
      ['Miss', 'mrs'],
      ['Mme', 'mrs'],
      ['Madame', 'mrs'],
      ['Mevrouw', 'mrs'],
      ['Mevr.', 'mrs'],
      ['Fam.', 'family'],
      ['Familie', 'family'],
      ['Family', 'family'],
    ]) {
      expect(normaliseValue('salutation', value!, NL), value).toEqual({ ok: true, value: target });
    }
    expect(normaliseValue('salutation', 'Ms', { ...NL, values: new Map([['ms', 'family']]) })).toEqual({
      ok: true,
      value: 'family',
    });
    // `none`: a value mapped to no salutation.
    expect(normaliseValue('salutation', 'Dr', { ...NL, values: new Map([['dr', 'none']]) })).toEqual({
      ok: true,
      value: 'none',
    });
    expect(normaliseValue('salutation', 'Dr', NL)).toEqual({ unmapped: true });
    expect(normaliseValue('salutation', 'Dr', { ...NL, values: new Map([['dr', 'doctor']]) })).toEqual({
      unmapped: true,
    });
  });

  it('guest rating: Normal, Excellent, Very good and Issue are known; others unmapped', () => {
    expect(normaliseValue('rating', 'Very good', NL)).toEqual({ ok: true, value: 'very_good' });
    expect(normaliseValue('rating', 'Excellent', NL)).toEqual({ ok: true, value: 'excellent' });
    expect(normaliseValue('rating', 'Issue', NL)).toEqual({ ok: true, value: 'issue' });
    expect(normaliseValue('rating', 'Normal', NL)).toEqual({ ok: true, value: 'none' });
    expect(normaliseValue('rating', 'VIP', NL)).toEqual({ unmapped: true });
  });

  it('a salutation mapped to none imports none', () => {
    const [row] = parseRows(
      csv([
        ['Civility', 'Name', 'Email'],
        ['Dr', 'Dirk', 'dirk@example.test'],
      ]),
      [
        { sourceColumn: 'Civility', targetField: 'guest.salutation' },
        { sourceColumn: 'Name', targetField: 'guest.name' },
        { sourceColumn: 'Email', targetField: 'guest.email' },
      ],
      [{ sourceColumn: 'Civility', sourceValue: 'Dr', targetValue: 'none' }],
      'NL',
    );
    expect(row!.issues).toEqual([]);
    expect(row!.values.salutation).toBeNull();
  });

  it('a date from the file: local in the zone, an instant as is, the future or nonsense the import moment', () => {
    const now = new Date('2026-12-18T12:00:00Z');
    expect(importedInstant('2026-01-24 08:06', 'Europe/Amsterdam', now).toISOString()).toBe('2026-01-24T07:06:00.000Z');
    expect(importedInstant('2026-01-24T08:06:00.000Z', 'Europe/Amsterdam', now).toISOString()).toBe(
      '2026-01-24T08:06:00.000Z',
    );
    expect(importedInstant('2030-01-01 00:00', 'Europe/Amsterdam', now)).toBe(now);
    expect(importedInstant('gisteren', 'Europe/Amsterdam', now)).toBe(now);
    expect(importedInstant(null, 'Europe/Amsterdam', now)).toBe(now);
  });
});

describe('DR-189: a professional email or phone never joins rows or matches a guest', () => {
  const header = ['Name', 'Email', 'Phone', 'Professional email', 'Professional phone'];
  const columns: MappedColumn[] = [
    { sourceColumn: 'Name', targetField: 'guest.name' },
    { sourceColumn: 'Email', targetField: 'guest.email' },
    { sourceColumn: 'Phone', targetField: 'guest.phone' },
    { sourceColumn: 'Professional email', targetField: 'guest.emailAlt' },
    { sourceColumn: 'Professional phone', targetField: 'guest.phoneAlt' },
  ];
  const read = (lines: string[][], taken = NOBODY) => {
    const rows = parseRows(csv([header, ...lines]), columns, [], 'NL');
    useAlternatives(rows, taken);
    return rows;
  };
  const SHARED_EMAIL = { field: 'guest.emailAlt', code: 'shared_value' };

  it('two rows sharing one: both left without it, with a notice; they stay two guests', () => {
    const rows = read([
      ['Fleur Faber', '', '0612340002', 'office@example.test', ''],
      ['Gijs Groen', '', '0612340003', 'office@example.test', ''],
    ]);
    expect(rows.map((row) => row.values.email)).toEqual([null, null]);
    expect(rows.map((row) => row.issues)).toEqual([[SHARED_EMAIL], [SHARED_EMAIL]]);
    expect(groupRows(rows, 3)).toEqual(['g1', 'g2']);
  });

  it("one equal to another row's own email or phone is left out too (no first wins)", () => {
    const rows = read([
      ['Fleur Faber', 'office@example.test', '', '', ''],
      ['Gijs Groen', '', '', 'office@example.test', '0612340001'],
      ['Hans Hof', '', '0612340001', '', ''],
    ]);
    expect(rows[1]!.values).toMatchObject({ email: null, phone: null });
    expect(rows[1]!.issues).toEqual([SHARED_EMAIL, { field: 'guest.phoneAlt', code: 'shared_value' }]);
    // Gijs has no contact left: no group, as any row without email and phone.
    expect(groupRows(rows, 3)).toEqual(['g1', null, 'g3']);
  });

  it('one a live profile has is left out; a unique one is used', () => {
    const rows = read(
      [
        ['Ivo Ivens', '', '0612340005', 'kees@example.test', ''],
        ['Jan Jansen', '', '', 'jan.work@example.test', '0201234567'],
      ],
      { emails: new Set(['kees@example.test']), phones: new Set() },
    );
    expect(rows[0]!.values.email).toBeNull();
    expect(rows[0]!.issues).toEqual([SHARED_EMAIL]);
    expect(rows[1]!.values).toMatchObject({ email: 'jan.work@example.test', phone: '+31201234567' });
    expect(rows[1]!.issues).toEqual([]);
    expect(alternativesOf(rows)).toEqual({
      emails: ['kees@example.test', 'jan.work@example.test'],
      phones: ['+31201234567'],
    });
  });

  it('the notice does not stop the row: it is planned as any other', () => {
    const [row] = read([['Ivo Ivens', '', '0612340005', 'kees@example.test', '']], {
      emails: new Set(['kees@example.test']),
      phones: new Set(),
    });
    const plan = planRow(
      {
        ...row!,
        group: 'g1',
        facts: {
          group: { outcome: 'new', guestId: null, signals: [], candidates: [] },
          readings: [],
          tableNamed: false,
          tableId: null,
          zoneId: null,
          duplicateOf: null,
        },
        decision: null,
        occurrence: null,
      },
      { occupancy: 'without_table', dietary: false },
    );
    expect(plan.guestAction).toBe('new');
    expect(plan.causes).toEqual([]);
  });
});

describe('DR-189: filling an existing profile', () => {
  const values = {
    name: 'N',
    email: 'n@x.test',
    phone: null,
    language: null,
    notes: null,
    tags: [],
    dietary: null,
    salutation: 'mr',
    firstName: 'Nico',
    lastName: 'Noord',
    companyName: 'Noord BV',
  } as unknown as PlanInput['values'];
  const input = (candidate: Record<string, boolean>): PlanInput => ({
    rowNumber: 1,
    values,
    issues: [],
    hasGuest: true,
    hasReservation: false,
    group: 'g1',
    facts: {
      group: {
        outcome: 'match',
        guestId: 'A',
        signals: ['email'],
        candidates: [
          {
            guestId: 'A',
            hasEmail: true,
            hasPhone: false,
            hasLanguage: false,
            hasNotes: false,
            tags: [],
            signals: ['email'],
            ...candidate,
          },
        ],
      },
      readings: [],
      tableNamed: false,
      tableId: null,
      zoneId: null,
      duplicateOf: null,
    },
    decision: null,
    occurrence: null,
  });
  const options = { occupancy: 'without_table' as const, dietary: false };

  it('plans the salutation and name parts only where the profile has none', () => {
    expect(planRow(input({}), options).plan.guest.fill).toEqual([
      'salutation',
      'first_name',
      'last_name',
      'company_name',
    ]);
    const full = { hasSalutation: true, hasFirstName: true, hasLastName: true, hasCompanyName: true };
    expect(planRow(input(full), options)).toMatchObject({ guestAction: 'existing', plan: { guest: { fill: [] } } });
  });
});

describe('DR-189: the simulated AI maps a Zenchef guest export', () => {
  it('maps every new header exactly, and proposes Ms → mrs for the civility', async () => {
    const rows = [
      ['Ms', 'Very good', 'yes'],
      ['Ms', 'Very good', 'yes'],
      ['Ms', 'Normal', 'no'],
      ['Mr', 'Normal', 'no'],
      ['Mr', 'Normal', 'no'],
      ['Mr', 'Very good', 'no'],
    ].map(([civility, status, sms], i) => [
      `Gast${i}`,
      `Achter${i}`,
      civility!,
      'Firma',
      `g${i}@example.test`,
      '',
      `w${i}@example.test`,
      '',
      status!,
      sms!,
      '24-01-2026 08:06',
      '2020-03-01 10:00',
    ]);
    const document = csv([HEADER, ...rows]);
    const { request, names } = buildAiRequest(document, discoverSchema(document));
    const result = validateProposal(await simulatedImportAi().propose(request), names, document.header);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const targets = Object.fromEntries(result.choices.map((c) => [c.sourceColumn, c.targetField]));
    expect(targets).toMatchObject(Object.fromEntries(COLUMNS.map((c) => [c.sourceColumn, c.targetField])));
    expect(result.valueMappings).toContainEqual({ sourceColumn: 'Civility', sourceValue: 'Ms', targetValue: 'mrs' });
    // "Guest Status" names a person (masking.ts): its values never leave Guestit, so no proposal for them.
    expect(result.valueMappings.filter((m) => m.sourceColumn === 'Guest Status')).toEqual([]);
  });
});
