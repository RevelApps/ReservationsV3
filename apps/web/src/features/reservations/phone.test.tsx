import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays } from '../../lib/i18n';
import { installLayoutMode } from '../../lib/layout/layout-mode';
import { fakeApi, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, K2, operationalDay, reservation, S1 } from '../../test/reservation-fixtures';

// FEAT-017 (DR-142): at phone width the workspace offers Today, Bookings,
// Messages and Reports only, and another deep link opens Today (AC-1);
// Bookings shows fourteen days, the day by time (Calendar) and per table
// (Tables) with the same reservations (AC-5); a reservation opens full screen
// over the list; installed, the app marks itself standalone (item 5).

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const PERMISSIONS = [...ALL_PERMISSIONS, 'guest.read', 'report.read', 'settings.modify'];

const media = (phone: boolean, standalone = false) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: (phone && query.includes('560px')) || (standalone && query.includes('standalone')),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

const rows = [
  reservation(1, { time: '19:00' }),
  reservation(2, { time: '19:00', seatId: K2 }),
  reservation(3, { time: '20:30', seatId: S1, partySize: 4 }),
  reservation(4, { time: '21:00', seatId: null, bookingStatus: 'cancelled' }),
];

function setup(items = rows, permissions = PERMISSIONS) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    [`GET ${BASE}/day-strip`]: () =>
      ok({
        from: DATE,
        today: DATE,
        days: Array.from({ length: 14 }, (_, i) => ({
          date: addDays(DATE, i),
          reservations: i === 0 ? 3 : i,
          guests: i * 2,
          closed: i === 6,
        })),
      }),
    [`GET ${BASE}/messages`]: () => ok({ items: [], unread: 0 }),
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-22T10:00:00Z'));
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the phone version (AC-1)', () => {
  it('offers the four destinations only', async () => {
    media(true);
    setup();
    renderApp(`/l/${LOC_A}/today`);
    const nav = await screen.findByRole('navigation', { name: 'Hoofdmenu' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Vandaag', 'Boekingen', 'Berichten', 'Rapportage']);
    expect(screen.queryByRole('navigation', { name: 'Paginamenu' })).toBeNull();
  });

  it('opens Today for a deep link to a screen a phone does not offer', async () => {
    media(true);
    setup();
    const { router } = renderApp(`/l/${LOC_A}/settings/general`);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/today`));
  });

  it('marks itself standalone when installed to the home screen (item 5)', () => {
    media(true, true);
    installLayoutMode();
    expect(document.documentElement.dataset.standalone).toBe('');
    expect(document.documentElement.dataset.phone).toBe('');
    media(false);
    installLayoutMode();
    expect(document.documentElement.dataset.standalone).toBeUndefined();
  });
});

describe('Bookings on a phone (item 3)', () => {
  it('shows fourteen days, and the day as a list', async () => {
    media(true);
    setup();
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}`);
    const strip = await screen.findByRole('list', { name: 'De komende 14 dagen' });
    expect(within(strip).getAllByRole('button')).toHaveLength(14);
    expect(within(strip).getAllByRole('button')[0]).toHaveAttribute('aria-pressed', 'true');
    expect(within(strip).getAllByRole('button')[6]).toHaveTextContent('dicht');
    expect(screen.getByText('3 reserveringen · 8 gasten')).toBeInTheDocument();

    const calendar = await screen.findByRole('region', { name: 'Lijst' });
    expect(within(calendar).getByRole('region', { name: '19:00' })).toHaveTextContent('Gast 1');
    expect(within(calendar).getByRole('region', { name: '19:00' })).toHaveTextContent('Gast 2');
  });

  const tile = (name: RegExp) => screen.findByRole('button', { name });
  it('Tables: the zone as tiles, at a chosen hour (DR-206)', async () => {
    media(true);
    setup([...rows, reservation(5, { time: '20:00', seatId: null })]);
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=tables`);
    // Another day opens at its first hour: nobody there yet, and the tile says how long it stays free.
    expect(await tile(/^K1, vrij/)).toHaveTextContent('Vrij tot 19:00');
    fireEvent.click(screen.getByRole('button', { name: '19:00' }));
    expect(await tile(/^K1, bezet: Gast 1, .*Verwacht$/)).toHaveTextContent('om 19:00');
    expect(await tile(/^K2, bezet: Gast 2/)).toBeInTheDocument();
    expect(screen.queryByText('Gast 3')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Serre' }));
    expect(await tile(/^S1, vrij/)).toHaveTextContent('Vrij tot 20:30');
    // Without a table: always there, whatever the zone or hour. A cancelled booking takes no table.
    expect(within(screen.getByRole('region', { name: 'Nog zonder tafel' })).getAllByRole('button')).toHaveLength(1);
  });

  it('Tables: a booked tile opens the booking, a free one a new booking there at that hour', async () => {
    media(true);
    setup();
    const { router } = renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=tables&at=19:00`);
    fireEvent.click(await tile(/^K1, bezet: Gast 1/));
    expect(await screen.findByRole('dialog', { name: 'Gast 1' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(router.state.location.search).not.toMatch(/[?&]r=/));
    fireEvent.click(screen.getByRole('button', { name: 'Serre' }));
    fireEvent.click(await tile(/^S1, vrij/));
    const form = await screen.findByRole('dialog', { name: 'Nieuwe reservering' });
    expect(within(form).getByLabelText('Tijd')).toHaveDisplayValue('19:00');
    expect(await within(form).findByRole('button', { name: /^Tafel S1 Wijzig/ })).toBeInTheDocument();
  });

  it('opens a reservation full screen over the list, which stays in place', async () => {
    media(true);
    setup();
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}`);
    const calendar = await screen.findByRole('region', { name: 'Lijst' });
    fireEvent.click(within(calendar).getByRole('button', { name: /Gast 3/ }));
    expect(await screen.findByRole('dialog', { name: 'Gast 3' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Lijst' })).toBeInTheDocument();
  });
});

// ZC item 6: on a phone, too, a request with an open time proposal says so.
describe('a request with a proposed time on a phone', () => {
  it('its line is marked "Voorgesteld", with the proposed time; a request without one has no mark', async () => {
    media(true);
    setup([
      reservation(1, {
        time: '19:00',
        bookingStatus: 'request',
        proposal: { date: DATE, time: '20:30', startAt: `${DATE}T18:30:00.000Z` },
      }),
      reservation(2, { time: '21:00', seatId: K2, bookingStatus: 'request' }),
    ]);
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}`);
    const calendar = await screen.findByRole('region', { name: 'Lijst' });
    const line = within(calendar).getByRole('button', { name: /Gast 1/ });
    expect(within(line).getByText('Voorgesteld')).toHaveAttribute('title', `Voorgesteld: ${DATE} 20:30`);
    const other = within(calendar).getByRole('button', { name: /Gast 2/ });
    expect(within(other).queryByText('Voorgesteld')).toBeNull();
  });
});

describe('a new reservation on a phone (DR-205)', () => {
  it('opens the same short form, not the full editor', async () => {
    media(true);
    setup();
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Nieuwe reservering' }));
    const dlg = await screen.findByRole('dialog', { name: 'Nieuwe reservering' });
    expect(dlg).toHaveClass('qp');
    expect(within(dlg).getByLabelText('Naam')).toBeInTheDocument();
    expect(within(dlg).queryByRole('tab')).toBeNull();
  });
});

describe('Load reservations on a phone (FEAT-040)', () => {
  it('stands under the list for who may import, and for nobody else', async () => {
    media(true);
    setup(rows, [...PERMISSIONS, 'import.execute']);
    const first = renderApp(`/l/${LOC_A}/reservations`);
    fireEvent.click(await screen.findByRole('link', { name: 'Reserveringen inladen' }));
    expect(await screen.findByRole('heading', { name: 'Reserveringen inladen' })).toBeInTheDocument();
    first.unmount();

    setup();
    renderApp(`/l/${LOC_A}/reservations`);
    await screen.findByRole('region', { name: 'Lijst' });
    expect(screen.queryByRole('link', { name: 'Reserveringen inladen' })).toBeNull();
  });
});
