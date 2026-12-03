/**
 * FEAT-019 item 4: drops empty and whitespace-only translations before they are
 * stored, so an emptied field falls back to the restaurant's own text.
 */
export function cleanTranslations(
  input: Partial<Record<string, Partial<Record<string, string | undefined>> | undefined>> | undefined,
): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [locale, entry] of Object.entries(input ?? {})) {
    const fields: Record<string, string> = {};
    for (const [field, value] of Object.entries(entry ?? {})) {
      const text = value?.trim();
      if (text) fields[field] = text;
    }
    if (Object.keys(fields).length > 0) out[locale] = fields;
  }
  return out;
}
