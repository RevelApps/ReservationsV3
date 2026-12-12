/**
 * DEMO ONLY — gift cards and packages of the clickable preview (FEAT-025 P1),
 * with made-up Dutch data. The rules follow the contract and the server
 * loosely (balance from the ledger, a package used whole, undo with a reason);
 * this is not the server and decides nothing for production.
 */
import {
  CreateGiftCardProductRequest,
  formatGiftCardCode,
  GIFT_CARD_SHOP,
  GIFT_CARD_CODE_ALPHABET,
  type GiftCard,
  type GiftCardClaim,
  GiftCardDetail,
  type GiftCardEntry,
  type GiftCardEntryKind,
  GiftCardList,
  GiftCardProduct,
  GiftCardProductList,
  GiftCardProductTypeLink,
  GiftCardVoucherQueued,
  normaliseGiftCardCode,
  PublicGiftCardCheck,
  PublicVoucher,
  RefundGiftCardRequest,
  ReservationGiftCardLine,
  SellGiftCardRequest,
  SoldGiftCard,
  UpdateGiftCardProductRequest,
  UpdateGiftCardProductTypeLinkRequest,
  WidgetAssetList,
  WidgetAssetUploadResult,
} from '@guestit/contracts';
import { type Answer, type Ctx, error, ok, route, SEG, type Route } from '../router';
import { persisted } from '../store';
import {
  addDays,
  addMonths,
  ASSET_DISH,
  ASSET_TERRACE,
  ASSET_WINE,
  demoId,
  freshId,
  LOC_AMERSFOORT,
  LOC_UTRECHT,
  nowIso,
  rel,
  relAt,
  RES_NOTED,
  RES_PACKAGE,
  RT_CHEF,
  RT_KERST,
  SLUG_AMERSFOORT,
  SLUG_UTRECHT,
  today,
  USER,
} from './ids';
import { bytes, demoVoucherPdf, PHOTO_PNG } from './images';

// ── Products ──────────────────────────────────────────────────────────────

export const P_GIFT = demoId(0xd0, 1);
export const P_CHEF = demoId(0xd0, 2);
export const P_KERST = demoId(0xd0, 3);
export const P_SHARED = demoId(0xd0, 4);
export const P_AMERSFOORT = demoId(0xd0, 5);
/** DR-174 h: a shared package whose locations may link their own reservation type (Utrecht: Chef’s menu). */
export const P_TASTING = demoId(0xd0, 6);

interface ProductRecord {
  product: GiftCardProduct;
  /** The location that sells it; null for HQ's shared products. */
  locationId: string | null;
}

const base = (): Omit<GiftCardProduct, 'id' | 'kind' | 'name' | 'position'> => ({
  description: null,
  currency: 'EUR',
  amountsCents: [],
  customMinCents: null,
  customMaxCents: null,
  priceCents: null,
  guests: null,
  includes: null,
  validityMonths: 12,
  reservationTypeId: null,
  expiryReminder: true,
  designColour: null,
  designImageId: null,
  messageEnabled: true,
  shared: false,
  locationsMayLinkType: false,
  active: true,
  version: 1,
  updatedAt: relAt(-60, '10:00'),
});

function seedProducts(): ProductRecord[] {
  return [
    {
      locationId: LOC_UTRECHT,
      product: {
        ...base(),
        id: P_GIFT,
        kind: 'gift_card',
        name: 'Cadeaubon',
        description: 'Te besteden aan alles op de kaart, in één keer of in delen.',
        amountsCents: [2500, 5000, 7500, 10000],
        customMinCents: 1000,
        customMaxCents: 25000,
        designColour: '#8C2F39',
        designImageId: ASSET_DISH,
        position: 0,
      },
    },
    {
      locationId: LOC_UTRECHT,
      product: {
        ...base(),
        id: P_CHEF,
        kind: 'package',
        name: 'Chef’s menu met wijn voor twee',
        description: 'Een avond aan tafel bij de chef.',
        priceCents: 17900,
        guests: 2,
        includes: 'Vijf gangen, bijpassende wijnen, water en koffie',
        reservationTypeId: RT_CHEF,
        designColour: '#2F4B3A',
        designImageId: ASSET_WINE,
        position: 1,
      },
    },
    {
      locationId: LOC_UTRECHT,
      product: {
        ...base(),
        id: P_KERST,
        kind: 'package',
        name: 'Kerstarrangement',
        description: 'Kerstdiner in vier gangen.',
        priceCents: 29600,
        guests: 4,
        includes: 'Viergangen kerstdiner met wijnarrangement',
        reservationTypeId: RT_KERST,
        validityMonths: 3,
        designColour: '#7A1F2B',
        designImageId: ASSET_TERRACE,
        position: 2,
      },
    },
    {
      locationId: null,
      product: {
        ...base(),
        id: P_SHARED,
        kind: 'gift_card',
        name: 'Groepsbon alle vestigingen',
        description: 'Geldig in Utrecht en Amersfoort.',
        amountsCents: [5000, 10000, 15000],
        validityMonths: 24,
        designColour: '#1F3A5F',
        shared: true,
        position: 0,
      },
    },
    {
      locationId: null,
      product: {
        ...base(),
        id: P_TASTING,
        kind: 'package',
        name: 'Proeverij alle vestigingen',
        description: 'Een proeverij van de chef, in Utrecht of Amersfoort.',
        priceCents: 9800,
        guests: 2,
        includes: 'Zeven kleine gerechten met bijpassende wijnen',
        validityMonths: 12,
        designColour: '#4A3B6B',
        shared: true,
        locationsMayLinkType: true,
        position: 1,
      },
    },
    {
      locationId: LOC_AMERSFOORT,
      product: {
        ...base(),
        id: P_AMERSFOORT,
        kind: 'gift_card',
        name: 'Cadeaubon',
        amountsCents: [2500, 5000, 10000],
        customMinCents: 1000,
        customMaxCents: 20000,
        position: 0,
      },
    },
  ];
}

// ── Cards ─────────────────────────────────────────────────────────────────

interface StoredCard {
  detail: GiftCardDetail;
  /** The full code (normalised); the API never returns it after the sale. */
  code: string;
  /** The link token of the public voucher page /bon/<token>. */
  token: string;
  /** The voucher design at the sale. */
  designColour: string | null;
  hasImage: boolean;
}

interface State {
  products: ProductRecord[];
  cards: StoredCard[];
  /** Idempotency-Key → card id: a repeated sale answers the same card without the code. */
  sales: Record<string, string>;
  assets: {
    id: string;
    contentType: 'image/jpeg' | 'image/png' | 'image/webp';
    sizeBytes: number;
    createdAt: string;
  }[];
  /** DR-174 h: `<productId>:<locationId>` → the type that location linked to a shared package. */
  typeLinks?: Record<string, { reservationTypeId: string | null; version: number }>;
}

type Op =
  | { kind: 'redeem'; cents: number; days: number; at: string; reservationId?: string }
  | { kind: 'reverse'; days: number; at: string; reason: string }
  | { kind: 'expire'; days: number }
  | { kind: 'cancel'; days: number; reason: string }
  | { kind: 'extend'; days: number; to: number; reason: string };

interface Seed {
  n: number;
  product: string;
  cents: number;
  issued: number;
  buyer: string;
  email?: string;
  recipient?: string;
  message?: string;
  pay: GiftCardDetail['paymentMethod'];
  ops?: Op[];
  code?: string;
  /** Override the expiry (days from today). */
  expires?: number;
  location?: string;
}

const tokenOf = (n: number) => `DemoBonDeGoudenLepel${String(n).padStart(3, '0')}`.padEnd(43, 'x');

const ACTORS = ['Sanne Bakker', 'Joris Willems', 'Fatima El Amrani', 'Ruben de Graaf'];

function entry(
  card: GiftCardDetail,
  kind: GiftCardEntryKind,
  amountCents: number,
  occurredAt: string,
  extra: Partial<GiftCardEntry> = {},
): GiftCardEntry {
  const balanceAfterCents = card.balanceCents + amountCents;
  const made: GiftCardEntry = {
    id: freshId(0xe0),
    kind,
    amountCents,
    balanceAfterCents,
    businessDate: occurredAt.slice(0, 10),
    locationId: card.locationId,
    reservationId: null,
    reversesEntryId: null,
    reversedByEntryId: null,
    reason: null,
    expiresOn: null,
    actorUserId: USER,
    actorName: ACTORS[card.entries.length % ACTORS.length] ?? 'Sanne Bakker',
    occurredAt,
    ...extra,
  };
  card.entries.push(made);
  card.balanceCents = balanceAfterCents;
  card.version += 1;
  return made;
}

function settle(card: GiftCardDetail) {
  if (card.status === 'active' && card.balanceCents === 0) card.status = 'used';
  if (card.status === 'used' && card.balanceCents > 0) card.status = 'active';
}

function seedCard(products: ProductRecord[], seed: Seed): StoredCard {
  const record = products.find((p) => p.product.id === seed.product)!;
  const p = record.product;
  const issuedOn = rel(seed.issued);
  const issuedAt = relAt(seed.issued, '14:30');
  const code = normaliseGiftCardCode(seed.code ?? randomCode());
  const detail: GiftCardDetail = {
    id: demoId(0xc0, seed.n),
    kind: p.kind,
    productId: p.id,
    productName: p.name,
    codeLast4: code.slice(-4),
    status: 'active',
    currency: 'EUR',
    initialCents: seed.cents,
    balanceCents: 0,
    issuedOn,
    expiresOn: seed.expires !== undefined ? rel(seed.expires) : addMonths(issuedOn, p.validityMonths),
    buyerName: seed.buyer,
    recipientName: seed.recipient ?? null,
    language: 'nl',
    shared: p.shared,
    locationId: seed.location ?? LOC_UTRECHT,
    version: 0,
    createdAt: issuedAt,
    buyerEmail: seed.email ?? null,
    message: seed.message ?? null,
    packageGuests: p.guests,
    packageIncludes: p.includes,
    paymentMethod: seed.pay,
    entries: [],
    claims: [],
  };
  // A card from the online shop is issued by the system once the payment is in.
  entry(detail, 'issue', seed.cents, issuedAt, seed.pay === 'online' ? { actorUserId: null, actorName: null } : {});
  for (const op of seed.ops ?? []) {
    if (op.kind === 'redeem') {
      entry(detail, 'redeem', -op.cents, relAt(op.days, op.at), { reservationId: op.reservationId ?? null });
    } else if (op.kind === 'reverse') {
      const target = [...detail.entries].reverse().find((e) => e.kind === 'redeem' && !e.reversedByEntryId)!;
      const made = entry(detail, 'reverse', -target.amountCents, relAt(op.days, op.at), {
        reversesEntryId: target.id,
        reason: op.reason,
      });
      target.reversedByEntryId = made.id;
    } else if (op.kind === 'expire') {
      entry(detail, 'expire', -detail.balanceCents, relAt(op.days, '00:05'), { actorUserId: null, actorName: null });
      detail.status = 'expired';
    } else if (op.kind === 'cancel') {
      entry(detail, 'cancel', -detail.balanceCents, relAt(op.days, '11:20'), { reason: op.reason });
      detail.status = 'cancelled';
    } else {
      // Extending an expired card gives back what its expiry wrote off.
      const back =
        detail.status === 'expired'
          ? -([...detail.entries].reverse().find((e) => e.kind === 'expire')?.amountCents ?? 0)
          : 0;
      entry(detail, 'extend', back, relAt(op.days, '16:00'), { expiresOn: rel(op.to), reason: op.reason });
      detail.expiresOn = rel(op.to);
      if (detail.status === 'expired') detail.status = 'active';
    }
  }
  settle(detail);
  return {
    detail,
    code,
    token: tokenOf(seed.n),
    designColour: p.designColour,
    hasImage: p.designImageId !== null,
  };
}

function seedCards(products: ProductRecord[]): StoredCard[] {
  const seeds: Seed[] = [
    {
      n: 1,
      product: P_GIFT,
      cents: 5000,
      issued: -10,
      buyer: 'Anna de Boer',
      email: 'anna.deboer@example.invalid',
      recipient: 'Sanne Vermeer',
      message: 'Gefeliciteerd met je nieuwe baan! Geniet ervan.',
      pay: 'card',
      code: 'ABCD-EFGH-JKLM-NPQR',
      ops: [{ kind: 'redeem', cents: 2000, days: -4, at: '20:45' }],
    },
    {
      n: 2,
      product: P_GIFT,
      cents: 10000,
      issued: -6,
      buyer: 'Bouwbedrijf Van Dijk BV',
      email: 'administratie@vandijk.example.invalid',
      pay: 'invoice',
    },
    {
      n: 3,
      product: P_GIFT,
      cents: 2500,
      issued: -40,
      buyer: 'Mark Visser',
      recipient: 'Ilse Visser',
      pay: 'cash',
      ops: [{ kind: 'redeem', cents: 2500, days: -21, at: '19:30' }],
    },
    {
      n: 4,
      product: P_GIFT,
      cents: 7500,
      issued: -370,
      buyer: 'Petra Smit',
      recipient: 'Kees Smit',
      pay: 'till',
      expires: -5,
      ops: [
        { kind: 'redeem', cents: 3000, days: -200, at: '13:10' },
        { kind: 'expire', days: -4 },
      ],
    },
    {
      n: 5,
      product: P_GIFT,
      cents: 5000,
      issued: -12,
      buyer: 'Tom Hendriks',
      email: 'tom.hendriks@example.invalid',
      pay: 'card',
      ops: [{ kind: 'cancel', days: -11, reason: 'Dubbel verkocht aan de kassa' }],
    },
    {
      n: 6,
      product: P_GIFT,
      cents: 4000,
      issued: -2,
      buyer: 'Yara Mulder',
      email: 'yara.mulder@example.invalid',
      recipient: 'Lotte Jansen',
      message: 'Fijne verjaardag, Lot! Tot snel aan tafel.',
      pay: 'card',
    },
    {
      n: 7,
      product: P_GIFT,
      cents: 7500,
      issued: -55,
      buyer: 'Erik Bos',
      recipient: 'Marieke Bos',
      pay: 'till',
      ops: [
        { kind: 'redeem', cents: 4250, days: -30, at: '21:05' },
        { kind: 'redeem', cents: 2000, days: -9, at: '20:10' },
        { kind: 'reverse', days: -9, at: '20:14', reason: 'Verkeerd bedrag aangeslagen' },
        { kind: 'redeem', cents: 2000, days: -9, at: '20:16' },
        { kind: 'redeem', cents: 50, days: -1, at: '22:00' },
      ],
    },
    {
      n: 8,
      product: P_SHARED,
      cents: 15000,
      issued: -20,
      buyer: 'Stichting Vrienden van het Huis',
      email: 'bestuur@vriendenvanhethuis.example.invalid',
      recipient: 'Team Utrecht',
      pay: 'invoice',
      ops: [{ kind: 'redeem', cents: 6200, days: -13, at: '19:50' }],
    },
    {
      n: 9,
      product: P_GIFT,
      cents: 5000,
      issued: -3,
      buyer: 'Noor Dekker',
      email: 'noor.dekker@example.invalid',
      recipient: 'Daan Dekker',
      pay: 'card',
      code: 'CADE-AUBO-N50E-URO2',
    },
    {
      n: 10,
      product: P_CHEF,
      cents: 17900,
      issued: -15,
      buyer: 'Willem van Leeuwen',
      email: 'willem.vanleeuwen@example.invalid',
      recipient: 'Hanna en Bas',
      message: 'Proost op jullie jubileum!',
      pay: 'card',
    },
    {
      n: 11,
      product: P_CHEF,
      cents: 17900,
      issued: -80,
      buyer: 'Laura Peters',
      recipient: 'Jeroen Peters',
      pay: 'till',
      ops: [{ kind: 'redeem', cents: 17900, days: -25, at: '19:15' }],
    },
    {
      n: 12,
      product: P_KERST,
      cents: 29600,
      issued: -8,
      buyer: 'Familie Koster',
      email: 'koster@example.invalid',
      recipient: 'Familie Koster',
      pay: 'card',
      code: 'KERS-TARR-ANGE-MENT',
    },
    {
      n: 13,
      product: P_GIFT,
      cents: 2500,
      issued: -400,
      buyer: 'Sem Vos',
      pay: 'cash',
      expires: -35,
      ops: [
        { kind: 'expire', days: -34 },
        { kind: 'extend', days: -1, to: 60, reason: 'Gast was lang ziek; uit coulance verlengd' },
      ],
    },
    {
      n: 14,
      product: P_GIFT,
      cents: 15000,
      issued: -1,
      buyer: 'Iris van den Berg',
      email: 'iris.vandenberg@example.invalid',
      recipient: 'Collega’s van de afdeling',
      message: 'Bedankt voor een geweldig jaar!',
      pay: 'card',
    },
    {
      n: 15,
      product: P_AMERSFOORT,
      cents: 5000,
      issued: -7,
      buyer: 'Rik Brouwer',
      pay: 'card',
      location: LOC_AMERSFOORT,
    },
    {
      // Bought in the online shop three days ago and unused: "Terugbetalen" can be tried at once.
      n: 16,
      product: P_GIFT,
      cents: 5000,
      issued: -3,
      buyer: 'Lisa Vos',
      email: 'lisa.vos@example.invalid',
      recipient: 'Mama',
      message: 'Fijne verjaardag!',
      pay: 'online',
    },
  ];
  const cards = seeds.map((s) => seedCard(products, s));
  // Today's bookings: the chef's menu reserved for a reservation, and card 1 noted on another.
  claim(cards, demoId(0xc0, 10), RES_PACKAGE, 'package', 'reserved', relAt(-5, '18:12'));
  claim(cards, demoId(0xc0, 1), RES_NOTED, 'gift_card', 'noted', relAt(-2, '09:40'));
  return cards;
}

function claim(
  cards: StoredCard[],
  cardId: string,
  reservationId: string,
  kind: GiftCardClaim['kind'],
  status: GiftCardClaim['status'],
  createdAt: string,
) {
  const card = cards.find((c) => c.detail.id === cardId)!;
  card.detail.claims.push({ id: freshId(0xcc), reservationId, giftCardId: cardId, kind, status, createdAt });
}

function randomCode(): string {
  const random = crypto.getRandomValues(new Uint8Array(16));
  return [...random].map((b) => GIFT_CARD_CODE_ALPHABET[b % GIFT_CARD_CODE_ALPHABET.length]).join('');
}

const state = persisted<State>('gift-cards', () => {
  const products = seedProducts();
  return {
    products,
    cards: seedCards(products),
    sales: {},
    assets: [ASSET_TERRACE, ASSET_DISH, ASSET_WINE].map((id, i) => ({
      id,
      contentType: 'image/png' as const,
      sizeBytes: 182_000 + i * 21_000,
      createdAt: relAt(-90 + i, '11:00'),
    })),
    typeLinks: { [`${P_TASTING}:${LOC_UTRECHT}`]: { reservationTypeId: RT_CHEF, version: 1 } },
  };
});

/** DR-174 h: the type links (a tab saved before they existed starts with none). */
const typeLinks = () => (state.typeLinks ??= {});

// ── Reads used by other fixtures ──────────────────────────────────────────

const summary = (d: GiftCardDetail): GiftCard => ({
  id: d.id,
  kind: d.kind,
  productId: d.productId,
  productName: d.productName,
  codeLast4: d.codeLast4,
  status: d.status,
  currency: d.currency,
  initialCents: d.initialCents,
  balanceCents: d.balanceCents,
  issuedOn: d.issuedOn,
  expiresOn: d.expiresOn,
  buyerName: d.buyerName,
  recipientName: d.recipientName,
  language: d.language,
  shared: d.shared,
  locationId: d.locationId,
  version: d.version,
  createdAt: d.createdAt,
});

/** A card visible at a location: sold there, or a shared card. */
const visibleAt = (card: StoredCard, locationId: string) => card.detail.locationId === locationId || card.detail.shared;

export const allCards = (): GiftCardDetail[] => state.cards.map((c) => c.detail);
export const allProducts = (): GiftCardProduct[] => state.products.map((p) => p.product);

function productsAt(locationId: string): GiftCardProduct[] {
  return state.products
    .filter((p) => p.locationId === locationId || p.locationId === null)
    .map((p) => p.product)
    .sort((a, b) => Number(a.shared) - Number(b.shared) || a.position - b.position);
}

/** The voucher design of a product at a sale. */
function designOf(product: GiftCardProduct) {
  return { designColour: product.designColour, hasImage: product.designImageId !== null };
}

// ── Validation answers ────────────────────────────────────────────────────

function validation(issues: { path: PropertyKey[]; code: string }[]): Answer {
  return error(
    422,
    'VALIDATION_FAILED',
    issues.map((i) => ({
      field: i.path.map(String).join('.') || 'body',
      code: i.code === 'custom' ? 'invalid' : i.code,
    })),
  );
}

// ── Handlers ──────────────────────────────────────────────────────────────

const find = (id: string) => state.cards.find((c) => c.detail.id === id);

function list(ctx: Ctx): Answer {
  const locationId = ctx.params[1]!;
  const q = ctx.query.get('q')?.trim().toLowerCase();
  const status = ctx.query.get('status');
  const kind = ctx.query.get('kind');
  const productId = ctx.query.get('productId');
  const month = today().slice(0, 7);
  const here = state.cards.filter((c) => c.detail.locationId === locationId);
  const items = state.cards
    .filter((c) => visibleAt(c, locationId))
    .map((c) => c.detail)
    .filter((d) => (kind ? d.kind === kind : true))
    .filter((d) => (status ? d.status === status : true))
    .filter((d) => (productId ? d.productId === productId : true))
    .filter((d) =>
      q
        ? d.codeLast4.toLowerCase().includes(q) ||
          d.buyerName.toLowerCase().includes(q) ||
          (d.recipientName ?? '').toLowerCase().includes(q)
        : true,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(summary);
  const redeemedMonthCents = state.cards
    .flatMap((c) => c.detail.entries)
    .filter((e) => e.locationId === locationId && e.businessDate.startsWith(month))
    .reduce((sum, e) => sum + (e.kind === 'redeem' ? -e.amountCents : e.kind === 'reverse' ? -e.amountCents : 0), 0);
  return ok({
    items,
    nextCursor: null,
    totals: {
      currency: 'EUR',
      soldMonthCents: here
        .filter((c) => c.detail.issuedOn.startsWith(month))
        .reduce((sum, c) => sum + c.detail.initialCents, 0),
      redeemedMonthCents,
      outstandingCents: here
        .filter((c) => c.detail.status === 'active')
        .reduce((sum, c) => sum + c.detail.balanceCents, 0),
    },
  });
}

function sell(ctx: Ctx): Answer {
  const locationId = ctx.params[1]!;
  const parsed = SellGiftCardRequest.safeParse(ctx.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const body = parsed.data;
  const key = ctx.headers.get('Idempotency-Key') ?? '';
  const repeat = key ? state.sales[key] : undefined;
  if (repeat) {
    const card = find(repeat);
    if (card) return ok({ code: null, card: card.detail });
  }
  const product = productsAt(locationId).find((p) => p.id === body.productId);
  if (!product) return error(404, 'NOT_FOUND');
  if (!product.active) return error(409, 'GIFT_CARD_PRODUCT_INACTIVE');
  let cents: number;
  if (product.kind === 'package') {
    cents = product.priceCents ?? 0;
  } else {
    const amount = body.amountCents ?? 0;
    const fixed = product.amountsCents.includes(amount);
    const free =
      product.customMinCents !== null &&
      product.customMaxCents !== null &&
      amount >= product.customMinCents &&
      amount <= product.customMaxCents;
    if (!fixed && !free) return error(409, 'GIFT_CARD_AMOUNT_NOT_OFFERED');
    cents = amount;
  }
  const { detail, code } = issueCard(product, locationId, cents, body, body.paymentMethod);
  if (key) state.sales[key] = detail.id;
  return { status: 201, body: { code: formatGiftCardCode(code), card: detail } };
}

interface Buyer {
  buyerName: string;
  buyerEmail: string | null;
  recipientName: string | null;
  message: string | null;
  language?: GiftCardDetail['language'] | undefined;
}

/** A new card with its issue entry, at the counter or (paymentMethod `online`) from the shop. */
function issueCard(
  product: GiftCardProduct,
  locationId: string,
  cents: number,
  buyer: Buyer,
  paymentMethod: GiftCardDetail['paymentMethod'],
): StoredCard {
  const code = randomCode();
  const issuedOn = today();
  const at = nowIso();
  const detail: GiftCardDetail = {
    id: freshId(0xc0),
    kind: product.kind,
    productId: product.id,
    productName: product.name,
    codeLast4: code.slice(-4),
    status: 'active',
    currency: 'EUR',
    initialCents: cents,
    balanceCents: 0,
    issuedOn,
    expiresOn: addMonths(issuedOn, product.validityMonths),
    buyerName: buyer.buyerName,
    recipientName: buyer.recipientName,
    language: buyer.language ?? 'nl',
    shared: product.shared,
    locationId,
    version: 0,
    createdAt: at,
    buyerEmail: buyer.buyerEmail,
    message: product.messageEnabled ? buyer.message : null,
    packageGuests: product.guests,
    packageIncludes: product.includes,
    paymentMethod,
    entries: [],
    claims: [],
  };
  const online = paymentMethod === 'online';
  entry(detail, 'issue', cents, at, online ? { actorUserId: null, actorName: null } : { actorName: 'Sanne Bakker' });
  const token = `DemoBon${freshId(0).slice(-12)}`.padEnd(43, 'x');
  const stored = { detail, code, token, ...designOf(product) };
  state.cards.push(stored);
  return stored;
}

// ── The online shop's side (fixtures/shop.ts) ─────────────────────────────

/** The products on sale in a location's shop: its own active ones and the shared ones. */
export const shopProductsAt = (locationId: string): GiftCardProduct[] => productsAt(locationId).filter((p) => p.active);

/** Issues the card of a paid shop order; answers its id. */
export function issueOnlineCard(locationId: string, productId: string, cents: number, buyer: Buyer): string {
  const product = state.products.find((p) => p.product.id === productId)!.product;
  return issueCard(product, locationId, cents, buyer, 'online').detail.id;
}

/** A card's status, for the order page of the shop (a refunded card shows as cancelled there). */
export const cardStatus = (id: string) => find(id)?.detail.status ?? null;

/**
 * Refund of a card bought online (FEAT-025 P2), as the backend's rules: online
 * and sold here, active, unused, within the withdrawal period; the card is
 * then cancelled with the reason.
 */
function refund(ctx: Ctx): Answer {
  const card = find(ctx.params[2]!);
  if (!card) return error(404, 'NOT_FOUND');
  const parsed = RefundGiftCardRequest.safeParse(ctx.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const d = card.detail;
  if (d.paymentMethod !== 'online' || d.locationId !== ctx.params[1]) return error(409, 'GIFT_CARD_NOT_ONLINE');
  if (d.status !== 'active') return error(409, 'GIFT_CARD_NOT_ACTIVE');
  const used = d.entries.some((e) => e.kind === 'redeem' || e.kind === 'reverse');
  if (used || d.claims.some((c) => c.status === 'reserved') || d.balanceCents !== d.initialCents)
    return error(409, 'GIFT_CARD_REFUND_USED');
  if (addDays(d.issuedOn, GIFT_CARD_SHOP.withdrawalDays) < today()) return error(409, 'GIFT_CARD_REFUND_PERIOD_OVER');
  entry(d, 'cancel', -d.balanceCents, nowIso(), { reason: parsed.data.reason, actorName: 'Sanne Bakker' });
  d.status = 'cancelled';
  return ok(d);
}

function lookup(ctx: Ctx): Answer {
  const locationId = ctx.params[1]!;
  const body = (ctx.body ?? {}) as { code?: string; token?: string };
  const card = state.cards.find((c) =>
    body.token ? c.token === body.token : c.code === normaliseGiftCardCode(body.code ?? ''),
  );
  if (!card || !visibleAt(card, locationId)) return error(404, 'GIFT_CARD_NOT_FOUND');
  return ok(card.detail);
}

function usable(card: GiftCardDetail): Answer | null {
  if (card.status === 'expired') return error(409, 'GIFT_CARD_EXPIRED');
  if (card.status !== 'active') return error(409, 'GIFT_CARD_NOT_ACTIVE');
  return null;
}

function redeem(ctx: Ctx): Answer {
  const card = find(ctx.params[2]!);
  if (!card) return error(404, 'NOT_FOUND');
  const d = card.detail;
  const refused = usable(d);
  if (refused) return refused;
  const body = (ctx.body ?? {}) as { amountCents?: number; reservationId?: string | null };
  const reservationId = body.reservationId ?? null;
  let cents: number;
  if (d.kind === 'package') {
    if (body.amountCents !== undefined && body.amountCents !== d.balanceCents)
      return error(409, 'GIFT_CARD_PACKAGE_WHOLE');
    cents = d.balanceCents;
  } else {
    cents = body.amountCents ?? 0;
    if (cents < 1) return validation([{ path: ['amountCents'], code: 'too_small' }]);
    if (cents > d.balanceCents) return error(409, 'GIFT_CARD_BALANCE_TOO_LOW');
  }
  entry(d, 'redeem', -cents, nowIso(), { reservationId, locationId: ctx.params[1]!, actorName: 'Sanne Bakker' });
  for (const c of d.claims) {
    if (c.status === 'reserved' && (reservationId === null || c.reservationId === reservationId)) c.status = 'redeemed';
  }
  settle(d);
  return ok(d);
}

function reverse(ctx: Ctx): Answer {
  const card = find(ctx.params[2]!);
  if (!card) return error(404, 'NOT_FOUND');
  const d = card.detail;
  const body = (ctx.body ?? {}) as { entryId?: string; reason?: string };
  if (!body.reason?.trim()) return validation([{ path: ['reason'], code: 'too_small' }]);
  const target = d.entries.find((e) => e.id === body.entryId);
  if (!target || target.kind !== 'redeem' || target.reversedByEntryId || d.status === 'cancelled')
    return error(409, 'GIFT_CARD_ENTRY_NOT_REVERSIBLE');
  const made = entry(d, 'reverse', -target.amountCents, nowIso(), {
    reversesEntryId: target.id,
    reason: body.reason.trim(),
    locationId: ctx.params[1]!,
    actorName: 'Sanne Bakker',
  });
  target.reversedByEntryId = made.id;
  if (d.kind === 'package') {
    const used = d.claims.find((c) => c.status === 'redeemed');
    if (used) used.status = 'reserved';
  }
  settle(d);
  return ok(d);
}

function extend(ctx: Ctx): Answer {
  const card = find(ctx.params[2]!);
  if (!card) return error(404, 'NOT_FOUND');
  const d = card.detail;
  const body = (ctx.body ?? {}) as { expiresOn?: string; reason?: string | null };
  if (d.status === 'cancelled' || d.status === 'used') return error(409, 'GIFT_CARD_NOT_EXTENDABLE');
  if (!body.expiresOn || body.expiresOn <= d.expiresOn || body.expiresOn <= today())
    return error(409, 'GIFT_CARD_EXPIRY_NOT_LATER');
  // An expired card gets back what its expiry wrote off.
  const written =
    d.status === 'expired' ? -([...d.entries].reverse().find((e) => e.kind === 'expire')?.amountCents ?? 0) : 0;
  entry(d, 'extend', written, nowIso(), {
    expiresOn: body.expiresOn,
    reason: body.reason?.trim() || null,
    actorName: 'Sanne Bakker',
  });
  d.expiresOn = body.expiresOn;
  if (d.status === 'expired') d.status = d.balanceCents > 0 ? 'active' : 'used';
  return ok(d);
}

function cancel(ctx: Ctx): Answer {
  const card = find(ctx.params[2]!);
  if (!card) return error(404, 'NOT_FOUND');
  const d = card.detail;
  const body = (ctx.body ?? {}) as { reason?: string };
  if (!body.reason?.trim()) return validation([{ path: ['reason'], code: 'too_small' }]);
  if (d.status === 'cancelled') return error(409, 'GIFT_CARD_NOT_ACTIVE');
  entry(d, 'cancel', -d.balanceCents, nowIso(), { reason: body.reason.trim(), actorName: 'Sanne Bakker' });
  d.status = 'cancelled';
  for (const c of d.claims) if (c.status === 'reserved') c.status = 'released';
  return ok(d);
}

function release(ctx: Ctx): Answer {
  const card = find(ctx.params[2]!);
  if (!card) return error(404, 'NOT_FOUND');
  const found = card.detail.claims.find((c) => c.id === ctx.params[3]);
  if (!found || found.status !== 'reserved') return error(409, 'GIFT_CARD_CLAIM_NOT_RESERVED');
  found.status = 'released';
  card.detail.version += 1;
  return ok(card.detail);
}

function resend(ctx: Ctx): Answer {
  const card = find(ctx.params[2]!);
  if (!card) return error(404, 'NOT_FOUND');
  const email = card.detail.buyerEmail;
  if (!email) return error(409, 'GIFT_CARD_NO_EMAIL');
  const [name, domain] = email.split('@');
  return ok({ toMasked: `${(name ?? '').slice(0, 1)}•••@${domain ?? ''}` });
}

function pdf(ctx: Ctx): Answer {
  const card = find(ctx.params[2]!);
  if (!card) return error(404, 'NOT_FOUND');
  const d = card.detail;
  const euros = (d.balanceCents / 100).toFixed(2).replace('.', ',');
  return {
    status: 200,
    raw: demoVoucherPdf([
      'VOORBEELD - geen echte bon',
      `De Gouden Lepel - ${d.productName}`,
      `Saldo: EUR ${euros}`,
      `Geldig tot en met ${d.expiresOn}`,
      d.recipientName ? `Voor: ${d.recipientName}` : 'Voor: -',
      'Code: wordt alleen bij de verkoop getoond',
    ]),
    contentType: 'application/pdf',
    headers: { 'Content-Disposition': `attachment; filename="cadeaubon-${d.codeLast4}.pdf"` },
  };
}

function reservationLine(ctx: Ctx): Answer {
  const reservationId = ctx.params[2]!;
  for (const card of state.cards) {
    const found = [...card.detail.claims].reverse().find((c) => c.reservationId === reservationId);
    if (found) return ok({ line: { claim: found, card: summary(card.detail) } });
  }
  return ok({ line: null });
}

// Products ------------------------------------------------------------------

function productList(locationId: string | null): Answer {
  return ok({ items: locationId ? productsAt(locationId) : allProducts().filter((p) => p.shared) });
}

function createProduct(ctx: Ctx, locationId: string | null): Answer {
  const parsed = CreateGiftCardProductRequest.safeParse(ctx.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const body = parsed.data;
  if (locationId === null && body.designImageId) return error(409, 'GIFT_CARD_SHARED_NO_TYPE');
  const siblings = state.products.filter((p) => p.locationId === locationId);
  const product: GiftCardProduct = {
    ...body,
    id: freshId(0xd0),
    currency: 'EUR',
    amountsCents: [...body.amountsCents].sort((a, b) => a - b),
    shared: locationId === null,
    position: siblings.length,
    version: 1,
    updatedAt: nowIso(),
  };
  state.products.push({ product, locationId });
  return { status: 201, body: product };
}

function updateProduct(ctx: Ctx, locationId: string | null, id: string): Answer {
  const record = state.products.find((p) => p.product.id === id && p.locationId === locationId);
  if (!record) return error(404, 'NOT_FOUND');
  const parsed = UpdateGiftCardProductRequest.safeParse(ctx.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const { version: _version, ...body } = parsed.data;
  if (body.kind !== record.product.kind) return error(409, 'GIFT_CARD_KIND_FIXED');
  const next: GiftCardProduct = { ...record.product };
  for (const [field, value] of Object.entries(body)) {
    if (value !== undefined) (next as Record<string, unknown>)[field] = value;
  }
  next.amountsCents = [...next.amountsCents].sort((a, b) => a - b);
  next.version = record.product.version + 1;
  next.updatedAt = nowIso();
  record.product = next;
  return ok(next);
}

function archiveProduct(locationId: string | null, id: string): Answer {
  const record = state.products.find((p) => p.product.id === id && p.locationId === locationId);
  if (!record) return error(404, 'NOT_FOUND');
  record.product = { ...record.product, active: false, version: record.product.version + 1, updatedAt: nowIso() };
  return ok(record.product);
}

/** DR-174 h: a shared package of head office, or none (404 on the link routes). */
function sharedPackage(id: string): GiftCardProduct | null {
  const record = state.products.find((p) => p.product.id === id && p.locationId === null);
  return record && record.product.kind === 'package' ? record.product : null;
}

function typeLink(locationId: string, id: string): Answer {
  const product = sharedPackage(id);
  if (!product) return error(404, 'NOT_FOUND');
  const row = typeLinks()[`${id}:${locationId}`];
  return ok({
    productId: id,
    allowed: product.locationsMayLinkType,
    reservationTypeId: row?.reservationTypeId ?? null,
    version: row?.version ?? 0,
  });
}

function updateTypeLink(ctx: Ctx, locationId: string, id: string): Answer {
  const product = sharedPackage(id);
  if (!product) return error(404, 'NOT_FOUND');
  const parsed = UpdateGiftCardProductTypeLinkRequest.safeParse(ctx.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const { reservationTypeId, version } = parsed.data;
  if (reservationTypeId !== null && !product.locationsMayLinkType) return error(409, 'GIFT_CARD_TYPE_LINK_NOT_ALLOWED');
  const key = `${id}:${locationId}`;
  const row = typeLinks()[key];
  if ((row?.version ?? 0) !== version) return error(409, 'STALE_VERSION');
  typeLinks()[key] = { reservationTypeId, version: version + 1 };
  return typeLink(locationId, id);
}

// Public ----------------------------------------------------------------------

const slugLocation = (slug: string) =>
  slug === SLUG_UTRECHT ? LOC_UTRECHT : slug === SLUG_AMERSFOORT ? LOC_AMERSFOORT : null;

/** The booking page's code check: one 404 for every reason a code cannot be used here. */
export function publicCheck(slug: string, code: string): Answer {
  const locationId = slugLocation(slug);
  const card = state.cards.find((c) => c.code === normaliseGiftCardCode(code));
  if (!locationId || !card || !visibleAt(card, locationId) || card.detail.status !== 'active')
    return error(404, 'GIFT_CARD_NOT_FOUND');
  const d = card.detail;
  const product = state.products.find((p) => p.product.id === d.productId)?.product;
  // DR-174 h: a shared package uses this location's linked type, only while head office allows it.
  const linked = product?.shared
    ? product.locationsMayLinkType
      ? (typeLinks()[`${product.id}:${locationId}`]?.reservationTypeId ?? null)
      : null
    : (product?.reservationTypeId ?? null);
  return ok({
    kind: d.kind,
    productName: d.productName,
    packageGuests: d.packageGuests,
    packageIncludes: d.packageIncludes,
    reservationTypeId: d.kind === 'package' ? linked : null,
    currency: d.currency,
    balanceCents: d.balanceCents,
    expiresOn: d.expiresOn,
  });
}

/** After a public booking with a code: the package is reserved for it, a gift card noted. */
export function claimForBooking(code: string, reservationId: string): void {
  const card = state.cards.find((c) => c.code === normaliseGiftCardCode(code));
  if (!card) return;
  card.detail.claims.push({
    id: freshId(0xcc),
    reservationId,
    giftCardId: card.detail.id,
    kind: card.detail.kind,
    status: card.detail.kind === 'package' ? 'reserved' : 'noted',
    createdAt: nowIso(),
  });
}

/** The first voucher token, for the banner's "voucher page" link. */
export const demoVoucherToken = () => state.cards.find((c) => c.detail.id === demoId(0xc0, 10))?.token ?? tokenOf(10);

/** The seller's own terms text, filled in by ./shop.ts (which imports this file). */
export const voucherTerms = { extraOf: (_locationId: string): string | null => null };

function voucher(token: string): Answer {
  const card = state.cards.find((c) => c.token === token);
  if (!card || card.detail.status === 'cancelled') return error(404, 'NOT_FOUND');
  const d = card.detail;
  const slug = d.locationId === LOC_AMERSFOORT ? SLUG_AMERSFOORT : SLUG_UTRECHT;
  return ok({
    restaurant: d.locationId === LOC_AMERSFOORT ? 'De Gouden Lepel Amersfoort' : 'De Gouden Lepel',
    kind: d.kind,
    productName: d.productName,
    packageGuests: d.packageGuests,
    packageIncludes: d.packageIncludes,
    currency: d.currency,
    initialCents: d.initialCents,
    balanceCents: d.balanceCents,
    status: d.status,
    expiresOn: d.expiresOn,
    recipientName: d.recipientName,
    message: d.message,
    language: d.language,
    bookingUrl: `${location.origin}/book/${slug}`,
    designColour: card.designColour,
    hasImage: card.hasImage,
    // DR-174 (e): what the voucher page's terms are generated from.
    validityMonths: state.products.find((p) => p.product.id === d.productId)?.product.validityMonths ?? null,
    shared: state.products.find((p) => p.product.id === d.productId)?.product.shared ?? false,
    paidOnline: d.paymentMethod === 'online',
    termsExtra: voucherTerms.extraOf(d.locationId),
  });
}

// Widget images (the voucher design picks one) -------------------------------

function upload(ctx: Ctx): Answer {
  const blob = ctx.body instanceof Blob ? ctx.body : null;
  const type = blob?.type;
  const asset: State['assets'][number] = {
    id: freshId(0xa5),
    contentType: type === 'image/jpeg' || type === 'image/webp' ? type : 'image/png',
    sizeBytes: Math.max(1, blob?.size ?? 1),
    createdAt: nowIso(),
  };
  state.assets.unshift(asset);
  return { status: 201, body: { asset: { ...asset, scanStatus: 'clean' }, duplicate: false } };
}

const LOC = `/orgs/${SEG}/locations/${SEG}`;
const ORG_SCOPE = `/orgs/${SEG}`;

export const giftCardRoutes: Route[] = [
  route('GET', `${LOC}/gift-card-products`, (ctx) => productList(ctx.params[1]!), GiftCardProductList),
  route('POST', `${LOC}/gift-card-products`, (ctx) => createProduct(ctx, ctx.params[1]!), GiftCardProduct),
  route(
    'PUT',
    `${LOC}/gift-card-products/${SEG}`,
    (ctx) => updateProduct(ctx, ctx.params[1]!, ctx.params[2]!),
    GiftCardProduct,
  ),
  route(
    'POST',
    `${LOC}/gift-card-products/${SEG}/archive`,
    (ctx) => archiveProduct(ctx.params[1]!, ctx.params[2]!),
    GiftCardProduct,
  ),
  route(
    'GET',
    `${LOC}/gift-card-products/${SEG}/reservation-type`,
    (ctx) => typeLink(ctx.params[1]!, ctx.params[2]!),
    GiftCardProductTypeLink,
  ),
  route(
    'PUT',
    `${LOC}/gift-card-products/${SEG}/reservation-type`,
    (ctx) => updateTypeLink(ctx, ctx.params[1]!, ctx.params[2]!),
    GiftCardProductTypeLink,
  ),
  route('GET', `${ORG_SCOPE}/gift-card-products`, () => productList(null), GiftCardProductList),
  route('POST', `${ORG_SCOPE}/gift-card-products`, (ctx) => createProduct(ctx, null), GiftCardProduct),
  route(
    'PUT',
    `${ORG_SCOPE}/gift-card-products/${SEG}`,
    (ctx) => updateProduct(ctx, null, ctx.params[1]!),
    GiftCardProduct,
  ),
  route(
    'POST',
    `${ORG_SCOPE}/gift-card-products/${SEG}/archive`,
    (ctx) => archiveProduct(null, ctx.params[1]!),
    GiftCardProduct,
  ),
  route('GET', `${LOC}/gift-cards`, list, GiftCardList),
  route('POST', `${LOC}/gift-cards`, sell, SoldGiftCard),
  route('POST', `${LOC}/gift-cards/lookup`, lookup, GiftCardDetail),
  route(
    'GET',
    `${LOC}/gift-cards/${SEG}`,
    (ctx) => {
      const card = find(ctx.params[2]!);
      return card ? ok(card.detail) : error(404, 'NOT_FOUND');
    },
    GiftCardDetail,
  ),
  route('POST', `${LOC}/gift-cards/${SEG}/redemptions`, redeem, GiftCardDetail),
  route('POST', `${LOC}/gift-cards/${SEG}/reversals`, reverse, GiftCardDetail),
  route('POST', `${LOC}/gift-cards/${SEG}/extend`, extend, GiftCardDetail),
  route('POST', `${LOC}/gift-cards/${SEG}/cancel`, cancel, GiftCardDetail),
  route('POST', `${LOC}/gift-cards/${SEG}/refund`, refund, GiftCardDetail),
  route('POST', `${LOC}/gift-cards/${SEG}/claims/${SEG}/release`, release, GiftCardDetail),
  route('POST', `${LOC}/gift-cards/${SEG}/voucher-email`, resend, GiftCardVoucherQueued),
  route('GET', `${LOC}/gift-cards/${SEG}/voucher\\.pdf`, pdf),
  route('GET', `${LOC}/reservations/${SEG}/gift-card`, reservationLine, ReservationGiftCardLine),
  route(
    'GET',
    `${LOC}/widget-assets`,
    () => ok({ items: state.assets.map((a) => ({ ...a, scanStatus: 'clean' })) }),
    WidgetAssetList,
  ),
  route('POST', `${LOC}/widget-assets`, upload, WidgetAssetUploadResult),
  route('GET', `${LOC}/widget-assets/${SEG}/content`, () => ({
    status: 200,
    raw: bytes(PHOTO_PNG),
    contentType: 'image/png',
  })),
  // DR-174 (a): the product editor reads and uploads the same images through the gift card routes.
  route(
    'GET',
    `${LOC}/gift-card-images`,
    () => ok({ items: state.assets.map((a) => ({ ...a, scanStatus: 'clean' })) }),
    WidgetAssetList,
  ),
  route('POST', `${LOC}/gift-card-images`, upload, WidgetAssetUploadResult),
  route('GET', `${LOC}/gift-card-images/${SEG}/content`, () => ({
    status: 200,
    raw: bytes(PHOTO_PNG),
    contentType: 'image/png',
  })),
  route(
    'POST',
    `/public/book/${SEG}/gift-card-check`,
    (ctx) => publicCheck(ctx.params[0]!, (ctx.body as { code?: string } | undefined)?.code ?? ''),
    PublicGiftCardCheck,
  ),
  route('GET', `/public/vouchers/${SEG}`, (ctx) => voucher(ctx.params[0]!), PublicVoucher),
];
