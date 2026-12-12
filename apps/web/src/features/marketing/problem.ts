import type { TFunction } from 'i18next';
import { ApiError } from '../../lib/api/client';
import { describeProblem } from '../reservations/labels';

/** The marketing answers each screen explains in its own words (FEAT-026; DR-175). */
const OWN_TEXT: Record<string, string> = {
  MARKETING_CAMPAIGN_NOT_DRAFT: 'mkt.errors.notDraft',
  MARKETING_NOT_AWAITING_APPROVAL: 'mkt.errors.notAwaiting',
  MARKETING_NOT_CANCELLABLE: 'mkt.errors.notCancellable',
  MARKETING_AUDIENCE_LIMIT: 'mkt.errors.audienceLimit',
  MARKETING_NO_OWN_ADDRESS: 'mkt.errors.noOwnAddress',
  MARKETING_VERIFICATION_UNAVAILABLE: 'mkt.errors.verificationUnavailable',
  MARKETING_FREEMAIL_ADDRESS: 'mkt.errors.freemail',
  MARKETING_GUESTIT_ADDRESS: 'mkt.errors.guestitAddress',
  MARKETING_TIME_PAST: 'mkt.errors.timePast',
  MARKETING_LANGUAGE_MISSING: 'mkt.errors.languageMissing',
  'nonexistent-local-time': 'mkt.errors.nonexistentTime',
  // FEAT-026 P2 (DR-176).
  MARKETING_SMS_UNAVAILABLE: 'mkt.errors.smsUnavailable',
  MARKETING_SMS_BUDGET_EXCEEDED: 'mkt.errors.smsBudget',
  MARKETING_SMS_NO_TEST_NUMBER: 'mkt.errors.smsNoTestNumber',
  MARKETING_SMS_TEST_LIMIT: 'mkt.errors.smsTestLimit',
  MARKETING_SMS_TOO_LONG: 'mkt.errors.smsTooLong',
  MARKETING_SMS_NO_IMAGE: 'mkt.errors.smsNoImage',
  MARKETING_MOBILE_INVALID: 'mkt.errors.mobileInvalid',
  // FEAT-026 P3 (DR-177).
  MARKETING_AUTOMATION_NOT_OFF: 'mkt.errors.automationNotOff',
  MARKETING_AUTOMATION_NOT_SAVED: 'mkt.errors.automationNotSaved',
  MARKETING_AUTOMATION_OFF: 'mkt.errors.automationOff',
};

export function marketingProblem(error: unknown, t: TFunction): string {
  if (error instanceof ApiError) {
    for (const code of [error.code, ...error.details.map((d) => d.code)]) {
      const key = OWN_TEXT[code];
      if (key) return t(key);
    }
  }
  return describeProblem(error, t).messages.join(' ');
}
