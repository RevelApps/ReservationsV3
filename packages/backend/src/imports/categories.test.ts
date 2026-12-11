import { describe, expect, it } from 'vitest';
import { categoriesOf } from './categories.ts';

describe('the kinds of data in a file (FEAT-025; DR-164 g)', () => {
  it('guests and reservations follow from the mapping and are importable', () => {
    expect(categoriesOf(['Naam', 'Datum'], null, ['guest.name', 'reservation.date'])).toEqual({
      found: ['guests', 'reservations'],
      notImported: [],
    });
  });

  it('a file of tables, of opening hours or of reservation types is found but not imported', () => {
    expect(categoriesOf(['Tafel', 'Zitplaatsen', 'Zone'], null, [])).toEqual({
      found: ['tables'],
      notImported: ['tables'],
    });
    expect(categoriesOf(['Dag', 'Open', 'Sluit'], 'Openingstijden', []).notImported).toEqual(['opening_hours']);
    expect(categoriesOf(['Type', 'Duur (min)'], null, []).found).toEqual(['reservation_types']);
    expect(categoriesOf(['Naam'], 'export.zip › Zones.csv', []).found).toEqual(['zones']);
  });

  it('a reservation file with a table column is reservations, not a table list; the AI layer’s categories are added', () => {
    const result = categoriesOf(['Datum', 'Tijd', 'Tafel', 'Personen'], null, ['reservation.date'], ['other']);
    expect(result).toEqual({ found: ['reservations', 'other'], notImported: [] });
  });
});
