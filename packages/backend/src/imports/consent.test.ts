import { describe, expect, it } from 'vitest';
import {
  consentCauses,
  consentContactsOf,
  consentInstant,
  groupEmails,
  groupPhones,
  optOutBars,
  sameContact,
} from './consent.ts';
import { normaliseConsentDateTime, normaliseField } from './normalise.ts';
import { type MappedColumn, type ParsedRow, parseRows } from './rows.ts';
import { readSource } from './source.ts';

// DR-187 (review 2026-12-19): a row's consent counts only for a contact it
// supplies itself, the one its new profile ends up with.

// Only the fields these functions read; a cast, so a field another branch adds to ParsedRow needs no change here.
const row = (email: string | null, issues: ParsedRow['issues'] = []): ParsedRow =>
  ({ rowNumber: 1, values: { email }, issues, hasGuest: true, hasReservation: false }) as unknown as ParsedRow;

describe('sameContact', () => {
  it('matches the same address, trimmed and case-insensitive; nothing matches a missing one', () => {
    expect(sameContact('Kees@Example.test ', 'kees@example.test')).toBe(true);
    expect(sameContact('lies@example.test', 'kees@example.test')).toBe(false);
    expect(sameContact(null, 'kees@example.test')).toBe(false);
    expect(sameContact('kees@example.test', null)).toBe(false);
    expect(sameContact(null, null)).toBe(false);
  });
});

describe('groupEmails', () => {
  it('takes the first email of the group in file order, skipping invalid rows and rows without one', () => {
    const rows = [
      row(null),
      row('x@example.test', [{ field: 'guest.name', code: 'required_field' }]),
      row('kees@example.test'),
      row('other@example.test'),
      row('solo@example.test'),
      row(null),
    ];
    const emails = groupEmails(rows, ['g1', 'g1', 'g1', 'g1', 'g5', null]);
    expect([...emails]).toEqual([
      ['g1', 'kees@example.test'],
      ['g5', 'solo@example.test'],
    ]);
  });
});

describe('groupPhones (DR-189)', () => {
  it('takes the first phone of the group in file order, as written', () => {
    const withPhone = (phone: string | null): ParsedRow => ({ ...row(null), values: { phone } as ParsedRow['values'] });
    const phones = groupPhones(
      [withPhone(null), withPhone('06 12345678'), withPhone('+31612345679')],
      ['g1', 'g1', 'g1'],
    );
    expect([...phones]).toEqual([['g1', '06 12345678']]);
  });
});

describe('consentInstant and consentContactsOf (review 2026-12-19; DR-194)', () => {
  const NOW = new Date('2026-09-24T10:00:00Z');
  const ZONE = 'Europe/Amsterdam';

  it('a past date is the consent moment; none, unreadable or future is undated', () => {
    expect(consentInstant('2026-01-24 08:06', ZONE, NOW)).toEqual(new Date('2026-01-24T07:06:00Z'));
    expect(consentInstant('2026-01-24T08:06:00Z', ZONE, NOW)).toEqual(new Date('2026-01-24T08:06:00Z'));
    expect(consentInstant(null, ZONE, NOW)).toBeNull();
    expect(consentInstant('gisteren', ZONE, NOW)).toBeNull();
    expect(consentInstant('2031-01-01 12:00', ZONE, NOW)).toBeNull();
  });

  // DR-194 (Codex review of e960dd01, point 1): every yes is checked, dated or not, with the moment of the yes.
  it('names the contacts of every yes: the email key and the number in E.164, with their dates', () => {
    const values = (extra: object) => ({ email: ' Yara@Example.test', phone: '06 12345301', ...extra }) as never;
    expect(consentContactsOf(values({ marketingConsent: true, smsConsent: true }), ZONE, NOW, 'NL')).toEqual({
      email: 'yara@example.test',
      emailAt: null,
      phone: '+31612345301',
      phoneAt: null,
    });
    const dated = { marketingConsent: true, marketingConsentAt: '2026-01-01 00:00', smsConsent: false };
    expect(consentContactsOf(values(dated), ZONE, NOW, 'NL')).toEqual({
      email: 'yara@example.test',
      emailAt: new Date('2025-12-31T23:00:00Z'),
      phone: null,
      phoneAt: null,
    });
  });

  it('an opt-out bars a yes unless the yes is dated after it', () => {
    const no = new Date('2026-06-01T10:00:00Z');
    expect(optOutBars(null, undefined)).toBe(false);
    expect(optOutBars(null, no)).toBe(true);
    expect(optOutBars(new Date('2026-01-15T10:00:00Z'), no)).toBe(true);
    expect(optOutBars(new Date('2026-06-01T10:00:00Z'), no)).toBe(true);
    expect(optOutBars(new Date('2026-08-01T10:00:00Z'), no)).toBe(false);
  });
});

describe('a consent date to the second (Codex delta review of ff79e6be, point 3)', () => {
  it('keeps the seconds of a local time and compares them with the opt-out', () => {
    expect(normaliseConsentDateTime('2026-06-01 10:00:50')).toBe('2026-06-01 10:00:50.000');
    expect(normaliseConsentDateTime('2026-06-01 10:00')).toBe('2026-06-01 10:00');
    expect(normaliseConsentDateTime('2026-06-01T08:00:50Z')).toBe('2026-06-01T08:00:50.000Z');
    // Codex review of 851bf2b8, point 3: milliseconds with a zone or an offset are read, never dropped.
    expect(normaliseConsentDateTime('2026-01-01T10:11:12.123Z')).toBe('2026-01-01T10:11:12.123Z');
    expect(normaliseConsentDateTime('2026-01-01T10:11:12.123+01:00')).toBe('2026-01-01T09:11:12.123Z');
    expect(normaliseConsentDateTime('2026-01-01 10:11:12.123+0100')).toBe('2026-01-01T09:11:12.123Z');
    expect(normaliseConsentDateTime('2026-01-01T19.30Z')).toBe('2026-01-01T19:30:00.000Z');
    const value = normaliseField('guest.marketingConsentAt', '2026-06-01 10:00:50', {
      country: 'NL',
      values: new Map(),
    });
    expect(value).toEqual({ ok: true, value: '2026-06-01 10:00:50.000' });
    const now = new Date('2026-12-20T10:00:00Z');
    const yes = consentInstant('2026-06-01 10:00:50.000', 'Europe/Amsterdam', now);
    expect(yes).toEqual(new Date('2026-06-01T08:00:50.000Z'));
    expect(optOutBars(yes, new Date('2026-06-01T08:00:20Z'))).toBe(false);
    expect(
      optOutBars(consentInstant('2026-06-01 10:00:10.000', 'Europe/Amsterdam', now), new Date('2026-06-01T08:00:20Z')),
    ).toBe(true);
  });
});

// DR-194 (lead decision D2, 2026-12-20): a review yes with a date that cannot be read is dated by the import,
// with the notice consent_date_unreadable, as a marketing yes is.
describe('review consent with an unreadable date', () => {
  it.each([
    ['guest.reviewEmailConsent', 'guest.reviewEmailConsentAt'],
    ['guest.reviewSmsConsent', 'guest.reviewSmsConsentAt'],
  ])('%s with an unreadable date gets consent_date_unreadable', (yes, at) => {
    const header = ['Name', 'Email', 'Phone', 'Optin', 'Optin date'];
    const columns = (
      [
        ['Name', 'guest.name'],
        ['Email', 'guest.email'],
        ['Phone', 'guest.phone'],
        ['Optin', yes],
        ['Optin date', at],
      ] as const
    ).map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }) as MappedColumn);
    const file = [header, ['Iris Ik', 'iris@example.test', '+31612345001', 'yes', '31/31/2025']];
    const [parsed] = parseRows(
      readSource(Buffer.from(file.map((l) => l.join(';')).join('\n')), 'csv'),
      columns,
      [],
      'NL',
    );
    expect(parsed!.issues).toEqual([{ field: at, code: 'ignored_value' }]);
    expect(consentCauses('new', parsed!.values, { ownEmail: true, ownPhone: true } as never)).toEqual([
      'consent_date_unreadable',
    ]);
  });
});
