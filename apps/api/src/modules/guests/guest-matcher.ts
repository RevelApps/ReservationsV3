import { Inject, Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';
import { GuestSettings } from './guest-settings';

/**
 * Guest matching (block B08; GUEST-001; register DR-26). The only matching
 * logic: reservations (block B13), public booking and import (block B24)
 * call it with keys already normalised by identity-keys.ts. It decides
 * whether a booking may be LINKED to an existing profile; it never merges
 * profiles — that is always a person's decision (guest.merge).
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

interface Candidate {
  id: string;
  email_key: string | null;
  phone: string | null;
}

@Injectable()
export class GuestMatcher {
  constructor(@Inject(GuestSettings) private readonly settings: GuestSettings) {}

  /** N: a phone on more than this many live guests is shared. */
  get threshold(): number {
    return this.settings.sharedPhoneThreshold;
  }

  /** The transaction must carry the organisation's tenant context. */
  async match(trx: Transaction<DB>, organisationId: string, keys: MatchKeys): Promise<MatchOutcome> {
    const email = keys.email ?? null;
    const phone = keys.phone ?? null;
    const byEmail: Candidate | undefined = email
      ? await this.live(trx, organisationId).where('email_key', '=', email).executeTakeFirst()
      : undefined;
    const byPhone: Candidate[] = phone
      ? await this.live(trx, organisationId)
          .where('phone', '=', phone)
          .orderBy('id')
          .limit(this.settings.sharedPhoneThreshold + 1)
          .execute()
      : [];
    const phoneShared = byPhone.length > this.settings.sharedPhoneThreshold;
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

  /** Whether a phone is held by more than N live guests (shown as `phoneShared`). */
  async isShared(trx: Transaction<DB>, organisationId: string, phone: string | null): Promise<boolean> {
    if (!phone) return false;
    const rows = await this.live(trx, organisationId)
      .where('phone', '=', phone)
      .limit(this.settings.sharedPhoneThreshold + 1)
      .execute();
    return rows.length > this.settings.sharedPhoneThreshold;
  }

  private live(trx: Transaction<DB>, organisationId: string) {
    return trx
      .selectFrom('guest')
      .select(['id', 'email_key', 'phone'])
      .where('organisation_id', '=', organisationId)
      .where('merged_into_id', 'is', null)
      .where('anonymised_at', 'is', null);
  }
}
