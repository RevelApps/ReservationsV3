import type { Reservation } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, K1, operationalDay, reservation } from '../../test/reservation-fixtures';
import { textOn, topTag, TYPE_NONE, TYPE_WALKIN, vividColour } from './block-colour';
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
    // The zone header counts the tables in use; the legend is the prototype's.
    expect(screen.getAllByText(/1 in gebruik/).length).toBeGreaterThan(0);
    expect(screen.getByText('Kleur = type')).toBeInTheDocument();
    expect(screen.getByText('Omdekken')).toBeInTheDocument();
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
  it('has no Today button; the search opens from its icon and Escape closes it', async () => {
    setup([reservation(1, { time: '19:00' })]);
    renderApp(matrix);
    await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    expect(screen.queryByRole('button', { name: 'Vandaag' })).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /gast of tafel/i }));
    const search = screen.getByRole('searchbox', { name: /gast of tafel/i });
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('shows Whole day / Per service and counts in the Filters popover', async () => {
    setup([reservation(1, { time: '19:00' }), reservation(2, { time: '20:00', seatId: null })]);
    renderApp(matrix);
    await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    // "N without table" sits in the toolbar.
    expect(screen.getByRole('button', { name: /zonder tafel/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const menu = screen.getByRole('group', { name: 'Filters' });
    expect(within(menu).getByRole('button', { name: 'Hele dag' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(menu).getByRole('button', { name: /^Bevestigd 2$/ })).toBeInTheDocument();
    expect(within(menu).getAllByRole('button', { name: 'Alle' }).length).toBe(2);
  });

  it('full-screen planning hides the shell, is remembered, and Escape leaves it', async () => {
    setup([reservation(1, { time: '19:00' })]);
    renderApp(matrix);
    await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    fireEvent.click(screen.getByRole('button', { name: 'Volledig scherm plannen' }));
    expect(document.documentElement.dataset.planfocus).toBe('1');
    expect(localStorage.getItem('guestit.planFocus')).toBe('1');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(document.documentElement.dataset.planfocus).toBeUndefined());
    expect(localStorage.getItem('guestit.planFocus')).toBeNull();
  });
});

void K1;
