/**
 * DR-187 (review 2026-12-19): whose consent a row gives. Rows of one guest are
 * grouped inside the file (a shared phone joins a row without an email), so a
 * yes in one row could otherwise reach a profile whose address another row
 * gave. A row's consent counts only for a contact it supplies itself, and only
 * when that is the contact the profile ends up with: the email for marketing.
 * The dry run (a notice) and the commit (the rule) use these same functions.
 */
import type { ExceptionCause, GuestAction } from '@guestit/contracts';
import type { RecordFacts } from './plan.ts';
import type { ParsedRow, RowValues } from './rows.ts';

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
    if (!group || row.issues.length > 0 || !row.values.email || emails.has(group)) return;
    emails.set(group, row.values.email);
  });
  return emails;
}

/** A profile that existed before the import: it never gets the file's consent (DR-187). */
const EXISTED: readonly GuestAction[] = ['existing', 'update', 'merge'];

/**
 * DR-187: the exception causes (imported, with a notice) of a row's consent
 * yes. A profile that existed records none (`consent_not_recorded`); a new
 * profile records none from a row without its own email
 * (`consent_other_contact`), and dates it by the import when the file's date
 * could not be read (`consent_date_unreadable`). A row waiting for a decision
 * gets its causes when the decision plans it again.
 */
export function consentCauses(guestAction: GuestAction, values: RowValues, facts: RecordFacts): ExceptionCause[] {
  if (values.marketingConsent !== true) return [];
  if (EXISTED.includes(guestAction)) return ['consent_not_recorded'];
  if (guestAction !== 'new') return [];
  if (facts.ownEmail === false) return ['consent_other_contact'];
  if (values.marketingConsentAtUnreadable) return ['consent_date_unreadable'];
  return [];
}
