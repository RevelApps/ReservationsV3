import {
  type AcceptProposalRequest,
  type AttemptEventRequest,
  CAPTCHA_HEADER,
  GIFT_CARD_CODE_HEADER,
  type CreateGiftCardOrderRequest,
  DayAvailability,
  GiftCardCheckout,
  type ExperienceEventRequest,
  ExperienceOffers,
  type ManageChangeRequest,
  ManageReview,
  ManageView,
  MonthAvailability,
  PublicHold,
  type PublicHoldRequest,
  PublicGiftCardCheck,
  PublicGiftCardOrder,
  PublicLocationResponse,
  PublicShop,
  PublicUnsubscribe,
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
const shop = (slug: string, suffix = '') => `/public/shop/${encodeURIComponent(slug)}${suffix}`;
const manage = (token: string, suffix = '') => `/manage/${encodeURIComponent(token)}${suffix}`;
const captcha = (token: string | undefined) => (token ? { [CAPTCHA_HEADER]: token } : undefined);
/** DR-191 (K), review round 4: a package's code opens its staff-only type; a header, never the URL. */
const giftCardCode = (code: string | null | undefined) => (code ? { [GIFT_CARD_CODE_HEADER]: code } : undefined);

export interface Write {
  idempotencyKey: string;
  captchaToken?: string;
  /** FEAT-039: the widget attempt's headers, so the booking is linked to it. */
  attempt?: Record<string, string>;
}

/** A hold: also the package's gift card code, when the booking is for one (DR-191 (K)). */
export interface HoldWrite extends Write {
  giftCardCode?: string | null;
}

export const publicApi = {
  location: (slug: string) => apiRequest('GET', book(slug), { schema: PublicLocationResponse, anonymous: true }),
  // FEAT-020: `type` is the reservation type the guest chose; its days, times and zones then apply.
  month: (slug: string, month: string, pax: number, type?: string | null, code?: string | null) =>
    apiRequest('GET', book(slug, `/availability/month?month=${month}&pax=${pax}${type ? `&type=${type}` : ''}`), {
      schema: MonthAvailability,
      anonymous: true,
      headers: giftCardCode(code),
    }),
  // FEAT-039: `attempt` links the search to the widget attempt (headers only, never the URL).
  day: (
    slug: string,
    date: string,
    pax: number,
    type?: string | null,
    code?: string | null,
    attempt?: Record<string, string>,
  ) =>
    apiRequest('GET', book(slug, `/availability?date=${date}&pax=${pax}${type ? `&type=${type}` : ''}`), {
      schema: DayAvailability,
      anonymous: true,
      headers: { ...giftCardCode(code), ...attempt },
    }),
  hold: (slug: string, body: PublicHoldRequest, write: HoldWrite) =>
    apiRequest('POST', book(slug, '/holds'), {
      body,
      schema: PublicHold,
      anonymous: true,
      idempotencyKey: write.idempotencyKey,
      headers: { ...captcha(write.captchaToken), ...giftCardCode(write.giftCardCode) },
    }),
  reserve: (slug: string, body: PublicReservationRequest, write: Write) =>
    apiRequest('POST', book(slug, '/reservations'), {
      body,
      schema: PublicReservationResult,
      anonymous: true,
      idempotencyKey: write.idempotencyKey,
      headers: { ...captcha(write.captchaToken), ...write.attempt },
    }),
  /** FEAT-025 § 3.4: what a code is worth here; one 404 for every reason it cannot be used. A POST: never in a URL. */
  giftCardCheck: (slug: string, code: string) =>
    apiRequest('POST', book(slug, '/gift-card-check'), {
      body: { code },
      schema: PublicGiftCardCheck,
      anonymous: true,
    }),
  /** FEAT-026: the unsubscribe page's state, by the token in the campaign e-mail's link. */
  unsubscribeState: (token: string) =>
    apiRequest('GET', `/public/unsubscribe/${encodeURIComponent(token)}`, {
      schema: PublicUnsubscribe,
      anonymous: true,
    }),
  /** FEAT-026: unsubscribe (the same route mail clients post to, RFC 8058); repeating it changes nothing. */
  unsubscribe: (token: string) =>
    apiRequest('POST', `/public/unsubscribe/${encodeURIComponent(token)}`, {
      schema: PublicUnsubscribe,
      anonymous: true,
    }),
  /** FEAT-025 slice 2: the public voucher page's data, by the token in its link. */
  voucher: (token: string) =>
    apiRequest('GET', `/public/vouchers/${encodeURIComponent(token)}`, { schema: PublicVoucher, anonymous: true }),
  /** FEAT-025 P2 (ADR 0020, Proposed): the location's online shop; `open: false` carries no products. */
  shop: (slug: string) => apiRequest('GET', shop(slug), { schema: PublicShop, anonymous: true }),
  /** A new order: the server computes the amount from the product; the answer says where the guest pays. */
  createShopOrder: (slug: string, body: CreateGiftCardOrderRequest, write: Write) =>
    apiRequest('POST', shop(slug, '/orders'), {
      body,
      schema: GiftCardCheckout,
      anonymous: true,
      idempotencyKey: write.idempotencyKey,
      headers: captcha(write.captchaToken),
    }),
  /** The return page's status; asking also re-checks an unfinished order with the provider. Never the code. */
  shopOrder: (slug: string, orderToken: string) =>
    apiRequest('GET', shop(slug, `/orders/${encodeURIComponent(orderToken)}`), {
      schema: PublicGiftCardOrder,
      anonymous: true,
    }),
  /** Simulated provider only (404 otherwise): the guest's choice on the test checkout. */
  simulateShopPayment: (slug: string, orderToken: string, outcome: 'paid' | 'cancelled', idempotencyKey: string) =>
    apiRequest('POST', shop(slug, `/orders/${encodeURIComponent(orderToken)}/simulate`), {
      body: { outcome },
      schema: PublicGiftCardOrder,
      anonymous: true,
      idempotencyKey,
    }),
  /** Block B32 (FEAT-007 P3): up to two Booking Experience offers for the chosen time; indicative. */
  experiences: (slug: string, date: string, time: string, pax: number) =>
    apiRequest('GET', book(slug, `/experiences?date=${date}&time=${time}&pax=${pax}`), {
      schema: ExperienceOffers,
      anonymous: true,
    }),
  /** Block B32 (P13; DR-19): "shown" or "selected", once per widget session and offer; no answer body. */
  experienceEvent: (slug: string, body: ExperienceEventRequest, idempotencyKey: string) =>
    apiRequest('POST', book(slug, '/experience-events'), { body, anonymous: true, idempotencyKey }),
  /** FEAT-039 (DR-199): a step of the widget attempt; no answer body, and a failure never reaches the guest. */
  attemptEvent: (slug: string, body: AttemptEventRequest, idempotencyKey: string) =>
    apiRequest('POST', book(slug, '/attempt-events'), { body, anonymous: true, idempotencyKey }),
  manageView: (token: string) => apiRequest('GET', manage(token), { schema: ManageView, anonymous: true }),
  /** ZC item 1: `acceptLate` only when the page showed the late-cancellation warning. */
  manageCancel: (token: string, idempotencyKey: string, acceptLate = false) =>
    apiRequest('POST', manage(token, '/cancel'), {
      body: acceptLate ? { acceptLate: true } : {},
      schema: ManageView,
      anonymous: true,
      idempotencyKey,
    }),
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
  /** ZC item 6: the guest accepts the time the restaurant proposed for their request. */
  manageAcceptProposal: (token: string, body: AcceptProposalRequest, idempotencyKey: string) =>
    apiRequest('POST', manage(token, '/proposal/accept'), {
      body,
      schema: ManageView,
      anonymous: true,
      idempotencyKey,
    }),
};
