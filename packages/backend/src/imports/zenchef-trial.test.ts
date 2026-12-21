import { blockingIssues } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { simulatedImportAi } from './ai.ts';
import { consentCauses, consentInstant, groupEmails, groupPhones } from './consent.ts';
import { ZENCHEF_GUEST_EXPORT_HEADERS } from './dictionary.ts';
import { evaluateMapping, validateProposal } from './mapping.ts';
import { groupRows, parseRows } from './rows.ts';
import { discoverSchema } from './schema.ts';

/**
 * DR-194: the trial (proef 1873c5d6: a9e043a + the consent work cc2e890c)
 * read "yes" on "Email optin market" correctly, yet recorded no consent: every
 * row of a Zenchef guest export was invalid before consent was weighed.
 * "Is blacklisted" = "Non" was no boolean word (invalid_value), "Excellent
 * customer" was an unknown rating (unmapped_value), and "Registration date
 * optin review mail" was read as reservation.date (so time and party size
 * were required). A row with any issue had no group, so no own email
 * (groupEmails), so its yes gave consent_other_contact. The empty marker "'-"
 * made each date column look invalid (sample_invalid, 0 valid when a column
 * held only markers). Value shapes are those of a real export (digits
 * masked); every value here is invented.
 */
const HEADER = ZENCHEF_GUEST_EXPORT_HEADERS.map((name) =>
  name === 'Bookings number' ? 'Bookings number Testzaak' : name,
);
const DATE = '2025-05-06 07:08:09';
const row = (i: number, consent: 'yes' | 'no', date: string, birthday = "'-") => [
  `Voornaam${i}`,
  `Achternaam${i}`,
  'Mr',
  `gast${i}@example.test`,
  `+3161234567${i}`,
  'NL',
  'Excellent customer',
  consent,
  date,
  'no',
  "'-",
  'yes',
  date,
  'no',
  "'-",
  "'-",
  "'-",
  "'-",
  birthday,
  "'-",
  "'-",
  "'-",
  'nl',
  'Non',
  'Non',
  "'-",
  "'-",
  "'-",
  "'-",
  '3',
  '2026-11-01 10:11:12',
  '2024-03-02 09:08:07',
];
const ROWS = [row(1, 'yes', DATE), row(2, 'yes', "'-"), row(3, 'no', "'-"), row(4, 'yes', DATE, '31-02-1990')];
const document = { sourceType: 'csv', encoding: 'utf-8', sheet: null, header: HEADER, rows: ROWS } as never;

async function analysed() {
  const schema = discoverSchema(document);
  const answer = await simulatedImportAi().propose({
    columns: schema.columns.map((column) => ({ ...column })),
  } as never);
  const proposal = validateProposal(answer, HEADER, HEADER);
  if (!proposal.ok) throw new Error(proposal.rejection);
  return {
    schema,
    mapping: evaluateMapping(document, schema, proposal.choices, proposal.valueMappings, 'ai', {
      country: 'NL',
      version: 1,
    }),
  };
}

describe('DR-194: the trial file, with the value shapes of a real Zenchef guest export', () => {
  it('"\'-" is an empty cell in every column: no type mismatch, no invalid sample, no sample sent', async () => {
    const { schema, mapping } = await analysed();
    expect(schema.columns.flatMap((column) => column.samples)).not.toContain("'-");
    // Only the birthday column holds an unreadable value (row 4); the columns of markers only are no longer invalid.
    expect(mapping.entries.filter((entry) => entry.issues.length > 0).map((entry) => entry.sourceColumn)).toEqual([
      'Birthdate',
    ]);
    expect(mapping.entries.find((entry) => entry.sourceColumn === 'Registration date optin SMS')?.sampleValid).toBe(1);
  });

  it('every row is valid and has no notice from an empty marker', async () => {
    const { mapping } = await analysed();
    const columns = mapping.entries.flatMap((e) =>
      e.targetField ? [{ sourceColumn: e.sourceColumn, targetField: e.targetField }] : [],
    );
    const rows = parseRows(document, columns, mapping.valueMappings, 'NL');
    expect(rows.map((r) => blockingIssues(r.issues))).toEqual([[], [], [], []]);
    // DR-194 (l), Alex 2026-12-21: Zenchef's computed status is left out (computed_value); no other notice.
    const own = (r: (typeof rows)[number]) =>
      r.issues.filter((i) => !(i.field === 'guest.status' && i.code === 'computed_value'));
    expect(rows.slice(0, 3).map(own)).toEqual([[], [], []]);
    // Only the unreadable birthday of row 4 is a notice.
    expect(own(rows[3]!)).toEqual([{ field: 'guest.birthday', code: 'ignored_value' }]);
    expect(rows.map((r) => [r.values.blocked, r.values.importedNoShow, r.values.marketingConsent])).toEqual([
      [false, false, true],
      [false, false, true],
      [false, false, false],
      [false, false, true],
    ]);
    // An empty marker is no date and no unreadable date (no consent_date_unreadable).
    expect(rows[1]!.values.marketingConsentAt).toBeNull();
    expect(rows[1]!.values.marketingConsentAtUnreadable).toBeUndefined();
  });

  it("a yes from the row's own email is recorded, a notice on the row does not change that", async () => {
    const { mapping } = await analysed();
    const columns = mapping.entries.flatMap((e) =>
      e.targetField ? [{ sourceColumn: e.sourceColumn, targetField: e.targetField }] : [],
    );
    const rows = parseRows(document, columns, mapping.valueMappings, 'NL');
    const groups = groupRows(rows, 0.9);
    const emails = groupEmails(rows, groups);
    const phones = groupPhones(rows, groups);
    const causes = rows.map((r, i) =>
      consentCauses('new', r.values, {
        group: null,
        ownEmail: emails.get(groups[i]!) === r.values.email,
        ownPhone: phones.get(groups[i]!) === r.values.phone,
      } as never),
    );
    expect(causes).toEqual([[], [], [], []]);
  });

  it("a naive date is read in the location's time zone (seconds are dropped)", () => {
    const now = new Date('2026-12-20T12:00:00Z');
    expect(consentInstant('2025-05-06 07:08', 'Europe/Amsterdam', now)?.toISOString()).toBe('2025-05-06T05:08:00.000Z');
    expect(consentInstant('2025-05-06 07:08', 'Europe/London', now)?.toISOString()).toBe('2025-05-06T06:08:00.000Z');
  });

  it('"\'-" stays a value in a file that is no Zenchef export', () => {
    const other = {
      ...(document as object),
      header: ['Naam', 'E-mail', 'Geboortedatum'],
      rows: [['Testgast', 'a@example.test', "'-"]],
    } as never;
    const rows = parseRows(
      other,
      [
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'E-mail', targetField: 'guest.email' },
        { sourceColumn: 'Geboortedatum', targetField: 'guest.birthday' },
      ],
      [],
      'NL',
    );
    expect(rows[0]!.issues).toEqual([{ field: 'guest.birthday', code: 'ignored_value' }]);
  });
});
