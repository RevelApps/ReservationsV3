import type { LocationReport, ReportFigures } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, LOC_B, location, me, ok, ORG, renderApp } from '../../test/harness';
import { openMenuGroup } from '../../test/menu';

// Block B21a component tests: the reports page (REP-001..003) and the
// cross-location report in the HQ area (REP-004), against a fake API. The
// flow against the real API is in e2e/reports.e2e.ts.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const SERVICE = '0192f0a0-0000-7000-8000-0000000000d1';
const SERVICE2 = '0192f0a0-0000-7000-8000-0000000000d2';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const figures = (extra: Partial<ReportFigures> = {}): ReportFigures => ({
  booked: 40,
  arrived: 30,
  guests: 84,
  noShows: { count: 2, of: 36, rate: 0.0556 },
  cancellations: { count: 4, of: 40, rate: 0.1 },
  averagePartySize: 2.8,
  stay: { minutes: 95, source: 'measured', measuredVisits: 28 },
  occupancy: { plannedSeatHours: 120, availableSeatHours: 400, rate: 0.3 },
  turns: { value: 1.75, services: 7 },
  repeat: { count: 3, of: 12, rate: 0.25 },
  withoutTable: 1,
  ...extra,
});

const report = (extra: Partial<LocationReport> = {}): LocationReport => ({
  locationId: LOC_A,
  from: '2026-09-16',
  to: '2026-09-22',
  figures: figures(),
  guestsPerWeekday: [10, 4, 6, 8, 20, 30, 6],
  arrivals: [
    { time: '18:00', guests: 30 },
    { time: '19:30', guests: 54 },
  ],
  sources: [
    { source: 'widget', reservations: 18, guests: 52 },
    { source: 'phone', reservations: 12, guests: 32 },
  ],
  noShowGuests: 5,
  days: [
    {
      date: '2026-09-22',
      booked: 6,
      expectedGuests: 14,
      guests: 12,
      noShows: 1,
      cancellations: 0,
      occupancy: { plannedSeatHours: 21, availableSeatHours: 60, rate: 0.35 },
      services: [
        {
          serviceId: SERVICE,
          name: 'Diner',
          reservations: 6,
          guests: 14,
          occupancy: { plannedSeatHours: 21, availableSeatHours: 60, rate: 0.35 },
          turns: 1.5,
        },
      ],
    },
  ],
  ...extra,
});

function setup(
  options: {
    permissions?: string[];
    locationId?: string;
    locale?: 'nl' | 'en';
    handlers?: Record<string, Handler>;
  } = {},
) {
  return fakeApi({
    'GET /me': () =>
      ok(
        me({
          locationId: 'locationId' in options ? options.locationId : LOC_A,
          permissions: options.permissions ?? ['location.read', 'report.read', 'reservation.read'],
          locale: options.locale,
        }),
      ),
    [`GET /orgs/${ORG}/locations`]: () =>
      ok({ items: [location(LOC_A, 'Noord Utrecht'), location(LOC_B, 'Amersfoort')] }),
    [`GET ${BASE}/reports/summary`]: () => ok(report()),
    [`GET ${BASE}/reports/reservation-types`]: () =>
      ok({
        from: '2026-09-16',
        to: '2026-09-22',
        total: 36,
        items: [
          { reservationTypeId: SERVICE, name: 'Lunch zakelijk', colour: '#336699', active: true, count: 10 },
          { reservationTypeId: SERVICE2, name: 'Brunch', colour: '#aa3300', active: false, count: 0 },
          { reservationTypeId: null, name: null, colour: null, active: true, count: 26 },
        ],
      }),
    ...options.handlers,
  });
}

describe('the reports page (REP-001..003)', () => {
  it('shows every figure with what it counts, the charts, the sources, the types and each day with its services', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/reports`);
    const tiles = await screen.findByRole('list', { name: 'Kerncijfers' });
    const tile = (name: string) => within(tiles).getByText(name).closest('[role="listitem"]')!.textContent;
    expect(tile('Gekomen gasten')).toMatch(/84.*30 van 40 boekingen aangekomen/);
    expect(tile('Geplande bezetting')).toMatch(/30\s?%.*geplande stoeluren tegen capaciteit/);
    expect(tile('No-showpercentage')).toMatch(/5,6\s?%.*2 van 36 afgeronde boekingen/);
    expect(tile('Gemiddelde zittijd')).toMatch(/95 min.*gemeten over 28 bezoeken/);
    expect(tile('Herhaalbezoek')).toMatch(/25\s?%.*van 12 gasten met een profiel/);
    expect(screen.getByText('za is je drukste dag: 36% van de gasten.')).toBeInTheDocument();
    expect(screen.getByText('De piek ligt rond 19:30: 64% van de aankomsten.')).toBeInTheDocument();
    expect(screen.getByText('Website')).toBeInTheDocument();
    expect(await screen.findByText('Lunch zakelijk')).toBeInTheDocument();
    // FEAT-024 P12: in the type's colour, "(uit)" for a type switched off, "n · %".
    const lunch = screen.getByText('Lunch zakelijk').closest('.srcrow')!;
    expect(lunch.querySelector('.typedot')!.getAttribute('style')).toMatch(/#336699|51, 102, 153/);
    expect(lunch).toHaveTextContent(/10 · 28\s?%/);
    expect(screen.getByText('Brunch (uit)')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Per dag en dienst' });
    expect(within(table).getByRole('row', { name: /Diner 6 14 35\s?% 1,50/ })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/RevPASH .* rekent Guestit ze niet uit/);
    const call = api.calls.find((c) => c.key === `GET ${BASE}/reports/summary`)!;
    expect(call).toBeTruthy();
  });

  it('the pane "What this gives you": own and portal guests, no-shows, without a table, two actions, the period (FEAT-024 P12)', async () => {
    setup({
      handlers: {
        [`GET ${BASE}/reports/summary`]: () =>
          ok(
            report({
              sources: [
                { source: 'widget', reservations: 18, guests: 52 },
                { source: 'thefork', reservations: 4, guests: 9 },
                { source: 'google', reservations: 3, guests: 7 },
              ],
              noShowGuests: 5,
            }),
          ),
      },
    });
    const { router } = renderApp(`/l/${LOC_A}/reports`);
    const pane = await screen.findByRole('region', { name: 'Wat dit je oplevert' });
    const value = (label: string) => within(pane).getByText(label).parentElement!.textContent;
    expect(value('Gasten via je eigen kanalen')).toMatch(/59$/);
    expect(value('Gasten via portalen')).toMatch(/9$/);
    expect(value('Niet komen opdagen')).toMatch(/5 gasten$/);
    expect(within(pane).getByText('Nu 12% van je boekingen.')).toBeInTheDocument();
    expect(within(pane).getByText(/^Nu 5,6\s?% no-show over deze periode\.$/)).toBeInTheDocument();
    fireEvent.click(within(pane).getByRole('button', { name: 'Instellen' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/rules`));
  });

  it('Export downloads the figures and each day as a CSV file (FEAT-024 P12; the prototype only simulated a PDF)', async () => {
    setup();
    let blob: Blob | undefined;
    const createObjectURL = vi.fn((b: Blob) => {
      blob = b;
      return 'blob:report';
    });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    renderApp(`/l/${LOC_A}/reports`);
    await screen.findByRole('list', { name: 'Kerncijfers' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Exporteren' })[0]!);
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    const text = await blob!.text();
    expect(text).toMatch(/Gekomen gasten;84/);
    expect(text).toMatch(/2026-09-22;/);
  });

  it('a period chip asks the server for that period; beyond 90 days the type counts are not asked for', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/reports`);
    await screen.findByRole('list', { name: 'Kerncijfers' });
    // FEAT-024 P12: the period is in the header and again in the pane; the header's switch.
    fireEvent.click(screen.getAllByRole('button', { name: '365 dagen' })[0]!);
    await waitFor(() => expect(api.count(`GET ${BASE}/reports/summary`)).toBe(2));
    expect(await screen.findByText('Beschikbaar voor perioden tot 90 dagen.')).toBeInTheDocument();
    expect(api.count(`GET ${BASE}/reports/reservation-types`)).toBe(1);
  });

  it('without data a figure shows a dash and says why, never 0 %', async () => {
    setup({
      handlers: {
        [`GET ${BASE}/reports/summary`]: () =>
          ok(
            report({
              figures: figures({
                booked: 0,
                arrived: 0,
                guests: 0,
                noShows: { count: 0, of: 0, rate: null },
                cancellations: { count: 0, of: 0, rate: null },
                averagePartySize: null,
                stay: { minutes: null, source: null, measuredVisits: 0 },
                turns: { value: null, services: 0 },
                repeat: { count: 0, of: 0, rate: null },
              }),
              guestsPerWeekday: [0, 0, 0, 0, 0, 0, 0],
              arrivals: [],
              sources: [],
              days: [],
            }),
          ),
      },
    });
    renderApp(`/l/${LOC_A}/reports`);
    const tiles = await screen.findByRole('list', { name: 'Kerncijfers' });
    const tile = (name: string) => within(tiles).getByText(name).closest('[role="listitem"]')!.textContent;
    expect(tile('No-showpercentage')).toMatch(/—/);
    expect(tile('Herhaalbezoek')).toMatch(/—.*nog geen gekoppelde gasten/);
    expect(tile('Table turns')).toMatch(/—.*nog geen dienst met tafels/);
    expect(screen.getAllByText('Nog geen gasten in deze periode.').length).toBeGreaterThan(0);
  });

  it('in English', async () => {
    setup({ locale: 'en' });
    renderApp(`/l/${LOC_A}/reports`);
    expect(await screen.findByRole('heading', { name: 'Reports' })).toBeInTheDocument();
    expect(await screen.findByText(/30 of 40 bookings arrived/)).toBeInTheDocument();
  });

  it('the menu shows Rapportage with report.read only', async () => {
    setup({ permissions: ['location.read', 'reservation.read'] });
    renderApp(`/l/${LOC_A}/reservations`);
    const insights = await openMenuGroup('Inzichten');
    expect(insights && within(insights).queryByRole('link', { name: 'Rapportage' })).toBeNull();
  });
});

describe('the cross-location report (REP-004)', () => {
  it('every location side by side and the total; in the HQ menu with report.read at organisation scope', async () => {
    setup({
      locationId: undefined,
      handlers: {
        [`GET /orgs/${ORG}/reports/summary`]: () =>
          ok({
            organisationId: ORG,
            from: '2026-09-16',
            to: '2026-09-22',
            locations: [
              { locationId: LOC_B, name: 'Amersfoort', figures: figures({ booked: 10, guests: 20 }) },
              { locationId: LOC_A, name: 'Noord Utrecht', figures: figures() },
            ],
            total: figures({ booked: 50, guests: 104 }),
          }),
      },
    });
    renderApp(`/l/${LOC_A}/hq/reports`);
    const table = await screen.findByRole('table', { name: 'Per vestiging' });
    const rows = within(table)
      .getAllByRole('row')
      .map((row) => row.textContent);
    expect(rows[1]).toMatch(/^Amersfoort10/);
    expect(rows[2]).toMatch(/^Noord Utrecht40/);
    expect(rows[3]).toMatch(/^Totaal50104/);
    const hqMenu = within((await openMenuGroup('Inzichten'))!).getByRole('group', { name: 'Hoofdkantoor' });
    expect(within(hqMenu).getByRole('link', { name: 'Rapportage' })).toBeInTheDocument();
  });
});

describe('the Booking Experiences report card (block B32; FEAT-007 P12)', () => {
  const experiences = (items: unknown[]) => ({
    [`GET ${BASE}/reports/booking-experiences`]: () =>
      ok({
        from: '2026-09-16',
        to: '2026-09-22',
        items,
        evenings: items.length
          ? [
              {
                date: '2026-09-19',
                windowStart: '17:00',
                windowEnd: '18:00',
                firstRound: 9,
                withExperience: 4,
                turns: 1.75,
              },
            ]
          : [],
      }),
  });

  it('shows per experience what was shown, chosen, booked and given, and per evening the first round', async () => {
    setup({
      handlers: experiences([
        {
          experienceId: '0192f0a0-0000-7000-8000-00000000e001',
          name: 'Vroege vogels',
          status: 'active',
          shown: 40,
          selected: 12,
          booked: 9,
          bookedOtherTime: 8,
          issued: 14,
          estimatedCost: '35.00',
        },
      ]),
    });
    renderApp(`/l/${LOC_A}/reports`);
    const card = (await screen.findByRole('heading', { name: 'Booking Experiences', level: 2 })).closest('section')!;
    expect(within(card).getByRole('row', { name: /Vroege vogels 40 12 9 8 14 €\s?35,00/ })).toBeVisible();
    expect(within(card).getByRole('row', { name: /17:00–18:00 9 4 1,75/ })).toBeVisible();
    expect(within(card).getByText(/Geen omzetclaims/)).toBeVisible();
  });

  it('is absent for a location without experiences', async () => {
    const api = setup({ handlers: experiences([]) });
    renderApp(`/l/${LOC_A}/reports`);
    await waitFor(() => expect(api.count(`GET ${BASE}/reports/booking-experiences`)).toBe(1));
    expect(screen.queryByRole('heading', { name: 'Booking Experiences', level: 2 })).toBeNull();
  });
});

describe('Google as a channel (block B33; FEAT-009 P11)', () => {
  const channels = (
    origins: {
      origin: 'link' | 'unknown';
      reservations: number;
      guests: number;
      cancellations: number;
      noShows: number;
    }[],
  ) => ({
    [`GET ${BASE}/reports/channels`]: () =>
      ok({
        from: '2026-09-16',
        to: '2026-09-22',
        origins,
        weekdays: [0, 0, 0, 0, 4, 6, 0],
        hours: Array.from({ length: 24 }, (_, h) => (h === 19 ? 8 : h === 18 ? 2 : 0)),
        allReservations: 20,
        revenue: null,
      }),
  });

  it('shows per origin the counts, the share, guests per weekday and the busiest hour; revenue is a dash', async () => {
    setup({
      handlers: channels([
        { origin: 'link', reservations: 4, guests: 9, cancellations: 1, noShows: 0 },
        { origin: 'unknown', reservations: 1, guests: 1, cancellations: 0, noShows: 1 },
      ]),
    });
    renderApp(`/l/${LOC_A}/reports`);
    const card = (await screen.findByRole('heading', { name: 'Google als kanaal', level: 2 })).closest('section')!;
    expect(within(card).getByText(/25\s?% van alle reserveringen/)).toBeVisible();
    expect(within(card).getByRole('row', { name: 'Reserveringslink 4 9 1 0 —' })).toBeVisible();
    expect(within(card).getByRole('row', { name: 'Kanaal onbekend 1 1 0 1 —' })).toBeVisible();
    expect(within(card).getByRole('row', { name: '0 0 0 0 4 6 0' })).toBeVisible();
    expect(within(card).getByText('De meeste gasten via Google komen rond 19:00.')).toBeVisible();
    expect(within(card).getByText(/geen commissies of conversies geschat/)).toBeVisible();
  });

  it('is absent when the period has no Google booking', async () => {
    const api = setup({
      handlers: channels([
        { origin: 'link', reservations: 0, guests: 0, cancellations: 0, noShows: 0 },
        { origin: 'unknown', reservations: 0, guests: 0, cancellations: 0, noShows: 0 },
      ]),
    });
    renderApp(`/l/${LOC_A}/reports`);
    await waitFor(() => expect(api.count(`GET ${BASE}/reports/channels`)).toBe(1));
    expect(screen.queryByRole('heading', { name: 'Google als kanaal', level: 2 })).toBeNull();
  });
});

describe('gift cards in the reports (FEAT-025 item 12; DR-171 g)', () => {
  const GIFT = '0192f0a0-0000-7000-8000-0000000000f1';
  const SHARED = '0192f0a0-0000-7000-8000-0000000000f2';
  const zeroMonth = (month: string) => ({
    month,
    soldCents: 0,
    redeemedCents: 0,
    reversedCents: 0,
    expiredCents: 0,
    cancelledCents: 0,
    outstandingCents: 0,
  });
  const months = (last: Partial<ReturnType<typeof zeroMonth>> = {}) => [
    ...[
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
    ].map(zeroMonth),
    { ...zeroMonth('2026-09'), ...last },
  ];
  const giftCardReport = (extra: Record<string, unknown> = {}) => ({
    locationId: LOC_A,
    from: '2026-09-16',
    to: '2026-09-22',
    currency: 'EUR',
    period: {
      soldGiftCards: { count: 3, cents: 17500 },
      soldPackages: { count: 1, cents: 17900 },
      redeemedCents: 3500,
      reversedCents: 2000,
      expiredCents: 3000,
      cancelledCents: 2500,
    },
    liability: {
      asOf: '2026-09-22',
      issuedCents: 35400,
      redeemedCents: 7500,
      reversedCents: 2000,
      expiredCents: 3000,
      cancelledCents: 2500,
      outstandingCents: 24400,
    },
    products: [
      {
        productId: SHARED,
        name: 'Groepsbon',
        kind: 'gift_card',
        shared: true,
        sold: { count: 1, cents: 10000 },
        redeemedCents: 4000,
        expiredCents: 0,
        outstandingCents: 6000,
      },
      {
        productId: GIFT,
        name: 'Waardebon',
        kind: 'gift_card',
        shared: false,
        sold: { count: 2, cents: 7500 },
        redeemedCents: 1500,
        expiredCents: 3000,
        outstandingCents: 3500,
      },
    ],
    months: months({ soldCents: 35400, redeemedCents: 3500, reversedCents: 2000, outstandingCents: 24400 }),
    packages: { booked: 2, redeemed: 1 },
    locations: [],
    ...extra,
  });
  const withGiftCards = ['location.read', 'report.read', 'reservation.read', 'giftcard.read'];

  it('totals, the liability reconciled, each product, twelve months, packages booked and the VAT note', async () => {
    setup({
      permissions: withGiftCards,
      handlers: { [`GET ${BASE}/reports/gift-cards`]: () => ok(giftCardReport()) },
    });
    renderApp(`/l/${LOC_A}/reports`);
    const card = (await screen.findByRole('heading', { name: 'Cadeaubonnen en arrangementen', level: 2 })).closest(
      'section',
    )!;
    const tiles = within(card).getByRole('list', { name: 'Cijfers cadeaubonnen' });
    const tile = (name: string) => within(tiles).getByText(name).closest('[role="listitem"]')!.textContent;
    expect(tile('Verkocht')).toMatch(/€\s?354,00.*3 cadeaubonnen · 1 arrangement/);
    expect(tile('Ingewisseld')).toMatch(/€\s?15,00.*€\s?20,00 teruggedraaid/);
    expect(tile('Verlopen')).toMatch(/€\s?30,00.*plus €\s?25,00 geannuleerd/);
    expect(tile('Staat nog open')).toMatch(/€\s?244,00/);
    const liability = within(card).getByRole('table', { name: 'Openstaande verplichting' });
    expect(within(liability).getByRole('row', { name: /Uitgegeven €\s?354,00/ })).toBeVisible();
    expect(within(liability).getByRole('row', { name: /Teruggedraaid €\s?20,00/ })).toBeVisible();
    expect(within(liability).getByRole('row', { name: /Staat open op .* €\s?244,00/ })).toBeVisible();
    const products = within(card).getByRole('table', { name: 'Per product' });
    expect(
      within(products).getByRole('row', { name: /Groepsbon\s?· Cadeaubon · alle vestigingen 1 €\s?100,00/ }),
    ).toBeVisible();
    const series = within(card).getByRole('table', { name: 'Per maand' });
    expect(within(series).getAllByRole('row')).toHaveLength(13);
    // Newest month first; redeemed net of reversals.
    expect(within(series).getAllByRole('row')[1]).toHaveTextContent(/sep.*2026.*€\s?354,00.*€\s?15,00.*€\s?244,00/);
    expect(within(card).getByText('Arrangementen geboekt via de website: 2 · ingewisseld: 1')).toBeVisible();
    expect(within(card).getByRole('note')).toHaveTextContent(/Btw wordt hier niet berekend/);
    // DR-174 (d): a gift card is a means of payment; packages are left to the accountant.
    expect(within(card).getByRole('note')).toHaveTextContent(/bij de verkoop geen btw/);
    expect(within(card).getByRole('note')).toHaveTextContent(/Voor arrangementen: vraag het je boekhouder/);
  });

  it('exports the gift card figures as CSV, amounts in euros', async () => {
    setup({
      permissions: withGiftCards,
      handlers: { [`GET ${BASE}/reports/gift-cards`]: () => ok(giftCardReport()) },
    });
    let blob: Blob | undefined;
    const createObjectURL = vi.fn((b: Blob) => {
      blob = b;
      return 'blob:gift-cards';
    });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    renderApp(`/l/${LOC_A}/reports`);
    const card = (await screen.findByRole('heading', { name: 'Cadeaubonnen en arrangementen', level: 2 })).closest(
      'section',
    )!;
    fireEvent.click(within(card).getByRole('button', { name: 'Exporteren' }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    const text = await blob!.text();
    expect(text).toMatch(/Verkochte cadeaubonnen;3;175\.00/);
    expect(text).toMatch(/Staat nog open;244\.00/);
    expect(text).toMatch(/Waardebon;2;75\.00;15\.00;30\.00;35\.00/);
  });

  it('is hidden without giftcard.read, and is not even asked for', async () => {
    const api = setup({ handlers: { [`GET ${BASE}/reports/gift-cards`]: () => ok(giftCardReport()) } });
    renderApp(`/l/${LOC_A}/reports`);
    await screen.findByRole('list', { name: 'Kerncijfers' });
    expect(screen.queryByRole('heading', { name: 'Cadeaubonnen en arrangementen' })).toBeNull();
    expect(api.count(`GET ${BASE}/reports/gift-cards`)).toBe(0);
  });

  it('stays out of the way for a location that never sold a card', async () => {
    const empty = giftCardReport({
      period: {
        soldGiftCards: { count: 0, cents: 0 },
        soldPackages: { count: 0, cents: 0 },
        redeemedCents: 0,
        reversedCents: 0,
        expiredCents: 0,
        cancelledCents: 0,
      },
      liability: {
        asOf: '2026-09-22',
        issuedCents: 0,
        redeemedCents: 0,
        reversedCents: 0,
        expiredCents: 0,
        cancelledCents: 0,
        outstandingCents: 0,
      },
      products: [],
      months: months(),
      packages: { booked: 0, redeemed: 0 },
    });
    const api = setup({
      permissions: withGiftCards,
      handlers: { [`GET ${BASE}/reports/gift-cards`]: () => ok(empty) },
    });
    renderApp(`/l/${LOC_A}/reports`);
    await waitFor(() => expect(api.count(`GET ${BASE}/reports/gift-cards`)).toBe(1));
    expect(screen.queryByRole('heading', { name: 'Cadeaubonnen en arrangementen' })).toBeNull();
  });

  it('HQ: the organisation with each location, with giftcard.read at organisation scope', async () => {
    const organisation = giftCardReport({
      locationId: null,
      locations: [
        {
          locationId: LOC_B,
          name: 'Amersfoort',
          period: {
            ...giftCardReport().period,
            soldGiftCards: { count: 1, cents: 3000 },
            soldPackages: { count: 0, cents: 0 },
            redeemedCents: 4000,
            reversedCents: 0,
          },
          liability: { ...giftCardReport().liability, outstandingCents: 0 },
          packages: { booked: 0, redeemed: 0 },
        },
        {
          locationId: LOC_A,
          name: 'Noord Utrecht',
          period: giftCardReport().period,
          liability: giftCardReport().liability,
          packages: { booked: 2, redeemed: 1 },
        },
      ],
    });
    setup({
      locationId: undefined,
      permissions: withGiftCards,
      handlers: {
        [`GET /orgs/${ORG}/reports/summary`]: () =>
          ok({ organisationId: ORG, from: '2026-09-16', to: '2026-09-22', locations: [], total: figures() }),
        [`GET /orgs/${ORG}/reports/gift-cards`]: () => ok(organisation),
      },
    });
    renderApp(`/l/${LOC_A}/hq/reports`);
    const table = await screen.findByRole('table', { name: 'Bonnen per vestiging' });
    expect(within(table).getByRole('row', { name: /Amersfoort €\s?30,00 €\s?40,00 €\s?0,00/ })).toBeVisible();
    expect(within(table).getByRole('row', { name: /Noord Utrecht €\s?354,00 €\s?15,00 €\s?244,00/ })).toBeVisible();
  });

  it('HQ without giftcard.read: no gift card section', async () => {
    const api = setup({
      locationId: undefined,
      handlers: {
        [`GET /orgs/${ORG}/reports/summary`]: () =>
          ok({ organisationId: ORG, from: '2026-09-16', to: '2026-09-22', locations: [], total: figures() }),
      },
    });
    renderApp(`/l/${LOC_A}/hq/reports`);
    await screen.findByRole('table', { name: 'Per vestiging' });
    expect(screen.queryByRole('heading', { name: 'Cadeaubonnen en arrangementen' })).toBeNull();
    expect(api.count(`GET /orgs/${ORG}/reports/gift-cards`)).toBe(0);
  });

  it('in English', async () => {
    setup({
      locale: 'en',
      permissions: withGiftCards,
      handlers: { [`GET ${BASE}/reports/gift-cards`]: () => ok(giftCardReport()) },
    });
    renderApp(`/l/${LOC_A}/reports`);
    expect(await screen.findByRole('heading', { name: 'Gift cards and packages', level: 2 })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Outstanding liability' })).toBeInTheDocument();
    expect(screen.getByText(/VAT is not calculated here/)).toBeInTheDocument();
    expect(
      screen.getByText(/no VAT at the sale; VAT falls on the normal revenue when it is redeemed/),
    ).toBeInTheDocument();
  });
});
