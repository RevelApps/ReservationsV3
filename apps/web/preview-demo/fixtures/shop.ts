/**
 * DEMO ONLY — the online gift card shop (FEAT-025 P2) in the clickable preview,
 * against the simulated payment provider: no money is ever taken.
 *
 *   GET  /public/shop/:slug                         the shop (open while the location's switch is on)
 *   POST /public/shop/:slug/orders                  a new order; the price comes from the product
 *   GET  /public/shop/:slug/orders/:token           the return page's status
 *   POST /public/shop/:slug/orders/:token/simulate  the test checkout: paid → a card is issued
 *   GET/PUT /orgs/:o/locations/:l/gift-card-shop    the staff switch and the own terms text (DR-174 e)
 *
 * A paid order issues a card with paymentMethod `online`, which then shows in
 * the staff list. The refund of such a card lives with the other card actions
 * in ./gift-cards.ts.
 */
import {
  CreateGiftCardOrderRequest,
  GIFT_CARD_SHOP,
  GiftCardCheckout,
  GiftCardShopSettings,
  PublicGiftCardOrder,
  PublicShop,
  SimulateGiftCardPaymentRequest,
  UpdateGiftCardShopRequest,
  type GiftCardKind,
  type GiftCardProduct,
  type Locale,
  type PublicGiftCardOrderStatus,
} from '@guestit/contracts';
import { type Answer, type Ctx, error, ok, route, SEG, type Route } from '../router';
import { persisted } from '../store';
import { cardStatus, issueOnlineCard, shopProductsAt, voucherTerms } from './gift-cards';
import { LOC_AMERSFOORT, LOC_UTRECHT, nowIso, SLUG_AMERSFOORT, SLUG_UTRECHT } from './ids';

interface Order {
  token: string;
  locationId: string;
  slug: string;
  productId: string;
  kind: GiftCardKind;
  productName: string;
  amountCents: number;
  buyerName: string;
  buyerEmail: string;
  recipientName: string | null;
  message: string | null;
  language: Locale | undefined;
  status: PublicGiftCardOrderStatus;
  cardId: string | null;
  createdAt: string;
}

interface ShopState {
  /** The staff switch per location (version 0 = never saved). */
  switches: Record<string, { enabled: boolean; version: number; termsExtra?: string | null }>;
  orders: Order[];
  /** Idempotency-Key → order token: a repeated Pay answers the same order. */
  keys: Record<string, string>;
}

const state = persisted<ShopState>('shop', () => ({
  switches: {
    [LOC_UTRECHT]: { enabled: true, version: 1, termsExtra: 'Niet inwisselbaar voor contant geld.' },
    [LOC_AMERSFOORT]: { enabled: true, version: 1 },
  },
  orders: [],
  keys: {},
}));

const locationOf = (slug: string) =>
  slug === SLUG_UTRECHT ? LOC_UTRECHT : slug === SLUG_AMERSFOORT ? LOC_AMERSFOORT : null;
const slugOf = (locationId: string) => (locationId === LOC_AMERSFOORT ? SLUG_AMERSFOORT : SLUG_UTRECHT);

function validation(issues: { path: PropertyKey[]; code: string }[]): Answer {
  return error(
    422,
    'VALIDATION_FAILED',
    issues.map((i) => ({ field: i.path.map(String).join('.') || 'body', code: i.code })),
  );
}

function shopProduct(p: GiftCardProduct) {
  return {
    id: p.id,
    kind: p.kind,
    name: p.name,
    description: p.description,
    currency: p.currency,
    amountsCents: p.amountsCents,
    customMinCents: p.customMinCents,
    customMaxCents: p.customMaxCents,
    priceCents: p.priceCents,
    guests: p.guests,
    includes: p.includes,
    validityMonths: p.validityMonths,
    messageEnabled: p.messageEnabled,
    designColour: p.designColour,
    shared: p.shared,
  };
}

function publicShop(ctx: Ctx): Answer {
  const locationId = locationOf(ctx.params[0]!);
  if (!locationId) return error(404, 'NOT_FOUND');
  const open = state.switches[locationId]?.enabled ?? false;
  return ok({
    restaurant: 'De Gouden Lepel',
    open,
    simulated: true,
    currency: 'EUR',
    language: 'nl',
    withdrawalDays: GIFT_CARD_SHOP.withdrawalDays,
    products: open ? shopProductsAt(locationId).map(shopProduct) : [],
    termsExtra: termsOf(locationId),
  });
}

/** The value of an order, from the product only (the backend's saleValue). */
function quote(product: GiftCardProduct, amount: number | undefined): number | Answer {
  if (product.kind === 'package') {
    if (amount !== undefined && amount !== product.priceCents)
      return error(422, 'GIFT_CARD_PACKAGE_WHOLE', [{ field: 'amountCents', code: 'GIFT_CARD_PACKAGE_WHOLE' }]);
    return product.priceCents ?? 0;
  }
  const offered =
    amount !== undefined &&
    (product.amountsCents.includes(amount) ||
      (product.customMinCents !== null &&
        product.customMaxCents !== null &&
        amount >= product.customMinCents &&
        amount <= product.customMaxCents));
  if (!offered)
    return error(422, 'GIFT_CARD_AMOUNT_NOT_OFFERED', [{ field: 'amountCents', code: 'GIFT_CARD_AMOUNT_NOT_OFFERED' }]);
  return amount;
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function createOrder(ctx: Ctx): Answer {
  const slug = ctx.params[0]!;
  const locationId = locationOf(slug);
  if (!locationId) return error(404, 'NOT_FOUND');
  const key = ctx.headers.get('Idempotency-Key') ?? '';
  const repeat = key ? state.orders.find((o) => o.token === state.keys[key]) : undefined;
  if (repeat) return { status: 201, body: checkout(repeat) };
  const parsed = CreateGiftCardOrderRequest.safeParse(ctx.body);
  if (!parsed.success) return validation(parsed.error.issues);
  if (!state.switches[locationId]?.enabled) return error(409, 'GIFT_CARD_SHOP_CLOSED');
  const body = parsed.data;
  const product = shopProductsAt(locationId).find((p) => p.id === body.productId);
  if (!product) return error(404, 'NOT_FOUND');
  const value = quote(product, body.amountCents);
  if (typeof value !== 'number') return value;
  if (!product.messageEnabled && body.message !== null)
    return error(422, 'GIFT_CARD_MESSAGE_OFF', [{ field: 'message', code: 'GIFT_CARD_MESSAGE_OFF' }]);
  const order: Order = {
    token: newToken(),
    locationId,
    slug,
    productId: product.id,
    kind: product.kind,
    productName: product.name,
    amountCents: value,
    buyerName: body.buyerName,
    buyerEmail: body.buyerEmail,
    recipientName: body.recipientName,
    message: body.message,
    language: body.language,
    status: 'open',
    cardId: null,
    createdAt: nowIso(),
  };
  state.orders.push(order);
  if (key) state.keys[key] = order.token;
  return { status: 201, body: checkout(order) };
}

function checkout(order: Order) {
  return {
    orderToken: order.token,
    redirectUrl: `/shop/${order.slug}/order/${order.token}?simulated=1`,
    status: order.status,
  };
}

function mask(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

function publicOrder(order: Order) {
  // A refunded (cancelled) card shows as a cancelled order.
  const status = order.cardId && cardStatus(order.cardId) === 'cancelled' ? 'cancelled' : order.status;
  return {
    status,
    kind: order.kind,
    productName: order.productName,
    currency: 'EUR',
    amountCents: order.amountCents,
    recipientName: order.recipientName,
    emailMasked: mask(order.buyerEmail),
    simulated: true,
  };
}

const orderOf = (ctx: Ctx) => state.orders.find((o) => o.slug === ctx.params[0] && o.token === ctx.params[1]);

function simulate(ctx: Ctx): Answer {
  const order = orderOf(ctx);
  if (!order) return error(404, 'NOT_FOUND');
  const parsed = SimulateGiftCardPaymentRequest.safeParse(ctx.body);
  if (!parsed.success) return validation(parsed.error.issues);
  if (order.status === 'open') {
    if (parsed.data.outcome === 'cancelled') {
      order.status = 'cancelled';
    } else {
      order.cardId = issueOnlineCard(order.locationId, order.productId, order.amountCents, order);
      order.status = 'issued';
    }
  }
  return ok(publicOrder(order));
}

/** The location's own terms text (DR-174 e); older saved demo state has none. */
const termsOf = (locationId: string) => state.switches[locationId]?.termsExtra ?? null;
voucherTerms.extraOf = termsOf;

function settings(locationId: string) {
  const own = state.switches[locationId] ?? { enabled: false, version: 0 };
  return {
    enabled: own.enabled,
    version: own.version,
    available: true,
    provider: 'simulated' as const,
    simulated: true,
    shopUrl: `${location.origin}/shop/${slugOf(locationId)}`,
    termsExtra: termsOf(locationId),
    // DR-171 j: the demo runs on the simulated provider, so no PAY. sales location and no PAY. test mode.
    paynlServiceId: null,
    paynlUsesDefault: false,
    testMode: false,
  };
}

const SETTINGS = `/orgs/${SEG}/locations/${SEG}/gift-card-shop`;
const SHOP = `/public/shop/${SEG}`;

export const shopRoutes: Route[] = [
  route('GET', SHOP, publicShop, PublicShop),
  route('POST', `${SHOP}/orders`, createOrder, GiftCardCheckout),
  route(
    'GET',
    `${SHOP}/orders/${SEG}`,
    (ctx) => {
      const order = orderOf(ctx);
      return order ? ok(publicOrder(order)) : error(404, 'NOT_FOUND');
    },
    PublicGiftCardOrder,
  ),
  route('POST', `${SHOP}/orders/${SEG}/simulate`, simulate, PublicGiftCardOrder),
  route('GET', SETTINGS, (ctx) => ok(settings(ctx.params[1]!)), GiftCardShopSettings),
  route(
    'PUT',
    SETTINGS,
    (ctx) => {
      const locationId = ctx.params[1]!;
      const parsed = UpdateGiftCardShopRequest.safeParse(ctx.body);
      if (!parsed.success) return validation(parsed.error.issues);
      const own = state.switches[locationId] ?? { enabled: false, version: 0 };
      if (parsed.data.version !== own.version) return error(409, 'STALE_VERSION');
      // Left out = unchanged; trimmed, empty is none (the backend's termsExtraOf).
      const text =
        parsed.data.termsExtra === undefined ? (own.termsExtra ?? null) : (parsed.data.termsExtra?.trim() ?? '');
      state.switches[locationId] = {
        enabled: parsed.data.enabled,
        version: own.version + 1,
        termsExtra: text === null || text === '' ? null : text,
      };
      return ok(settings(locationId));
    },
    GiftCardShopSettings,
  ),
];
