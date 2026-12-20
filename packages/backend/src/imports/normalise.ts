import {
  type Allergen,
  GUEST_LANGUAGES,
  GUEST_RATINGS,
  GUEST_SALUTATION_TARGETS,
  isBirthday,
  RESERVATION_STATUSES,
  type FieldKind,
  type TargetField,
  targetSpec,
  type ValueMappedField,
  type ValueMapping,
} from '@guestit/contracts';
import { emailKey, normalisePhone } from '../guests/identity-keys.ts';
import { boundaryInstant } from '../time/time.ts';
import { DATE_PATTERNS } from './schema.ts';

/**
 * Normalisation of one source value for one target field (block B23;
 * AIMIG-004; `docs/ai/IMPORT-PIPELINE.md`). Pure and deterministic: the same
 * functions check the mapping's sample here and convert the rows in block
 * B24. A status, language, salutation or guest rating without a value mapping
 * is `unmapped`, never a guess.
 */
export type Normalised = { ok: true; value: string } | { ok: false } | { unmapped: true };

export interface NormaliseContext {
  /** The organisation's country (ISO 3166-1 alpha-2): numbers without a country code are read there (DR-52). */
  country: string;
  /** Value mappings of this column: source value (trimmed, lower case) → target value. */
  values?: ReadonlyMap<string, string>;
}

const TRUE_WORDS = new Set(['true', 'yes', 'ja', 'y', 'j', '1', 'waar', 'x', 'oui']);
const FALSE_WORDS = new Set(['false', 'no', 'nee', 'n', '0', 'onwaar', 'non']);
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
    // Codex review of 851bf2b8, point 3: the hour may be written with a dot (19.30), the seconds may carry a
    // fraction (12.123): only the first separator is read as the hour's.
    const seconds = /^\d{1,2}[:.]\d{2}(:\d{2}(?:\.\d{1,3})?)?/.exec(match[2]!)?.[1] ?? '';
    const offset = match[3].length === 5 ? `${match[3].slice(0, 3)}:${match[3].slice(3)}` : match[3];
    const instant = new Date(`${date}T${time}${seconds}${offset}`);
    return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
  }
  return `${date} ${time}`;
}

/**
 * DR-189: the instant of a normalised date and time from the file (the last
 * activity): an ISO instant as it is, a local `YYYY-MM-DD HH:mm`
 * read in the location's zone; none, unreadable or in the future → `now`.
 */
export function importedInstant(value: string | null | undefined, zone: string, now: Date): Date {
  if (!value) return now;
  const at = /(Z|[+-]\d{2}:\d{2})$/.test(value)
    ? new Date(value)
    : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)
      ? boundaryInstant(value.slice(0, 10), value.slice(11, 16), zone)
      : new Date(Number.NaN);
  return Number.isNaN(at.getTime()) || at > now ? now : at;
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
    case 'salutation':
      return mapped(value, context, GUEST_SALUTATION_TARGETS, KNOWN_VALUES['guest.salutation']);
    case 'rating':
      return mapped(value, context, GUEST_RATINGS, KNOWN_VALUES['guest.status']);
    case 'country':
      return ok(countryCode(value));
    case 'birthday':
      return ok(birthdayOf(value));
    // DR-194: a count as the source gives it (Zenchef "Bookings number"), never interpreted.
    case 'count':
      return ok(integerIn(value, 0, COUNT_MAX));
    // DR-194: a yes/no, or a number of no-shows (more than 0 is yes).
    case 'flag': {
      const word = value.toLowerCase();
      if (TRUE_WORDS.has(word) && word !== '1') return ok('true');
      if (FALSE_WORDS.has(word) && word !== '0') return ok('false');
      const count = integerIn(value, 0, COUNT_MAX);
      return ok(count === null ? null : String(Number(count) > 0));
    }
    case 'allergens': {
      const read = allergensOf(value);
      return ok(read.allergens.length + read.other.length > 0 ? JSON.stringify(read) : null);
    }
  }
}

/** DR-194: the largest count an import reads (a booking count above it is unreadable). */
export const COUNT_MAX = 100_000;

/**
 * DR-194: the words sources use for the 14 EU allergens (EU 1169/2011 Annex II),
 * compared as `valueKey` (lower case, letters and digits only), in English, Dutch,
 * French and German. Lactose is milk: the Annex names it under milk. A word that is
 * not here (vegetarian, shellfish, which is two allergens) is kept as text, never guessed.
 */
export const ALLERGEN_WORDS: Readonly<Record<string, Allergen>> = {
  gluten: 'gluten',
  glutenfree: 'gluten',
  glutenvrij: 'gluten',
  wheat: 'gluten',
  tarwe: 'gluten',
  ble: 'gluten',
  weizen: 'gluten',
  coeliac: 'gluten',
  celiac: 'gluten',
  coeliakie: 'gluten',
  crustaceans: 'crustaceans',
  crustacean: 'crustaceans',
  schaaldieren: 'crustaceans',
  schaaldier: 'crustaceans',
  crustaces: 'crustaceans',
  krebstiere: 'crustaceans',
  egg: 'eggs',
  eggs: 'eggs',
  ei: 'eggs',
  eieren: 'eggs',
  oeuf: 'eggs',
  oeufs: 'eggs',
  eier: 'eggs',
  fish: 'fish',
  vis: 'fish',
  poisson: 'fish',
  fisch: 'fish',
  peanut: 'peanuts',
  peanuts: 'peanuts',
  pinda: 'peanuts',
  pindas: 'peanuts',
  pindanoten: 'peanuts',
  arachide: 'peanuts',
  arachides: 'peanuts',
  erdnuss: 'peanuts',
  erdnusse: 'peanuts',
  soy: 'soybeans',
  soya: 'soybeans',
  soja: 'soybeans',
  soybean: 'soybeans',
  soybeans: 'soybeans',
  sojabonen: 'soybeans',
  milk: 'milk',
  melk: 'milk',
  lait: 'milk',
  milch: 'milk',
  lactose: 'milk',
  lactosevrij: 'milk',
  laktose: 'milk',
  dairy: 'milk',
  zuivel: 'milk',
  nuts: 'nuts',
  nut: 'nuts',
  treenuts: 'nuts',
  noten: 'nuts',
  notenallergie: 'nuts',
  noix: 'nuts',
  fruitsacoque: 'nuts',
  nusse: 'nuts',
  schalenfruchte: 'nuts',
  celery: 'celery',
  selderij: 'celery',
  selderie: 'celery',
  celeri: 'celery',
  sellerie: 'celery',
  mustard: 'mustard',
  mosterd: 'mustard',
  moutarde: 'mustard',
  senf: 'mustard',
  sesame: 'sesame',
  sesam: 'sesame',
  sesamzaad: 'sesame',
  sulphites: 'sulphites',
  sulfites: 'sulphites',
  sulphite: 'sulphites',
  sulfite: 'sulphites',
  sulfiet: 'sulphites',
  sulfieten: 'sulphites',
  sulfiete: 'sulphites',
  sulfit: 'sulphites',
  lupin: 'lupin',
  lupine: 'lupin',
  lupinen: 'lupin',
  molluscs: 'molluscs',
  mollusks: 'molluscs',
  mollusc: 'molluscs',
  mollusk: 'molluscs',
  weekdieren: 'molluscs',
  mollusques: 'molluscs',
  weichtiere: 'molluscs',
};

/** DR-194: allergy tags as EU allergen keys (each once, in the Annex's order of first mention) and the rest as text. */
export function allergensOf(value: string): { allergens: Allergen[]; other: string[] } {
  const allergens: Allergen[] = [];
  const other: string[] = [];
  for (const item of value.split(/[,;|/]/).map((part) => part.trim().replace(/\s+/g, ' '))) {
    if (!item) continue;
    const key = ALLERGEN_WORDS[valueKey(item)];
    if (key) {
      if (!allergens.includes(key)) allergens.push(key);
    } else if (!other.includes(item)) other.push(item);
  }
  return { allergens, other };
}

// ── DR-189 (part 2): country and birthday ─────────────────────────────────────

/** Region codes of the Unicode data that are no country (the EU, the UN, unknown, private use). */
const NOT_COUNTRIES = new Set([
  ...['EU', 'EZ', 'UN', 'QO', 'ZZ', 'XA', 'XB'],
  // Exceptionally reserved codes, parts of a country with a code of its own (EA and IC are Spain…).
  ...['AC', 'CP', 'CQ', 'DG', 'EA', 'IC', 'TA'],
]);
/** Names the Unicode data does not give but files use. */
const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  holland: 'NL',
  thenetherlands: 'NL',
  usa: 'US',
  unitedstatesofamerica: 'US',
  uk: 'GB',
  england: 'GB',
  greatbritain: 'GB',
};
let countryNames: Map<string, string> | null = null;

/** Every country code with its names in Dutch, English, German and French (from the runtime's Unicode data). */
function countries(): Map<string, string> {
  if (countryNames) return countryNames;
  const names = new Map<string, string>(Object.entries(COUNTRY_ALIASES));
  const displays = ['nl', 'en', 'de', 'fr'].map(
    (locale) => new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' }),
  );
  for (let a = 65; a <= 90; a += 1) {
    for (let b = 65; b <= 90; b += 1) {
      const code = String.fromCharCode(a, b);
      // Old codes (DD, FX, UK…) are aliases of a current one and carry its names: left out.
      if (NOT_COUNTRIES.has(code) || Intl.getCanonicalLocales(`und-${code}`)[0] !== `und-${code}`) continue;
      for (const display of displays) {
        const name = display.of(code);
        if (!name || name === code) continue;
        names.set(code.toLowerCase(), code);
        names.set(valueKey(name), code);
      }
    }
  }
  countryNames = names;
  return names;
}

/** An ISO 3166-1 alpha-2 code from a code or a country name (NL, Netherlands, Nederland, België…); else null. */
export function countryCode(raw: string): string | null {
  const value = raw.trim();
  if (value === '') return null;
  return countries().get(/^[A-Za-z]{2}$/.test(value) ? value.toLowerCase() : valueKey(value)) ?? null;
}

/**
 * A birthday as `MM-DD` from a date (`YYYY-MM-DD`, `DD-MM-YYYY`, with `/` or
 * `.` too, a time after it ignored) or day and month only (`DD-MM`). The year
 * is dropped here and never stored; 29 February is a birthday.
 */
export function birthdayOf(raw: string): string | null {
  const value = raw.trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(value);
  const dayFirst = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2}|\d{4}))?(?:[ T].*)?$/.exec(value);
  const [month, day] = iso
    ? [Number(iso[2]), Number(iso[3])]
    : dayFirst
      ? [Number(dayFirst[2]), Number(dayFirst[1])]
      : [0, 0];
  if (!isBirthday(month, day)) return null;
  return `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The comparison key of a known value: accents, case, spaces and punctuation ignored ("Very good" → verygood). */
export const valueKey = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/**
 * DR-189: the salutations and guest ratings sources write (Zenchef among
 * them), applied without the AI: they also hold when masking keeps a column's
 * values from the model or the AI is off. A column's own value mapping wins;
 * a value in neither stays `unmapped`. The simulated AI proposes the same.
 */
export const KNOWN_VALUES: Record<
  Extract<ValueMappedField, 'guest.salutation' | 'guest.status'>,
  Readonly<Record<string, string>>
> = {
  'guest.salutation': {
    mr: 'mr',
    m: 'mr',
    mister: 'mr',
    meneer: 'mr',
    dhr: 'mr',
    deheer: 'mr',
    mrs: 'mrs',
    ms: 'mrs',
    miss: 'mrs',
    mme: 'mrs',
    madame: 'mrs',
    mevrouw: 'mrs',
    mevr: 'mrs',
    fam: 'family',
    familie: 'family',
    family: 'family',
    // DR-194 (product owner, 2026-12-20): Mx is neutral: no salutation, never mr or mrs.
    mx: 'none',
  },
  'guest.status': {
    excellent: 'excellent',
    uitstekend: 'excellent',
    // DR-194: Zenchef's exact export labels (product owner, 2026-12-20).
    excellentcustomer: 'excellent',
    goodcustomer: 'good',
    good: 'good',
    goed: 'good',
    verygood: 'very_good',
    zeergoed: 'very_good',
    verygoodcustomer: 'very_good',
    issue: 'issue',
    probleem: 'issue',
    normal: 'none',
    normaal: 'none',
  },
};

/** The column's value mapping (a held value waits); otherwise a canonical value as is; otherwise a known value; otherwise unmapped. */
function mapped(
  value: string,
  context: NormaliseContext,
  allowed: readonly string[],
  known?: Readonly<Record<string, string>>,
): Normalised {
  const key = value.toLowerCase();
  // The column's own mapping first: a value held for the person (HELD_VALUE, DR-178 i) waits, also a canonical one.
  const target = context.values?.get(key);
  if (target !== undefined) return allowed.includes(target) ? { ok: true, value: target } : { unmapped: true };
  if (allowed.includes(key)) return { ok: true, value: key };
  const builtIn = known?.[valueKey(value)];
  if (builtIn !== undefined && allowed.includes(builtIn)) return { ok: true, value: builtIn };
  return { unmapped: true };
}

export function normaliseField(field: TargetField, raw: string, context: NormaliseContext): Normalised {
  const consentAt = CONSENT_AT_FIELDS.has(field) ? normaliseConsentDateTime(raw) : null;
  if (consentAt !== null) return { ok: true, value: consentAt };
  return normaliseValue(targetSpec(field).kind, raw, context);
}

/** The dates of a consent: compared with an opt-out to the second (Codex delta review of ff79e6be, point 3). */
const CONSENT_AT_FIELDS: ReadonlySet<TargetField> = new Set<TargetField>([
  'guest.marketingConsentAt',
  'guest.smsConsentAt',
  'guest.reviewEmailConsentAt',
  'guest.reviewSmsConsentAt',
]);

/**
 * DR-194 (h): a consent's date as normaliseDateTime, but a local time keeps
 * its seconds and milliseconds (`YYYY-MM-DD HH:mm:ss.SSS`), so a yes given
 * seconds after an opt-out is not read as given before it.
 */
export function normaliseConsentDateTime(raw: string): string | null {
  const datetime = normaliseDateTime(raw);
  if (!datetime || datetime.endsWith('Z')) return datetime;
  const seconds = /[T\s]\d{1,2}[:.]\d{2}:(\d{2})(?:\.(\d+))?$/.exec(raw.trim());
  if (!seconds) return datetime;
  return `${datetime}:${seconds[1]}.${(seconds[2] ?? '').slice(0, 3).padEnd(3, '0')}`;
}
