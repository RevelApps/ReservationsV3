import { describe, expect, it } from 'vitest';
import { parseRows } from './rows.ts';

// DR-194 (lead, 2026-12-20): a phone that cannot be read on a row with a valid
// email is left out (notice ignored_value); the row is imported on its email.
// Without a valid email the row stays invalid (invalid_value), as before.
// Invented data; the phone values are no numbers libphonenumber accepts.
const doc = (header: string[], rows: string[][]) =>
  ({ sourceType: 'csv', encoding: 'utf-8', sheet: null, header, rows }) as never;
const cols = (pairs: [string, string][]) =>
  pairs.map(([sourceColumn, targetField]) => ({ sourceColumn, targetField })) as never;

describe('an unreadable phone next to a valid email', () => {
  it('in a reservations file the phone is left out with a notice; the row stays valid', () => {
    const rows = parseRows(
      doc(
        ['Datum', 'Tijd', 'Personen', 'Naam', 'E-mail', 'Telefoon'],
        [
          ['2027-01-15', '19:00', '2', 'Testgast Een', 'een@example.test', '12'],
          ['2027-01-15', '19:30', '2', 'Testgast Twee', 'geen-email', '12'],
          ['2027-01-15', '20:00', '2', 'Testgast Drie', '', 'abc'],
        ],
      ),
      cols([
        ['Datum', 'reservation.date'],
        ['Tijd', 'reservation.time'],
        ['Personen', 'reservation.partySize'],
        ['Naam', 'guest.name'],
        ['E-mail', 'guest.email'],
        ['Telefoon', 'guest.phone'],
      ]),
      [],
      'NL',
    );
    expect(rows[0]!.issues).toEqual([{ field: 'guest.phone', code: 'ignored_value' }]);
    expect(rows[0]!.values).toMatchObject({ email: 'een@example.test', phone: null });
    // No valid email: unchanged, the row is invalid for its phone (and its email).
    expect(rows[1]!.issues).toEqual(
      expect.arrayContaining([
        { field: 'guest.email', code: 'invalid_value' },
        { field: 'guest.phone', code: 'invalid_value' },
      ]),
    );
    expect(rows[2]!.issues).toEqual([{ field: 'guest.phone', code: 'invalid_value' }]);
  });

  it('in a guest file the same', () => {
    const rows = parseRows(
      doc(['Naam', 'E-mail', 'Telefoon'], [['Testgast Vier', 'vier@example.test', '12']]),
      cols([
        ['Naam', 'guest.name'],
        ['E-mail', 'guest.email'],
        ['Telefoon', 'guest.phone'],
      ]),
      [],
      'NL',
    );
    expect(rows[0]!.issues).toEqual([{ field: 'guest.phone', code: 'ignored_value' }]);
    expect(rows[0]!.values.phone).toBeNull();
  });
});
