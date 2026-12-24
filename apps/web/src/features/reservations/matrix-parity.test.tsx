import type { Reservation } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, K1, operationalDay, reservation } from '../../test/reservation-fixtures';
import { textOn, topTag, TYPE_NONE, TYPE_WALKIN, vividColour } from './block-colour';
import { mondayOf, periodLabel, periodRange, shiftMonth } from './PeriodOverview';
import { relativeDay } from './toolbar';

// FEAT-024 P2 (register DR-161): the Bookings toolbar and the time matrix as in the prototype v48.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const matrix = `/l/${LOC_A}/reservations?date=${DATE}&view=matrix`;
const TYPE = '0192f0a0-0000-7000-8000-00000000e001';

function setup(rows: Reservation[], handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions: ALL_PERMISSIONS })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: rows }),
    [`GET ${BASE}/operational-day`]: () => ok({ ...operationalDay(), turnMinutes: 15, slotMinutes: 15 }),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    [`GET ${BASE}/reservation-types`]: () =>
      ok({
        items: [
          {
            id: TYPE,
            name: 'Diner',
            colour: '#4D8A8C',
            active: true,
            position: 0,
            usage: 1,
            version: 1,
            translations: {},
            availability: { zoneIds: [], days: [] },
            visibility: 'public' as const,
          },
        ],
      }),
    ...handlers,
  });
}

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.planfocus;
});

describe('block colours (prototype typeFel)', () => {
  it('makes a type colour vivid and readable, slate without a type, amber for a walk-in', () => {
    expect(vividColour('#4D8A8C')).toMatch(/^#[0-9a-f]{6}$/);
    expect(vividColour(null)).toBe(TYPE_NONE);
    expect(vividColour('not a colour')).toBe(TYPE_NONE);
    expect(TYPE_WALKIN).toBe('#B7791F');
    expect(textOn(TYPE_NONE)).toBe('#FFFFFF');
    // A teal type gets dark text, as in the prototype's screenshots.
    expect(textOn(vividColour('#4D8A8C'))).toBe('#1F1F1C');
    expect(textOn('#F1F1EA')).toBe('#1F1F1C');
  });

  it('picks one prominent tag in the prototype order, in Dutch or English', () => {
    expect(topTag(['VIP', 'Allergie'])).toEqual({ name: 'Allergie', icon: '⚠' });
    expect(topTag(['birthday'])).toEqual({ name: 'birthday', icon: '🎂' });
    expect(topTag(['Stamgast'])).toEqual({ name: 'Stamgast', icon: '•' });
    expect(topTag([])).toBeNull();
  });

  it('labels a date relative to today', () => {
    const t = ((key: string) => key) as never;
    expect(relativeDay(t, '2026-09-22', '2026-09-22', 'nl')).toBe('day.rel.today');
    expect(relativeDay(t, '2026-09-23', '2026-09-22', 'nl')).toBe('day.rel.tomorrow');
    expect(relativeDay(t, '2026-09-21', '2026-09-22', 'nl')).toBe('day.rel.yesterday');
    expect(relativeDay(t, '2026-09-30', '2026-09-22', 'nl')).toBe('wo 30 sep');
  });
});

describe('the time matrix as in the prototype', () => {
  it('fills a block in the type colour with the offer, a note bubble and one tag; a turnaround follows it', async () => {
    setup([
      reservation(1, {
        time: '19:00',
        reservationTypeId: TYPE,
        offerName: 'Driegangenmenu · vast',
        note: 'Bij het raam',
        tags: ['VIP', 'Allergie'],
      }),
    ]);
    renderApp(matrix);
    const block = await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    expect(block).toHaveClass('fel');
    expect(block.style.getPropertyValue('--tc')).toBe(vividColour('#4D8A8C'));
    expect(block.style.getPropertyValue('--tt')).toBe(textOn(vividColour('#4D8A8C')));
    expect(block).toHaveTextContent('Driegangenmenu');
    expect(block).not.toHaveTextContent('vast');
    expect(within(block).getByTitle('Bij het raam')).toBeInTheDocument();
    expect(within(block).getByTitle('Allergie')).toHaveTextContent('⚠');
    expect(document.querySelector('.mx-buf')).toHaveAttribute(
      'title',
      expect.stringMatching(/^Omdekken 15 min — tafel weer vrij om \d\d:\d\d$/),
    );
    // The zone header counts the tables in use; no legend or hint takes room below the planner (DR-202).
    expect(screen.getAllByText(/1 in gebruik/).length).toBeGreaterThan(0);
    expect(screen.queryByText('Kleur = type')).toBeNull();
    expect(screen.queryByText(/Veeg of sleep/)).toBeNull();
  });

  it('a cancelled booking keeps the outline look and no turnaround', async () => {
    setup([reservation(1, { time: '19:00', bookingStatus: 'cancelled' })]);
    renderApp(matrix);
    const block = await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    expect(block).not.toHaveClass('fel');
    expect(document.querySelector('.mx-buf')).toBeNull();
  });
});

describe('the Bookings toolbar as in the prototype', () => {
  it('shows Vandaag only on another day (OS-002 § 8.2); the search opens from its icon and Escape closes it', async () => {
    setup([reservation(1, { time: '19:00' })]);
    renderApp(matrix);
    await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    expect(screen.getByRole('button', { name: 'Vandaag' })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    fireEvent.click(screen.getByRole('button', { name: /gast of tafel/i }));
    const search = screen.getByRole('searchbox', { name: /gast of tafel/i });
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('shows Whole day / Per service and counts in the Filters popover', async () => {
    setup([reservation(1, { time: '19:00' }), reservation(2, { time: '20:00', seatId: null })]);
    renderApp(matrix);
    await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    // OS-002 § 8.2: "N without table" is an action in Meer opties.
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    const menu = screen.getByRole('group', { name: 'Meer opties' });
    expect(within(menu).getByRole('button', { name: /zonder tafel/ })).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Hele dag' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(menu).getByRole('button', { name: /^Bevestigd 2$/ })).toBeInTheDocument();
    expect(within(menu).getAllByRole('button', { name: 'Alle' }).length).toBe(2);
  });

  it('full-screen planning hides the shell, is remembered, and Escape leaves it', async () => {
    setup([reservation(1, { time: '19:00' })]);
    renderApp(matrix);
    await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Volledig scherm plannen' }));
    expect(document.documentElement.dataset.planfocus).toBe('1');
    expect(localStorage.getItem('guestit.planFocus')).toBe('1');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(document.documentElement.dataset.planfocus).toBeUndefined());
    expect(localStorage.getItem('guestit.planFocus')).toBeNull();
  });
});

void K1;

// FEAT-024 P3: the Week and Month views with the day summary from the server.
describe('the Week and Month views', () => {
  it('computes the visible days, the label and the month step', () => {
    expect(mondayOf('2026-10-08')).toBe('2026-10-05');
    expect(mondayOf('2026-10-05')).toBe('2026-10-05');
    expect(periodRange('week', '2026-10-08')).toMatchObject({ from: '2026-10-05', to: '2026-10-11' });
    // October 2026 starts on a Thursday: five whole weeks from 28 September.
    const month = periodRange('month', '2026-10-20');
    expect(month.from).toBe('2026-09-28');
    expect(month.days).toHaveLength(35);
    expect(month.to).toBe('2026-11-01');
    expect(shiftMonth('2026-01-31', 1)).toBe('2026-02-01');
    expect(shiftMonth('2026-01-15', -1)).toBe('2025-12-01');
    expect(periodLabel('month', '2026-10-20', 'en')).toBe('October 2026');
    expect(periodLabel('week', '2026-10-08', 'nl')).toBe('5 okt – 11 okt');
  });

  it('shows a card per day from the server and opens the day on a click', async () => {
    const days = periodRange('week', DATE).days.map((businessDate, i) => ({
      businessDate,
      open: i !== 0,
      reservations: i === 3 ? 2 : 0,
      guests: i === 3 ? 6 : 0,
      peakPct: i === 3 ? 95 : 0,
      services: i === 3 ? [{ name: 'Diner', reservations: 2, guests: 6 }] : [],
      notice: i === 0 ? 'Verbouwing' : null,
    }));
    const api = setup([], { [`GET ${BASE}/day-summary`]: () => ok({ items: days, today: DATE }) });
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&period=week`);
    const week = await screen.findByTestId('period-week');
    expect(api.count(`GET ${BASE}/day-summary`)).toBe(1);
    const busy = within(week).getByRole('button', { name: /2 reserveringen, 6 gasten/ });
    expect(busy.querySelector('.pw-bar i')).toHaveClass('vol');
    expect(within(busy).getByText('Diner')).toBeInTheDocument();
    expect(within(week).getByText('Gesloten: Verbouwing')).toBeInTheDocument();
    // Day-only controls are hidden in the week.
    expect(screen.queryByRole('button', { name: 'Zoek een gast of tafel' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Periode' })).toHaveValue('week');
    fireEvent.click(busy);
    await waitFor(() => expect(screen.queryByTestId('period-week')).toBeNull());
    expect(screen.getByRole('combobox', { name: 'Periode' })).toHaveValue('day');
  });
});

// FEAT-024 P2 part 2: the vertical matrix and the list rows as in the prototype.
describe('the vertical matrix and the list rows', () => {
  it('draws tables as columns with time running down when vertical is chosen in Filters', async () => {
    setup([reservation(1, { time: '19:00', note: 'Bij het raam', tags: ['VIP'] })]);
    renderApp(matrix);
    await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    expect(document.querySelector('.mx.v')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Verticaal' }));
    expect(document.querySelector('.mx.v')).not.toBeNull();
    expect(localStorage.getItem('guestit.mxOrientation')).toBe('v');
    const block = screen.getByRole('button', { name: /^Gast 1, 19:00/ });
    // Positioned along the time axis by top and height, not left and width.
    expect(block.style.top).not.toBe('');
    expect(block.style.left).toBe('');
    expect(screen.getByText('Tijd')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Tafel K1,/)).toContainElement(block);
    fireEvent.click(screen.getByRole('button', { name: 'Horizontaal' }));
    expect(document.querySelector('.mx.v')).toBeNull();
  });

  it('full screen is offered in the list too, so it can be left there (owner 2026-12-10)', async () => {
    setup([reservation(1, { time: '19:00' })]);
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    await screen.findByText('Gast 1');
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Volledig scherm plannen' }));
    expect(document.documentElement.dataset.planfocus).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'Volledig scherm verlaten (Esc)' }));
    await waitFor(() => expect(document.documentElement.dataset.planfocus).toBeUndefined());
  });

  it('a list row shows one tag icon after the name and the note underneath', async () => {
    setup([reservation(1, { time: '19:00', note: 'Bij het raam', tags: ['Allergie', 'VIP'] })]);
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    const tag = await screen.findByTitle('Allergie, VIP');
    expect(tag).toHaveClass('btag');
    expect(tag).toHaveTextContent('⚠');
    expect(screen.getByText('Bij het raam')).toHaveClass('rsub');
  });
});
