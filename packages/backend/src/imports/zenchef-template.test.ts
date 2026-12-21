import { blockingIssues } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { dictionaryChoices, isZenchefGuestExport, ZENCHEF_GUEST_EXPORT_HEADERS } from './dictionary.ts';
import { contactlessGroups, groupRows, type MappedColumn, parseRows, UNKNOWN_GUEST_NAME } from './rows.ts';
import { readSource } from './source.ts';

// DR-194 (l), Alex 2026-12-21: the standard Zenchef guest export, recognised by
// its header (the built-in template), and every row with exactly one outcome.
// A synthetic file in exactly the Zenchef format (header and column order of a
// real export, ';' separated, "'-" for an empty cell); every value is invented,
// the location is "pilotklant".

const HEADER = ZENCHEF_GUEST_EXPORT_HEADERS.map((h) => (h === 'Bookings number' ? 'Bookings number pilotklant' : h));
const E = "'-";

/** One row of the export: every cell empty ("'-") but the given columns. */
function row(values: Partial<Record<string, string>>): string[] {
  return HEADER.map((column) => values[column] ?? E);
}
const csv = (rows: string[][]) => readSource(Buffer.from([HEADER, ...rows].map((r) => r.join(';')).join('\n')), 'csv');

const COLUMNS: MappedColumn[] = dictionaryChoices(HEADER, { locationName: 'pilotklant' }).flatMap((choice) =>
  choice.targetField ? [{ sourceColumn: choice.sourceColumn, targetField: choice.targetField }] : [],
);

describe('the built-in Zenchef template (recognised by the header alone)', () => {
  it('recognises the exact header of the export, in its order and in any other', () => {
    expect(HEADER).toHaveLength(32);
    expect(isZenchefGuestExport(HEADER)).toBe(true);
    expect(isZenchefGuestExport([...HEADER].reverse())).toBe(true);
    expect(isZenchefGuestExport(HEADER.map((h) => h.toUpperCase()))).toBe(true);
  });

  it('maps every one of the 32 columns to a guest field', () => {
    expect(COLUMNS).toHaveLength(32);
  });

  it.each([
    ['a column missing', HEADER.slice(0, 31)],
    ['an extra column', [...HEADER, 'Loyalty']],
    ['a column twice', [...HEADER.slice(0, 31), 'Email']],
    ['two bookings columns', [...HEADER.slice(0, 31), 'Bookings number elders']],
    ['a bookings column without a location', [...HEADER.slice(0, 29), 'Bookings number', ...HEADER.slice(30)]],
    ['a bookings column without a location next to one', [...HEADER.slice(0, 31), 'Bookings number']],
    [
      'a location glued to the words',
      HEADER.map((h) => (h === 'Bookings number pilotklant' ? 'Bookings numberСкопје' : h)),
    ],
  ])('is not the standard export with %s', (_, header) => expect(isZenchefGuestExport(header)).toBe(false));

  // Codex review of 8f0b72f4, point 2.
  it.each(['Скопје', 'Ресторан 1', 'Ζεν', 'é'])(
    'recognises a location named %s and maps all 32 columns',
    (location) => {
      const header = HEADER.map((h) => (h === 'Bookings number pilotklant' ? `Bookings number ${location}` : h));
      expect(isZenchefGuestExport(header)).toBe(true);
      const mapped = dictionaryChoices(header, { locationName: location }).filter((choice) => choice.targetField);
      expect(mapped).toHaveLength(32);
      expect(mapped.find((choice) => choice.sourceColumn === `Bookings number ${location}`)?.targetField).toBe(
        'guest.importedBookings',
      );
    },
  );
});

// The edge cases of the trial (job 01a297f8): computed labels and codes, rows without a contact, an unreadable
// email, rows without a name.
const ROWS = [
  // 1. A complete guest; the computed status and the frequency code are left out.
  row({
    'First Name': 'Anna',
    'Last Name': 'Proef',
    Email: 'anna@example.test',
    Phone: '+31612345671',
    'Guest Status': 'Excellent customer',
    'Guest tags': 'tags.new,Terras',
  }),
  // 2. A name only (no email, no phone): a profile without contact; the no-show code is the no-show flag.
  row({ 'First Name': 'Bram', 'Last Name': 'Proef', 'Guest tags': 'tags.no_show', 'Has no show': 'Non' }),
  // 3. An unreadable email next to a readable phone: left out, the row goes on its phone.
  row({ 'First Name': 'Cas', 'Last Name': 'Proef', Email: 'geen-adres', Phone: '+31612345673' }),
  // 4. An unreadable email and no phone: left out; a profile without contact.
  row({ 'First Name': 'Dirk', 'Last Name': 'Proef', Email: 'ook geen adres' }),
  // 5. No name, a company: the company's name.
  row({ Company: 'Bakkerij Proef', 'Guest Status': 'Good customer' }),
  // 6. No name, no company, a phone: "Onbekend".
  row({ Phone: '+31612345676', 'Guest Status': 'Very good customer' }),
  // 7. Nothing to make a guest of: no name, no company, no contact.
  row({ 'Guest Status': 'Normal customer', 'Bookings number pilotklant': '1' }),
  // 8. Labels: the English and Dutch frequency labels and an unknown code are left out; the own label stays.
  row({
    'First Name': 'Eva',
    'Last Name': 'Proef',
    Email: 'eva@example.test',
    'Guest tags': 'New,tags.vip_code,Nieuw,Wijnliefhebber',
  }),
  // 9. The same email as row 1: the same guest.
  row({ 'First Name': 'Anna', 'Last Name': 'Proef', Email: 'anna@example.test' }),
];

describe('every row of a Zenchef guest export', () => {
  const rows = parseRows(csv(ROWS), COLUMNS, [], 'NL');
  const groups = contactlessGroups(rows, groupRows(rows, 3));

  it('leaves the computed status and labels out (computed_value) and never keeps a source code as a tag', () => {
    expect(rows[0]!.values.tags).toEqual(['Terras']);
    expect(rows[0]!.issues).toEqual(
      expect.arrayContaining([
        { field: 'guest.status', code: 'computed_value' },
        { field: 'guest.tags', code: 'computed_value' },
      ]),
    );
    expect(rows[7]!.values.tags).toEqual(['Wijnliefhebber']);
    expect(rows[7]!.issues).toEqual([
      { field: 'guest.tags', code: 'computed_value' },
      { field: 'guest.tags', code: 'ignored_value' },
    ]);
    for (const r of rows) {
      expect(r.values.tags.filter((tag) => /^tags\./i.test(tag))).toEqual([]);
      expect(r.values.tags).not.toEqual(expect.arrayContaining(['Excellent', 'Very good', 'Good']));
    }
  });

  it('the no-show code is the no-show flag, not a tag', () => {
    expect(rows[1]!.values.tags).toEqual([]);
    expect(rows[1]!.values.importedNoShow).toBe(true);
    expect(rows[1]!.issues).toEqual([]);
  });

  it('an unreadable email is left out with ignored_value; the row is imported', () => {
    expect(rows[2]!.issues).toEqual([{ field: 'guest.email', code: 'ignored_value' }]);
    expect(rows[2]!.values).toMatchObject({ email: null, phone: '+31612345673' });
    expect(rows[3]!.issues).toEqual([{ field: 'guest.email', code: 'ignored_value' }]);
    expect(blockingIssues(rows[3]!.issues)).toEqual([]);
  });

  it('a guest without a name takes the company name, else "Onbekend" with a contact', () => {
    expect(rows[4]!.values).toMatchObject({ name: 'Bakkerij Proef', nameFrom: 'company' });
    expect(rows[5]!.values).toMatchObject({ name: UNKNOWN_GUEST_NAME, nameFrom: 'unknown' });
    expect(UNKNOWN_GUEST_NAME).toBe('Onbekend');
    expect(rows[6]!.issues).toContainEqual({ field: 'guest.name', code: 'required_field' });
  });

  it('a guest with a name and without email and phone is a group of its own', () => {
    expect(groups).toEqual(['g1', 'g2', 'g3', 'g4', 'g5', 'g6', null, 'g8', 'g1']);
  });

  it('every row has exactly one outcome; together they are all rows of the file', () => {
    const outcome = rows.map((r, i) => {
      if (blockingIssues(r.issues).length > 0) return 'skipped';
      const group = groups[i];
      if (!group) return 'contact_only';
      return group === `g${r.rowNumber}` ? 'new_profile' : 'same_guest';
    });
    expect(outcome).toEqual([
      'new_profile',
      'new_profile',
      'new_profile',
      'new_profile',
      'new_profile',
      'new_profile',
      'skipped',
      'new_profile',
      'same_guest',
    ]);
    expect(outcome).toHaveLength(ROWS.length);
  });

  // Codex review of 8f0b72f4, point 3.
  it('an unreadable professional email or phone is left out too; the guest is imported', () => {
    const [zenchef] = parseRows(
      csv([
        row({ 'First Name': 'Fien', 'Last Name': 'Proef', 'Professional email': 'geen', 'Professional phone': 'x' }),
      ]),
      COLUMNS,
      [],
      'NL',
    );
    expect(zenchef!.issues).toEqual(
      expect.arrayContaining([
        { field: 'guest.emailAlt', code: 'ignored_value' },
        { field: 'guest.phoneAlt', code: 'ignored_value' },
      ]),
    );
    expect(blockingIssues(zenchef!.issues)).toEqual([]);
    expect(zenchef!.values).toMatchObject({ name: 'Fien Proef', email: null, phone: null });
    // Next to a readable contact of the guest's own the unreadable professional one is counted too.
    const [own] = parseRows(
      csv([
        row({
          'First Name': 'Fien',
          Email: 'fien@example.test',
          Phone: '+31612345679',
          'Professional email': 'geen',
          'Professional phone': 'x',
        }),
      ]),
      COLUMNS,
      [],
      'NL',
    );
    expect(own!.issues).toEqual([
      { field: 'guest.emailAlt', code: 'ignored_value' },
      { field: 'guest.phoneAlt', code: 'ignored_value' },
    ]);
    expect(own!.values).toMatchObject({ email: 'fien@example.test', phone: '+31612345679' });
  });

  it('a computed status spelled otherwise is left out too; "Issue" stays the rating', () => {
    const parsed = parseRows(
      csv([
        row({ 'First Name': 'Gijs', Email: 'gijs@example.test', 'Guest Status': 'Excellent' }),
        row({ 'First Name': 'Hans', Email: 'hans@example.test', 'Guest Status': 'very good' }),
        row({ 'First Name': 'Ilse', Email: 'ilse@example.test', 'Guest Status': 'Issue' }),
      ]),
      COLUMNS,
      [],
      'NL',
    );
    for (const r of parsed.slice(0, 2)) {
      expect(r.issues).toEqual([{ field: 'guest.status', code: 'computed_value' }]);
      expect(r.values.tags).toEqual([]);
    }
    expect(parsed[2]!.issues).toEqual([]);
    expect(parsed[2]!.values.tags).toHaveLength(1);
  });

  it("judges the file's own status, not the value a person mapped it to", () => {
    const parsed = parseRows(
      csv([
        row({ 'First Name': 'Joop', Email: 'joop@example.test', 'Guest Status': 'Excellent' }),
        row({ 'First Name': 'Kees', Email: 'kees@example.test', 'Guest Status': 'Preferred' }),
      ]),
      COLUMNS,
      [
        { sourceColumn: 'Guest Status', sourceValue: 'Excellent', targetValue: 'issue' },
        { sourceColumn: 'Guest Status', sourceValue: 'Preferred', targetValue: 'good' },
      ],
      'NL',
    );
    expect(parsed[0]!.issues).toEqual([{ field: 'guest.status', code: 'computed_value' }]);
    expect(parsed[0]!.values.tags).toEqual([]);
    expect(parsed[1]!.issues).toEqual([]);
    expect(parsed[1]!.values.tags).toHaveLength(1);
  });

  // Codex review of 8f0b72f4, point 1: the export's own rules never touch another file.
  it('outside a Zenchef export "New", codes and a status stay as they were', () => {
    const doc = readSource(
      Buffer.from('Name;Email;Tags;Status\nAnn;ann@example.test;New,tags.no_show,tags.vip;Good customer'),
      'csv',
    );
    const [generic] = parseRows(
      doc,
      [
        { sourceColumn: 'Name', targetField: 'guest.name' },
        { sourceColumn: 'Email', targetField: 'guest.email' },
        { sourceColumn: 'Tags', targetField: 'guest.tags' },
        { sourceColumn: 'Status', targetField: 'guest.status' },
      ],
      [],
      'NL',
    );
    expect(generic!.values.tags).toEqual(expect.arrayContaining(['New', 'tags.no_show', 'tags.vip']));
    expect(generic!.values.importedNoShow).not.toBe(true);
    expect(
      generic!.issues.filter((issue) => issue.code === 'computed_value' || issue.code === 'ignored_value'),
    ).toEqual([]);
  });

  it('outside a Zenchef export a name-only row stays contact only and a nameless row invalid', () => {
    const doc = readSource(Buffer.from('Name;Email;Phone;Company\nAnn;;;\n;;+31612345678;Bakkerij'), 'csv');
    const generic = parseRows(
      doc,
      [
        { sourceColumn: 'Name', targetField: 'guest.name' },
        { sourceColumn: 'Email', targetField: 'guest.email' },
        { sourceColumn: 'Phone', targetField: 'guest.phone' },
        { sourceColumn: 'Company', targetField: 'guest.companyName' },
      ],
      [],
      'NL',
    );
    expect(contactlessGroups(generic, groupRows(generic, 3))).toEqual([null, null]);
    expect(generic[1]!.issues).toContainEqual({ field: 'guest.name', code: 'required_field' });
  });
});
