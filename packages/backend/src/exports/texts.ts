import type { Locale } from '@guestit/contracts';
import de from './locales/de.json';
import en from './locales/en.json';
import fr from './locales/fr.json';
import nl from './locales/nl.json';

/**
 * Column headers of the CSV downloads, in the staff member's language
 * (FEAT-019 item 8; CLAUDE.md § 7: visible text comes from the locale files).
 * The cell values stay codes, so a file reads the same in every language.
 */
export type ExportFile = keyof typeof nl;

export const EXPORT_LOCALES = { nl, en, de, fr } as const;

/** The header of each column, in `locale`; a column without a text keeps its key. */
export function exportHeaders(locale: Locale, file: ExportFile, columns: readonly string[]): string[] {
  const texts = EXPORT_LOCALES[locale][file] as Record<string, string>;
  return columns.map((column) => texts[column] ?? column);
}
