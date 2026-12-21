import { Inject, Injectable } from '@nestjs/common';
import type { Locale } from '@guestit/contracts';
import { consentKeysOf } from '@guestit/backend';
import type { Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import type { DB } from '../../database/db.generated';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { GuestMatcher } from './guest-matcher';
import { emailKey, normalisePhone } from './identity-keys';

export type Salutation = 'mr' | 'mrs' | 'family' | 'company';

/** FEAT-023 (DR-160 b): the name in parts, beside the full name. */
export interface NameParts {
  salutation?: Salutation | null;
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}

/** The contact a booking carries (block B15). */
export interface BookingContact extends NameParts {
  name: string;
  email?: string | null;
  phone?: string | null;
  marketingConsent?: boolean;
}

/** The contact as stored on the reservation: the email trimmed, the phone in E.164. */
export interface NormalisedContact {
  name: string;
  email: string | null;
  phone: string | null;
  salutation: Salutation | null;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
}

const part = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

/**
 * FEAT-023: the parts as stored. With a last name the full name is
 * `first last`, so everything that reads, searches or sends the name keeps
 * working; without one the full name is kept as given and no parts are stored
 * but the salutation and company.
 */
export function nameParts(contact: BookingContact): Omit<NormalisedContact, 'email' | 'phone'> {
  const firstName = part(contact.firstName);
  const lastName = part(contact.lastName);
  const salutation = contact.salutation ?? null;
  const companyName = salutation === 'company' ? part(contact.companyName) : null;
  return {
    name: lastName ? [firstName, lastName].filter(Boolean).join(' ') : contact.name.trim(),
    salutation,
    firstName: lastName ? firstName : null,
    lastName,
    companyName,
  };
}

/**
 * - `matched`: linked to the one guest the matcher found;
 * - `created`: no guest matched; a profile was created (only with an email or phone);
 * - `unlinked`: conflicting or ambiguous evidence: a person chooses (DR-26);
 * - `none`: neither email nor phone; the contact stays on the reservation only.
 */
export type LinkOutcome = 'matched' | 'created' | 'unlinked' | 'none';

export interface LinkResult {
  guestId: string | null;
  outcome: LinkOutcome;
  contact: NormalisedContact;
}

/**
 * Links a booking's contact to a guest profile (block B15; GUEST-001, RES-001,
 * RES-002; register DR-67) through the one GuestMatcher, inside the booking's
 * transaction (the organisation's tenant context). It never merges profiles
 * and never matches on the name. Marketing consent given with the booking is
 * recorded as a consent event of the linked profile (GUEST-004); on an
 * unlinked booking it is not recorded (there is no profile to hold it) and the
 * outcome says so.
 */
@Injectable()
export class GuestLinker {
  constructor(
    @Inject(GuestMatcher) private readonly matcher: GuestMatcher,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  /** Normalises the contact (422 on a phone number that is not valid for its region). */
  async normalise(trx: Transaction<DB>, organisationId: string, contact: BookingContact): Promise<NormalisedContact> {
    let phone: string | null = null;
    if (contact.phone) {
      const organisation = await trx
        .selectFrom('organisation')
        .select('country')
        .where('id', '=', organisationId)
        .executeTakeFirstOrThrow();
      const result = normalisePhone(contact.phone, organisation.country);
      if (!result.ok) throw ApiError.validation([{ field: 'guest.phone', code: 'invalid_phone' }]);
      phone = result.e164;
    }
    return { ...nameParts(contact), email: contact.email ? contact.email.trim() : null, phone };
  }

  async link(
    trx: Transaction<DB>,
    organisationId: string,
    contact: BookingContact,
    options: { language: Locale; actor: AuditActor; now: Date; consentSource: 'staff' | 'booking' },
  ): Promise<LinkResult> {
    const normalised = await this.normalise(trx, organisationId, contact);
    if (!normalised.email && !normalised.phone) return { guestId: null, outcome: 'none', contact: normalised };
    const match = await this.matcher.match(trx, organisationId, {
      email: normalised.email ? emailKey(normalised.email) : null,
      phone: normalised.phone,
    });
    let guestId: string;
    let outcome: LinkOutcome;
    if (match.kind === 'match') {
      guestId = match.guestId;
      outcome = 'matched';
      await trx
        .updateTable('guest')
        // FEAT-019 item 3: the language of the latest booking is the guest's language from now on.
        .set({ last_activity_at: options.now, language: options.language })
        .where('organisation_id', '=', organisationId)
        .where('id', '=', guestId)
        .execute();
    } else if (match.kind === 'none') {
      const row = await trx
        .insertInto('guest')
        .values({
          organisation_id: organisationId,
          name: normalised.name,
          salutation: normalised.salutation,
          first_name: normalised.firstName,
          last_name: normalised.lastName,
          company_name: normalised.companyName,
          email: normalised.email,
          phone: normalised.phone,
          language: options.language,
          tags: [],
          notes: null,
          blocked: false,
          last_activity_at: options.now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      guestId = row.id;
      outcome = 'created';
      await this.audit.tenant(
        trx,
        {
          organisationId,
          ...options.actor,
          action: 'guest.created',
          entityType: 'guest',
          entityId: guestId,
          after: {
            fields: [
              'name',
              ...(normalised.email ? ['email'] : []),
              ...(normalised.phone ? ['phone'] : []),
              'language',
            ],
            origin: 'booking',
          },
        },
        options.now,
      );
    } else {
      return { guestId: null, outcome: 'unlinked', contact: normalised };
    }
    if (contact.marketingConsent !== undefined) {
      await trx
        .insertInto('consent_event')
        .values({
          organisation_id: organisationId,
          guest_id: guestId,
          kind: 'marketing',
          granted: contact.marketingConsent,
          source: options.consentSource,
          recorded_by: options.actor.actorType === 'staff' ? options.actor.actorId : null,
          occurred_at: options.now,
          // DR-194 (j), Codex review of 9ce42f96, point 2: the contact this booking carried, not the profile's (no
          // phone given: no number, so no SMS yes).
          ...consentKeysOf(normalised),
        })
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId,
          ...options.actor,
          action: contact.marketingConsent ? 'guest.consent_granted' : 'guest.consent_withdrawn',
          entityType: 'guest',
          entityId: guestId,
          after: { kind: 'marketing', granted: contact.marketingConsent, source: options.consentSource },
        },
        options.now,
      );
    }
    return { guestId, outcome, contact: normalised };
  }
}
