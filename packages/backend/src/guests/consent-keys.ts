import { sql, type RawBuilder } from 'kysely';

/**
 * DR-194 (j), the Codex review of 9ce42f96, points 2 and 3 (the lead, 2026-12-20): every writer of a consent
 * event records the contact it acted on, as keys. The keys are made by the database only (consent_email_key,
 * consent_phone_key: the one normalisation); these helpers only pass the contact on. NULL for no contact.
 */
export interface ConsentContactKeys {
  email_key: RawBuilder<string> | null;
  phone_key: RawBuilder<string> | null;
}

/** The keys of an address and a number as given (a booking, the address a message went to). */
export function consentKeysOf(contact: { email?: string | null; phone?: string | null }): ConsentContactKeys {
  return {
    email_key: contact.email ? sql<string>`consent_email_key(${contact.email})` : null,
    phone_key: contact.phone ? sql<string>`consent_phone_key(${contact.phone})` : null,
  };
}

/** The keys of the profile's contact at this moment (staff, an import): read in the same statement. */
export function profileConsentKeys(organisationId: string, guestId: string): ConsentContactKeys {
  return {
    email_key: sql<string>`(SELECT consent_email_key(g.email_key) FROM guest g
      WHERE g.organisation_id = ${organisationId} AND g.id = ${guestId})`,
    phone_key: sql<string>`(SELECT consent_phone_key(g.phone) FROM guest g
      WHERE g.organisation_id = ${organisationId} AND g.id = ${guestId})`,
  };
}

/** Whether a yes of this kind has the contact it needs (the database refuses one without: trigger). */
export function consentKindHasContact(
  kind: string,
  contact: { email?: string | null; phone?: string | null },
): boolean {
  if (kind === 'marketing') return Boolean(contact.email || contact.phone);
  if (kind === 'review_email') return Boolean(contact.email);
  return Boolean(contact.phone);
}
