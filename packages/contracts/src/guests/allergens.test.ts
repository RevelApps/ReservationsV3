import { describe, expect, it } from 'vitest';
import { Allergen, EU_ALLERGENS } from './allergens.ts';

// ZC item 12: the allergen list is exactly EU 1169/2011 Annex II, in its order, each key once.

describe('EU allergens (ZC item 12)', () => {
  it('lists the 14 allergens of Annex II in order, each once', () => {
    expect(EU_ALLERGENS).toEqual([
      'gluten',
      'crustaceans',
      'eggs',
      'fish',
      'peanuts',
      'soybeans',
      'milk',
      'nuts',
      'celery',
      'mustard',
      'sesame',
      'sulphites',
      'lupin',
      'molluscs',
    ]);
    expect(new Set(EU_ALLERGENS).size).toBe(14);
  });

  it('accepts only those keys', () => {
    expect(Allergen.parse('peanuts')).toBe('peanuts');
    expect(Allergen.safeParse('lactose').success).toBe(false);
    expect(Allergen.safeParse('Gluten').success).toBe(false);
  });
});
