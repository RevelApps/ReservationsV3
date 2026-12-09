import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, floor, K1, reservation, S1 } from '../../test/reservation-fixtures';

// FEAT-014 items 4–5, FEAT-017 (DR-144, DR-154): the Today screen shows the
// day's figures against the same weekday last week, hides the comparison
// without data, and keeps the Reservation button beside the date.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const figures = (reservations: number, guests: number, occupancy: number | null, noShows: number) => ({
  reservations,
  guests,
  occupancy,
  noShows,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T09:00:00Z'));
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(overview: object, permissions = ALL_PERMISSIONS) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/today`]: () => ok(overview),
  });
}

const DAY = {
  date: '2026-12-03',
  comparedWith: '2026-11-26',
  figures: figures(59, 221, 0.97, 3),
  previous: figures(33, 126, 0.56, 0),
  seats: 126,
  byTime: [
    { time: '18:00', guests: 50 },
    { time: '19:00', guests: 84 },
    { time: '20:00', guests: 63 },
  ],
};

describe('Today', () => {
  it('greets, shows the figures against last Thursday and the peak of the day (AC-4)', async () => {
    setup(DAY);
    renderApp(`/l/${LOC_A}/today`);
    expect(await screen.findByRole('heading', { name: 'Goedemorgen, Mila', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText('59')).toBeInTheDocument();
    expect(screen.getByText('↑ 79% t.o.v. vorige donderdag')).toBeInTheDocument();
    expect(screen.getByText('↑ 41 punten t.o.v. vorige donderdag')).toBeInTheDocument();
    expect(screen.getByText('↑ 3 t.o.v. vorige donderdag')).toHaveClass('bad');
    expect(screen.getByText('Piek om 19:00: 84 gasten aan tafel, 67% van de 126 plaatsen.')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Bezetting door de dag' }).children).toHaveLength(3);
  });

  it('hides the comparison when last week had no data', async () => {
    setup({ ...DAY, previous: null });
    renderApp(`/l/${LOC_A}/today`);
    expect(await screen.findByText('59')).toBeInTheDocument();
    expect(screen.queryByText(/t\.o\.v\. vorige/)).not.toBeInTheDocument();
  });

  it('keeps Reservation beside the date and asks the next day on the arrow', async () => {
    const api = setup(DAY);
    renderApp(`/l/${LOC_A}/today`);
    const row = await screen.findByRole('group', { name: 'Datum' });
    expect(within(row).getByRole('button', { name: 'Nieuwe reservering' })).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Volgende dag' }));
    await waitFor(() => expect(api.count(`GET ${BASE}/today`)).toBe(2));
  });

  it('the Reviews tile shows the average and the count of the reviews (FEAT-024 P10, DR-161 af)', async () => {
    fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, permissions: [...ALL_PERMISSIONS, 'guest.read'] })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      [`GET ${BASE}/today`]: () => ok(DAY),
      [`GET ${BASE}/reviews`]: () =>
        ok({
          items: [],
          summary: { count: 4, average: 4.3, distribution: [0, 0, 1, 1, 2], topics: [] },
        }),
    });
    renderApp(`/l/${LOC_A}/today`);
    expect(await screen.findByText('gemiddeld · 4 reviews')).toBeInTheDocument();
    expect(screen.getByText('4,3')).toBeInTheDocument();
  });

  it('has no Reservation button without reservation.create', async () => {
    setup(
      DAY,
      ALL_PERMISSIONS.filter((p) => p !== 'reservation.create'),
    );
    renderApp(`/l/${LOC_A}/today`);
    expect(await screen.findByText('59')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nieuwe reservering' })).not.toBeInTheDocument();
  });

  // FEAT-024 P7: the prototype's Today — five tiles, the details behind Occupancy and the chart cards.
  const DAY_LIST = [
    reservation(1, { time: '18:00', partySize: 2, source: 'widget', seatId: K1 }),
    reservation(2, { time: '18:30', partySize: 4, source: 'phone', seatId: S1 }),
    reservation(3, { time: '19:15', partySize: 7, source: 'phone', seatId: null, assignment: null }),
    reservation(4, { time: '19:00', partySize: 3, bookingStatus: 'cancelled', seatId: null, assignment: null }),
  ];
  const summary = (businessDate: string, guests: number, reservations: number) => ({
    businessDate,
    open: true,
    reservations,
    guests,
    peakPct: 10,
    services: [{ name: 'Diner', reservations, guests }],
    notice: null,
  });
  function setupFull() {
    return fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, permissions: ALL_PERMISSIONS })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      [`GET ${BASE}/today`]: () => ok(DAY),
      [`GET ${BASE}/reservations`]: () => ok({ items: DAY_LIST }),
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`GET ${BASE}/day-summary`]: () =>
        ok({
          today: '2026-12-03',
          items: [summary('2026-12-03', 13, 3), summary('2026-12-05', 40, 11)],
        }),
    });
  }

  it('has five tiles; Occupancy opens the details with tables, types and services (FEAT-024 P7)', async () => {
    setupFull();
    renderApp(`/l/${LOC_A}/today`);
    // FEAT-024 P10: without reviews (the route answers 404 here) the tile says there are none yet.
    expect(await screen.findByText('Nog geen reviews')).toBeInTheDocument();
    const tile = screen.getByRole('button', { name: /Bezetting/ });
    expect(tile).toHaveAttribute('aria-expanded', 'false');
    expect(within(tile).getByText('Tik voor details')).toBeInTheDocument();
    fireEvent.click(tile);
    expect(tile).toHaveAttribute('aria-expanded', 'true');
    const details = await screen.findByRole('region', { name: /^Bezetting donderdag 3 december/ });
    expect(within(details).getByText('tafels met een reservering')).toBeInTheDocument();
    expect(within(details).getByText('tafels nu bezet')).toBeInTheDocument();
    // Three live reservations (the cancelled one does not count), 13 guests, one without a table.
    expect(within(details).getByText('13')).toBeInTheDocument();
    expect(within(details).getByText('nog zonder tafel').previousSibling).toHaveTextContent('1');
    expect(await within(details).findByText('Diner')).toBeInTheDocument();
    expect(within(details).getByText('Geen type')).toBeInTheDocument();
    expect(within(details).getAllByText(/Gast 1/)[0]).toBeInTheDocument();
    fireEvent.click(within(details).getByRole('button', { name: 'Details sluiten' }));
    expect(screen.queryByRole('region', { name: /^Bezetting donderdag/ })).toBeNull();
  });

  it('shows the six chart cards from the day and the next seven days (FEAT-024 P7)', async () => {
    setupFull();
    renderApp(`/l/${LOC_A}/today`);
    const arrivals = await screen.findByRole('region', { name: 'Aankomsten per uur' });
    expect(await within(arrivals).findByText('Drukste uur: 19:00 met 7 gasten.')).toBeInTheDocument();
    const week = screen.getByRole('region', { name: 'Gasten komende 7 dagen' });
    expect(await within(week).findByText(/Drukste dag: .* met 40 gasten in 11 reserveringen\./)).toBeInTheDocument();
    expect(within(week).getAllByRole('listitem')).toHaveLength(7);
    const size = screen.getByRole('region', { name: 'Reserveringen per groepsgrootte' });
    expect(within(size).getByText('Gemiddeld 4,3 gasten per reservering.')).toBeInTheDocument();
    const origin = screen.getByRole('region', { name: 'Reserveringen per herkomst' });
    expect(within(origin).getAllByRole('listitem')).toHaveLength(2);
    const status = screen.getByRole('region', { name: 'Reserveringen per status' });
    expect(within(status).getByText('Geannuleerd')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Gasten per type' })).toBeInTheDocument();
  });

  it('the date opens the date picker and loads the chosen day (FEAT-024 P7)', async () => {
    const api = setup(DAY);
    const { router } = renderApp(`/l/${LOC_A}/today`);
    fireEvent.change(await screen.findByLabelText('Kies een datum'), { target: { value: '2026-12-10' } });
    await waitFor(() => expect(router.state.location.search).toBe('?date=2026-12-10'));
    await waitFor(() => expect(api.count(`GET ${BASE}/today`)).toBe(2));
  });
});
