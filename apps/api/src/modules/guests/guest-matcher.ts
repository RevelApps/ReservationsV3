import { Inject, Injectable } from '@nestjs/common';
import { liveGuests, matchGuest, type MatchKeys, type MatchOutcome } from '@guestit/backend';
import type { Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';
import { GuestSettings } from './guest-settings';

/**
 * Guest matching (block B08; GUEST-001; register DR-26). The rules live in
 * `@guestit/backend` (packages/backend/src/guests/matching.ts) since block
 * B24, so the import dry run in the worker uses the same ones; this service
 * gives them the configured shared-phone threshold. It never merges
 * profiles — that is always a person's decision (guest.merge).
 */
export type { MatchKeys, MatchOutcome, MatchSignal } from '@guestit/backend';

@Injectable()
export class GuestMatcher {
  constructor(@Inject(GuestSettings) private readonly settings: GuestSettings) {}

  /** N: a phone on more than this many live guests is shared. */
  get threshold(): number {
    return this.settings.sharedPhoneThreshold;
  }

  /** The transaction must carry the organisation's tenant context. */
  match(trx: Transaction<DB>, organisationId: string, keys: MatchKeys): Promise<MatchOutcome> {
    return matchGuest(trx, organisationId, keys, this.settings.sharedPhoneThreshold);
  }

  /** Whether a phone is held by more than N live guests (shown as `phoneShared`). */
  async isShared(trx: Transaction<DB>, organisationId: string, phone: string | null): Promise<boolean> {
    if (!phone) return false;
    const rows = await liveGuests(trx, organisationId)
      .where('phone', '=', phone)
      .limit(this.settings.sharedPhoneThreshold + 1)
      .execute();
    return rows.length > this.settings.sharedPhoneThreshold;
  }
}
