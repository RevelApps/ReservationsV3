import {
  GUEST_LANGUAGES,
  RESERVATION_STATUSES,
  type FieldKind,
  type TargetField,
  targetSpec,
  type ValueMapping,
} from '@guestit/contracts';
import { emailKey, normalisePhone } from '../guests/identity-keys.ts';
import { DATE_PATTERNS } from './schema.ts';

/**
 * Normalisation of one source value for one target field (block B23;
 * AIMIG-004; `docs/ai/IMPORT-PIPELINE.md`). Pure and deterministic: the same
 * functions check the mapping's sample here and convert the rows in block
 * B24. A status or language without a value mapping is `unmapped`, never a
 * guess.
 */
export type Normalised = { ok: true; value: string } | { ok: false } | { unmapped: true };

export interface NormaliseContext {
  /** The organisation's country (ISO 3166-1 alpha-2): numbers without a country code are read there (DR-52). */
  country: string;
  /** Value mappings of this column: source value (trimmed, lower case) → target value. */
  values?: ReadonlyMap<string, string>;
}

const TRUE_WORDS = new Set(['true', 'yes', 'ja', 'y', 'j', '1', 'waar', 'x']);
const FALSE_WORDS = new Set(['false', 'no', 'nee', 'n', '0', 'onwaar']);
const EMAIL = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[A-Za-z]{2,}$/;

/** The value mappings of each column, keyed by the trimmed lower-case source value. */
/**
 * DR-178 (i), Codex review of 47f3fb14: the target of a value held for a
 * person. An AI value mapping onto a value the field does not allow is
 * dropped, and its source value waits for the person — also when it looks
 * like a canonical value. Kept with the mapping (never shown, never a target
 * value a person can choose) until a person maps that value.
 */
export const HELD_VALUE = '?';

/** DR-178 (i): whether a stored value mapping is a held value (HELD_VALUE), not a mapping. */
export const isHeldValue = (mapping: { targetValue: string }) => mapping.targetValue === HELD_VALUE;

export function valueMapsOf(valueMappings: readonly ValueMapping[]): Map<string, Map<string, string>> {
  const byColumn = new Map<string, Map<string, string>>();
  for (const mapping of valueMappings) {
    const values = byColumn.get(mapping.sourceColumn) ?? new Map<string, string>();
    values.set(mapping.sourceValue.trim().toLowerCase(), mapping.targetValue);
    byColumn.set(mapping.sourceColumn, values);
  }
  return byColumn;
}

/** A calendar date `YYYY-MM-DD` from ISO, `YYYY/MM/DD` or day-first `DD-MM-YYYY` (`/` or `.` too). */
export function normaliseDate(raw: string): string | null {
  const value = raw.trim();
  for (const [index, pattern] of DATE_PATTERNS.entries()) {
    const match = pattern.exec(value);
    if (!match) continue;
    const [year, month, day] = index < 2 ? [match[1], match[2], match[3]] : [match[3], match[2], match[1]];
    return validDate(Number(year), Number(month), Number(day));
  }
  return null;
}

function validDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null;
  return date.toISOString().slice(0, 10);
}

/** A local time `HH:mm` from `H:mm`, `HH.mm`, `HH:mm:ss`. */
export function normaliseTime(raw: string): string | null {
  const match = /^([01]?\d|2[0-3])[:.]([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(raw.trim());
  return match ? `${match[1]!.padStart(2, '0')}:${match[2]}` : null;
}

/**
 * A date and time as written: `YYYY-MM-DD HH:mm` (local, as in the file) or,
 * with a zone or offset, the UTC instant in ISO 8601. The conversion to the
 * location's zone happens in block B24 (ADR 0016).
 */
export function normaliseDateTime(raw: string): string | null {
  const value = raw.trim();
  const match = /^(.+?)(?:T|\s+)(\d{1,2}[:.]\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/.exec(value);
  if (!match) {
    const date = normaliseDate(value);
    return date ? `${date} 00:00` : null;
  }
  const date = normaliseDate(match[1]!);
  const time = normaliseTime(match[2]!);
  if (!date || !time) return null;
  if (match[3]) {
    const instant = new Date(
      `${date}T${match[2]!.replace('.', ':')}${match[3].length === 5 ? `${match[3].slice(0, 3)}:${match[3].slice(3)}` : match[3]}`,
    );
    return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
  }
  return `${date} ${time}`;
}

function integerIn(raw: string, min: number, max: number): string | null {
  const value = raw.trim();
  if (!/^\d{1,6}$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? String(number) : null;
}

/** Party size: a whole number of guests, 1 to 200. */
export const PARTY_RANGE = { min: 1, max: 200 } as const;
/** Duration: 5 minutes to a day. */
export const DURATION_RANGE = { min: 5, max: 1440 } as const;

export function normaliseValue(kind: FieldKind, raw: string, context: NormaliseContext): Normalised {
  const value = raw.trim();
  const fail = { ok: false } as const;
  const ok = (v: string | null): Normalised => (v === null ? fail : { ok: true, value: v });
  switch (kind) {
    case 'text':
      return ok(value === '' ? null : value);
    case 'list': {
      const items = value
        .split(/[,;|]/)
        .map((item) => item.trim())
        .filter(Boolean);
      return ok(items.length > 0 ? items.join(',') : null);
    }
    case 'email':
      return ok(EMAIL.test(value) ? emailKey(value) : null);
    case 'phone': {
      const result = normalisePhone(value, context.country);
      return ok(result.ok ? result.e164 : null);
    }
    case 'date': {
      const date = normaliseDate(value) ?? normaliseDateTime(value)?.slice(0, 10) ?? null;
      return ok(date);
    }
    case 'time': {
      const time = normaliseTime(value);
      if (time) return ok(time);
      const datetime = normaliseDateTime(value);
      return ok(datetime && !datetime.endsWith('Z') ? datetime.slice(11, 16) : null);
    }
    case 'datetime':
      return ok(normaliseDateTime(value));
    case 'party':
      return ok(integerIn(value, PARTY_RANGE.min, PARTY_RANGE.max));
    case 'minutes':
      return ok(integerIn(value, DURATION_RANGE.min, DURATION_RANGE.max));
    case 'boolean': {
      const word = value.toLowerCase();
      if (TRUE_WORDS.has(word)) return ok('true');
      if (FALSE_WORDS.has(word)) return ok('false');
      return fail;
    }
    case 'status':
      return mapped(value, context, RESERVATION_STATUSES);
    case 'language':
      return mapped(value, context, GUEST_LANGUAGES);
  }
}

/** A canonical value as is; otherwise the column's value mapping; otherwise unmapped. */
function mapped(value: string, context: NormaliseContext, allowed: readonly string[]): Normalised {
  const key = value.toLowerCase();
  // The column's own mapping first: a value held for the person (HELD_VALUE, DR-178 i) waits, also a canonical one.
  const target = context.values?.get(key);
  if (target !== undefined) return allowed.includes(target) ? { ok: true, value: target } : { unmapped: true };
  if (allowed.includes(key)) return { ok: true, value: key };
  return { unmapped: true };
}

export function normaliseField(field: TargetField, raw: string, context: NormaliseContext): Normalised {
  return normaliseValue(targetSpec(field).kind, raw, context);
}
