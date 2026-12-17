import type {
  GiftCardEntryKind,
  GiftCardKind,
  GiftCardLiability,
  GiftCardMonth,
  GiftCardPeriodFigures,
  GiftCardProductFigures,
} from '@guestit/contracts';

/**
 * The gift card report's arithmetic (FEAT-025 handover item 12; register
 * DR-171 g), kept pure so the liability formula is unit tested without a
 * database. The service reads the ledger (`gift_card_entry`) as sums grouped
 * by entry kind, card kind, product, month, period, the location where the
 * entry was written and the location that sold the card; everything else
 * happens here.
 *
 * Attribution (DR-171 g) for a location L:
 * - a sale (`issue`), an expiry (`expire`, less what an `extend` gave back)
 *   and a cancellation (`cancel`) count at the location that sold the card;
 * - a redemption (`redeem`) and its reversal (`reverse`) at the location
 *   where it was done (the entry's location, as the list totals already do);
 * - the liability belongs to the location that sold the card, so its
 *   reconciliation counts those cards' redemptions wherever they happened.
 * At organisation scope (`perspective` null) every entry counts once.
 *
 * The liability is the sum of every amount up to the end of the period: the
 * ledger only grows, each entry carries its signed amount, and a card's
 * balance is the running total. So outstanding = issued − redeemed +
 * reversed − expired − cancelled (acceptance 9), where `expired` is net of
 * extensions; an extension of a card that had not expired adds 0 and changes
 * nothing.
 */

export interface LedgerSum {
  kind: GiftCardEntryKind;
  cardKind: GiftCardKind;
  productId: string;
  /** YYYY-MM of the entry's business date. */
  month: string;
  /** The business date is inside `from`–`to` (every sum is up to `to`). */
  inPeriod: boolean;
  /** Where the entry was written. */
  entryLocationId: string;
  /** Where the card was sold. */
  cardLocationId: string;
  /** Number of entries. */
  count: number;
  /** Sum of the signed amounts (cents). */
  cents: number;
}

export interface ProductInfo {
  productId: string;
  name: string;
  kind: GiftCardKind;
  shared: boolean;
}

export interface GiftCardFigures {
  period: GiftCardPeriodFigures;
  liability: GiftCardLiability;
  products: GiftCardProductFigures[];
  months: GiftCardMonth[];
}

/** The twelve calendar months up to and including the month of `to`, oldest first. */
export function twelveMonths(to: string): string[] {
  const [y, m] = to.split('-').map(Number) as [number, number];
  const months: string[] = [];
  for (let back = 11; back >= 0; back -= 1) {
    const index = y * 12 + (m - 1) - back;
    months.push(`${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`);
  }
  return months;
}

/** The first business date of the twelve months: where the month series starts. */
export function seriesStart(to: string): string {
  return `${twelveMonths(to)[0]}-01`;
}

const zeroPeriod = (): GiftCardPeriodFigures => ({
  soldGiftCards: { count: 0, cents: 0 },
  soldPackages: { count: 0, cents: 0 },
  redeemedCents: 0,
  reversedCents: 0,
  expiredCents: 0,
  cancelledCents: 0,
});

/** The ledger's five flows as positive figures (expired net of what extensions gave back). */
interface Flows {
  issued: number;
  redeemed: number;
  reversed: number;
  expired: number;
  cancelled: number;
}

const zeroFlows = (): Flows => ({ issued: 0, redeemed: 0, reversed: 0, expired: 0, cancelled: 0 });

function addFlow(flows: Flows, kind: GiftCardEntryKind, cents: number): void {
  switch (kind) {
    case 'issue':
      flows.issued += cents;
      break;
    case 'redeem':
      flows.redeemed -= cents;
      break;
    case 'reverse':
      flows.reversed += cents;
      break;
    case 'expire':
    case 'extend':
      // An expiry takes (negative); an extension of an expired card gives it back (positive).
      flows.expired -= cents;
      break;
    case 'cancel':
      flows.cancelled -= cents;
      break;
  }
}

/** Outstanding = issued − redeemed + reversed − expired − cancelled (acceptance 9). */
export function outstandingOf(flows: Flows): number {
  return flows.issued - flows.redeemed + flows.reversed - flows.expired - flows.cancelled;
}

/** Counts at the location that sold the card (sale, expiry, cancellation, liability). */
const ownKinds: ReadonlySet<GiftCardEntryKind> = new Set(['issue', 'expire', 'extend', 'cancel']);

/**
 * The figures from the sums, seen from `perspective` (a location id), or the
 * whole organisation when it is null. `asOf` is the end of the period.
 */
export function giftCardFigures(
  sums: readonly LedgerSum[],
  perspective: string | null,
  asOf: string,
  products: readonly ProductInfo[] = [],
): GiftCardFigures {
  const own = (s: LedgerSum) => perspective === null || s.cardLocationId === perspective;
  const here = (s: LedgerSum) => perspective === null || s.entryLocationId === perspective;
  /** Activity in a period: sale, expiry and cancellation by the card, redemption and reversal by the entry. */
  const counts = (s: LedgerSum) => (ownKinds.has(s.kind) ? own(s) : here(s));

  const period = zeroPeriod();
  const liability = zeroFlows();
  const months = twelveMonths(asOf);
  const monthFlows = new Map(months.map((m) => [m, zeroFlows()]));
  const before = zeroFlows(); // the liability up to the first month of the series
  const byProduct = new Map<string, { sold: { count: number; cents: number }; period: Flows; total: Flows }>();
  const product = (id: string) => {
    let entry = byProduct.get(id);
    if (!entry) {
      entry = { sold: { count: 0, cents: 0 }, period: zeroFlows(), total: zeroFlows() };
      byProduct.set(id, entry);
    }
    return entry;
  };

  for (const s of sums) {
    if (own(s)) {
      addFlow(liability, s.kind, s.cents);
      addFlow(product(s.productId).total, s.kind, s.cents);
      if (s.month < months[0]!) addFlow(before, s.kind, s.cents);
    }
    if (!counts(s)) continue;
    const flows = monthFlows.get(s.month);
    if (flows) addFlow(flows, s.kind, s.cents);
    if (!s.inPeriod) continue;
    const p = product(s.productId);
    addFlow(p.period, s.kind, s.cents);
    switch (s.kind) {
      case 'issue': {
        const sold = s.cardKind === 'package' ? period.soldPackages : period.soldGiftCards;
        sold.count += s.count;
        sold.cents += s.cents;
        p.sold.count += s.count;
        p.sold.cents += s.cents;
        break;
      }
      case 'redeem':
        period.redeemedCents -= s.cents;
        break;
      case 'reverse':
        period.reversedCents += s.cents;
        break;
      case 'expire':
      case 'extend':
        period.expiredCents -= s.cents;
        break;
      case 'cancel':
        period.cancelledCents -= s.cents;
        break;
    }
  }

  // The month series: the flows of each month, and the liability at its end. For the outstanding
  // the month flows must be those of the cards sold here, which differ from the activity flows
  // only in where a redemption counts; so they are summed apart.
  const ownMonth = new Map(months.map((m) => [m, zeroFlows()]));
  for (const s of sums) {
    if (!own(s)) continue;
    const flows = ownMonth.get(s.month);
    if (flows) addFlow(flows, s.kind, s.cents);
  }
  let running = outstandingOf(before);
  const series: GiftCardMonth[] = months.map((month) => {
    const flows = monthFlows.get(month)!;
    running += outstandingOf(ownMonth.get(month)!);
    return {
      month,
      soldCents: flows.issued,
      redeemedCents: flows.redeemed,
      reversedCents: flows.reversed,
      expiredCents: flows.expired,
      cancelledCents: flows.cancelled,
      outstandingCents: running,
    };
  });

  const info = new Map(products.map((p) => [p.productId, p]));
  const productRows: GiftCardProductFigures[] = [];
  for (const [productId, p] of byProduct) {
    const outstanding = outstandingOf(p.total);
    const shown =
      p.sold.count > 0 ||
      p.period.redeemed !== 0 ||
      p.period.reversed !== 0 ||
      p.period.expired !== 0 ||
      outstanding !== 0;
    const known = info.get(productId);
    if (!shown || !known) continue;
    productRows.push({
      productId,
      name: known.name,
      kind: known.kind,
      shared: known.shared,
      sold: p.sold,
      redeemedCents: p.period.redeemed - p.period.reversed,
      expiredCents: p.period.expired,
      outstandingCents: outstanding,
    });
  }
  productRows.sort((a, b) => a.name.localeCompare(b.name) || a.productId.localeCompare(b.productId));

  return {
    period,
    liability: {
      asOf,
      issuedCents: liability.issued,
      redeemedCents: liability.redeemed,
      reversedCents: liability.reversed,
      expiredCents: liability.expired,
      cancelledCents: liability.cancelled,
      outstandingCents: outstandingOf(liability),
    },
    products: productRows,
    months: series,
  };
}
