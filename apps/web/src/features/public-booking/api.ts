import {
  CAPTCHA_HEADER,
  DayAvailability,
  ManageView,
  MonthAvailability,
  PublicHold,
  type PublicHoldRequest,
  PublicLocation,
  type PublicReservationRequest,
  PublicReservationResult,
} from '@guestit/contracts';
import { apiRequest } from '../../lib/api/client';

/**
 * The public booking routes the guest pages use (block B15 API; block B37).
 * No session: the scope is the slug or the manage token in the path. Writes
 * carry an Idempotency-Key (one per submit) and, after a challenge, the
 * captcha answer in X-Captcha-Token.
 */
const book = (slug: string, suffix = '') => `/public/book/${encodeURIComponent(slug)}${suffix}`;
const manage = (token: string, suffix = '') => `/manage/${encodeURIComponent(token)}${suffix}`;
const captcha = (token: string | undefined) => (token ? { [CAPTCHA_HEADER]: token } : undefined);

export interface Write {
  idempotencyKey: string;
  captchaToken?: string;
}

export const publicApi = {
  location: (slug: string) => apiRequest('GET', book(slug), { schema: PublicLocation, anonymous: true }),
  month: (slug: string, month: string, pax: number) =>
    apiRequest('GET', book(slug, `/availability/month?month=${month}&pax=${pax}`), {
      schema: MonthAvailability,
      anonymous: true,
    }),
  day: (slug: string, date: string, pax: number) =>
    apiRequest('GET', book(slug, `/availability?date=${date}&pax=${pax}`), {
      schema: DayAvailability,
      anonymous: true,
    }),
  hold: (slug: string, body: PublicHoldRequest, write: Write) =>
    apiRequest('POST', book(slug, '/holds'), {
      body,
      schema: PublicHold,
      anonymous: true,
      idempotencyKey: write.idempotencyKey,
      headers: captcha(write.captchaToken),
    }),
  reserve: (slug: string, body: PublicReservationRequest, write: Write) =>
    apiRequest('POST', book(slug, '/reservations'), {
      body,
      schema: PublicReservationResult,
      anonymous: true,
      idempotencyKey: write.idempotencyKey,
      headers: captcha(write.captchaToken),
    }),
  manageView: (token: string) => apiRequest('GET', manage(token), { schema: ManageView, anonymous: true }),
  manageCancel: (token: string, idempotencyKey: string) =>
    apiRequest('POST', manage(token, '/cancel'), { body: {}, schema: ManageView, anonymous: true, idempotencyKey }),
};
