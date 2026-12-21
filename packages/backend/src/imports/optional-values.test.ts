import { describe, expect, it } from 'vitest';
import { normaliseField } from './normalise.ts';
import { type MappedColumn, parseRows } from './rows.ts';
import { readSource } from './source.ts';

// An unreadable value of an optional guest field (blocked, marketing or SMS
// consent, guest rating, salutation) never rejects the guest: the row is
// imported without that value and gets the notice ignored_value, counted per
// field in the dry-run summary. Consent stays on the safe side: an unreadable
// value is no consent. A block is never guessed. Required and identity
// fields, and the reservation status, stay hard. Invented values only.

const context = { country: 'NL', values: undefined };
const BOOLEANS = ['guest.blocked', 'guest.marketingConsent', 'guest.smsConsent'] as const;

describe('yes and no in Dutch, English and French', () => {
  it.each([
    ['true', 'true'],
    ['FALSE', 'false'],
    ['Yes', 'true'],
    ['no', 'false'],
    ['Ja', 'true'],
    ['NEE', 'false'],
    ['Oui', 'true'],
    [' non ', 'false'],
    ['OUI', 'true'],
    ['1', 'true'],
    ['0', 'false'],
  ])('%j reads as %s', (raw, value) => {
    for (const field of BOOLEANS) expect(normaliseField(field, raw, context)).toEqual({ ok: true, value });
  });

  it.each(['peut-être', 'misschien', 'unknown', '2', '-'])('%j is not read', (raw) => {
    for (const field of BOOLEANS) expect(normaliseField(field, raw, context)).toEqual({ ok: false });
  });
});

describe('Zenchef guest ratings and salutations', () => {
  it.each([
    ['Excellent customer', 'excellent'],
    ['Very good customer', 'very_good'],
    ['very good customer', 'very_good'],
  ])('%j is the rating %s', (raw, value) => {
    expect(normaliseField('guest.status', raw, context)).toEqual({ ok: true, value });
  });

  // DR-194 (product owner, 2026-12-20): "Good customer" is the new rating good, never a higher one.
  it('"Good customer" is the rating good', () => {
    expect(normaliseField('guest.status', 'Good customer', context)).toEqual({ ok: true, value: 'good' });
  });

  it('an unknown label is not mapped', () => {
    expect(normaliseField('guest.status', 'Regular customer', context)).toEqual({ unmapped: true });
  });

  it.each(['mx', 'Mx', 'Mx.'])('%j is no salutation, never mr or mrs', (raw) => {
    expect(normaliseField('guest.salutation', raw, context)).toEqual({ ok: true, value: 'none' });
  });
});

const HEADER = ['Naam', 'E-mail', 'Geblokkeerd', 'Nieuwsbrief', 'SMS', 'Status', 'Aanhef'];
const COLUMNS: MappedColumn[] = (
  [
    ['Naam', 'guest.name'],
    ['E-mail', 'guest.email'],
    ['Geblokkeerd', 'guest.blocked'],
    ['Nieuwsbrief', 'guest.marketingConsent'],
    ['SMS', 'guest.smsConsent'],
    ['Status', 'guest.status'],
    ['Aanhef', 'guest.salutation'],
  ] as const
).map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }));
const parse = (rows: string[][]) =>
  parseRows(readSource(Buffer.from([HEADER, ...rows].map((l) => l.join(';')).join('\n')), 'csv'), COLUMNS, [], 'NL');

describe('an unreadable optional value is a notice, not a rejected row', () => {
  it('an unreadable block leaves the guest importable and not blocked, with a notice', () => {
    const [row] = parse([['Anna Voorbeeld', 'anna@example.test', 'peut-être', 'oui', 'non', '', '']]);
    expect(row!.issues).toEqual([{ field: 'guest.blocked', code: 'ignored_value' }]);
    expect(row!.values).toMatchObject({ name: 'Anna Voorbeeld', blocked: null, marketingConsent: true });
  });

  it('an unreadable consent records no consent, never a yes', () => {
    const [row] = parse([['Bram Testman', 'bram@example.test', 'non', 'misschien', '??', '', '']]);
    expect(row!.issues).toEqual([
      { field: 'guest.marketingConsent', code: 'ignored_value' },
      { field: 'guest.smsConsent', code: 'ignored_value' },
    ]);
    expect(row!.values).toMatchObject({ blocked: false, marketingConsent: null, smsConsent: null });
  });

  it('an unknown rating or salutation is a notice; the value can still be mapped by hand', () => {
    const [row] = parse([['Chris Proef', 'chris@example.test', 'Non', 'Yes', 'No', 'Regular customer', 'Professor']]);
    expect(row!.issues).toEqual([
      { field: 'guest.status', code: 'ignored_value' },
      { field: 'guest.salutation', code: 'ignored_value' },
    ]);
    expect(row!.unmapped).toEqual([
      { field: 'guest.status', value: 'Regular customer' },
      { field: 'guest.salutation', value: 'Professor' },
    ]);
    expect(row!.values).toMatchObject({ blocked: false, marketingConsent: true, salutation: null });
  });

  it('a readable row has no issues', () => {
    const [row] = parse([['Dana Voorbeeld', 'dana@example.test', 'Oui', 'Non', 'Yes', 'Excellent customer', 'Mx']]);
    // DR-194 (l), Alex 2026-12-21: Zenchef's computed status is left out (computed_value), never a tag.
    expect(row!.issues).toEqual([{ field: 'guest.status', code: 'computed_value' }]);
    expect(row!.values).toMatchObject({ blocked: true, marketingConsent: false, smsConsent: true, salutation: null });
  });

  it('required and identity fields stay hard', () => {
    const [badEmail, noName] = parse([
      ['Eva Voorbeeld', 'not-an-email', 'non', 'non', 'non', '', ''],
      ['', 'eva@example.test', 'non', 'non', 'non', '', ''],
    ]);
    expect(badEmail!.issues).toEqual([{ field: 'guest.email', code: 'invalid_value' }]);
    expect(noName!.issues).toEqual([{ field: 'guest.name', code: 'required_field' }]);
  });

  it('the reservation status stays hard', () => {
    const columns: MappedColumn[] = [
      { sourceColumn: 'Datum', targetField: 'reservation.date' },
      { sourceColumn: 'Tijd', targetField: 'reservation.time' },
      { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
      { sourceColumn: 'Status', targetField: 'reservation.status' },
    ];
    const document = readSource(Buffer.from('Datum;Tijd;Personen;Status\n2027-03-01;19:00;2;Misschien\n'), 'csv');
    const [row] = parseRows(document, columns, [], 'NL');
    expect(row!.issues).toEqual([{ field: 'reservation.status', code: 'unmapped_value' }]);
  });
});
