import { z } from 'zod';
import { Locale } from './locale.ts';

/**
 * Per-language versions of the texts a restaurant writes for its guests
 * (FEAT-019 item 4): `{ de: { name: '…' }, fr: { … } }`. The stored text itself
 * is written in the location's default language; a missing translation falls
 * back to it. Nothing is machine-translated.
 */
export function translationsOf<const K extends string>(fields: Record<K, z.ZodType<string>>) {
  const entry = z.strictObject(fields).partial();
  return z.partialRecord(Locale, entry);
}

/** A field of a guest text in the guest's language, else the stored text (FEAT-019 AC-3). */
export function translated<T extends string>(
  text: string,
  translations: Partial<Record<string, Partial<Record<T, string>> | undefined>> | null | undefined,
  locale: string,
  field: T,
): string {
  const value = translations?.[locale]?.[field];
  return value && value.trim() !== '' ? value : text;
}
