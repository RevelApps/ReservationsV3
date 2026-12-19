import { describe, expect, it } from 'vitest';
import { groupEmails, groupPhones, sameContact } from './consent.ts';
import type { ParsedRow } from './rows.ts';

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
