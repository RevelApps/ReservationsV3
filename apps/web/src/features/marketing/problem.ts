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
