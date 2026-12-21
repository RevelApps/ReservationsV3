import { validateProposal } from './mapping.ts';
import { HELD_VALUE } from './normalise.ts';
import { describe, expect, it } from 'vitest';
import { TARGET_FIELDS } from '@guestit/contracts';
import { simulatedImportAi } from './ai.ts';
import { withDictionary } from './analyze.ts';
import {
  AMBIGUOUS_LOCATION_RATIONALE,
  bookingsForLocation,
  dictionaryChoices,
  isOwnBookingsColumn,
  OTHER_LOCATION_RATIONALE,
  ZENCHEF_GUEST_EXPORT_HEADERS,
} from './dictionary.ts';
import { type FillOptions, type FillProfile, markNotFilled } from './fill.ts';
import { buildAiRequest } from './masking.ts';
import { normaliseField } from './normalise.ts';
import { planRow } from './plan.ts';
import { type MappedColumn, parseRows } from './rows.ts';
import { discoverSchema } from './schema.ts';
import { readSource } from './source.ts';

// DR-194 and the complete Zenchef guest export (feature/import-zenchef-complete):
// every one of the 32 columns has a field, a value that cannot be read is a
// notice, never an invalid row. Invented data only; the location name is invented.

const csv = (lines: string[][]) => readSource(Buffer.from(lines.map((l) => l.join(';')).join('\n')), 'csv');
const columns = (pairs: [string, string][]): MappedColumn[] =>
  pairs.map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }) as MappedColumn);
const OPTS: FillOptions = { dietary: true, instantOf: (value) => Date.parse(`${value.replace(' ', 'T')}Z`) };

const HEADERS = ZENCHEF_GUEST_EXPORT_HEADERS.map((h) => (h === 'Bookings number' ? 'Bookings number Testzaak' : h));

describe('the deterministic header pass (also with the AI off)', () => {
  it('knows the 32 columns of a Zenchef guest export', () => {
    expect(HEADERS).toHaveLength(32);
  });

  it('maps all 32 columns: none left out, none to a reservation field', () => {
    const choices = dictionaryChoices(HEADERS, { locationName: 'Testzaak' });
    const unmapped = choices.filter((c) => c.targetField === null).map((c) => c.sourceColumn);
    expect(unmapped).toEqual([]);
    const reservation = choices.filter((c) => c.targetField && TARGET_FIELDS[c.targetField].entity === 'reservation');
    expect(reservation).toEqual([]);
  });

  it('maps the columns that had no field, or a wrong one, to their own field', () => {
    const fieldOf = new Map(
      dictionaryChoices(HEADERS, { locationName: 'Testzaak' }).map((c) => [c.sourceColumn, c.targetField]),
    );
    expect(Object.fromEntries(fieldOf)).toMatchObject({
      'Mail optin review': 'guest.reviewEmailConsent',
      'Registration date optin review mail': 'guest.reviewEmailConsentAt',
      'SMS optin review': 'guest.reviewSmsConsent',
      'Registration date optin review SMS': 'guest.reviewSmsConsentAt',
      'Has no show': 'guest.importedNoShow',
      'Is blacklisted': 'guest.blocked',
      'Allergies tags': 'guest.allergens',
      'Allergies notes': 'guest.allergyText',
      'Bookings number Testzaak': 'guest.importedBookings',
      'Created at': 'guest.customerSince',
      'Updated at': 'guest.lastActivityAt',
      'Guest tags': 'guest.tags',
      'Guest Status': 'guest.status',
    });
  });

  // DR-194 (Codex review of e960dd01, point 4): only the column of the import's own location, by its exact name.
  it('a single "Bookings number" column of another location is not given to this one', () => {
    const one = dictionaryChoices(['First Name', 'Bookings number Elders'], { locationName: 'Somewhere else' });
    expect(one[1]).toMatchObject({ targetField: null, rationale: OTHER_LOCATION_RATIONALE });
    const own = dictionaryChoices(['First Name', 'Bookings number Elders'], { locationName: 'elders' });
    expect(own[1]!.targetField).toBe('guest.importedBookings');
    expect(dictionaryChoices(['Bookings number Elders'], { locationName: null })[0]!.targetField).toBeNull();
  });

  it('with several "Bookings number" columns, the location’s own is the count; the others are not imported', () => {
    const choices = dictionaryChoices(['Email', 'Bookings number Noord', 'Bookings number Zuid'], {
      locationName: 'Zuid',
    });
    expect(choices.map((c) => c.targetField)).toEqual(['guest.email', null, 'guest.importedBookings']);
  });

  it('keeps "Created at" a booking date in a reservations file', () => {
    const choices = dictionaryChoices(['Date', 'Time', 'Covers', 'Created at'], { locationName: null });
    expect(choices[3]!.targetField).not.toBe('guest.customerSince');
  });

  it('the simulated proposal maps the 32 columns the same way', async () => {
    const document = csv([HEADERS, HEADERS.map(() => 'x')]);
    const request = buildAiRequest(document, discoverSchema(document)).request;
    const answer = (await simulatedImportAi().propose(request)) as {
      mappings: { sourceColumn: string; targetField: string }[];
      unmapped: string[];
    };
    // The bookings column waits for the header pass, which knows the import's location (Codex review, point 4).
    expect(answer.unmapped).toEqual(['Bookings number Testzaak']);
    expect(answer.mappings.filter((m) => m.targetField.startsWith('reservation.'))).toEqual([]);
    expect(answer.mappings).toHaveLength(31);
  });
});

describe('Zenchef guest status and salutation values', () => {
  it.each([
    ['Good customer', 'good'],
    ['Very good customer', 'very_good'],
    ['Excellent customer', 'excellent'],
    ['Normal', 'none'],
  ])('status %s → %s', (raw, value) =>
    expect(normaliseField('guest.status', raw, { country: 'NL' })).toEqual({ ok: true, value }),
  );

  it('Mx is no salutation (neutral), never mr or mrs', () =>
    expect(normaliseField('guest.salutation', 'Mx', { country: 'NL' })).toEqual({ ok: true, value: 'none' }));

  it('an unknown status or salutation is a notice; the row stays valid', () => {
    const doc = csv([
      ['Name', 'Email', 'Guest Status', 'Civility'],
      ['Ann Test', 'ann@example.test', 'Platinum', 'Sir'],
    ]);
    const [row] = parseRows(
      doc,
      columns([
        ['Name', 'guest.name'],
        ['Email', 'guest.email'],
        ['Guest Status', 'guest.status'],
        ['Civility', 'guest.salutation'],
      ]),
      [],
      'NL',
    );
    expect(row!.issues).toEqual([
      { field: 'guest.status', code: 'ignored_value' },
      { field: 'guest.salutation', code: 'ignored_value' },
    ]);
    expect(row!.values.tags).toEqual([]);
  });

  // DR-194 (l), Alex 2026-12-21: Zenchef computes the status from the visits; it is left out, never a tag.
  it('"Good customer" is a computed status: left out with computed_value, no tag', () => {
    const doc = csv([
      ['Name', 'Guest Status'],
      ['Ann Test', 'Good customer'],
    ]);
    const [row] = parseRows(
      doc,
      columns([
        ['Name', 'guest.name'],
        ['Guest Status', 'guest.status'],
      ]),
      [],
      'NL',
    );
    expect(row!.values.tags).toEqual([]);
    expect(row!.issues).toEqual([{ field: 'guest.status', code: 'computed_value' }]);
  });
});

const FULL = columns([
  ['Name', 'guest.name'],
  ['Email', 'guest.email'],
  ['Phone', 'guest.phone'],
  ['Created at', 'guest.customerSince'],
  ['Bookings', 'guest.importedBookings'],
  ['Has no show', 'guest.importedNoShow'],
  ['Mail optin review', 'guest.reviewEmailConsent'],
  ['Mail review date', 'guest.reviewEmailConsentAt'],
  ['SMS optin review', 'guest.reviewSmsConsent'],
  ['SMS review date', 'guest.reviewSmsConsentAt'],
  ['Allergies tags', 'guest.allergens'],
  ['Allergies notes', 'guest.allergyText'],
]);
const HEAD = FULL.map((c) => c.sourceColumn);

describe('the new guest fields of a row', () => {
  it('reads customer since, the Zenchef history, review consent and allergies', () => {
    const doc = csv([
      HEAD,
      [
        'Ann Test',
        'ann@example.test',
        '+31612345678',
        '2019-03-04 10:00',
        '12',
        'yes',
        '1',
        '2020-01-02',
        'true',
        '2020-01-03',
        'Gluten, Pinda, Lactose, Vegetarian',
        'Ernstig',
      ],
    ]);
    const [row] = parseRows(doc, FULL, [], 'NL');
    expect(row!.issues).toEqual([]);
    expect(row!.values).toMatchObject({
      customerSince: '2019-03-04 10:00',
      importedBookings: 12,
      importedNoShow: true,
      reviewEmailConsent: true,
      reviewEmailConsentAt: '2020-01-02 00:00',
      reviewSmsConsent: true,
      reviewSmsConsentAt: '2020-01-03 00:00',
      allergens: ['gluten', 'peanuts', 'milk'],
      allergyText: 'Ernstig\nVegetarian',
    });
  });

  it('a no-show count counts as a flag; zero is no', () => {
    const doc = csv([
      ['Name', 'Has no show'],
      ['A', '3'],
      ['B', '0'],
      ['C', 'no'],
    ]);
    const rows = parseRows(
      doc,
      columns([
        ['Name', 'guest.name'],
        ['Has no show', 'guest.importedNoShow'],
      ]),
      [],
      'NL',
    );
    expect(rows.map((r) => r.values.importedNoShow)).toEqual([true, false, false]);
  });

  it('unreadable values are notices (ignored_value), never an invalid row', () => {
    const doc = csv([
      HEAD,
      ['Ann Test', 'ann@example.test', '', 'gisteren', 'veel', 'misschien', 'yes', 'ooit', '', '', '', ''],
    ]);
    const [row] = parseRows(doc, FULL, [], 'NL');
    expect(row!.issues).toEqual([
      { field: 'guest.customerSince', code: 'ignored_value' },
      { field: 'guest.importedBookings', code: 'ignored_value' },
      { field: 'guest.importedNoShow', code: 'ignored_value' },
      { field: 'guest.reviewEmailConsentAt', code: 'ignored_value' },
    ]);
    expect(row!.values.reviewEmailConsent).toBe(true);
    expect(row!.values.reviewEmailConsentAt).toBeNull();
    // DR-194 (D2): an unreadable review date is the cause consent_date_unreadable, as a marketing one.
    expect(row!.values.reviewEmailConsentAtUnreadable).toBe(true);
  });

  it('allergy text over its limit is left out with a notice, never cut', () => {
    const doc = csv([
      ['Name', 'Allergies notes'],
      ['Ann Test', 'x'.repeat(2001)],
    ]);
    const [row] = parseRows(
      doc,
      columns([
        ['Name', 'guest.name'],
        ['Allergies notes', 'guest.allergyText'],
      ]),
      [],
      'NL',
    );
    expect(row!.issues).toEqual([{ field: 'guest.allergyText', code: 'too_long' }]);
    expect(row!.values.allergyText).toBeNull();
  });
});

describe('allergies only with the dry run’s dietary permission', () => {
  const doc = csv([HEAD, ['Ann Test', 'ann@example.test', '', '', '', '', '', '', '', '', 'Gluten', '']]);
  const [row] = parseRows(doc, FULL, [], 'NL');
  const input = {
    rowNumber: 1,
    values: row!.values,
    issues: row!.issues,
    hasGuest: true,
    hasReservation: false,
    group: 'g1',
    facts: {
      group: { outcome: 'new', candidates: [] },
      readings: [],
      duplicateOf: null,
      tableNamed: false,
      tableId: null,
      zoneId: null,
      ownEmail: true,
      ownPhone: null,
      emailOptedOut: false,
      phoneOptedOut: false,
    },
    decision: null,
    occurrence: null,
  } as unknown as Parameters<typeof planRow>[0];

  it('without it: no allergy reaches the guest, the row says dietary_skipped', () => {
    const plan = planRow(input, { occupancy: 'without_table', dietary: false });
    expect(plan.plan.guest.allergy).toBe(false);
    expect(plan.causes).toContain('dietary_skipped');
  });

  it('with it: a new profile gets the allergies', () => {
    const plan = planRow(input, { occupancy: 'without_table', dietary: true });
    expect(plan.plan.guest.allergy).toBe(true);
    expect(plan.causes).not.toContain('dietary_skipped');
  });
});

describe('values a profile that existed does not get (not_filled)', () => {
  it('customer since, Zenchef history and allergies reach new profiles only', () => {
    const doc = csv([
      HEAD,
      ['Ann Test', 'ann@example.test', '', '2019-03-04', '4', 'no', '', '', '', '', 'Gluten', ''],
    ]);
    const rows = parseRows(doc, FULL, [], 'NL');
    const profile = {
      name: 'Ann Test',
      email: 'ann@example.test',
      existed: true,
      tags: [],
      blocked: false,
      lastActivity: null,
    } as unknown as FillProfile;
    markNotFilled(rows, ['g1'], () => ({ kind: 'existing', profile }), OPTS);
    expect(rows[0]!.issues.map((i) => i.field)).toEqual([
      'guest.customerSince',
      'guest.importedBookings',
      'guest.importedNoShow',
      'guest.allergens',
    ]);
  });

  it('a later row of a new guest with other values is marked; the same values are not', () => {
    const doc = csv([
      HEAD,
      ['Ann Test', 'ann@example.test', '', '2019-03-04', '4', 'no', '', '', '', '', 'Gluten', ''],
      ['Ann Test', 'ann@example.test', '', '2019-03-04', '5', 'no', '', '', '', '', 'Gluten', ''],
    ]);
    const rows = parseRows(doc, FULL, [], 'NL');
    markNotFilled(rows, ['g1', 'g1'], () => ({ kind: 'new' }), OPTS);
    expect(rows[0]!.issues).toEqual([]);
    expect(rows[1]!.issues).toEqual([{ field: 'guest.importedBookings', code: 'not_filled' }]);
  });
});

describe('allergy values never reach the AI', () => {
  it('sends shape tokens only, also for a column of a few repeated values', () => {
    const rows = Array.from({ length: 12 }, (_, i) => [`Guest ${i}`, i % 2 ? 'Gluten' : 'Pinda']);
    const document = csv([['Name', 'Allergies tags'], ...rows]);
    const { request } = buildAiRequest(document, discoverSchema(document));
    const samples = request.columns[1]!.samples.join(' ');
    expect(samples).not.toMatch(/gluten|pinda/i);
  });
});

describe('the header pass laid over an AI proposal (withDictionary)', () => {
  it('an AI choice for a bookings column of another location disappears (Codex review, point 4)', () => {
    const cols = ['Email', 'Bookings number Noord'];
    const result = withDictionary(
      {
        choices: [
          { sourceColumn: 'Email', targetField: 'guest.email', confidence: 0.9, rationale: null },
          {
            sourceColumn: 'Bookings number Noord',
            targetField: 'guest.importedBookings',
            confidence: 0.7,
            rationale: null,
          },
        ],
        valueMappings: [],
      } as Parameters<typeof withDictionary>[0],
      dictionaryChoices(cols, { locationName: 'Zuid' }),
    )!;
    expect(result.choices.map((c) => c.targetField)).toEqual(['guest.email', null]);
  });

  const header = ['Name', 'Created at', 'Registration date optin review mail', 'Wine'];
  const known = dictionaryChoices(header, { locationName: null });

  it('without the AI: the known columns get their field, the rest waits for the person', () => {
    const result = withDictionary(null, known)!;
    expect(result.choices.map((c) => c.targetField)).toEqual([
      null,
      'guest.customerSince',
      'guest.reviewEmailConsentAt',
      null,
    ]);
  });

  it('wrong AI choices for known columns disappear; its choice for an unknown column stays', () => {
    const ai = {
      choices: [
        { sourceColumn: 'Name', targetField: 'guest.name', confidence: 0.9, rationale: null },
        { sourceColumn: 'Created at', targetField: 'reservation.createdAt', confidence: 0.9, rationale: null },
        {
          sourceColumn: 'Registration date optin review mail',
          targetField: 'reservation.date',
          confidence: 0.7,
          rationale: null,
        },
        { sourceColumn: 'Wine', targetField: 'guest.customerSince', confidence: 0.5, rationale: null },
      ],
      valueMappings: [],
    } as Parameters<typeof withDictionary>[0];
    const result = withDictionary(ai, known)!;
    expect(result.choices.map((c) => c.targetField)).toEqual([
      'guest.name',
      'guest.customerSince',
      'guest.reviewEmailConsentAt',
      null,
    ]);
  });
});

describe('a bookings column of another location (Codex review of e960dd01, point 4)', () => {
  it('names the own location only by its exact name: case and spacing aside, an accent or a sign counts', () => {
    expect(isOwnBookingsColumn('Bookings number Café Noord', 'café  noord')).toBe(true);
    expect(isOwnBookingsColumn('Bookings number Cafe Noord', 'Café Noord')).toBe(false);
    expect(isOwnBookingsColumn('Bookings number De-Kas', 'De Kas')).toBe(false);
    expect(isOwnBookingsColumn('Bookings number De Kas', null)).toBe(false);
    expect(isOwnBookingsColumn('Bookings number', 'De Kas')).toBe(false);
  });

  it('is recomputed for the location, whatever proposed it (a template of another location, the AI)', () => {
    const result = bookingsForLocation(
      {
        choices: [
          {
            sourceColumn: 'Bookings number Elders',
            targetField: 'guest.importedBookings',
            confidence: 1,
            rationale: null,
          },
          { sourceColumn: 'Bookings number De Kas', targetField: 'guest.noteField', confidence: 1, rationale: null },
          { sourceColumn: 'Email', targetField: 'guest.email', confidence: 1, rationale: null },
        ],
        valueMappings: [{ sourceColumn: 'Bookings number Elders', sourceValue: 'x', targetValue: 'y' }],
      },
      { name: 'De Kas', others: ['Elders'] },
    );
    expect(result.choices.map((choice) => choice.targetField)).toEqual([null, 'guest.importedBookings', 'guest.email']);
    expect(result.choices[0]!.rationale).toBe(OTHER_LOCATION_RATIONALE);
    expect(result.valueMappings).toEqual([]);
    expect(result.ambiguous).toBe(0);
  });

  it('a template that left the own column out gives it the count again', () => {
    const result = bookingsForLocation(
      {
        choices: [{ sourceColumn: 'Bookings number De Kas', targetField: null, confidence: null, rationale: null }],
        valueMappings: [],
      },
      { name: 'De Kas', others: [] },
    );
    expect(result.choices[0]!.targetField).toBe('guest.importedBookings');
  });

  it('two locations of the organisation with the same name: no column is the count, never a guess', () => {
    const result = bookingsForLocation(
      {
        choices: [
          {
            sourceColumn: 'Bookings number De Kas',
            targetField: 'guest.importedBookings',
            confidence: 1,
            rationale: null,
          },
        ],
        valueMappings: [],
      },
      { name: 'De Kas', others: [' de  KAS '] },
    );
    expect(result.choices[0]).toMatchObject({ targetField: null, rationale: AMBIGUOUS_LOCATION_RATIONALE });
    expect(result.ambiguous).toBe(1);
  });

  // Codex review of 851bf2b8, point 2: with a twin name no automatic proposal gives this location a count.
  it('two locations with the same name: an automatic mapping of another column to the count is dropped too', () => {
    const result = bookingsForLocation(
      {
        choices: [
          { sourceColumn: 'Bookings number De Kas', targetField: null, confidence: null, rationale: null },
          { sourceColumn: 'Total', targetField: 'guest.importedBookings', confidence: 0.9, rationale: null },
        ],
        valueMappings: [],
      },
      { name: 'De Kas', others: ['De Kas'] },
    );
    expect(result.choices.map((choice) => choice.targetField)).toEqual([null, null]);
    expect(result.choices[1]!.rationale).toBe(AMBIGUOUS_LOCATION_RATIONALE);
    expect(result.ambiguous).toBe(2);
    const alone = bookingsForLocation(
      {
        choices: [{ sourceColumn: 'Total', targetField: 'guest.importedBookings', confidence: 0.9, rationale: null }],
        valueMappings: [],
      },
      { name: 'De Kas', others: ['de kas'] },
    );
    expect(alone.choices[0]!.targetField).toBeNull();
    expect(alone.ambiguous).toBe(1);
  });
});

// Codex review of 4f42c459, point 1 (DR-194): the AI never overrides a salutation or rating the built-in
// aliases already read (Mx is none, never mr); such a value waits for the person. Invented data.
describe('the AI does not override a built-in value alias', () => {
  const names = ['Civility', 'Guest Status'];
  const proposal = (valueMappings: { sourceColumn: string; sourceValue: string; targetValue: string }[]) =>
    validateProposal(
      {
        mappings: [
          { sourceColumn: 'Civility', targetField: 'guest.salutation', confidence: 0.95 },
          { sourceColumn: 'Guest Status', targetField: 'guest.status', confidence: 0.95 },
        ],
        valueMappings: valueMappings.map((m) => ({ ...m, confidence: 0.95 })),
      },
      names,
      names,
    );

  it('Mx -> mr is held; Mx -> none (the alias) stands', () => {
    const flipped = proposal([{ sourceColumn: 'Civility', sourceValue: 'Mx', targetValue: 'mr' }]);
    expect(flipped.ok && flipped.valueMappings).toEqual([
      { sourceColumn: 'Civility', sourceValue: 'Mx', targetValue: HELD_VALUE },
    ]);
    const agreed = proposal([{ sourceColumn: 'Civility', sourceValue: 'Mx', targetValue: 'none' }]);
    expect(agreed.ok && agreed.valueMappings).toEqual([
      { sourceColumn: 'Civility', sourceValue: 'Mx', targetValue: 'none' },
    ]);
  });

  it('a rating alias is not overridden either (Very good is very_good, not issue)', () => {
    const flipped = proposal([{ sourceColumn: 'Guest Status', sourceValue: 'Very good', targetValue: 'issue' }]);
    expect(flipped.ok && flipped.valueMappings).toEqual([
      { sourceColumn: 'Guest Status', sourceValue: 'Very good', targetValue: HELD_VALUE },
    ]);
  });
});
