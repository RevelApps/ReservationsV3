import type { RowIssue, RowIssueCode, TargetField } from '@guestit/contracts';
import { blockingIssues, pickLocale } from '@guestit/contracts';
import { DIETARY_LABEL, GUEST_TAG_LIMIT, type ParsedRow, type RowValues } from './rows.ts';

/**
 * DR-189: values of the file that will not reach the guest. Pure.
 *
 * - `not_filled`: a profile is only filled where it is empty (block B25), so
 *   a value an existing profile already has differently, or one a later row
 *   of the same new guest gives after an earlier row did, is left out. Only a
 *   value that differs from what the profile holds (normalised as the commit
 *   does) is marked: an equal value is no loss. A group merged by a decision
 *   is never filled from the file (the merge only joins the two profiles), so
 *   there every value the survivor does not already hold is marked, tags and
 *   the dietary line included.
 *
 * The commit is simulated per guest group in file order: a group matched or
 * linked to a live profile starts from that profile's values, a new group
 * from the first row that reaches it. A group still waiting for a decision is
 * marked when the decision is made (the resolution runs this again); a group
 * the user skips gets no notices (the user chose to leave it out).
 */

/** The notices this module adds; a new run or a decision recomputes them. */
export const FILL_NOTICES: readonly RowIssueCode[] = ['not_filled'];

/** A profile as far as the fill rule goes: every value normalised as the row's. */
export interface FillProfile {
  name: string | null;
  email: string | null;
  phone: string | null;
  language: string | null;
  notes: string | null;
  salutation: string | null;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  country: string | null;
  /** `MM-DD`. */
  birthday: string | null;
  /** Name and address of the invoice details, joined. */
  invoice: string | null;
  /** Set when the profile existed before the import: its last activity is its own. */
  existed: boolean;
  /** The last activity as an instant (ms); null: none. */
  lastActivity: number | null;
  blocked: boolean;
  tags: string[];
}

/** What the dry run keeps of a row to mark it again after a decision (no values, only their sources). */
export interface FillSources {
  given: TargetField[];
  fromAlternative: { email: boolean; phone: boolean };
}

export interface FillRow {
  values: RowValues;
  issues: RowIssue[];
  hasGuest: boolean;
  sources?: FillSources;
}

export type GroupStart =
  { kind: 'existing'; profile: FillProfile; fills?: boolean } | { kind: 'new' } | { kind: 'pending' };

export interface FillOptions {
  /** Whether the dietary line is imported (block B25). */
  dietary: boolean;
  /** The instant (ms) of a normalised last activity, as the commit reads it. */
  instantOf: (value: string) => number;
}

type Key =
  | 'name'
  | 'email'
  | 'phone'
  | 'language'
  | 'notes'
  | 'salutation'
  | 'firstName'
  | 'lastName'
  | 'companyName'
  | 'country'
  | 'birthday'
  | 'invoice';

const KEYS: Key[] = [
  'name',
  'email',
  'phone',
  'language',
  'notes',
  'salutation',
  'firstName',
  'lastName',
  'companyName',
  'country',
  'birthday',
  'invoice',
];

/**
 * DR-192: values only a new profile gets, from the first row of its group:
 * customer since, the source's booking count and no-show flag, and the
 * allergies (only with the dietary permission). A profile that existed gets
 * none of them, and a later row of a new guest none that differ: not_filled.
 */
const FIRST_ONLY: readonly (readonly [TargetField, (v: RowValues) => string | null, boolean])[] = [
  ['guest.customerSince', (v) => v.customerSince ?? null, false],
  ['guest.importedBookings', (v) => (v.importedBookings == null ? null : String(v.importedBookings)), false],
  ['guest.importedNoShow', (v) => (v.importedNoShow == null ? null : String(v.importedNoShow)), false],
  [
    'guest.allergens',
    (v) => (v.allergens?.length || v.allergyText ? JSON.stringify([v.allergens ?? [], v.allergyText ?? null]) : null),
    true,
  ],
];

/** The comparison form: case, surrounding and repeated spaces ignored. */
const norm = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
/** Whether the profile already holds the value (notes: anywhere in them). */
const holds = (key: Key, has: string, value: string) =>
  key === 'notes' ? norm(has).includes(norm(value)) : norm(has) === norm(value);

export function fillSourcesOf(row: ParsedRow): FillSources {
  return {
    given: [...(row.given ?? [])],
    fromAlternative: {
      email: row.alternative.email !== null && row.values.email === row.alternative.email,
      phone: row.alternative.phone !== null && row.values.phone === row.alternative.phone,
    },
  };
}

/** The profile values of a guest row of the database. */
export function fillProfileOf(g: {
  name: string | null;
  email: string | null;
  phone: string | null;
  language: string | null;
  notes: string | null;
  salutation: string | null;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  country: string | null;
  birth_month: number | null;
  birth_day: number | null;
  invoice_details: unknown;
  last_activity_at: Date | string | null;
  blocked: boolean;
  tags: string[];
}): FillProfile {
  const invoice = g.invoice_details as { name?: string; address?: string } | null;
  return {
    name: g.name,
    email: g.email,
    phone: g.phone,
    language: g.language,
    notes: g.notes,
    salutation: g.salutation,
    firstName: g.first_name,
    lastName: g.last_name,
    companyName: g.company_name,
    country: g.country,
    birthday:
      g.birth_month !== null && g.birth_day !== null
        ? `${String(g.birth_month).padStart(2, '0')}-${String(g.birth_day).padStart(2, '0')}`
        : null,
    invoice: invoice ? `${invoice.name ?? ''}\n${invoice.address ?? ''}` : null,
    existed: true,
    lastActivity: g.last_activity_at === null ? null : new Date(g.last_activity_at).getTime(),
    blocked: g.blocked,
    tags: g.tags,
  };
}

/**
 * The survivor of an import merge as the guest merge makes it: the target's
 * values win, empty ones come from the source; notes joined, tags combined,
 * blocked if either was, the latest activity.
 */
export function mergedFillProfile(target: FillProfile, source: FillProfile): FillProfile {
  const merged: FillProfile = { ...target };
  for (const key of KEYS) merged[key] = target[key] ?? source[key];
  merged.notes = [target.notes, source.notes].filter(Boolean).join('\n') || null;
  merged.tags = [...new Set([...target.tags, ...source.tags])];
  merged.blocked = target.blocked || source.blocked;
  const activities = [target.lastActivity, source.lastActivity].filter((a): a is number => a !== null);
  merged.lastActivity = activities.length > 0 ? Math.max(...activities) : null;
  return merged;
}

/** A parsed row carries its sources itself; a stored one has them in its facts (none before DR-189). */
const sourcesOf = (row: FillRow): FillSources | undefined =>
  row.sources ?? ('alternative' in row ? fillSourcesOf(row as unknown as ParsedRow) : undefined);

/** The fields of a row value, for the notice: the column(s) the value came from. */
function fieldsOf(row: FillRow, key: Key): TargetField[] {
  const sources = sourcesOf(row);
  // Rows of a dry run made before the sources were kept: every field the key can come from.
  const pick = (...fields: TargetField[]) => (sources ? fields.filter((f) => sources.given.includes(f)) : fields);
  switch (key) {
    case 'name':
      return pick('guest.name');
    case 'email':
      return sources?.fromAlternative.email ? ['guest.emailAlt'] : pick('guest.email');
    case 'phone':
      return sources?.fromAlternative.phone ? ['guest.phoneAlt'] : pick('guest.phone');
    case 'language':
      return pick('guest.language');
    case 'notes':
      return pick('guest.notes', 'guest.noteField');
    case 'salutation':
      return pick('guest.salutation');
    case 'firstName':
      return pick('guest.firstName');
    case 'lastName':
      return pick('guest.lastName');
    case 'companyName':
      return pick('guest.companyName');
    case 'country':
      return pick('guest.country');
    case 'birthday':
      return pick('guest.birthday');
    case 'invoice':
      return pick('guest.addressLine', 'guest.postalCode', 'guest.town').slice(0, 1);
  }
}

/** A row's value as the commit stores it (null: the row has none for this field). */
function valueOf(row: FillRow, key: Key): string | null {
  const v = row.values;
  switch (key) {
    case 'invoice':
      return v.invoiceDetails ? `${v.invoiceDetails.name}\n${v.invoiceDetails.address}` : null;
    case 'name': {
      const sources = sourcesOf(row);
      return !sources || sources.given.includes('guest.name') ? v.name : null;
    }
    case 'language':
      return v.language ? pickLocale([v.language]) : null;
    default: {
      const value = (v[key] as string | null | undefined) ?? null;
      return value === '' ? null : value;
    }
  }
}

/**
 * Adds the notice `not_filled` to the rows (in
 * place), per group in the order given (the file's).
 */
export function markNotFilled(
  rows: readonly FillRow[],
  groups: readonly (string | null)[],
  startOf: (group: string) => GroupStart,
  options: FillOptions,
): void {
  const state = new Map<string, { profile: FillProfile; fills: boolean } | 'pending'>();
  // DR-192: per new group, the first row's first-only values; a group of a profile that existed has none.
  const firsts = new Map<string, Map<TargetField, string | null>>();
  const firstOnly = (row: FillRow) =>
    FIRST_ONLY.filter(([, , dietary]) => !dietary || options.dietary).map(
      ([field, get]) =>
        [
          field === 'guest.allergens' && !row.values.allergens?.length ? 'guest.allergyText' : field,
          field,
          get(row.values),
        ] as const,
    );
  const dietaryOf = (row: FillRow) =>
    options.dietary && row.values.dietary ? `${DIETARY_LABEL} ${row.values.dietary}` : null;
  const activityOf = (row: FillRow) =>
    row.values.lastActivityAt ? options.instantOf(row.values.lastActivityAt) : null;
  rows.forEach((row, i) => {
    const group = groups[i];
    if (!group || !row.hasGuest || blockingIssues(row.issues).length > 0) return;
    let current = state.get(group);
    if (current === undefined) {
      const start = startOf(group);
      if (start.kind === 'pending') {
        state.set(group, 'pending');
        return;
      }
      if (start.kind === 'new') {
        // The first row creates the profile: everything it has reaches it (notes with the dietary line).
        const created = {
          existed: false,
          lastActivity: activityOf(row),
          blocked: row.values.blocked === true,
          tags: [...row.values.tags],
        } as FillProfile;
        for (const key of KEYS) created[key] = valueOf(row, key);
        firsts.set(group, new Map(firstOnly(row).map(([, field, value]) => [field, value])));
        created.notes = [created.notes, dietaryOf(row)].filter(Boolean).join('\n') || null;
        state.set(group, { profile: created, fills: true });
        return;
      }
      current = { profile: { ...start.profile, tags: [...start.profile.tags] }, fills: start.fills ?? true };
      state.set(group, current);
    }
    if (current === 'pending') return;
    const { profile, fills } = current;
    const left = new Set<TargetField>();
    const notices: RowIssue[] = [];
    for (const key of KEYS) {
      const value = valueOf(row, key);
      if (value === null) continue;
      const has = profile[key];
      if (has !== null && has !== '' && holds(key, has, value)) continue;
      if (fills && (has === null || has === '')) profile[key] = value;
      else fieldsOf(row, key).forEach((f) => left.add(f));
    }
    // Tags are combined on a fill, up to the limit (review 2026-12-19: the commit keeps the profile's tags,
    // then the file's first ones; the rest do not reach the guest); a merge takes none from the file.
    const newTags = row.values.tags.filter((tag) => !profile.tags.includes(tag));
    if (fills) {
      const room = Math.max(0, GUEST_TAG_LIMIT - profile.tags.length);
      profile.tags.push(...newTags.slice(0, room));
      if (newTags.length > room) left.add('guest.tags');
    } else if (newTags.length > 0) left.add('guest.tags');
    // A fill never blocks a guest: a row's block reaches only the profile its own row creates.
    if (row.values.blocked === true && !profile.blocked) left.add('guest.blocked');
    // The dietary line is added to the notes on a fill (after the notes are filled); a merge adds none.
    const line = dietaryOf(row);
    if (line && !(profile.notes ?? '').includes(line)) {
      if (fills) profile.notes = profile.notes ? `${profile.notes}\n${line}` : line;
      else left.add('guest.dietary');
    }
    // The last activity is a new profile's first row's (or the import moment); a profile keeps its own.
    const activity = activityOf(row);
    if (activity !== null && activity !== profile.lastActivity) left.add('guest.lastActivityAt');
    const first = firsts.get(group);
    for (const [named, field, value] of firstOnly(row)) {
      if (value !== null && (!first || first.get(field) !== value)) left.add(named);
    }
    for (const field of left) notices.push({ field, code: 'not_filled' });
    row.issues.push(...notices);
  });
}
