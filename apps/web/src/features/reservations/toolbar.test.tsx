import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays } from '../../lib/i18n';
import { fakeApi, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, operationalDay } from '../../test/reservation-fixtures';

// OS-002 § 8.2: the day view's one toolbar (Alex' design 20-12-2026).

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions: ALL_PERMISSIONS })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: [] }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
  });
}

const dateIn = (router: { state: { location: { search: string } } }) =>
  new URLSearchParams(router.state.location.search).get('date');

describe('the day toolbar (OS-002 § 8.2)', () => {
  it('five quick taps on Volgende dag land exactly five days later, and five on Vorige dag back again', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    const next = await screen.findByRole('button', { name: 'Volgende dag' });
    for (let i = 0; i < 5; i++) fireEvent.click(next);
    await waitFor(() => expect(dateIn(router)).toBe(addDays(DATE, 5)));
    const previous = screen.getByRole('button', { name: 'Vorige dag' });
    for (let i = 0; i < 5; i++) fireEvent.click(previous);
    await waitFor(() => expect(dateIn(router)).toBe(DATE));
  });

  it('Vandaag shows on another day and goes back to today in one tap', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    fireEvent.click(await screen.findByRole('button', { name: 'Vandaag' }));
    await waitFor(() => expect(dateIn(router)).toBeNull());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Vandaag' })).not.toBeInTheDocument());
  });

  it('the groups in the order of the design: date and period left, view in the middle, + Reservering right', async () => {
    setup();
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    const bar = (await screen.findByRole('button', { name: 'Volgende dag' })).closest('.dayhead-bar')!;
    const part = (name: string) => bar.querySelector(name)!;
    const [left, middle, right] = [part('.ph-left'), part('.ph-mid'), part('.ph-right')];
    expect(left.querySelector('[aria-label="Periode"], .periodseg')).not.toBeNull();
    expect(left.textContent).toContain('Vandaag');
    expect(middle.querySelector('.iconseg')).not.toBeNull();
    expect(right.querySelector('.newresbtn')).not.toBeNull();
  });
});
