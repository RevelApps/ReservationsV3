/**
 * DEMO ONLY — the public booking page of the clickable preview
 * (/book/de-gouden-lepel and /book/de-gouden-lepel-amersfoort): every day from
 * today bookable, a few evening times, and a booking that always succeeds.
 * The gift card code check and the voucher page live in gift-cards.ts.
 */
import {
  DayAvailability,
  defaultWidgetDesign,
  MonthAvailability,
  PublicHold,
  PublicLocation,
  PublicReservationResult,
} from '@guestit/contracts';
import { type Ctx, error, ok, route, SEG, type Route } from '../router';
import { claimForBooking, publicCheck } from './gift-cards';
import {
  addDays,
  freshId,
  instant,
  LOC_AMERSFOORT,
  LOC_UTRECHT,
  nowIso,
  SLUG_AMERSFOORT,
  SLUG_UTRECHT,
  today,
  TZ,
} from './ids';
import { addPublicReservation, RESERVATION_TYPES } from './reservations';

const HORIZON = 90;
const ACCENT = '#7D7B57';

const slugLocation = (slug: string) =>
  slug === SLUG_UTRECHT ? LOC_UTRECHT : slug === SLUG_AMERSFOORT ? LOC_AMERSFOORT : null;

function publicLocation(slug: string) {
  const utrecht = slug === SLUG_UTRECHT;
  return {
    name: utrecht ? 'De Gouden Lepel' : 'De Gouden Lepel Amersfoort',
    bookingClosed: false,
    town: utrecht ? 'Utrecht' : 'Amersfoort',
    phone: utrecht ? '030 123 4567' : '033 765 4321',
    timeZone: TZ,
    openingHours: [],
    today: today(),
    onlineMaxParty: 8,
    groupRequestsEnabled: true,
    leadMinutes: 60,
    horizonDays: HORIZON,
    cancelHours: 24,
    languages: ['nl', 'en', 'de', 'fr'],
    defaultLanguage: 'nl',
    widget: {
      style: 'classic',
      accent: ACCENT,
      headings: 'serif',
      corners: 12,
      askPhone: false,
      askOccasion: true,
      askNote: true,
      askMarketing: true,
      fullerTimesHint: false,
      showOffers: true,
    },
    design: defaultWidgetDesign({ accent: ACCENT, headings: 'serif', corners: 12 }),
    deposit: null,
    offers: [],
    siblings: utrecht
      ? [{ name: 'De Gouden Lepel Amersfoort', publicSlug: SLUG_AMERSFOORT, town: 'Amersfoort' }]
      : [{ name: 'De Gouden Lepel', publicSlug: SLUG_UTRECHT, town: 'Utrecht' }],
    menus: [],
    ...(utrecht
      ? { reservationTypes: RESERVATION_TYPES.map((t) => ({ id: t.id, name: t.name, translations: {}, weekdays: [] })) }
      : {}),
    bookingExperiences: false,
    google: 'open',
    publicBooking: 'open',
    captcha: { provider: 'test' },
    notices: [],
  };
}

const TIMES = ['17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00'];

function month(ctx: Ctx) {
  const locationId = slugLocation(ctx.params[0]!)!;
  const wanted = ctx.query.get('month') ?? today().slice(0, 7);
  const pax = Number(ctx.query.get('pax') ?? 2);
  const [y, m] = wanted.split('-').map(Number) as [number, number];
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const horizonEnd = addDays(today(), HORIZON);
  return ok({
    locationId,
    month: wanted,
    partySize: pax,
    channel: 'online',
    partyRoute: pax > 8 ? 'request' : 'book',
    days: Array.from({ length }, (_, i) => {
      const date = `${wanted}-${String(i + 1).padStart(2, '0')}`;
      return { date, status: date < today() || date > horizonEnd ? 'outside' : 'bookable' };
    }),
    today: today(),
    horizonEnd,
    indicative: true,
    computedAt: nowIso(),
  });
}

function day(ctx: Ctx) {
  const locationId = slugLocation(ctx.params[0]!)!;
  const date = ctx.query.get('date') ?? today();
  const pax = Number(ctx.query.get('pax') ?? 2);
  // Today only the times still at least an hour ahead.
  const soon = new Date(Date.now() + 60 * 60_000).toISOString();
  const slots = TIMES.map((time) => ({
    time,
    occurrence: null,
    startAt: instant(date, time),
    durationMinutes: 120,
    shortened: false,
    route: pax > 8 ? 'request' : 'book',
  })).filter((slot) => slot.startAt > soon);
  return ok({
    locationId,
    date,
    partySize: pax,
    channel: 'online',
    status: slots.length ? 'bookable' : 'full',
    partyRoute: pax > 8 ? 'request' : 'book',
    slots,
    indicative: true,
    computedAt: nowIso(),
  });
}

function hold(ctx: Ctx) {
  const body = (ctx.body ?? {}) as { date?: string; time?: string; partySize?: number };
  const date = body.date ?? today();
  const time = body.time ?? '19:00';
  return {
    status: 201,
    body: {
      id: freshId(0x40),
      date,
      time,
      startAt: instant(date, time),
      durationMinutes: 120,
      partySize: body.partySize ?? 2,
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    },
  };
}

function reserve(ctx: Ctx) {
  const slug = ctx.params[0]!;
  const locationId = slugLocation(slug)!;
  const body = (ctx.body ?? {}) as {
    date?: string;
    time?: string;
    partySize?: number;
    language?: 'nl' | 'en' | 'de' | 'fr';
    guest?: { name?: string; email?: string; phone?: string };
    note?: string;
    reservationTypeId?: string;
    giftCardCode?: string;
  };
  if (body.giftCardCode) {
    const check = publicCheck(slug, body.giftCardCode);
    if (check.status !== 200) return error(404, 'GIFT_CARD_NOT_FOUND');
  }
  const date = body.date ?? today();
  const time = body.time ?? '19:00';
  const pax = body.partySize ?? 2;
  const id = freshId(0x5e);
  addPublicReservation({
    id,
    locationId,
    date,
    time,
    pax,
    name: body.guest?.name ?? 'Gast',
    email: body.guest?.email ?? '',
    phone: body.guest?.phone ?? null,
    typeId: body.reservationTypeId ?? null,
    note: body.note ?? null,
  });
  if (body.giftCardCode) claimForBooking(body.giftCardCode, id);
  return {
    status: 201,
    body: {
      reservation: {
        id,
        date,
        time,
        startAt: instant(date, time),
        durationMinutes: 120,
        partySize: pax,
        bookingStatus: pax > 8 ? 'request' : 'confirmed',
        language: body.language ?? 'nl',
        manageUrl: `${location.origin}/manage/VoorbeeldBeheerlinkGeenEchteReservering`,
        experience: null,
      },
    },
  };
}

const known = (handler: (ctx: Ctx) => ReturnType<typeof ok>) => (ctx: Ctx) =>
  slugLocation(ctx.params[0]!) ? handler(ctx) : error(404, 'NOT_FOUND');

export const publicRoutes: Route[] = [
  route(
    'GET',
    `/public/book/${SEG}`,
    known((ctx) => ok(publicLocation(ctx.params[0]!))),
    PublicLocation,
  ),
  route('GET', `/public/book/${SEG}/availability/month`, known(month), MonthAvailability),
  route('GET', `/public/book/${SEG}/availability`, known(day), DayAvailability),
  route('POST', `/public/book/${SEG}/holds`, known(hold), PublicHold),
  route('POST', `/public/book/${SEG}/reservations`, known(reserve), PublicReservationResult),
  route('POST', `/public/book/${SEG}/experience-events`, () => ok()),
];
