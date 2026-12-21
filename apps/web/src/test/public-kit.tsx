import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { defaultWidgetDesign, type Locale } from '@guestit/contracts';
import { render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createI18n } from '../lib/i18n';
import { publicRoutes } from '../public/routes';

/**
 * Test helpers of the public pages (block B37): the public routes with their
 * own providers, as public/main.tsx mounts them, plus answers shaped exactly
 * like the contract (the client parses every answer with its Zod schema).
 */
export function renderPublic(path: string, locale: Locale = 'nl') {
  const router = createMemoryRouter(publicRoutes, { initialEntries: [path] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const i18n = createI18n(locale);
  const utils = render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>,
  );
  return { ...utils, router, i18n };
}

export const SLUG = 'de-gouden-lepel';
export const LOCATION_ID = '0192f0a0-0000-7000-8000-0000000000b1';
export const TODAY = '2026-11-20';
const NOW = '2026-11-20T09:00:00.000Z';

export function publicLocation(overrides: Record<string, unknown> = {}) {
  return {
    name: 'De Gouden Lepel',
    town: 'Utrecht',
    phone: '030 123 4567',
    timeZone: 'Europe/Amsterdam',
    openingHours: [],
    today: TODAY,
    onlineMaxParty: 8,
    groupRequestsEnabled: true,
    leadMinutes: 60,
    horizonDays: 90,
    cancelHours: 24,
    languages: ['nl', 'en', 'de', 'fr'],
    defaultLanguage: 'nl',
    widget: {
      style: 'classic',
      accent: '#7D7B57',
      headings: 'serif',
      corners: 12,
      askPhone: false,
      askOccasion: true,
      askNote: true,
      askMarketing: true,
      fullerTimesHint: false,
      showOffers: true,
    },
    // FEAT-021: the design guests see before the first Publish, derived from the look above.
    design: defaultWidgetDesign({ accent: '#7D7B57', headings: 'serif', corners: 12 }),
    deposit: null,
    offers: [],
    siblings: [{ name: 'De Gouden Lepel Amersfoort', publicSlug: 'de-gouden-lepel-amersfoort', town: 'Amersfoort' }],
    publicBooking: 'open',
    bookingClosed: false,
    notices: [],
    menus: [],
    captcha: { provider: 'test' },
    bookingExperiences: false,
    google: 'open',
    ...overrides,
  };
}

/** November 2026 for a party: the 20th onwards bookable except the given full and closed dates. */
export function month(
  pax: number,
  options: { full?: string[]; closed?: string[]; route?: 'book' | 'request' | 'too-large' } = {},
) {
  const days = Array.from({ length: 30 }, (_, i) => {
    const date = `2026-11-${String(i + 1).padStart(2, '0')}`;
    const status =
      date < TODAY
        ? 'outside'
        : options.closed?.includes(date)
          ? 'closed'
          : options.full?.includes(date)
            ? 'full'
            : 'bookable';
    return { date, status };
  });
  return {
    locationId: LOCATION_ID,
    month: '2026-11',
    partySize: pax,
    channel: 'online',
    partyRoute: options.route ?? 'book',
    days,
    today: TODAY,
    horizonEnd: '2027-02-18',
    indicative: true,
    computedAt: NOW,
  };
}

export function slot(time: string, overrides: Record<string, unknown> = {}) {
  const [h, m] = time.split(':').map(Number) as [number, number];
  // Europe/Amsterdam is UTC+1 in November.
  const startAt = `2026-11-20T${String(h - 1).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
  return { time, occurrence: null, startAt, durationMinutes: 120, shortened: false, route: 'book', ...overrides };
}

export function day(date: string, pax: number, slots: unknown[], partyRoute: 'book' | 'request' = 'book') {
  return {
    locationId: LOCATION_ID,
    date,
    partySize: pax,
    channel: 'online',
    status: slots.length ? 'bookable' : 'full',
    partyRoute,
    slots,
    indicative: true,
    computedAt: NOW,
  };
}

export function hold(time: string, pax: number) {
  const s = slot(time);
  return {
    // One id per time, so a test sees which hold a booking carries (DR-77, review round 4).
    id: `0192f0a0-0000-7000-8000-0000000${time.replace(':', '')}e`,
    date: TODAY,
    time,
    startAt: s.startAt,
    durationMinutes: 120,
    partySize: pax,
    expiresAt: '2026-11-20T09:10:00.000Z',
  };
}

export function booked(time: string, pax: number, bookingStatus: 'confirmed' | 'request' = 'confirmed') {
  return {
    reservation: {
      id: '0192f0a0-0000-7000-8000-0000000000f1',
      date: TODAY,
      time,
      startAt: slot(time).startAt,
      durationMinutes: 120,
      partySize: pax,
      bookingStatus,
      language: 'nl',
      manageUrl: 'https://reserve.example.test/manage/AbCdEfGhIjKlMnOpQrStUv',
      experience: null,
    },
  };
}

export function manageView(overrides: Record<string, unknown> = {}, reservation: Record<string, unknown> = {}) {
  return {
    reservation: {
      date: '2026-11-25',
      time: '19:00',
      startAt: '2026-11-25T18:00:00.000Z',
      durationMinutes: 120,
      partySize: 2,
      bookingStatus: 'confirmed',
      visitStatus: 'expected',
      language: 'nl',
      guestName: 'Sanne de Vries',
      reservationType: null,
      experience: null,
      ...reservation,
    },
    location: {
      name: 'De Gouden Lepel',
      town: 'Utrecht',
      phone: '030 123 4567',
      timeZone: 'Europe/Amsterdam',
      openingHours: [],
    },
    cancelUntil: '2026-11-24T18:00:00.000Z',
    canCancel: true,
    // FEAT-022: off unless a test is about the change, so the cancel tests see only cancel.
    canChange: false,
    maxPartySize: 8,
    ...overrides,
  };
}
