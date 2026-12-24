import type { OptimizerKpis, Predictions } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderAdvanced, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, operationalDay, reservation } from '../../test/reservation-fixtures';

// Block B21b component tests: the table planner's figures on the reports page
// (OPT-010), today's expected demand (PRED-002) and the advisory prediction
// indicators in the day view and the reservation editor (PRED-001, PRED-003,
// PRED-004; register DR-89), against a fake API. The flow against the real
// API is in e2e/predictions.e2e.ts.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const rate = (count: number, of: number) => ({ count, of, rate: of ? count / of : null });

const kpis = (extra: Partial<OptimizerKpis> = {}): OptimizerKpis => ({
  locationId: LOC_A,
  from: '2026-09-16',
  to: '2026-09-22',
  seatUtilization: { guests: 60, seats: 80, rate: 0.75, stays: 24 },
  fragmentation: { hours: 6, services: 4, perService: 1.5 },
  turnEfficiency: { measuredMinutes: 2160, plannedMinutes: 2400, ratio: 0.9, stays: 24 },
  rejectedDemand: rate(1, 4),
  capacityUtilization: { plannedSeatHours: 120, availableSeatHours: 400, rate: 0.3 },
  durationError: { meanAbsoluteMinutes: 12.4, stays: 20 },
  acceptance: rate(3, 4),
  overrides: rate(1, 10),
  capacityUnlocked: { seats: 6, moves: 3 },
  noShowCalibration: {
    predictions: 30,
    buckets: Array.from({ length: 10 }, (_, i) => ({
      from: i / 10,
      to: (i + 1) / 10,
      predictions: i === 0 ? 30 : 0,
      predicted: i === 0 ? 0.06 : null,
      actual: i === 0 ? 0.1 : null,
    })),
  },
  modelVersions: ['baseline-1'],
  ...extra,
});

const reservationId = reservation(1).id;
const predictions = (extra: Partial<Predictions> = {}): Predictions => ({
  locationId: LOC_A,
  date: DATE,
  modelVersion: 'baseline-1',
  reservations: [
    {
      reservationId,
      partySize: 2,
      duration: { minutes: 105, source: 'baseline', samples: 24, plannedMinutes: 120 },
      noShow: { probability: 0.05, source: 'baseline' },
      cancellation: { probability: 0.1, source: 'baseline' },
    },
  ],
  demand: [
    { time: '18:00', guests: 0 },
    { time: '19:00', guests: 6.5 },
    { time: '19:30', guests: 3 },
  ],
  expected: { reservations: 12, noShows: 0.6, cancellations: 1.2 },
  baseline: {
    historyFrom: '2026-06-24',
    historyTo: '2026-09-21',
    noShow: { rate: 0.05, settled: 80 },
    cancellation: { rate: 0.1, booked: 90 },
    durations: [],
  },
  ...extra,
});

function setup(options: { permissions?: string[]; locale?: 'nl' | 'en'; handlers?: Record<string, Handler> } = {}) {
  return fakeApi({
    'GET /me': () =>
      ok(me({ locationId: LOC_A, permissions: options.permissions ?? ALL_PERMISSIONS, locale: options.locale })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: [reservation(1)] }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    [`GET ${BASE}/reports/summary`]: () =>
      ok({
        locationId: LOC_A,
        from: '2026-09-16',
        to: '2026-09-22',
        figures: {
          booked: 0,
          arrived: 0,
          guests: 0,
          noShows: rate(0, 0),
          cancellations: rate(0, 0),
          averagePartySize: null,
          stay: { minutes: null, source: null, measuredVisits: 0 },
          occupancy: { plannedSeatHours: 0, availableSeatHours: 0, rate: null },
          turns: { value: null, services: 0 },
          repeat: rate(0, 0),
          withoutTable: 0,
        },
        guestsPerWeekday: [0, 0, 0, 0, 0, 0, 0],
        arrivals: [],
        sources: [],
        days: [],
        noShowGuests: 0,
      }),
    [`GET ${BASE}/reports/optimizer`]: () => ok(kpis()),
    [`GET ${BASE}/predictions`]: () => ok(predictions()),
    ...options.handlers,
  });
}

describe('the table planner on the reports page (OPT-010)', () => {
  it('every figure with what it counts, and the no-show predictions against what happened', async () => {
    setup({ permissions: ['location.read', 'report.read'] });
    renderApp(`/l/${LOC_A}/reports`);
    const card = (await screen.findByRole('heading', { name: 'Tafelplanner' })).closest('section')!;
    const tiles = within(card).getByRole('list', { name: 'Tafelplanner' });
    const tile = (name: string) => within(tiles).getByText(name).closest('[role="listitem"]')!.textContent;
    expect(tile('Stoelbenutting')).toMatch(/75\s?%.*60 gasten op 80 stoelen/);
    expect(tile('Losse gaten')).toMatch(/1,5 u.*over 4 diensten/);
    expect(tile('Gemiste vraag')).toMatch(/25\s?%.*1 van 4 online zoekacties/);
    expect(tile('Voorstellen toegepast')).toMatch(/75\s?%.*3 van 4 voorgestelde/);
    expect(tile('Afwijkingen door personeel')).toMatch(/10\s?%.*1 van 10/);
    expect(tile('Stoelen vrijgespeeld')).toMatch(/6.*door 3 toegepaste verplaatsingen/);
    expect(tile('Afwijking verblijfsvoorspelling')).toMatch(/12 min.*over 20 verblijven/);
    const table = within(card).getByRole('table', { name: /No-showvoorspellingen/ });
    // Only buckets with predictions are listed.
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByRole('row', { name: /0\s?%–10\s?% 30 6,0\s?% 10,0\s?%/ })).toBeInTheDocument();
    expect(within(card).getByText('Modellen: baseline-1')).toBeInTheDocument();
  });

  it('without data a figure shows a dash, never 0 %', async () => {
    setup({
      permissions: ['location.read', 'report.read'],
      handlers: {
        [`GET ${BASE}/reports/optimizer`]: () =>
          ok(
            kpis({
              seatUtilization: { guests: 0, seats: 0, rate: null, stays: 0 },
              acceptance: rate(0, 0),
              noShowCalibration: { predictions: 0, buckets: [] },
              modelVersions: [],
            }),
          ),
      },
    });
    renderApp(`/l/${LOC_A}/reports`);
    const card = (await screen.findByRole('heading', { name: 'Tafelplanner' })).closest('section')!;
    const tile = (name: string) => within(card).getByText(name).closest('[role="listitem"]')!.textContent;
    expect(tile('Stoelbenutting')).toMatch(/^Stoelbenutting—/);
    expect(tile('Voorstellen toegepast')).toMatch(/^Voorstellen toegepast—/);
    expect(within(card).getByText('Nog geen voorspellingen om te vergelijken.')).toBeInTheDocument();
  });

  it('today’s expected guests per half hour with prediction.read; not asked for without it', async () => {
    const withRead = setup({ permissions: ['location.read', 'report.read', 'prediction.read'] });
    const view = renderApp(`/l/${LOC_A}/reports`);
    const bars = await screen.findByRole('list', { name: 'Verwachte gasten vandaag' });
    // Empty slots are left out.
    expect(
      within(bars)
        .getAllByRole('listitem')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual(['19:00: ongeveer 6,5 gasten', '19:30: ongeveer 3,0 gasten']);
    expect(withRead.calls.find((c) => c.key === `GET ${BASE}/predictions`)).toBeTruthy();
    view.unmount();
    vi.unstubAllGlobals();

    const without = setup({ permissions: ['location.read', 'report.read'] });
    renderApp(`/l/${LOC_A}/reports`);
    await screen.findByRole('heading', { name: 'Tafelplanner' });
    expect(screen.queryByRole('heading', { name: 'Verwachte gasten vandaag' })).not.toBeInTheDocument();
    expect(without.count(`GET ${BASE}/predictions`)).toBe(0);
  });

  it('in English', async () => {
    setup({ locale: 'en', permissions: ['location.read', 'report.read'] });
    renderApp(`/l/${LOC_A}/reports`);
    const card = (await screen.findByRole('heading', { name: 'Table planner' })).closest('section')!;
    expect(within(card).getByText('3 of 4 suggested moves')).toBeInTheDocument();
  });
});

describe('prediction indicators in the day view and the editor (advisory; DR-89)', () => {
  const page = (query = '') => `/l/${LOC_A}/reservations?date=${DATE}${query}`;

  it('the day shows the expected no-shows and cancellations', async () => {
    setup({ permissions: [...ALL_PERMISSIONS, 'prediction.read'] });
    renderApp(page());
    // FEAT-024 P2: the forecast sits in the Filters popover, so the toolbar keeps the prototype's look.
    fireEvent.click(await screen.findByRole('button', { name: /^Meer opties/ }));
    expect(await screen.findByTestId('day-forecast')).toHaveTextContent('Verwacht: ~0,6 no-shows · ~1,2 annuleringen');
  });

  it('without history the day shows nothing', async () => {
    const calls = setup({
      permissions: [...ALL_PERMISSIONS, 'prediction.read'],
      handlers: {
        [`GET ${BASE}/predictions`]: () =>
          ok(predictions({ expected: { reservations: 12, noShows: null, cancellations: null } })),
      },
    });
    const api = calls;
    renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: /^Meer opties/ }));
    await waitFor(() => expect(api.count(`GET ${BASE}/predictions`)).toBeGreaterThan(0));
    await screen.findAllByText('Gast 1');
    expect(screen.queryByTestId('day-forecast')).not.toBeInTheDocument();
  });

  it('the editor shows the predicted stay and that the booking keeps its own length', async () => {
    setup({ permissions: [...ALL_PERMISSIONS, 'prediction.read'] });
    await renderAdvanced(page(`&r=${reservationId}`));
    expect(await screen.findByTestId('predicted-stay')).toHaveTextContent(
      'Verwachte verblijfsduur 105 min (uit 24 gemeten verblijven; de reservering houdt 120 min)',
    );
  });

  it('without prediction.read nothing is asked for or shown', async () => {
    const api = setup({ permissions: ALL_PERMISSIONS.filter((key) => key !== 'prediction.read') });
    renderApp(page(`&r=${reservationId}`));
    await screen.findAllByText('Gast 1');
    expect(screen.queryByTestId('predicted-stay')).not.toBeInTheDocument();
    expect(screen.queryByTestId('day-forecast')).not.toBeInTheDocument();
    expect(api.count(`GET ${BASE}/predictions`)).toBe(0);
  });
});
