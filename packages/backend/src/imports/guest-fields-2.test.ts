import { describe, expect, it } from 'vitest';
import { simulatedImportAi } from './ai.ts';
import { validateProposal } from './mapping.ts';
import { buildAiRequest } from './masking.ts';
import { birthdayOf, countryCode } from './normalise.ts';
import { type PlanInput, planRow } from './plan.ts';
import { invoiceDetailsOf, type MappedColumn, parseRows } from './rows.ts';
import { discoverSchema } from './schema.ts';
import { readSource } from './source.ts';

// DR-189 (part 2): country, birthday (day and month only), the address as
// invoice details, columns as note lines, and "Has no show" left alone.
// Invented data only.

const csv = (lines: string[][]) => readSource(Buffer.from(lines.map((l) => l.join(';')).join('\n')), 'csv');
const columns = (pairs: [string, string][]): MappedColumn[] =>
  pairs.map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }) as MappedColumn);

describe('DR-189: country codes and names', () => {
  it.each([
    ['NL', 'NL'],
    ['nl', 'NL'],
    ['Netherlands', 'NL'],
    ['Nederland', 'NL'],
    ['The Netherlands', 'NL'],
    ['Holland', 'NL'],
    ['BE', 'BE'],
    ['Belgique', 'BE'],
    ['België', 'BE'],
    ['Belgie', 'BE'],
    ['DE', 'DE'],
    ['Deutschland', 'DE'],
    ['Duitsland', 'DE'],
    ['FR', 'FR'],
    ['France', 'FR'],
    ['Frankrijk', 'FR'],
    ['United Kingdom', 'GB'],
    ['UK', 'GB'],
    ['Verenigde Staten', 'US'],
  ])('%s → %s', (raw, code) => expect(countryCode(raw)).toBe(code));

  it.each(['Atlantis', 'XX', 'EU', 'ZZ', 'N', ''])('%s is no country', (raw) => expect(countryCode(raw)).toBeNull());
});

describe('DR-189: a birthday keeps day and month, never the year', () => {
  it.each([
    ['1985-07-14', '07-14'],
    ['1985-07-14 00:00:00', '07-14'],
    ['1985-07-14T00:00:00Z', '07-14'],
    ['14-07-1985', '07-14'],
    ['14/07/1985', '07-14'],
    ['14.07.1985', '07-14'],
    ['14-07', '07-14'],
    ['1984-02-29', '02-29'],
    ['29-02', '02-29'],
  ])('%s → %s', (raw, birthday) => expect(birthdayOf(raw)).toBe(birthday));

  it.each(['1985-02-30', '31-04-1990', '1985-13-01', 'yesterday', '1985', ''])('%s is no birthday', (raw) =>
    expect(birthdayOf(raw)).toBeNull(),
  );
});

describe('DR-189: invoice details from the address columns', () => {
  const address = { 'guest.addressLine': 'Kerkstraat 1', 'guest.postalCode': '1234 AB', 'guest.town': 'Dorp' };

  it('forms name and "street\\npostal code town"', () => {
    expect(invoiceDetailsOf('Firma BV', address)).toMatchObject({
      name: 'Firma BV',
      address: 'Kerkstraat 1\n1234 AB Dorp',
    });
  });

  it('gives none, never half a record', () => {
    expect(invoiceDetailsOf(null, address)).toBeNull();
    expect(invoiceDetailsOf('Anna', { ...address, 'guest.town': undefined })).toBeNull();
    expect(invoiceDetailsOf('x'.repeat(201), address)).toBeNull();
    expect(invoiceDetailsOf('Anna', { ...address, 'guest.addressLine': 'y'.repeat(500) })).toBeNull();
  });
});

describe('DR-189: the part 2 fields in parseRows', () => {
  const COLUMNS = columns([
    ['First name', 'guest.firstName'],
    ['Last name', 'guest.lastName'],
    ['Company', 'guest.companyName'],
    ['Phone', 'guest.phone'],
    ['Country', 'guest.country'],
    ['Birthdate', 'guest.birthday'],
    ['Address', 'guest.addressLine'],
    ['Zipcode', 'guest.postalCode'],
    ['City', 'guest.town'],
    ['Notes', 'guest.notes'],
    ['Favourite table', 'guest.noteField'],
    ['Wine', 'guest.noteField'],
  ]);
  const HEADER = COLUMNS.map((c) => c.sourceColumn);
  const rows = parseRows(
    csv([
      HEADER,
      // 0: everything readable; a Belgian number without country code is read in Belgium.
      [
        'Anna',
        'Aerts',
        '',
        '0471 23 45 67',
        'België',
        '1985-07-14',
        'Kerkstraat 1',
        '2000',
        'Antwerpen',
        'Vaste gast',
        'Raam',
        'Rood',
      ],
      // 1: the company names the invoice details; no country: the organisation's (NL).
      ['Bram', 'Bakker', 'Bakker BV', '0612345678', '', '29-02', 'Dam 2', '1012 JS', 'Amsterdam', '', '', 'Wit'],
      // 2: unknown country and birthday are left out with a notice; half an address gives none.
      ['Carla', 'Claes', '', '0612345679', 'Atlantis', '1985-02-30', 'Markt 3', '', 'Gent', '', '', ''],
      // 3: the note lines would pass the 4000 limit: left out whole, never cut.
      ['Daan', 'Dekker', '', '', 'NL', '', '', '', '', 'n'.repeat(3990), 'Hoek', 'Rosé'],
    ]),
    COLUMNS,
    [],
    'NL',
  );

  it('reads the country and uses it for a phone without a country code', () => {
    expect(rows[0]!.values).toMatchObject({ country: 'BE', phone: '+32471234567', birthday: '07-14' });
    expect(rows[1]!.values).toMatchObject({ country: null, phone: '+31612345678', birthday: '02-29' });
    expect(rows[0]!.issues).toEqual([]);
  });

  it('keeps no year anywhere in the row', () => {
    expect(JSON.stringify(rows[0]!.values)).not.toContain('1985');
  });

  it('builds the invoice details from the address, the company first', () => {
    expect(rows[0]!.values.invoiceDetails).toMatchObject({
      name: 'Anna Aerts',
      address: 'Kerkstraat 1\n2000 Antwerpen',
    });
    expect(rows[1]!.values.invoiceDetails).toMatchObject({ name: 'Bakker BV', address: 'Dam 2\n1012 JS Amsterdam' });
  });

  it('leaves out what it cannot read, as notices; the row still imports', () => {
    expect(rows[2]!.values).toMatchObject({ country: null, birthday: null, invoiceDetails: null });
    expect(rows[2]!.issues).toEqual([
      { field: 'guest.country', code: 'ignored_value' },
      { field: 'guest.birthday', code: 'ignored_value' },
      { field: 'guest.addressLine', code: 'ignored_value' },
    ]);
  });

  it('appends each note column as "<column>: <value>" after the notes', () => {
    expect(rows[0]!.values.notes).toBe('Vaste gast\nFavourite table: Raam\nWine: Rood');
    expect(rows[1]!.values.notes).toBe('Wine: Wit');
    expect(rows[2]!.values.notes).toBeNull();
  });

  it('never cuts notes: over the limit the lines are left out with a notice', () => {
    expect(rows[3]!.values.notes).toBe('n'.repeat(3990));
    expect(rows[3]!.issues).toEqual([{ field: 'guest.noteField', code: 'too_long' }]);
  });

  it('a notice does not block the row', () => {
    const plan = planRow(
      {
        rowNumber: 3,
        values: rows[2]!.values,
        issues: rows[2]!.issues,
        hasGuest: true,
        hasReservation: false,
        group: 'g3',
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
      } as unknown as PlanInput,
      { occupancy: 'without_table', dietary: false },
    );
    expect(plan.causes).toEqual([]);
    expect(plan.guestAction).toBe('new');
  });
});

describe('DR-189: the row country and phones', () => {
  const rows = parseRows(
    csv([
      ['Name', 'Phone', 'Country'],
      // Antarctica has no phone numbering of its own: the organisation's country reads the number.
      ['Ada', '0612345678', 'Antarctica'],
      ['Bob', '+31612345679', 'AQ'],
      // A Dutch number on a Belgian row is read in Belgium (the row's country), where it is no number.
      ['Cas', '0612345670', 'BE'],
    ]),
    columns([
      ['Name', 'guest.name'],
      ['Phone', 'guest.phone'],
      ['Country', 'guest.country'],
    ]),
    [],
    'NL',
  );

  it('falls back to the organisation country where the row country has no phone numbering', () => {
    expect(rows[0]!.values).toMatchObject({ country: 'AQ', phone: '+31612345678' });
    expect(rows[1]!.values).toMatchObject({ country: 'AQ', phone: '+31612345679' });
  });

  it('reads a national number in the row country', () => {
    expect(rows[2]!.values.phone).toBeNull();
    expect(rows[2]!.issues).toEqual([{ field: 'guest.phone', code: 'invalid_value' }]);
  });
});

describe('DR-189: the dietary line keeps its room in the guest notes', () => {
  const rows = parseRows(
    csv([
      ['Name', 'Notes', 'Extra', 'Diet'],
      ['Ada', 'a'.repeat(3970), 'x', 'Noten'],
      ['Bob', 'b'.repeat(3970), 'x', ''],
    ]),
    columns([
      ['Name', 'guest.name'],
      ['Notes', 'guest.notes'],
      ['Extra', 'guest.noteField'],
      ['Diet', 'guest.dietary'],
    ]),
    [],
    'NL',
  );

  it('leaves the lines out when notes, lines and dietary line would pass 4000', () => {
    expect(rows[0]!.values.notes).toBe('a'.repeat(3970));
    expect(rows[0]!.issues).toEqual([{ field: 'guest.noteField', code: 'too_long' }]);
    expect(rows[1]!.values.notes).toBe(`${'b'.repeat(3970)}\nExtra: x`);
  });
});

describe('DR-189: reservation note lines', () => {
  const COLUMNS = columns([
    ['Note', 'reservation.note'],
    ['Occasion', 'reservation.noteField'],
    ['Highchair', 'reservation.noteField'],
  ]);
  const rows = parseRows(
    csv([
      ['Note', 'Occasion', 'Highchair'],
      ['Bij het raam', 'Verjaardag', 'ja'],
      ['r'.repeat(990), 'Jubileum', ''],
    ]),
    COLUMNS,
    [],
    'NL',
  );

  it('appends the lines within 1000 characters, else leaves them out', () => {
    expect(rows[0]!.values.note).toBe('Bij het raam\nOccasion: Verjaardag\nHighchair: ja');
    expect(rows[1]!.values.note).toBe('r'.repeat(990));
    expect(rows[1]!.issues).toContainEqual({ field: 'reservation.noteField', code: 'too_long' });
    expect(rows[0]!.issues.filter((i) => i.field === 'reservation.noteField')).toEqual([]);
  });
});

describe('DR-189: filling country, birthday and invoice details', () => {
  const values = {
    name: 'N',
    email: 'n@x.test',
    phone: null,
    language: null,
    notes: null,
    tags: [],
    dietary: null,
    country: 'BE',
    birthday: '07-14',
    invoiceDetails: { name: 'N', address: 'Straat 1\n1000 Brussel' },
  } as unknown as PlanInput['values'];
  const input = (candidate: Record<string, boolean>): PlanInput =>
    ({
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
    }) as unknown as PlanInput;
  const options = { occupancy: 'without_table' as const, dietary: false };

  it('fills them only where the profile has none', () => {
    expect(planRow(input({}), options).plan.guest.fill).toEqual(['country', 'birthday', 'invoice_details']);
    const full = { hasCountry: true, hasBirthday: true, hasInvoiceDetails: true };
    expect(planRow(input(full), options)).toMatchObject({ guestAction: 'existing', plan: { guest: { fill: [] } } });
  });
});

describe('DR-189: "Has no show" does not make a guest file a reservation file', () => {
  // DR-194: "Has no show" now has a guest field of its own (the source's flag), never reservation.noShow.
  it('maps the column to the guest flag and maps the part 2 columns', async () => {
    const header = [
      'First name',
      'Last name',
      'Email',
      'Country',
      'Birthdate',
      'Address',
      'Zipcode',
      'City',
      'Has no show',
      'Capacity',
    ];
    const lines = Array.from({ length: 6 }, (_, i) => [
      `Gast${i}`,
      `Achter${i}`,
      `g${i}@example.test`,
      'NL',
      '1990-01-0' + String(i + 1),
      `Straat ${i}`,
      '1234 AB',
      'Dorp',
      i % 2 === 0 ? 'true' : 'false',
      'Groot',
    ]);
    const document = csv([header, ...lines]);
    const { request, names } = buildAiRequest(document, discoverSchema(document));
    const result = validateProposal(await simulatedImportAi().propose(request), names, document.header);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const targets = Object.fromEntries(result.choices.map((c) => [c.sourceColumn, c.targetField]));
    expect(targets['Has no show']).toBe('guest.importedNoShow');
    // Short generic words match whole names only: city is not capacity.
    expect(targets.Capacity ?? null).toBeNull();
    expect(Object.values(targets).filter((t) => t?.startsWith('reservation.'))).toEqual([]);
    expect(targets).toMatchObject({
      Country: 'guest.country',
      Birthdate: 'guest.birthday',
      Address: 'guest.addressLine',
      Zipcode: 'guest.postalCode',
      City: 'guest.town',
    });
  });
});
