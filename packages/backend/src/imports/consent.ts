/**
 * DR-187 (review 2026-12-19): whose consent a row gives. Rows of one guest are
 * grouped inside the file (a shared phone joins a row without an email), so a
 * yes in one row could otherwise reach a profile whose address another row
 * gave. A row's consent counts only for a contact it supplies itself, and only
 * when that is the contact the profile ends up with: the email for marketing,
 * the phone for marketing SMS (DR-189).
 * The dry run (a notice) and the commit (the rule) use these same functions.
 */
import { blockingIssues, type ExceptionCause, type GuestAction } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';
import { emailKey, normalisePhone } from '../guests/identity-keys.ts';
import { boundaryInstant } from '../time/time.ts';
import type { RecordFacts } from './plan.ts';
import type { ParsedRow, RowValues } from './rows.ts';

/**
 * DR-187: when the file says the consent was given. The file's date when it
 * lies in the past, read in the location's time zone when it has no offset;
 * null when there is none, it cannot be read or it lies in the future (the
 * consent is then dated by the moment of the import: an undated grant).
 */
export function consentInstant(value: string | null | undefined, zone: string, now: Date): Date | null {
  if (!value) return null;
  let at: Date;
  try {
    // Codex delta review of ff79e6be, point 3: to the millisecond (normaliseConsentDateTime keeps the seconds).
    const seconds = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:(\d{2})\.(\d{3})$/.exec(value);
    at = /(Z|[+-]\d{2}:\d{2})$/.test(value)
      ? new Date(value)
      : new Date(
          boundaryInstant(value.slice(0, 10), value.slice(11, 16), zone).getTime() +
            (seconds ? Number(seconds[1]) * 1000 + Number(seconds[2]) : 0),
        );
  } catch {
    return null;
  }
  return Number.isNaN(at.getTime()) || at > now ? null : at;
}

/** The contacts to look up for opt-outs (consentOptOuts): email keys and E.164 numbers. */
export interface ConsentContacts {
  emails: string[];
  phones: string[];
}

/**
 * DR-187/DR-189, DR-194 (Codex review of e960dd01, point 1): the contacts of
 * rows with a yes, dated or not: their emails (marketing) and phones read in
 * the organisation's country (marketing SMS). Each is checked for an opt-out.
 */
export function consentContacts(
  rows: readonly ParsedRow[],
  zone: string,
  now: Date,
  country: string,
  kinds: ConsentKinds = 'marketing',
): ConsentContacts {
  const emails = new Set<string>();
  const phones = new Set<string>();
  for (const row of rows) {
    const contacts = consentContactsOf(row.values, zone, now, country, kinds);
    if (contacts.email) emails.add(contacts.email);
    if (contacts.phone) phones.add(contacts.phone);
  }
  return { emails: [...emails], phones: [...phones] };
}

/**
 * Which consents a check is about: marketing (e-mail `marketing`, phone
 * `marketing_sms`/`sms`) or review requests (e-mail `review_email`, phone
 * `review_sms`; DR-194 (h), the lead 2026-12-20).
 */
export type ConsentKinds = 'marketing' | 'review';

const OPT_OUT_KINDS: Record<ConsentKinds, { email: string[]; phone: string[] }> = {
  marketing: { email: ['marketing'], phone: ['marketing_sms', 'sms'] },
  review: { email: ['review_email'], phone: ['review_sms'] },
};

/**
 * One row's contacts with a yes: its email key (marketing, or review e-mail)
 * and its E.164 number (marketing SMS, or review SMS), each with the moment
 * the file dates the yes (consentInstant; null when undated).
 */
export function consentContactsOf(
  values: RowValues,
  zone: string,
  now: Date,
  country: string,
  kinds: ConsentKinds = 'marketing',
): { email: string | null; emailAt: Date | null; phone: string | null; phoneAt: Date | null } {
  const review = kinds === 'review';
  const emailYes = review ? values.reviewEmailConsent : values.marketingConsent;
  const emailAt = review ? values.reviewEmailConsentAt : values.marketingConsentAt;
  const phoneYes = review ? values.reviewSmsConsent : values.smsConsent;
  const phoneAt = review ? values.reviewSmsConsentAt : values.smsConsentAt;
  let email: string | null = null;
  let phone: string | null = null;
  if (emailYes === true && values.email) email = emailKey(values.email) || null;
  if (phoneYes === true && values.phone) {
    const read = normalisePhone(values.phone, country);
    if (read.ok) phone = read.e164;
  }
  return {
    email,
    emailAt: email ? consentInstant(emailAt ?? null, zone, now) : null,
    phone,
    phoneAt: phone ? consentInstant(phoneAt ?? null, zone, now) : null,
  };
}

/**
 * DR-194 (j), the lead 2026-12-20: a rolled-back import neutralises its own
 * grant. Its yes and its own `import_rollback` withdrawal are no decision of
 * the guest, so neither counts in an organisation-wide decision (archived
 * profiles included); a re-import of the same file then gives the same
 * consent as the first. `c` is the consent_event being read.
 */
export const ROLLED_BACK = sql<boolean>`(c.source = 'import_rollback' OR (c.source = 'import' AND EXISTS (SELECT 1 FROM consent_event w
          WHERE w.organisation_id = c.organisation_id AND w.guest_id = c.guest_id AND w.kind = c.kind
            AND w.source = 'import_rollback' AND w.import_job_id = c.import_job_id)))`;

/**
 * DR-187/DR-189, DR-194 (Codex review, point 1): the contacts that have opted
 * out in the organisation, on any profile (phone numbers are not unique, and
 * an archived or merged profile's opt-out still binds its address), with the
 * moment of that no. An email has opted out when the latest `marketing` event
 * of the profiles with that address is a no; a number when the latest
 * `marketing_sms` or the latest `sms` event of the profiles with that number
 * is a no, as the sender reads it (smsOptedOut). For review requests
 * (DR-194 (h)): the latest `review_email` event of an address, the latest
 * `review_sms` event of a number. A rolled-back import's yes and withdrawal
 * do not count (ROLLED_BACK), nor does a `contact_changed` withdrawal (it ends
 * only its own profile's consent; the lead, 2026-12-20). The contact is the event's own
 * key, compared with the key of each given contact (consent_email_key, consent_phone_key: the database's one
 * normalisation; Codex review of 221fb1e3, point 3) (email_key,
 * phone_key; DR-194 (j), Codex review of 0fb2c210, point 1). The transaction
 * carries the tenant context.
 */
export async function consentOptOuts(
  trx: Transaction<DB>,
  organisationId: string,
  contacts: ConsentContacts,
  kinds: ConsentKinds = 'marketing',
): Promise<{ emails: Map<string, Date>; phones: Map<string, Date> }> {
  const emails = new Map<string, Date>();
  const phones = new Map<string, Date>();
  if (contacts.emails.length > 0) {
    const { rows } = await sql<{ contact: string; granted: boolean; occurred_at: Date }>`
      SELECT DISTINCT ON (k.contact) k.contact, c.granted, c.occurred_at
      FROM unnest(${contacts.emails}::text[]) AS k(contact)
      JOIN consent_event c ON c.email_key = consent_email_key(k.contact)
      WHERE c.organisation_id = ${organisationId} AND c.kind = ANY (${OPT_OUT_KINDS[kinds].email}::text[])
        AND c.source <> 'contact_changed' AND NOT ${ROLLED_BACK}
      ORDER BY k.contact, c.occurred_at DESC, c.id DESC`.execute(trx);
    for (const row of rows) if (!row.granted) emails.set(row.contact, new Date(row.occurred_at));
  }
  if (contacts.phones.length > 0) {
    const { rows } = await sql<{ contact: string; granted: boolean; occurred_at: Date }>`
      SELECT DISTINCT ON (k.contact, c.kind) k.contact, c.granted, c.occurred_at
      FROM unnest(${contacts.phones}::text[]) AS k(contact)
      JOIN consent_event c ON c.phone_key = consent_phone_key(k.contact)
      WHERE c.organisation_id = ${organisationId} AND c.kind = ANY (${OPT_OUT_KINDS[kinds].phone}::text[])
        AND c.source <> 'contact_changed' AND NOT ${ROLLED_BACK}
      ORDER BY k.contact, c.kind, c.occurred_at DESC, c.id DESC`.execute(trx);
    for (const row of rows) {
      if (row.granted) continue;
      const at = new Date(row.occurred_at);
      const known = phones.get(row.contact);
      if (!known || at > known) phones.set(row.contact, at);
    }
  }
  return { emails, phones };
}

/**
 * DR-194 (Codex review, point 1): whether an opt-out bars the file's yes. It
 * does, unless the file dates the yes, demonstrably, after that no; an undated
 * yes (dated by the import) never overrides one.
 */
export function optOutBars(yesAt: Date | null, optedOutAt: Date | undefined): boolean {
  if (!optedOutAt) return false;
  return !(yesAt !== null && yesAt.getTime() > optedOutAt.getTime());
}

/** True when the row supplies the profile's contact itself (compared trimmed, case-insensitive). */
export function sameContact(row: string | null | undefined, profile: string | null | undefined): boolean {
  if (!row || !profile) return false;
  return row.trim().toLowerCase() === profile.trim().toLowerCase();
}

/**
 * The email each group's new profile ends up with: the first email among the
 * group's importable rows in file order. The first row creates the profile and
 * a later row only fills what is still empty (fillImported).
 */
export function groupEmails(rows: readonly ParsedRow[], groups: readonly (string | null)[]): Map<string, string> {
  const emails = new Map<string, string>();
  rows.forEach((row, i) => {
    const group = groups[i];
    // DR-194: a row with notices only is imported, so it gives the profile its email as any other.
    if (!group || blockingIssues(row.issues).length > 0 || !row.values.email || emails.has(group)) return;
    emails.set(group, row.values.email);
  });
  return emails;
}

/**
 * DR-189: the phone each group's new profile ends up with, as groupEmails: the
 * first phone among the group's importable rows in file order, as written.
 */
export function groupPhones(rows: readonly ParsedRow[], groups: readonly (string | null)[]): Map<string, string> {
  const phones = new Map<string, string>();
  rows.forEach((row, i) => {
    const group = groups[i];
    if (!group || blockingIssues(row.issues).length > 0 || !row.values.phone || phones.has(group)) return;
    phones.set(group, row.values.phone);
  });
  return phones;
}

/** A profile that existed before the import: it never gets the file's consent (DR-187). */
const EXISTED: readonly GuestAction[] = ['existing', 'update', 'merge'];

/**
 * DR-187: the exception causes (imported, with a notice) of a row's consent
 * yes, marketing (own email) and marketing SMS (own phone, DR-189). A profile
 * that existed records none (`consent_not_recorded`); a new profile records
 * none from a row without its own contact (`consent_other_contact`), and dates
 * it by the import when the file's date could not be read
 * (`consent_date_unreadable`). A yes for a contact that has opted out on
 * another profile, not dated after that no, is not recorded either
 * (`consent_opted_out`, review 2026-12-19; DR-194 (h)). Each cause once per row. A row waiting for a decision gets its
 * causes when the decision plans it again.
 */
export function consentCauses(guestAction: GuestAction, values: RowValues, facts: RecordFacts): ExceptionCause[] {
  const given = [
    {
      yes: values.marketingConsent === true,
      own: facts.ownEmail,
      optedOut: facts.emailOptedOut,
      unreadable: values.marketingConsentAtUnreadable,
    },
    {
      yes: values.smsConsent === true,
      own: facts.ownPhone,
      optedOut: facts.phoneOptedOut,
      unreadable: values.smsConsentAtUnreadable,
    },
    // DR-194 (h): every review yes, under the same rules as marketing (Codex review of 1612437b): a profile that
    // existed records none, a row without its own contact records none, and its own opt-out flag decides.
    {
      yes: values.reviewEmailConsent === true,
      own: facts.ownEmail,
      optedOut: facts.reviewEmailOptedOut === true,
      unreadable: values.reviewEmailConsentAtUnreadable,
    },
    {
      yes: values.reviewSmsConsent === true,
      own: facts.ownPhone,
      optedOut: facts.reviewSmsOptedOut === true,
      unreadable: values.reviewSmsConsentAtUnreadable,
    },
  ].filter((consent) => consent.yes);
  if (given.length === 0) return [];
  if (EXISTED.includes(guestAction)) return ['consent_not_recorded'];
  if (guestAction !== 'new') return [];
  const causes = new Set<ExceptionCause>();
  for (const consent of given) {
    if (consent.own === false) causes.add('consent_other_contact');
    else if (consent.optedOut) causes.add('consent_opted_out');
    else if (consent.unreadable) causes.add('consent_date_unreadable');
  }
  return [...causes];
}
