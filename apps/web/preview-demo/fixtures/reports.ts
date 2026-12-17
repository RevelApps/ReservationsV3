/**
 * DEMO ONLY — Reports of the clickable preview: made-up booking figures, and
 * the gift card section computed from the preview's own cards (so a sale or a
 * redemption made in the preview shows up), with eleven made-up earlier months.
 */
import {
  type GiftCardDetail,
  type GiftCardLiability,
  type GiftCardPeriodFigures,
  GiftCardReport,
  LocationReport,
  OrganisationReport,
  type ReportFigures,
} from '@guestit/contracts';
import { type Ctx, ok, route, SEG, type Route } from '../router';
import { allCards, allProducts } from './gift-cards';
import { addDays, LOC_AMERSFOORT, LOC_UTRECHT, today } from './ids';
import { locationName } from './staff';

function figures(scale: number): ReportFigures {
  const booked = Math.round(212 * scale);
  return {
    booked,
    arrived: Math.round(181 * scale),
    guests: Math.round(498 * scale),
    noShows: { count: Math.round(6 * scale), of: Math.round(190 * scale), rate: 0.032 },
    cancellations: { count: Math.round(17 * scale), of: booked, rate: 0.08 },
    averagePartySize: 2.75,
    stay: { minutes: 108, source: 'measured', measuredVisits: Math.round(150 * scale) },
    occupancy: { plannedSeatHours: 1240 * scale, availableSeatHours: 2300 * scale, rate: 0.54 },
    turns: { value: 1.6, services: Math.round(52 * scale) },
    repeat: { count: Math.round(41 * scale), of: Math.round(160 * scale), rate: 0.26 },
    withoutTable: 1,
  };
}

function summary(ctx: Ctx) {
  const locationId = ctx.params[1]!;
  const to = ctx.query.get('to') ?? today();
  const from = ctx.query.get('from') ?? addDays(to, -6);
  const scale = locationId === LOC_UTRECHT ? 1 : 0.6;
  return ok({
    locationId,
    from,
    to,
    figures: figures(scale),
    guestsPerWeekday: [38, 31, 52, 64, 96, 128, 89].map((g) => Math.round(g * scale)),
    arrivals: ['12:00', '12:30', '13:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30'].map(
      (time, i) => ({ time, guests: Math.round([22, 31, 18, 40, 66, 74, 92, 81, 49, 25][i]! * scale) }),
    ),
    sources: [
      { source: 'widget', reservations: Math.round(104 * scale), guests: Math.round(281 * scale) },
      { source: 'phone', reservations: Math.round(52 * scale), guests: Math.round(150 * scale) },
      { source: 'walkin', reservations: Math.round(25 * scale), guests: Math.round(67 * scale) },
    ],
    days: [],
    noShowGuests: Math.round(14 * scale),
  });
}

// ── Gift cards ─────────────────────────────────────────────────────────────

const inRange = (date: string, from: string, to: string) => date >= from && date <= to;

function period(cards: GiftCardDetail[], locationId: string | null, from: string, to: string): GiftCardPeriodFigures {
  const soldHere = cards.filter(
    (c) => (locationId ? c.locationId === locationId : true) && inRange(c.issuedOn, from, to),
  );
  const entries = cards.flatMap((c) =>
    c.entries
      .filter((e) => inRange(e.businessDate, from, to))
      .map((e) => ({ e, soldHere: locationId ? c.locationId === locationId : true })),
  );
  const at = (kind: string, sold: boolean) =>
    entries
      .filter(({ e, soldHere: s }) => e.kind === kind && (sold ? s : locationId ? e.locationId === locationId : true))
      .reduce((sum, { e }) => sum + Math.abs(e.amountCents), 0);
  const giftCards = soldHere.filter((c) => c.kind === 'gift_card');
  const packages = soldHere.filter((c) => c.kind === 'package');
  return {
    soldGiftCards: { count: giftCards.length, cents: giftCards.reduce((s, c) => s + c.initialCents, 0) },
    soldPackages: { count: packages.length, cents: packages.reduce((s, c) => s + c.initialCents, 0) },
    redeemedCents: at('redeem', false),
    reversedCents: at('reverse', false),
    expiredCents: at('expire', true),
    cancelledCents: at('cancel', true),
  };
}

function liability(cards: GiftCardDetail[], locationId: string | null, asOf: string): GiftCardLiability {
  const mine = cards.filter((c) => (locationId ? c.locationId === locationId : true));
  const sum = (kind: string) =>
    mine
      .flatMap((c) => c.entries)
      .filter((e) => e.kind === kind && e.businessDate <= asOf)
      .reduce((s, e) => s + Math.abs(e.amountCents), 0);
  const extendBack = mine
    .flatMap((c) => c.entries)
    .filter((e) => e.kind === 'extend' && e.businessDate <= asOf)
    .reduce((s, e) => s + e.amountCents, 0);
  const issuedCents = sum('issue');
  const redeemedCents = sum('redeem');
  const reversedCents = sum('reverse');
  const expiredCents = sum('expire') - extendBack;
  const cancelledCents = sum('cancel');
  return {
    asOf,
    issuedCents,
    redeemedCents,
    reversedCents,
    expiredCents,
    cancelledCents,
    outstandingCents: issuedCents - redeemedCents + reversedCents - expiredCents - cancelledCents,
  };
}

function months(cards: GiftCardDetail[], locationId: string | null, to: string) {
  const [y, m] = to.split('-').map(Number) as [number, number];
  const outstandingNow = liability(cards, locationId, to).outstandingCents;
  const list = [];
  for (let back = 11; back >= 0; back -= 1) {
    const index = y * 12 + (m - 1) - back;
    const month = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
    if (back === 0) {
      const first = `${month}-01`;
      const p = period(cards, locationId, first, to);
      list.push({
        month,
        soldCents: p.soldGiftCards.cents + p.soldPackages.cents,
        redeemedCents: p.redeemedCents,
        reversedCents: p.reversedCents,
        expiredCents: p.expiredCents,
        cancelledCents: p.cancelledCents,
        outstandingCents: outstandingNow,
      });
    } else {
      // Made-up earlier months; the outstanding line runs up to today's figure.
      const sold = 32500 + ((index * 7919) % 9) * 6000;
      const redeemed = 21000 + ((index * 104729) % 7) * 4500;
      list.push({
        month,
        soldCents: sold,
        redeemedCents: redeemed,
        reversedCents: back === 3 ? 2500 : 0,
        expiredCents: back % 5 === 0 ? 7500 : 0,
        cancelledCents: back === 7 ? 5000 : 0,
        outstandingCents: Math.max(0, outstandingNow - back * 9500 + ((index * 31) % 5) * 1500),
      });
    }
  }
  return list;
}

function packages(cards: GiftCardDetail[], locationId: string | null, from: string, to: string) {
  const claims = cards
    .filter((c) => (locationId ? c.locationId === locationId : true))
    .flatMap((c) => c.claims)
    .filter((c) => c.kind === 'package');
  return {
    booked: claims.filter((c) => inRange(c.createdAt.slice(0, 10), from, to)).length,
    redeemed: claims.filter((c) => c.status === 'redeemed').length,
  };
}

function report(locationId: string | null, from: string, to: string) {
  const cards = allCards();
  const products = allProducts()
    .map((product) => {
      const mine = cards.filter((c) => c.productId === product.id && (locationId ? c.locationId === locationId : true));
      const sold = mine.filter((c) => inRange(c.issuedOn, from, to));
      const entries = mine.flatMap((c) => c.entries).filter((e) => inRange(e.businessDate, from, to));
      return {
        productId: product.id,
        name: product.name,
        kind: product.kind,
        shared: product.shared,
        sold: { count: sold.length, cents: sold.reduce((s, c) => s + c.initialCents, 0) },
        redeemedCents: entries
          .filter((e) => e.kind === 'redeem' || e.kind === 'reverse')
          .reduce((s, e) => s - e.amountCents, 0),
        expiredCents: entries.filter((e) => e.kind === 'expire').reduce((s, e) => s - e.amountCents, 0),
        outstandingCents: mine.filter((c) => c.status === 'active').reduce((s, c) => s + c.balanceCents, 0),
        any: mine.length > 0,
      };
    })
    .filter((p) => p.any)
    .map(({ any: _any, ...p }) => p)
    .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  return {
    locationId,
    from,
    to,
    currency: 'EUR',
    period: period(cards, locationId, from, to),
    liability: liability(cards, locationId, to),
    products,
    months: months(cards, locationId, to),
    packages: packages(cards, locationId, from, to),
    locations:
      locationId === null
        ? [LOC_UTRECHT, LOC_AMERSFOORT].map((id) => ({
            locationId: id,
            name: locationName(id),
            period: period(cards, id, from, to),
            liability: liability(cards, id, to),
            packages: packages(cards, id, from, to),
          }))
        : [],
  };
}

const range = (ctx: Ctx) => {
  const to = ctx.query.get('to') ?? today();
  return { from: ctx.query.get('from') ?? addDays(to, -29), to };
};

export const reportRoutes: Route[] = [
  route('GET', `/orgs/${SEG}/locations/${SEG}/reports/summary`, summary, LocationReport),
  route(
    'GET',
    `/orgs/${SEG}/locations/${SEG}/reports/gift-cards`,
    (ctx) => {
      const { from, to } = range(ctx);
      return ok(report(ctx.params[1]!, from, to));
    },
    GiftCardReport,
  ),
  route(
    'GET',
    `/orgs/${SEG}/reports/gift-cards`,
    (ctx) => {
      const { from, to } = range(ctx);
      return ok(report(null, from, to));
    },
    GiftCardReport,
  ),
  route(
    'GET',
    `/orgs/${SEG}/reports/summary`,
    (ctx) => {
      const { from, to } = range(ctx);
      return ok({
        organisationId: ctx.params[0]!,
        from,
        to,
        locations: [
          { locationId: LOC_UTRECHT, name: locationName(LOC_UTRECHT), figures: figures(1) },
          { locationId: LOC_AMERSFOORT, name: locationName(LOC_AMERSFOORT), figures: figures(0.6) },
        ],
        total: figures(1.6),
      });
    },
    OrganisationReport,
  ),
];
