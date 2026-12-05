import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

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

  it('has no Reservation button without reservation.create', async () => {
    setup(
      DAY,
      ALL_PERMISSIONS.filter((p) => p !== 'reservation.create'),
    );
    renderApp(`/l/${LOC_A}/today`);
    expect(await screen.findByText('59')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nieuwe reservering' })).not.toBeInTheDocument();
  });
});
