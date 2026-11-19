import type { Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';

/**
 * Guest matching (block B08; GUEST-001; register DR-26). The only matching
 * logic: reservations (block B13), public booking (block B15) and the import
 * (block B24) use it with keys already normalised by identity-keys.ts. It
 * decides whether a booking or an import row may be LINKED to an existing
 * profile; it never merges profiles — that is always a person's decision
 * (guest.merge). Moved here from the api in block B24 so the import dry run
 * in the worker uses the same rules (the api's GuestMatcher delegates).
 *
 * Rules:
 * - never on the name;
 * - the email is unique among live profiles, so it names at most one guest;
 * - a phone held by more than N live guests (default 3) is shared and no
 *   strong signal: it links nothing by itself;
 * - conflicting evidence never links: email → A while phone → B, or a phone
 *   whose single guest has a different email, is a conflict for a person;
 * - several (not shared) guests on one phone are ambiguous: a person chooses.
 */
export interface MatchKeys {
  /** Normalised (emailKey). */
  email?: string | null;
  /** E.164 (normalisePhone). */
  phone?: string | null;
}

export type MatchSignal = 'email' | 'phone';

export type MatchOutcome =
  | { kind: 'none'; phoneShared: boolean }
  | { kind: 'match'; guestId: string; signals: MatchSignal[]; phoneShared: boolean }
  | { kind: 'conflict'; candidateIds: string[]; reason: 'email_phone_disagree' | 'email_differs' }
  | { kind: 'ambiguous'; candidateIds: string[] };

export interface MatchCandidate {
  id: string;
  email_key: string | null;
  phone: string | null;
}

/**
 * The decision, on the live profiles found by email (at most one) and by
 * phone (ordered by id, at most threshold + 1).
 */
export function decideMatch(
  keys: MatchKeys,
  byEmail: MatchCandidate | undefined,
  byPhone: readonly MatchCandidate[],
  threshold: number,
): MatchOutcome {
  const email = keys.email ?? null;
  const phoneShared = byPhone.length > threshold;
  const strongPhone = phoneShared ? [] : byPhone;

  if (byEmail) {
    const others = strongPhone.filter((c) => c.id !== byEmail.id);
    if (strongPhone.length > 0 && others.length === strongPhone.length) {
      return {
        kind: 'conflict',
        candidateIds: [byEmail.id, ...others.map((c) => c.id)],
        reason: 'email_phone_disagree',
      };
    }
    const signals: MatchSignal[] = strongPhone.some((c) => c.id === byEmail.id) ? ['email', 'phone'] : ['email'];
    return { kind: 'match', guestId: byEmail.id, signals, phoneShared };
  }
  if (strongPhone.length === 0) return { kind: 'none', phoneShared };
  if (strongPhone.length > 1) return { kind: 'ambiguous', candidateIds: strongPhone.map((c) => c.id) };
  const only = strongPhone[0]!;
  if (email && only.email_key && only.email_key !== email) {
    return { kind: 'conflict', candidateIds: [only.id], reason: 'email_differs' };
  }
  return { kind: 'match', guestId: only.id, signals: ['phone'], phoneShared: false };
}

/** Live profiles of the organisation (not merged away, not anonymised, not archived by an import rollback). */
export function liveGuests(trx: Transaction<DB>, organisationId: string) {
  return (
    trx
      .selectFrom('guest')
      .select(['id', 'email_key', 'phone'])
      .where('organisation_id', '=', organisationId)
      .where('merged_into_id', 'is', null)
      .where('anonymised_at', 'is', null)
      // Block B25 (DR-103 d): nothing new links to an archived profile.
      .where('archived_at', 'is', null)
  );
}

/** One contact. The transaction must carry the organisation's tenant context. */
export async function matchGuest(
  trx: Transaction<DB>,
  organisationId: string,
  keys: MatchKeys,
  threshold: number,
): Promise<MatchOutcome> {
  const email = keys.email ?? null;
  const phone = keys.phone ?? null;
  const byEmail = email
    ? await liveGuests(trx, organisationId).where('email_key', '=', email).executeTakeFirst()
    : undefined;
  const byPhone = phone
    ? await liveGuests(trx, organisationId)
        .where('phone', '=', phone)
        .orderBy('id')
        .limit(threshold + 1)
        .execute()
    : [];
  return decideMatch(keys, byEmail, byPhone, threshold);
}

const CHUNK = 1000;

/**
 * Many contacts at once (the import dry run): the same decision per contact,
 * with the profiles read in chunks instead of two queries per contact.
 */
export async function matchGuests(
  trx: Transaction<DB>,
  organisationId: string,
  keys: readonly MatchKeys[],
  threshold: number,
): Promise<MatchOutcome[]> {
  const emails = [...new Set(keys.map((k) => k.email).filter((e): e is string => !!e))];
  const phones = [...new Set(keys.map((k) => k.phone).filter((p): p is string => !!p))];
  const byEmail = new Map<string, MatchCandidate>();
  const byPhone = new Map<string, MatchCandidate[]>();
  for (let i = 0; i < emails.length; i += CHUNK) {
    const rows = await liveGuests(trx, organisationId)
      .where('email_key', 'in', emails.slice(i, i + CHUNK))
      .execute();
    for (const row of rows) if (row.email_key) byEmail.set(row.email_key, row);
  }
  for (let i = 0; i < phones.length; i += CHUNK) {
    const rows = await liveGuests(trx, organisationId)
      .where('phone', 'in', phones.slice(i, i + CHUNK))
      .orderBy('id')
      .execute();
    for (const row of rows) {
      const list = byPhone.get(row.phone!) ?? [];
      if (list.length <= threshold) list.push(row);
      byPhone.set(row.phone!, list);
    }
  }
  return keys.map((k) =>
    decideMatch(k, k.email ? byEmail.get(k.email) : undefined, k.phone ? (byPhone.get(k.phone) ?? []) : [], threshold),
  );
}

/**
 * GUEST_SHARED_PHONE_THRESHOLD (api and worker): a phone on more than this
 * many live guests counts as shared (default 3, 1–100; DR-26).
 */
export function sharedPhoneThresholdFromEnv(env: Record<string, string | undefined>): number {
  const raw = env.GUEST_SHARED_PHONE_THRESHOLD;
  const value = raw === undefined || raw === '' ? 3 : Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new Error('GUEST_SHARED_PHONE_THRESHOLD must be a whole number between 1 and 100');
  }
  return value;
}
