import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { HexColour } from '../settings/settings.ts';

/**
 * Gift cards and packages (FEAT-025 P1; register DR-164). A location sells a
 * card at its own till — no money moves through Guestit (decision B19) — and
 * redeems it later. The balance is never stored: it follows from the card's
 * ledger, which only grows. Amounts are integer cents.
 *
 * The code is a bearer secret. It is returned once, in the answer to the sale,
 * and never again: lists and details show only its last four characters, and
 * a lookup sends it in the body, never in a URL.
 */

export const GIFT_CARD_LIMITS = {
  /** Highest value of one card or package: € 100,000.00. */
  maxCents: 10_000_000,
  fixedAmounts: 8,
  maxGuests: 50,
  maxValidityMonths: 120,
  productsPerLocation: 50,
  /** Shared products HQ makes for the whole organisation (DR-171 d). */
  sharedProducts: 50,
  pageSize: 50,
} as const;

/** 32 characters without 0/O and 1/I, so a code read aloud or typed is unambiguous. */
export const GIFT_CARD_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const GIFT_CARD_CODE_LENGTH = 16;

/** Upper case, spaces and dashes removed: what a person typed, as stored. */
export function normaliseGiftCardCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

/** The code in four groups of four, as printed: ABCD-EFGH-JKLM-NPQR. */
export function formatGiftCardCode(code: string): string {
  return normaliseGiftCardCode(code).replace(/(.{4})(?=.)/g, '$1-');
}

export const GiftCardKind = z.enum(['gift_card', 'package']);
export type GiftCardKind = z.infer<typeof GiftCardKind>;

export const GiftCardStatus = z.enum(['active', 'used', 'expired', 'cancelled']);
export type GiftCardStatus = z.infer<typeof GiftCardStatus>;

/** How the restaurant was paid. A label only: Guestit takes no payment (B19). */
export const GiftCardPaymentMethod = z.enum(['till', 'card', 'cash', 'invoice', 'other']);
export type GiftCardPaymentMethod = z.infer<typeof GiftCardPaymentMethod>;

/**
 * How a sold card was paid: a counter label, or `online` for a card the
 * online shop issued after the payment provider reported the order paid
 * (FEAT-025 P2; ADR 0020, Proposed). Staff never choose `online`.
 */
export const GiftCardPaidWith = z.enum([...GiftCardPaymentMethod.options, 'online']);
export type GiftCardPaidWith = z.infer<typeof GiftCardPaidWith>;

export const GiftCardEntryKind = z.enum(['issue', 'redeem', 'reverse', 'extend', 'expire', 'cancel']);
export type GiftCardEntryKind = z.infer<typeof GiftCardEntryKind>;

const Cents = z.int().min(1).max(GIFT_CARD_LIMITS.maxCents);
const LocalDate = z.iso.date();
const Instant = z.iso.datetime({ offset: true });

// ── Products ────────────────────────────────────────────────────────────────

export const GiftCardProduct = z.object({
  id: z.uuid(),
  kind: GiftCardKind,
  name: z.string(),
  description: z.string().nullable(),
  currency: z.string(),
  /** Gift card: the fixed amounts offered, ascending. */
  amountsCents: z.array(z.int()),
  /** Gift card: a free amount between these two, or none. */
  customMinCents: z.int().nullable(),
  customMaxCents: z.int().nullable(),
  /** Package: its price, the guests it covers and what it includes. */
  priceCents: z.int().nullable(),
  guests: z.int().nullable(),
  includes: z.string().nullable(),
  validityMonths: z.int(),
  /** Slice 3: the reservation type a package is booked with through the widget (own location only). */
  reservationTypeId: z.uuid().nullable(),
  /** Slice 3: remind the buyer 30 days before the last day. */
  expiryReminder: z.boolean(),
  /** Voucher design (DR-171 e): the card colour #RRGGBB; null = the location's widget accent. */
  designColour: z.string().nullable(),
  /** Voucher design: a widget image of the product's own location; a shared product has none. */
  designImageId: z.uuid().nullable(),
  /** Voucher design: whether a sale may carry a personal message. */
  messageEnabled: z.boolean(),
  /** Organisation-wide (made by HQ): valid in every location. */
  shared: z.boolean(),
  /**
   * A shared package only (DR-174 h): head office lets each location link one
   * of its own reservation types to it. Always false otherwise.
   */
  locationsMayLinkType: z.boolean(),
  active: z.boolean(),
  position: z.int(),
  version: z.int(),
  updatedAt: Instant,
});
export type GiftCardProduct = z.infer<typeof GiftCardProduct>;

export const GiftCardProductList = z.object({ items: z.array(GiftCardProduct) });
export type GiftCardProductList = z.infer<typeof GiftCardProductList>;

const ProductName = z.string().trim().min(1).max(80);
const OptionalText = (max: number) => z.string().trim().max(max).nullable();

const ProductFields = {
  name: ProductName,
  description: OptionalText(500),
  amountsCents: z.array(Cents).max(GIFT_CARD_LIMITS.fixedAmounts),
  customMinCents: Cents.nullable(),
  customMaxCents: Cents.nullable(),
  priceCents: Cents.nullable(),
  guests: z.int().min(1).max(GIFT_CARD_LIMITS.maxGuests).nullable(),
  includes: OptionalText(500),
  /** Required and chosen by the location: there is no preset (DR-164, O3). */
  validityMonths: z.int().min(1).max(GIFT_CARD_LIMITS.maxValidityMonths),
  active: z.boolean(),
};

type ProductShape = {
  kind: GiftCardKind;
  amountsCents: number[];
  customMinCents: number | null;
  customMaxCents: number | null;
  priceCents: number | null;
  guests: number | null;
  includes: string | null;
  reservationTypeId?: string | null | undefined;
  locationsMayLinkType?: boolean | undefined;
};

/** The same rules as the database check gift_card_product_shape_check, with a field to point at. */
function checkShape(value: ProductShape, ctx: z.RefinementCtx): void {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (value.kind === 'gift_card') {
    if (value.priceCents !== null) issue('priceCents', 'a gift card has no package price');
    if (value.guests !== null) issue('guests', 'a gift card covers no number of guests');
    if (value.includes) issue('includes', 'a gift card includes nothing');
    if (value.reservationTypeId) issue('reservationTypeId', 'a gift card is not booked with a reservation type');
    if (value.locationsMayLinkType) issue('locationsMayLinkType', 'a gift card is not booked with a reservation type');
    if ((value.customMinCents === null) !== (value.customMaxCents === null)) {
      issue('customMaxCents', 'give both a minimum and a maximum, or neither');
    } else if (value.customMinCents !== null && value.customMaxCents! < value.customMinCents) {
      issue('customMaxCents', 'the maximum is below the minimum');
    }
    if (value.amountsCents.length === 0 && value.customMinCents === null) {
      issue('amountsCents', 'offer at least one amount or a free amount');
    }
    if (new Set(value.amountsCents).size !== value.amountsCents.length)
      issue('amountsCents', 'an amount is listed twice');
  } else {
    if (value.priceCents === null) issue('priceCents', 'a package needs a price');
    if (value.guests === null) issue('guests', 'a package needs a number of guests');
    if (value.amountsCents.length > 0) issue('amountsCents', 'a package has one price, not amounts');
    if (value.customMinCents !== null || value.customMaxCents !== null) {
      issue('customMinCents', 'a package has no free amount');
    }
  }
}

export const CreateGiftCardProductRequest = z
  .strictObject({
    kind: GiftCardKind,
    ...ProductFields,
    active: z.boolean().default(true),
    reservationTypeId: z.uuid().nullable().default(null),
    expiryReminder: z.boolean().default(true),
    /** Voucher design (DR-171 e): null = follow the location's widget accent. */
    designColour: HexColour.nullable().default(null),
    /** A widget image of this location (scanned or being scanned); a shared product (HQ) cannot have one. */
    designImageId: z.uuid().nullable().default(null),
    messageEnabled: z.boolean().default(true),
    /**
     * A shared package only (DR-174 h; HQ routes): the locations may each link
     * one of their own reservation types. A location's product or a gift card
     * refuses true (422).
     */
    locationsMayLinkType: z.boolean().default(false),
  })
  .superRefine(checkShape);
export type CreateGiftCardProductRequest = z.infer<typeof CreateGiftCardProductRequest>;

/** The kind cannot change once made: sold cards carry it. */
export const UpdateGiftCardProductRequest = z
  .strictObject({
    kind: GiftCardKind,
    ...ProductFields,
    /** Left out: unchanged. */
    reservationTypeId: z.uuid().nullable().optional(),
    /** Left out: unchanged. */
    expiryReminder: z.boolean().optional(),
    /** Voucher design (DR-171 e), each left out: unchanged. */
    designColour: HexColour.nullable().optional(),
    designImageId: z.uuid().nullable().optional(),
    messageEnabled: z.boolean().optional(),
    /**
     * A shared package only (DR-174 h), left out: unchanged. Turning it off
     * keeps the locations' links; they stop applying until it is on again.
     */
    locationsMayLinkType: z.boolean().optional(),
    version: z.int().min(1),
  })
  .superRefine(checkShape);
export type UpdateGiftCardProductRequest = z.infer<typeof UpdateGiftCardProductRequest>;

/**
 * DR-174 h: the reservation type this location linked to a shared package.
 * `allowed` is head office's switch on the product; while it is off a link
 * that exists is kept but does not apply (the package books a normal table).
 * `reservationTypeId` null = no type. `version: 0` = never saved here.
 */
export const GiftCardProductTypeLink = z.object({
  productId: z.uuid(),
  allowed: z.boolean(),
  reservationTypeId: z.uuid().nullable(),
  version: z.int().min(0),
});
export type GiftCardProductTypeLink = z.infer<typeof GiftCardProductTypeLink>;

/**
 * Link one of this location's active reservation types to a shared package,
 * or none (null): giftcard.manage at the location, version-checked (0 = never
 * saved). A type needs head office's permission; clearing it does not.
 */
export const UpdateGiftCardProductTypeLinkRequest = z.strictObject({
  reservationTypeId: z.uuid().nullable(),
  version: z.int().min(0),
});
export type UpdateGiftCardProductTypeLinkRequest = z.infer<typeof UpdateGiftCardProductTypeLinkRequest>;

export const ArchiveGiftCardProductRequest = z.strictObject({ version: z.int().min(1) });
export type ArchiveGiftCardProductRequest = z.infer<typeof ArchiveGiftCardProductRequest>;

// ── Issued cards ────────────────────────────────────────────────────────────

export const GiftCardEntry = z.object({
  id: z.uuid(),
  kind: GiftCardEntryKind,
  /** Positive adds to the balance, negative takes from it; extend moves nothing. */
  amountCents: z.int(),
  balanceAfterCents: z.int(),
  businessDate: LocalDate,
  /** The location where it happened (a shared card is used in several). */
  locationId: z.uuid(),
  reservationId: z.uuid().nullable(),
  reversesEntryId: z.uuid().nullable(),
  /** Set once the entry has been reversed. */
  reversedByEntryId: z.uuid().nullable(),
  reason: z.string().nullable(),
  /** extend: the new expiry date. */
  expiresOn: LocalDate.nullable(),
  actorUserId: z.uuid().nullable(),
  actorName: z.string().nullable(),
  occurredAt: Instant,
});
export type GiftCardEntry = z.infer<typeof GiftCardEntry>;

export const GiftCard = z.object({
  id: z.uuid(),
  kind: GiftCardKind,
  productId: z.uuid(),
  productName: z.string(),
  /** The last four characters of the code: enough to recognise, never to use. */
  codeLast4: z.string(),
  status: GiftCardStatus,
  currency: z.string(),
  initialCents: z.int(),
  balanceCents: z.int(),
  issuedOn: LocalDate,
  expiresOn: LocalDate,
  buyerName: z.string(),
  recipientName: z.string().nullable(),
  /** The language of the voucher e-mail, the PDF and the public page. */
  language: Locale,
  shared: z.boolean(),
  /** The location that sold it. */
  locationId: z.uuid(),
  version: z.int(),
  createdAt: Instant,
});
export type GiftCard = z.infer<typeof GiftCard>;

/**
 * FEAT-025 P1 slice 3 (DR-170): a package reserved for a reservation — redeemed
 * when the guest is seated, released when the booking is cancelled, decided by
 * staff after a no-show — or a gift card noted on it (nothing is deducted
 * before the visit).
 */
export const GiftCardClaimStatus = z.enum(['reserved', 'redeemed', 'released', 'noted']);
export type GiftCardClaimStatus = z.infer<typeof GiftCardClaimStatus>;

export const GiftCardClaim = z.object({
  id: z.uuid(),
  reservationId: z.uuid(),
  giftCardId: z.uuid(),
  kind: GiftCardKind,
  status: GiftCardClaimStatus,
  createdAt: Instant,
});
export type GiftCardClaim = z.infer<typeof GiftCardClaim>;

export const GiftCardDetail = GiftCard.extend({
  buyerEmail: z.string().nullable(),
  message: z.string().nullable(),
  packageGuests: z.int().nullable(),
  packageIncludes: z.string().nullable(),
  paymentMethod: GiftCardPaidWith,
  entries: z.array(GiftCardEntry),
  /** Slice 3: the reservations it is reserved for or noted on, at this location. */
  claims: z.array(GiftCardClaim),
});
export type GiftCardDetail = z.infer<typeof GiftCardDetail>;

export const GiftCardTotals = z.object({
  currency: z.string(),
  /** Value sold in the location's current calendar month. */
  soldMonthCents: z.int(),
  /** Value redeemed in the location's current calendar month (net of reversals). */
  redeemedMonthCents: z.int(),
  /** Open balance of every active card: what the location still owes in food and drink. */
  outstandingCents: z.int(),
});
export type GiftCardTotals = z.infer<typeof GiftCardTotals>;

export const GiftCardList = z.object({
  items: z.array(GiftCard),
  nextCursor: z.string().nullable(),
  totals: GiftCardTotals,
});
export type GiftCardList = z.infer<typeof GiftCardList>;

export const GiftCardListQuery = z.strictObject({
  /** Last four of the code, or part of the buyer's or recipient's name. */
  q: z.string().trim().min(1).max(80).optional(),
  status: GiftCardStatus.optional(),
  kind: GiftCardKind.optional(),
  /** Cards sold from one product (DR-164 § 4); the totals stay those of the whole location. */
  productId: z.uuid().optional(),
  cursor: z.string().max(200).optional(),
});
export type GiftCardListQuery = z.infer<typeof GiftCardListQuery>;

const PersonName = z.string().trim().min(1).max(120);

export const SellGiftCardRequest = z.strictObject({
  productId: z.uuid(),
  /** Gift card: one of the product's amounts or a free amount within its range. Package: leave out. */
  amountCents: Cents.optional(),
  buyerName: PersonName,
  buyerEmail: z.email().max(254).nullable().default(null),
  recipientName: PersonName.nullable().default(null),
  message: z.string().trim().min(1).max(500).nullable().default(null),
  paymentMethod: GiftCardPaymentMethod,
  /** The voucher's language; left out = the location's default language. */
  language: Locale.optional(),
});
export type SellGiftCardRequest = z.input<typeof SellGiftCardRequest>;

/**
 * The only answer that carries the code, formatted ABCD-EFGH-JKLM-NPQR. A
 * repeat of the same sale (same Idempotency-Key) answers the same card with
 * `code: null`: the stored answer never holds the code (register DR-168).
 */
export const SoldGiftCard = z.object({ code: z.string().nullable(), card: GiftCardDetail });
export type SoldGiftCard = z.infer<typeof SoldGiftCard>;

const CodeField = z
  .string()
  .max(40)
  .transform(normaliseGiftCardCode)
  .pipe(
    z
      .string()
      .length(GIFT_CARD_CODE_LENGTH)
      .regex(/^[A-HJ-NP-Z2-9]+$/),
  );

/** The link token of the public voucher page: 256 bits, base64url (43 characters). */
export const VOUCHER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * The staff lookup: exactly one of the code (typed) or the link token of the
 * voucher page (FEAT-025 § 3.4: the QR holds the page URL, never the code;
 * register DR-171 f). Both travel in the body, never in a URL.
 */
export const LookupGiftCardRequest = z.union([
  z.strictObject({ code: CodeField }),
  z.strictObject({ token: z.string().regex(VOUCHER_TOKEN_PATTERN) }),
]);
export type LookupGiftCardRequest = z.input<typeof LookupGiftCardRequest>;

/**
 * The voucher link token in what a person scanned, pasted or typed: the page
 * URL (`…/bon/<token>`, with or without a query or fragment) or the bare
 * token. Null when there is none — then the input is treated as a code.
 */
export function voucherTokenFromInput(input: string): string | null {
  const text = input.trim();
  if (VOUCHER_TOKEN_PATTERN.test(text)) return text;
  const match = /\/bon\/([A-Za-z0-9_-]{43})(?=$|[/?#])/.exec(text);
  return match ? match[1]! : null;
}

export const RedeemGiftCardRequest = z.strictObject({
  /** Gift card: the amount used, at most the balance. Package: leave out — it is used whole. */
  amountCents: Cents.optional(),
  /** Today's reservation of the guest, when known. */
  reservationId: z.uuid().nullable().default(null),
  version: z.int().min(1),
});
export type RedeemGiftCardRequest = z.input<typeof RedeemGiftCardRequest>;

const Reason = z.string().trim().min(1).max(300);

/** Undo one redemption. The same business day needs giftcard.redeem; later, giftcard.adjust. */
export const ReverseGiftCardEntryRequest = z.strictObject({
  entryId: z.uuid(),
  reason: Reason,
  version: z.int().min(1),
});
export type ReverseGiftCardEntryRequest = z.infer<typeof ReverseGiftCardEntryRequest>;

export const ExtendGiftCardRequest = z.strictObject({
  expiresOn: LocalDate,
  reason: Reason.nullable().default(null),
  version: z.int().min(1),
});
export type ExtendGiftCardRequest = z.input<typeof ExtendGiftCardRequest>;

export const CancelGiftCardRequest = z.strictObject({ reason: Reason, version: z.int().min(1) });
export type CancelGiftCardRequest = z.infer<typeof CancelGiftCardRequest>;

/**
 * FEAT-025 P1 slice 2: the voucher. "Resend" queues the voucher e-mail to the
 * buyer's address once more (giftcard.sell); the body is empty, the
 * Idempotency-Key makes a double click one e-mail.
 */
export const ResendGiftCardVoucherRequest = z.strictObject({});
export type ResendGiftCardVoucherRequest = z.infer<typeof ResendGiftCardVoucherRequest>;

/** The queued e-mail: where it goes, masked. */
export const GiftCardVoucherQueued = z.object({ toMasked: z.string() });
export type GiftCardVoucherQueued = z.infer<typeof GiftCardVoucherQueued>;

/**
 * The public voucher page `/bon/<token>`: what the holder may see. Never the
 * code, the buyer or the ledger; a cancelled card is 404.
 */
export const PublicVoucher = z.object({
  restaurant: z.string(),
  kind: GiftCardKind,
  productName: z.string(),
  packageGuests: z.int().nullable(),
  packageIncludes: z.string().nullable(),
  currency: z.string(),
  initialCents: z.int(),
  balanceCents: z.int(),
  status: GiftCardStatus,
  expiresOn: LocalDate,
  recipientName: z.string().nullable(),
  message: z.string().nullable(),
  language: Locale,
  /** The booking page of the location that sold it; null when it has none. */
  bookingUrl: z.string().nullable(),
  /** Voucher design (DR-171 e): the product's card colour; null = the page's own accent. */
  designColour: z.string().nullable(),
  /** The product has a clean design image, served at /public/vouchers/<token>/image. */
  hasImage: z.boolean(),
  /**
   * What the page needs for the generated terms (`giftCardTerms`; DR-174 e):
   * the product's validity in months as it stands now, whether the card is
   * valid in every location of the organisation, and whether it was bought
   * online (withdrawal period and e-mail line).
   */
  validityMonths: z.int().nullable(),
  shared: z.boolean(),
  paidOnline: z.boolean(),
  /** The selling location's own terms text, shown after the generated terms; null = none. */
  termsExtra: z.string().nullable(),
});
export type PublicVoucher = z.infer<typeof PublicVoucher>;

/** The line of the reservation editor: the card on this reservation, if any. */
export const ReservationGiftCardLine = z.object({
  line: z.object({ claim: GiftCardClaim, card: GiftCard }).nullable(),
});
export type ReservationGiftCardLine = z.infer<typeof ReservationGiftCardLine>;

/** Release a reserved package (after a no-show the guest may book again): giftcard.redeem. */
export const ReleaseGiftCardClaimRequest = z.strictObject({ version: z.int().min(1) });
export type ReleaseGiftCardClaimRequest = z.infer<typeof ReleaseGiftCardClaimRequest>;

/** A code as typed by a guest or staff: dashes and spaces ignored, case-insensitive. */
export const GiftCardCode = CodeField;

/** The booking widget's code check (rate limited per IP and per location; a miss is counted). */
export const PublicGiftCardCheckRequest = z.strictObject({ code: GiftCardCode });
export type PublicGiftCardCheckRequest = z.input<typeof PublicGiftCardCheckRequest>;

/**
 * What the widget needs to book with the card. A package fixes the
 * reservation type (when it has one) and suggests the party size; a gift card
 * is only noted on the booking. Unknown, used, expired, cancelled, already
 * reserved or valid elsewhere: 404 GIFT_CARD_NOT_FOUND, the same for each.
 */
export const PublicGiftCardCheck = z.object({
  kind: GiftCardKind,
  productName: z.string(),
  packageGuests: z.int().nullable(),
  packageIncludes: z.string().nullable(),
  reservationTypeId: z.uuid().nullable(),
  currency: z.string(),
  balanceCents: z.int(),
  /** The last day it can be used: a package booking must be on or before it. */
  expiresOn: LocalDate,
});
export type PublicGiftCardCheck = z.infer<typeof PublicGiftCardCheck>;
