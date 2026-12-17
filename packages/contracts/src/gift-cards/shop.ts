import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { GIFT_CARD_LIMITS, GiftCardKind } from './gift-cards.ts';

/**
 * The online shop of gift cards and packages (FEAT-025 P2; registers DR-164,
 * DR-171 b; ADR 0020 "Payments adapter", accepted in principle). A guest picks a
 * product on the location's public shop page and pays on the payment
 * provider's own page; the card is issued only when the provider reports the
 * order paid. The browser never sends a price: the server computes the amount
 * from the product. Nothing here carries a card number, an IBAN or the
 * voucher code.
 *
 * ADR 0020 is accepted in principle (DR-174 f); until the production switch
 * is set, the shop runs only against the simulated provider, which never
 * takes money.
 */

export const GIFT_CARD_SHOP = {
  /** The withdrawal period: an unused card bought online is refunded within 14 days of the purchase. */
  withdrawalDays: 14,
  /** An unpaid order expires after this many minutes (also sent to the provider as the checkout's expiry). */
  orderMinutes: 60,
  /** PAY. accepts a description of at most 32 characters. */
  descriptionMax: 32,
  /** The longest text a location may add to the generated terms (DR-174 e). */
  termsExtraMax: 2000,
} as const;

/** The location's own text after the generated terms (DR-174 e); null = none. */
const TermsExtra = z.string().max(GIFT_CARD_SHOP.termsExtraMax).nullable();

/** The return-page token of an order: 256 random bits, base64url (43 characters); stored as a hash. */
export const GIFT_CARD_ORDER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Every state of an order (data model; see `gift-card-shop-rules.ts` for the transitions). */
export const GiftCardOrderStatus = z.enum(['open', 'paid', 'issued', 'cancelled', 'expired', 'failed', 'refunded']);
export type GiftCardOrderStatus = z.infer<typeof GiftCardOrderStatus>;

/** What the return page shows: a refunded order shows as cancelled. */
export const PublicGiftCardOrderStatus = z.enum(['open', 'paid', 'issued', 'cancelled', 'expired', 'failed']);
export type PublicGiftCardOrderStatus = z.infer<typeof PublicGiftCardOrderStatus>;

export const PaymentProviderName = z.enum(['simulated', 'paynl']);
export type PaymentProviderName = z.infer<typeof PaymentProviderName>;

/**
 * A PAY. sales location code (DR-171 j): each restaurant is a sub-merchant of
 * the platform's PAY. partner account with its own sales location. An
 * identifier, not a secret.
 */
export const PAYNL_SERVICE_ID_PATTERN = /^SL-\d{4}-\d{4}$/;
export const PayNlServiceId = z.string().regex(PAYNL_SERVICE_ID_PATTERN);

const Cents = z.int().min(1).max(GIFT_CARD_LIMITS.maxCents);
const PersonName = z.string().trim().min(1).max(120);

/** A product as the shop shows it: no ids of staff, no position, no version. */
export const ShopProduct = z.object({
  id: z.uuid(),
  kind: GiftCardKind,
  name: z.string(),
  description: z.string().nullable(),
  currency: z.string(),
  amountsCents: z.array(z.int()),
  customMinCents: z.int().nullable(),
  customMaxCents: z.int().nullable(),
  priceCents: z.int().nullable(),
  guests: z.int().nullable(),
  includes: z.string().nullable(),
  validityMonths: z.int(),
  messageEnabled: z.boolean(),
  designColour: z.string().nullable(),
  /** Organisation-wide: valid in every location of the restaurant group. */
  shared: z.boolean(),
});
export type ShopProduct = z.infer<typeof ShopProduct>;

/**
 * `GET /public/shop/:slug`. `open: false` (and no products) when the shop is
 * switched off for the location, the platform is not live, no payment
 * provider is configured or the restaurant takes no online sales; the page
 * then says the shop is closed. `simulated: true` = no real payment (a test
 * shop); the page must say so.
 */
export const PublicShop = z.object({
  restaurant: z.string(),
  open: z.boolean(),
  simulated: z.boolean(),
  currency: z.string(),
  /** The language the location writes in by default (the voucher language when the guest picks none). */
  language: Locale,
  withdrawalDays: z.int(),
  products: z.array(ShopProduct),
  /**
   * The location's own text, shown after the generated terms (`giftCardTerms`,
   * built from the products by the page); null = none (DR-174 e).
   */
  termsExtra: TermsExtra,
});
export type PublicShop = z.infer<typeof PublicShop>;

/** `POST /public/shop/:slug/orders`. The amount only names the choice; the server computes the price. */
export const CreateGiftCardOrderRequest = z.strictObject({
  productId: z.uuid(),
  /** Gift card: one of the product's amounts or a free amount within its range. Package: leave out. */
  amountCents: Cents.optional(),
  buyerName: PersonName,
  /** The voucher is e-mailed here once the payment is confirmed. */
  buyerEmail: z.email().max(254),
  recipientName: PersonName.nullable().default(null),
  /** Refused when the product has the message field off (422 GIFT_CARD_MESSAGE_OFF). */
  message: z.string().trim().min(1).max(500).nullable().default(null),
  /** The voucher's language; left out = the location's default language. */
  language: Locale.optional(),
  /** The guest accepted the terms (withdrawal period included); anything but `true` is 422. */
  termsAccepted: z.literal(true),
});
export type CreateGiftCardOrderRequest = z.input<typeof CreateGiftCardOrderRequest>;

/**
 * The answer to a new order: send the guest to `redirectUrl` (the provider's
 * checkout, or — simulated — the return page with `?simulated=1`). The
 * `orderToken` opens the return page and its status; it never opens the card.
 */
export const GiftCardCheckout = z.object({
  orderToken: z.string().regex(GIFT_CARD_ORDER_TOKEN_PATTERN),
  redirectUrl: z.string(),
  status: PublicGiftCardOrderStatus,
});
export type GiftCardCheckout = z.infer<typeof GiftCardCheckout>;

/**
 * `GET /public/shop/:slug/orders/:orderToken`: the return page. Asking also
 * re-checks an unfinished order with the provider (idempotent), so a missed
 * callback is caught. Never the code; the voucher goes by e-mail.
 */
export const PublicGiftCardOrder = z.object({
  status: PublicGiftCardOrderStatus,
  kind: GiftCardKind,
  productName: z.string(),
  currency: z.string(),
  amountCents: z.int(),
  recipientName: z.string().nullable(),
  /** Where the voucher was (or will be) sent, masked. */
  emailMasked: z.string(),
  simulated: z.boolean(),
});
export type PublicGiftCardOrder = z.infer<typeof PublicGiftCardOrder>;

/** Simulated provider only (404 otherwise, always 404 in production): the guest's choice on the fake checkout. */
export const SimulateGiftCardPaymentRequest = z.strictObject({ outcome: z.enum(['paid', 'cancelled']) });
export type SimulateGiftCardPaymentRequest = z.infer<typeof SimulateGiftCardPaymentRequest>;

/**
 * The location's shop switch and terms (staff). `available` = the platform can
 * take online sales at all (a provider is configured, live in production, the
 * code key is set); `version: 0` = never saved (off, no own terms).
 */
export const GiftCardShopSettings = z.object({
  enabled: z.boolean(),
  version: z.int().min(0),
  available: z.boolean(),
  provider: PaymentProviderName.nullable(),
  simulated: z.boolean(),
  /** The public shop page, when the public address is configured. */
  shopUrl: z.string().nullable(),
  /** The location's own text after the generated terms (DR-174 e); null = none. */
  termsExtra: TermsExtra,
  /**
   * The location's own PAY. sales location (DR-171 j), read-only here: only a
   * Guestit Admin sets it (`PUT /admin/locations/{locationId}/payment-settings`).
   * null = none of its own.
   */
  paynlServiceId: PayNlServiceId.nullable(),
  /** PAY. without an own sales location uses the platform's default one (`PAYNL_SERVICE_ID`). */
  paynlUsesDefault: z.boolean(),
  /** PAY.'s test mode (`PAYNL_TEST_MODE`, never in production): orders go to PAY.'s sandbox, no real money. */
  testMode: z.boolean(),
});
export type GiftCardShopSettings = z.infer<typeof GiftCardShopSettings>;

export const UpdateGiftCardShopRequest = z.strictObject({
  enabled: z.boolean(),
  /** The version read; 0 when the switch was never saved. */
  version: z.int().min(0),
  /**
   * The location's own terms text (DR-174 e): trimmed by the server, empty or
   * null = none; left out = unchanged.
   */
  termsExtra: TermsExtra.optional(),
});
export type UpdateGiftCardShopRequest = z.infer<typeof UpdateGiftCardShopRequest>;

/**
 * Refund a card bought online (giftcard.adjust): unused, within the
 * withdrawal period, version-checked. On success the card is cancelled and
 * the order is `refunded`, in one transaction.
 */
export const RefundGiftCardRequest = z.strictObject({
  reason: z.string().trim().min(1).max(300),
  version: z.int().min(1),
});
export type RefundGiftCardRequest = z.infer<typeof RefundGiftCardRequest>;

/**
 * Guestit Admin (DR-171 j): a location's payment routing. `paynlServiceId` is
 * the location's own PAY. sales location (null = the platform's default,
 * `defaultServiceId`); it decides where a guest's money goes, so only a
 * platform role with `trial.convert` reads and sets it. `version: 0` = the
 * location's shop row was never saved.
 */
export const LocationPaymentSettings = z.object({
  organisationId: z.uuid(),
  locationId: z.uuid(),
  provider: PaymentProviderName.nullable(),
  paynlServiceId: PayNlServiceId.nullable(),
  /** The platform's default sales location is configured (`PAYNL_SERVICE_ID`). */
  defaultServiceId: z.boolean(),
  testMode: z.boolean(),
  version: z.int().min(0),
});
export type LocationPaymentSettings = z.infer<typeof LocationPaymentSettings>;

export const UpdateLocationPaymentSettingsRequest = z.strictObject({
  /** `SL-1234-5678`, or null to use the platform's default again. */
  paynlServiceId: PayNlServiceId.nullable(),
  /** The version read; 0 when the location's shop row was never saved. */
  version: z.int().min(0),
});
export type UpdateLocationPaymentSettingsRequest = z.infer<typeof UpdateLocationPaymentSettingsRequest>;

/**
 * What PAY. posts to the exchange URL. Only an order id is read from it (any
 * of `object.id`, `object.orderId`, `id`, `orderId`, `order_id`); the status is
 * then asked from PAY. itself, so the rest of the body is never trusted.
 */
export const PaymentExchangeBody = z.record(z.string(), z.unknown());
export type PaymentExchangeBody = z.infer<typeof PaymentExchangeBody>;
