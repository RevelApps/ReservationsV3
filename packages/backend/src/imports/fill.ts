import type { TargetField } from '@guestit/contracts';
import { blockingIssues } from '@guestit/contracts';
import { DIETARY_LABEL, type ParsedRow } from './rows.ts';

/**
 * DR-189: values of the file that will not reach the guest because a profile
 * is only filled where it is empty (block B25): a value an existing profile
 * already has differently, or one a later row of the same new guest gives
 * after an earlier row did. Each gets the notice `not_filled`, so the dry run
 * says so before the commit: no value is dropped silently. Pure.
 *
 * The commit is simulated per guest group in file order: a group matched to a
 * live profile starts from that profile's values, a new group from the first
 * row that reaches it. A group still waiting for a decision (a conflict or an
 * ambiguous match) is left alone: which profile it fills is not known yet.
 * Tags (merged), the dietary line (appended) and reservation fields are never
 * dropped this way. A marketing consent is not a profile field (consent is
 * kept as events), so it is not this rule and not this notice.
 */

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
  /** Name and address of the invoice details, joined; any other invoice field counts as present too. */
  invoice: string | null;
  /** Set when the profile existed before the import: its last activity is its own. */
  existed: boolean;
  /** A new profile's last activity: the first row's (later rows never change it). */
  lastActivity?: string | null;
  /** Blocked: set only when the import creates the profile, never by a fill. */
  blocked?: boolean;
}

export type GroupStart = { kind: 'existing'; profile: FillProfile } | { kind: 'new' } | { kind: 'pending' };

type Key = Exclude<keyof FillProfile, 'existed' | 'lastActivity' | 'blocked'>;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The fields of a row value, for the notice: the column(s) the value came from. */
function fieldsOf(row: ParsedRow, key: Key): TargetField[] {
  const given = new Set(row.given ?? []);
  const pick = (...fields: TargetField[]) => fields.filter((f) => given.has(f));
  switch (key) {
    case 'name':
      return pick('guest.name');
    case 'email':
      return row.alternative.email && row.values.email === row.alternative.email
        ? ['guest.emailAlt']
        : pick('guest.email');
    case 'phone':
      return row.alternative.phone && row.values.phone === row.alternative.phone
        ? ['guest.phoneAlt']
        : pick('guest.phone');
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

function valueOf(row: ParsedRow, key: Key): string | null {
  const v = row.values;
  switch (key) {
    case 'invoice':
      return v.invoiceDetails ? `${v.invoiceDetails.name}\n${v.invoiceDetails.address}` : null;
    case 'name':
      return (row.given ?? []).includes('guest.name') ? v.name : null;
    default:
      return (v[key] as string | null | undefined) ?? null;
  }
}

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
 * Adds the notice `not_filled` to the rows whose values the fill rule leaves
 * out (in place). `dietary`: whether the dietary line is imported (block B25);
 * it is added to the notes, so later note lines no longer fill empty notes.
 */
export function markNotFilled(
  rows: readonly ParsedRow[],
  groups: readonly (string | null)[],
  startOf: (group: string) => GroupStart,
  dietary: boolean,
): void {
  const state = new Map<string, FillProfile | 'pending'>();
  const dietaryOf = (row: ParsedRow) =>
    dietary && row.values.dietary ? `${DIETARY_LABEL} ${row.values.dietary}` : null;
  rows.forEach((row, i) => {
    const group = groups[i];
    if (!group || !row.hasGuest || blockingIssues(row.issues).length > 0) return;
    let profile = state.get(group);
    if (profile === undefined) {
      const start = startOf(group);
      if (start.kind === 'pending') {
        state.set(group, 'pending');
        return;
      }
      if (start.kind === 'new') {
        // The first row creates the profile: everything it has reaches it (notes with the dietary line).
        const created = {
          existed: false,
          lastActivity: row.values.lastActivityAt,
          blocked: row.values.blocked === true,
        } as FillProfile;
        for (const key of KEYS) created[key] = valueOf(row, key);
        created.notes = [created.notes, dietaryOf(row)].filter(Boolean).join('\n') || null;
        state.set(group, created);
        return;
      }
      profile = { ...start.profile };
      state.set(group, profile);
    }
    if (profile === 'pending') return;
    const left = new Set<TargetField>();
    for (const key of KEYS) {
      const value = valueOf(row, key);
      if (value === null || value === '') continue;
      const has = profile[key];
      if (has === null || has === '') profile[key] = value;
      else if (!same(has, value)) fieldsOf(row, key).forEach((f) => left.add(f));
    }
    // A fill never blocks a guest: a row's block reaches only the profile its own row creates.
    if (row.values.blocked === true && !profile.blocked) left.add('guest.blocked');
    // The dietary line is always added to the notes (never left out), after the notes are filled.
    const line = dietaryOf(row);
    if (line && !(profile.notes ?? '').includes(line))
      profile.notes = profile.notes ? `${profile.notes}\n${line}` : line;
    // The last activity is only that of a new profile's first row: a profile keeps its own.
    if (row.values.lastActivityAt && (profile.existed || row.values.lastActivityAt !== profile.lastActivity)) {
      left.add('guest.lastActivityAt');
    }
    for (const field of left) row.issues.push({ field, code: 'not_filled' });
  });
}
