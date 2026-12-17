import type { GiftCardEntryKind, GiftCardKind } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import {
  giftCardFigures,
  type LedgerSum,
  outstandingOf,
  type ProductInfo,
  seriesStart,
  twelveMonths,
} from './gift-card-report-rules';

/**
 * FEAT-025 handover item 12, acceptance 9 (register DR-171 g): the liability
 * formula and the attribution, from ledgers written as the service writes
 * them. `sums` groups entries the way the service's SQL does.
 */

const L1 = '0192f0a0-0000-7000-8000-0000000000a1';
const L2 = '0192f0a0-0000-7000-8000-0000000000a2';
const GIFT = '0192f0a0-0000-7000-8000-0000000000b1';
const PACKAGE = '0192f0a0-0000-7000-8000-0000000000b2';
const SHARED = '0192f0a0-0000-7000-8000-0000000000b3';
const PRODUCTS: ProductInfo[] = [
  { productId: GIFT, name: 'Waardebon', kind: 'gift_card', shared: false },
  { productId: PACKAGE, name: 'Diner voor twee', kind: 'package', shared: false },
  { productId: SHARED, name: 'Groepsbon', kind: 'gift_card', shared: true },
];

interface Entry {
  card: string;
  kind: GiftCardEntryKind;
  cents: number;
  date: string;
  at: string;
}

interface Card {
  id: string;
  soldAt: string;
  kind: GiftCardKind;
  productId: string;
}

/** A ledger as the service writes it: signed amounts, a running balance per card that never goes below zero. */
class Ledger {
  readonly cards = new Map<string, Card>();
  readonly entries: Entry[] = [];

  sell(id: string, soldAt: string, cents: number, date: string, kind: GiftCardKind = 'gift_card', productId = GIFT) {
    this.cards.set(id, { id, soldAt, kind, productId });
    return this.add(id, 'issue', cents, date, soldAt);
  }

  add(card: string, kind: GiftCardEntryKind, cents: number, date: string, at?: string) {
    const after = this.balance(card) + cents;
    expect(after, `${card} ${kind}`).toBeGreaterThanOrEqual(0);
    this.entries.push({ card, kind, cents, date, at: at ?? this.cards.get(card)!.soldAt });
    return this;
  }

  balance(card: string, upTo = '9999-12-31'): number {
    return this.entries.filter((e) => e.card === card && e.date <= upTo).reduce((a, e) => a + e.cents, 0);
  }

  /** The service's grouping: kind, card kind, product, month, in period, both locations; up to `to`. */
  sums(from: string, to: string): LedgerSum[] {
    const groups = new Map<string, LedgerSum>();
    for (const e of this.entries) {
      if (e.date > to) continue;
      const card = this.cards.get(e.card)!;
      const sum: LedgerSum = {
        kind: e.kind,
        cardKind: card.kind,
        productId: card.productId,
        month: e.date.slice(0, 7),
        inPeriod: e.date >= from,
        entryLocationId: e.at,
        cardLocationId: card.soldAt,
        count: 0,
        cents: 0,
      };
      const key = JSON.stringify({ ...sum, count: 0, cents: 0 });
      const group = groups.get(key) ?? sum;
      group.count += 1;
      group.cents += e.cents;
      groups.set(key, group);
    }
    return [...groups.values()];
  }

  /** Every card's balance at `upTo`, of the cards sold at `soldAt` (all cards when null). */
  balances(soldAt: string | null, upTo: string): number {
    return [...this.cards.values()]
      .filter((c) => soldAt === null || c.soldAt === soldAt)
      .reduce((a, c) => a + this.balance(c.id, upTo), 0);
  }
}

const reconcile = (l: {
  issuedCents: number;
  redeemedCents: number;
  reversedCents: number;
  expiredCents: number;
  cancelledCents: number;
}) => l.issuedCents - l.redeemedCents + l.reversedCents - l.expiredCents - l.cancelledCents;

describe('gift card report rules (FEAT-025 item 12, acceptance 9)', () => {
  it('a partial redemption, its reversal, a second redemption and the expiry of the rest', () => {
    const ledger = new Ledger()
      .sell('a', L1, 5000, '2026-03-10')
      .add('a', 'redeem', -2000, '2026-04-01')
      .add('a', 'reverse', 2000, '2026-04-02')
      .add('a', 'redeem', -1500, '2026-05-01')
      .add('a', 'expire', -3500, '2027-03-11');

    const april = giftCardFigures(ledger.sums('2026-04-01', '2026-04-30'), L1, '2026-04-30', PRODUCTS);
    expect(april.period).toEqual({
      soldGiftCards: { count: 0, cents: 0 },
      soldPackages: { count: 0, cents: 0 },
      redeemedCents: 2000,
      reversedCents: 2000,
      expiredCents: 0,
      cancelledCents: 0,
    });
    expect(april.liability).toEqual({
      asOf: '2026-04-30',
      issuedCents: 5000,
      redeemedCents: 2000,
      reversedCents: 2000,
      expiredCents: 0,
      cancelledCents: 0,
      outstandingCents: 5000,
    });

    const may = giftCardFigures(ledger.sums('2026-05-01', '2026-05-31'), L1, '2026-05-31', PRODUCTS);
    expect(may.liability.outstandingCents).toBe(3500);
    expect(may.liability.outstandingCents).toBe(reconcile(may.liability));
    expect(may.liability.outstandingCents).toBe(ledger.balance('a', '2026-05-31'));

    const expiry = giftCardFigures(ledger.sums('2027-03-01', '2027-03-31'), L1, '2027-03-31', PRODUCTS);
    expect(expiry.period.expiredCents).toBe(3500);
    expect(expiry.liability).toMatchObject({ issuedCents: 5000, redeemedCents: 3500, reversedCents: 2000 });
    expect(expiry.liability.expiredCents).toBe(3500);
    expect(expiry.liability.outstandingCents).toBe(0);
    expect(reconcile(expiry.liability)).toBe(0);
  });

  it('a cancellation writes off what is left', () => {
    const ledger = new Ledger()
      .sell('a', L1, 4000, '2026-06-01')
      .add('a', 'redeem', -1000, '2026-06-02')
      .add('a', 'cancel', -3000, '2026-06-03');
    const june = giftCardFigures(ledger.sums('2026-06-01', '2026-06-30'), L1, '2026-06-30', PRODUCTS);
    expect(june.period.cancelledCents).toBe(3000);
    expect(june.liability).toMatchObject({ cancelledCents: 3000, outstandingCents: 0 });
    expect(reconcile(june.liability)).toBe(0);
  });

  it('extending a valid card changes no value; extending an expired card gives back what the expiry took', () => {
    const ledger = new Ledger()
      .sell('a', L1, 2500, '2026-01-05')
      .add('a', 'extend', 0, '2026-06-01')
      .sell('b', L1, 3000, '2026-01-05')
      .add('b', 'expire', -3000, '2027-01-06')
      .add('b', 'extend', 3000, '2027-01-20');
    const june = giftCardFigures(ledger.sums('2026-06-01', '2026-06-30'), L1, '2026-06-30', PRODUCTS);
    expect(june.period).toMatchObject({ expiredCents: 0, redeemedCents: 0, cancelledCents: 0 });
    expect(june.liability.outstandingCents).toBe(5500);

    // In the same period: the expiry and the extension cancel out.
    const january = giftCardFigures(ledger.sums('2027-01-01', '2027-01-31'), L1, '2027-01-31', PRODUCTS);
    expect(january.period.expiredCents).toBe(0);
    expect(january.liability).toMatchObject({ expiredCents: 0, outstandingCents: 5500 });
    // Between the two: written off.
    const between = giftCardFigures(ledger.sums('2027-01-01', '2027-01-10'), L1, '2027-01-10', PRODUCTS);
    expect(between.period.expiredCents).toBe(3000);
    expect(between.liability).toMatchObject({ expiredCents: 3000, outstandingCents: 2500 });
    expect(reconcile(between.liability)).toBe(2500);
  });

  it('a shared card used elsewhere: the sale and the liability stay where it was sold, the redemption counts where it was done', () => {
    const ledger = new Ledger()
      .sell('s', L1, 10000, '2026-09-01', 'gift_card', SHARED)
      .add('s', 'redeem', -4000, '2026-09-10', L2)
      .add('s', 'redeem', -1000, '2026-09-11', L1)
      .add('s', 'reverse', 1000, '2026-09-12', L2)
      .sell('own2', L2, 2000, '2026-09-02');
    const sums = ledger.sums('2026-09-01', '2026-09-30');

    const one = giftCardFigures(sums, L1, '2026-09-30', PRODUCTS);
    expect(one.period.soldGiftCards).toEqual({ count: 1, cents: 10000 });
    expect(one.period.redeemedCents).toBe(1000);
    expect(one.period.reversedCents).toBe(0);
    // L1 owes what its card still holds, wherever it was spent.
    expect(one.liability).toMatchObject({ issuedCents: 10000, redeemedCents: 5000, reversedCents: 1000 });
    expect(one.liability.outstandingCents).toBe(6000);
    expect(one.liability.outstandingCents).toBe(ledger.balances(L1, '2026-09-30'));
    expect(reconcile(one.liability)).toBe(one.liability.outstandingCents);

    const two = giftCardFigures(sums, L2, '2026-09-30', PRODUCTS);
    expect(two.period.soldGiftCards).toEqual({ count: 1, cents: 2000 });
    expect(two.period.redeemedCents).toBe(4000);
    expect(two.period.reversedCents).toBe(1000);
    expect(two.liability).toMatchObject({ issuedCents: 2000, redeemedCents: 0, outstandingCents: 2000 });
    expect(reconcile(two.liability)).toBe(two.liability.outstandingCents);

    // The organisation: every card and entry once, and the parts add up.
    const all = giftCardFigures(sums, null, '2026-09-30', PRODUCTS);
    expect(all.liability.outstandingCents).toBe(ledger.balances(null, '2026-09-30'));
    expect(all.liability.outstandingCents).toBe(one.liability.outstandingCents + two.liability.outstandingCents);
    expect(all.liability.issuedCents).toBe(one.liability.issuedCents + two.liability.issuedCents);
    expect(all.period.redeemedCents).toBe(one.period.redeemedCents + two.period.redeemedCents);
    expect(all.period.reversedCents).toBe(one.period.reversedCents + two.period.reversedCents);
    expect(all.period.soldGiftCards.cents).toBe(12000);
    expect(reconcile(all.liability)).toBe(all.liability.outstandingCents);

    // The shared product shows at L2 for its redemptions there, with nothing outstanding.
    expect(two.products.find((p) => p.productId === SHARED)).toMatchObject({
      shared: true,
      sold: { count: 0, cents: 0 },
      redeemedCents: 3000,
      outstandingCents: 0,
    });
  });

  it('gift cards and packages are sold apart; products are by name, with what is left of them', () => {
    const ledger = new Ledger()
      .sell('g1', L1, 2500, '2026-10-01')
      .sell('g2', L1, 5000, '2026-10-02')
      .sell('p1', L1, 12000, '2026-10-03', 'package', PACKAGE)
      .add('p1', 'redeem', -12000, '2026-10-20');
    const october = giftCardFigures(ledger.sums('2026-10-01', '2026-10-31'), L1, '2026-10-31', PRODUCTS);
    expect(october.period.soldGiftCards).toEqual({ count: 2, cents: 7500 });
    expect(october.period.soldPackages).toEqual({ count: 1, cents: 12000 });
    expect(october.products.map((p) => p.name)).toEqual(['Diner voor twee', 'Waardebon']);
    expect(october.products[0]).toMatchObject({ kind: 'package', redeemedCents: 12000, outstandingCents: 0 });
    expect(october.products[1]).toMatchObject({ sold: { count: 2, cents: 7500 }, outstandingCents: 7500 });
  });

  it('reproduces the list totals of the month: sold, redeemed net of reversals, outstanding', () => {
    const ledger = new Ledger()
      .sell('a', L1, 6000, '2026-11-02')
      .add('a', 'redeem', -2500, '2026-11-05')
      .add('a', 'reverse', 2500, '2026-11-05')
      .add('a', 'redeem', -1000, '2026-11-06')
      .sell('old', L1, 3000, '2026-08-01');
    const month = giftCardFigures(ledger.sums('2026-11-01', '2026-11-30'), L1, '2026-11-30', PRODUCTS);
    const sold = month.period.soldGiftCards.cents + month.period.soldPackages.cents;
    expect(sold).toBe(6000); // soldMonthCents: issue entries of the month at the location
    expect(month.period.redeemedCents - month.period.reversedCents).toBe(1000); // redeemedMonthCents
    expect(month.liability.outstandingCents).toBe(8000); // outstandingCents: balances of the active cards
  });

  it('twelve months with the liability at each month end, from history before the series', () => {
    const ledger = new Ledger()
      .sell('old', L1, 1000, '2025-06-15')
      .sell('a', L1, 4000, '2026-02-10')
      .add('a', 'redeem', -1500, '2026-03-03')
      .add('old', 'expire', -1000, '2026-07-01');
    const figures = giftCardFigures(ledger.sums('2026-12-01', '2026-12-31'), L1, '2026-12-31', PRODUCTS);
    expect(figures.months.map((m) => m.month)).toEqual(twelveMonths('2026-12-31'));
    const at = (month: string) => figures.months.find((m) => m.month === month)!;
    expect(at('2026-01').outstandingCents).toBe(1000);
    expect(at('2026-02')).toMatchObject({ soldCents: 4000, outstandingCents: 5000 });
    expect(at('2026-03')).toMatchObject({ redeemedCents: 1500, outstandingCents: 3500 });
    expect(at('2026-07')).toMatchObject({ expiredCents: 1000, outstandingCents: 2500 });
    expect(figures.months.at(-1)!.outstandingCents).toBe(figures.liability.outstandingCents);
    for (const m of figures.months) {
      const end = `${m.month}-31`;
      expect(m.outstandingCents, m.month).toBe(ledger.balances(L1, end));
    }
  });

  it('a month series at a location counts redemptions done there, its outstanding the cards sold there', () => {
    const ledger = new Ledger()
      .sell('s', L1, 8000, '2026-05-01', 'gift_card', SHARED)
      .add('s', 'redeem', -3000, '2026-05-20', L2);
    const two = giftCardFigures(ledger.sums('2026-05-01', '2026-05-31'), L2, '2026-05-31', PRODUCTS);
    expect(two.months.at(-1)).toMatchObject({ redeemedCents: 3000, outstandingCents: 0 });
    const one = giftCardFigures(ledger.sums('2026-05-01', '2026-05-31'), L1, '2026-05-31', PRODUCTS);
    expect(one.months.at(-1)).toMatchObject({ soldCents: 8000, redeemedCents: 0, outstandingCents: 5000 });
  });

  it('an entry after the period end is not counted; nothing at all is a row of zeros', () => {
    const ledger = new Ledger().sell('a', L1, 1000, '2027-01-02');
    const figures = giftCardFigures(ledger.sums('2026-12-01', '2026-12-31'), L1, '2026-12-31', PRODUCTS);
    expect(figures.liability.outstandingCents).toBe(0);
    expect(figures.products).toEqual([]);
    expect(figures.months).toHaveLength(12);
    expect(giftCardFigures([], null, '2026-12-31').liability).toEqual({
      asOf: '2026-12-31',
      issuedCents: 0,
      redeemedCents: 0,
      reversedCents: 0,
      expiredCents: 0,
      cancelledCents: 0,
      outstandingCents: 0,
    });
  });

  it('the twelve months cross a year; the series starts on the first day of the first one', () => {
    expect(twelveMonths('2027-02-14')).toEqual([
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(seriesStart('2026-12-31')).toBe('2026-01-01');
    expect(outstandingOf({ issued: 100, redeemed: 30, reversed: 10, expired: 20, cancelled: 5 })).toBe(55);
  });
});
