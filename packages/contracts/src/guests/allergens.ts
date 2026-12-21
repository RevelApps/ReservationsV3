import { z } from 'zod';

/**
 * ZC item 12: the 14 allergens that EU Regulation 1169/2011 Annex II
 * requires restaurants to declare, in the Annex's order.
 * Stable keys only; labels belong to the locale files once the values are
 * shown. Allergies are health data (special category): nothing stores, sends,
 * audits or logs these values yet. Storage, permission and lawful basis are
 * open decisions (ZC item 12 spec).
 */
export const EU_ALLERGENS = [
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
] as const;
export const Allergen = z.enum(EU_ALLERGENS);
export type Allergen = z.infer<typeof Allergen>;
