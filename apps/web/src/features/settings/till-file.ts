import { FLOOR_PLAN_LIMITS, TillLayout } from '@guestit/contracts';

/**
 * Reads a drawing file of the till in the browser (FEAT-041; register DR-208):
 * the answer of the till's `GET administration/layout/2`, saved as a file. Only
 * the fields the drawing needs go to the server, which decides what links.
 */
export type TillFile = { layout: TillLayout } | { problem: 'not_json' | 'not_a_layout' | 'too_large' };

/** The api takes requests up to 100 kB; the rest is room for the fingerprint. */
const MAX_BYTES = 98_000;

export function readTillFile(text: string): TillFile {
  let content: unknown;
  try {
    // A file saved on Windows can start with a byte order mark.
    content = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { problem: 'not_json' };
  }
  const objects = Array.isArray(content)
    ? content.reduce((sum: number, floor: { LayoutObjects?: unknown } | null) => {
        const list = floor?.LayoutObjects;
        return sum + (Array.isArray(list) ? list.length : 0);
      }, 0)
    : 0;
  if (objects > FLOOR_PLAN_LIMITS.objects) return { problem: 'too_large' };
  const parsed = TillLayout.safeParse(content);
  if (!parsed.success) return { problem: 'not_a_layout' };
  if (new TextEncoder().encode(JSON.stringify(parsed.data)).length > MAX_BYTES) return { problem: 'too_large' };
  return { layout: parsed.data };
}
