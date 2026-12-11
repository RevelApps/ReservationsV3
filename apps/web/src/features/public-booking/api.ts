import {
  CAPTCHA_HEADER,
  DayAvailability,
  type ExperienceEventRequest,
  ExperienceOffers,
  type ManageChangeRequest,
  ManageReview,
  ManageView,
  MonthAvailability,
  PublicHold,
  type PublicHoldRequest,
  PublicGiftCardCheck,
  PublicLocation,
  PublicVoucher,
  type PublicReservationRequest,
  PublicReservationResult,
  type SubmitReviewRequest,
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
  // FEAT-020: `type` is the reservation type the guest chose; its days, times and zones then apply.
  month: (slug: string, month: string, pax: number, type?: string | null) =>
    apiRequest('GET', book(slug, `/availability/month?month=${month}&pax=${pax}${type ? `&type=${type}` : ''}`), {
      schema: MonthAvailability,
      anonymous: true,
    }),
  day: (slug: string, date: string, pax: number, type?: string | null) =>
    apiRequest('GET', book(slug, `/availability?date=${date}&pax=${pax}${type ? `&type=${type}` : ''}`), {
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
  /** FEAT-025 § 3.4: what a code is worth here; one 404 for every reason it cannot be used. A POST: never in a URL. */
  giftCardCheck: (slug: string, code: string) =>
    apiRequest('POST', book(slug, '/gift-card-check'), {
      body: { code },
      schema: PublicGiftCardCheck,
      anonymous: true,
    }),
  /** FEAT-025 slice 2: the public voucher page's data, by the token in its link. */
  voucher: (token: string) =>
    apiRequest('GET', `/public/vouchers/${encodeURIComponent(token)}`, { schema: PublicVoucher, anonymous: true }),
  /** Block B32 (FEAT-007 P3): up to two Booking Experience offers for the chosen time; indicative. */
  experiences: (slug: string, date: string, time: string, pax: number) =>
    apiRequest('GET', book(slug, `/experiences?date=${date}&time=${time}&pax=${pax}`), {
      schema: ExperienceOffers,
      anonymous: true,
    }),
  /** Block B32 (P13; DR-19): "shown" or "selected", once per widget session and offer; no answer body. */
  experienceEvent: (slug: string, body: ExperienceEventRequest, idempotencyKey: string) =>
    apiRequest('POST', book(slug, '/experience-events'), { body, anonymous: true, idempotencyKey }),
  manageView: (token: string) => apiRequest('GET', manage(token), { schema: ManageView, anonymous: true }),
  manageCancel: (token: string, idempotencyKey: string) =>
    apiRequest('POST', manage(token, '/cancel'), { body: {}, schema: ManageView, anonymous: true, idempotencyKey }),
  // FEAT-022 (DR-147, DR-159): the guest's own change; the reservation's type applies on the server.
  manageMonth: (token: string, month: string, pax: number) =>
    apiRequest('GET', manage(token, `/availability/month?month=${month}&pax=${pax}`), {
      schema: MonthAvailability,
      anonymous: true,
    }),
  manageDay: (token: string, date: string, pax: number) =>
    apiRequest('GET', manage(token, `/availability?date=${date}&pax=${pax}`), {
      schema: DayAvailability,
      anonymous: true,
    }),
  manageReview: (token: string) =>
    apiRequest('GET', manage(token, '/review'), { schema: ManageReview, anonymous: true }),
  submitReview: (token: string, body: SubmitReviewRequest, idempotencyKey: string) =>
    apiRequest('POST', manage(token, '/review'), { body, schema: ManageReview, anonymous: true, idempotencyKey }),
  manageChange: (token: string, body: ManageChangeRequest, idempotencyKey: string) =>
    apiRequest('POST', manage(token, '/change'), { body, schema: ManageView, anonymous: true, idempotencyKey }),
};
