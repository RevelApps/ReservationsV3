import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays } from '../../lib/i18n';
import { fakeApi, LOC_A, LOC_B, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, operationalDay } from '../../test/reservation-fixtures';

// OS-002 § 8.2: the day view's one compact toolbar (the product owner's example 20-12-2026). It never jumps: every control
// stays in its place for Dag, Week, Maand and another day; what only works in the day view is disabled.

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
    [`GET ${BASE}/day-summary`]: () => ok({ items: [], today: DATE }),
  });
}

const dateIn = (router: { state: { location: { search: string } } }) =>
  new URLSearchParams(router.state.location.search).get('date');

/** The number of controls in the toolbar: the same number in the same order means nothing moved. */
const controls = () => document.querySelectorAll('.dayhead-bar button, .dayhead-bar select').length;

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

  it('Vandaag goes back to today in one tap and then stays in place, disabled', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    const today = await screen.findByRole('button', { name: 'Vandaag' });
    expect(today).toBeEnabled();
    fireEvent.click(today);
    await waitFor(() => expect(dateIn(router)).toBeNull());
    expect(screen.getByRole('button', { name: 'Vandaag' })).toBeDisabled();
  });

  it('Dag, Week and Maand keep every control in its place; day-only controls are disabled', async () => {
    setup();
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    // Period and zone (the fixture has Kamer and Serre) once the floor is there.
    await waitFor(() => expect(screen.getAllByRole('combobox')).toHaveLength(2));
    const inDay = controls();
    for (const value of ['week', 'month', 'day']) {
      fireEvent.change(screen.getByRole('combobox', { name: 'Periode' }), { target: { value } });
      await waitFor(() => expect(screen.getByRole('combobox', { name: 'Periode' })).toHaveValue(value));
      expect(controls()).toBe(inDay);
      expect(screen.getByRole('button', { name: 'Lijst' })).toHaveProperty('disabled', value !== 'day');
      expect(screen.getByRole('button', { name: /^Meer opties/ })).toBeEnabled();
    }
  });

  it('the zone choice keeps its place while another day loads (Codex 740360c6)', async () => {
    let floors = 0;
    fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, permissions: ALL_PERMISSIONS })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      [`GET ${BASE}/reservations`]: () => ok({ items: [] }),
      [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
      // the first day's floor answers; the next day's never does, so that day stays loading
      [`GET ${BASE}/floor`]: () => (++floors === 1 ? ok(floor()) : new Promise(() => undefined)),
      [`GET ${BASE}/day-summary`]: () => ok({ items: [], today: DATE }),
    });
    const { router } = renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    await waitFor(() => expect(screen.getAllByRole('combobox')).toHaveLength(2));
    const inDay = controls();
    fireEvent.click(screen.getByRole('button', { name: 'Volgende dag' }));
    await waitFor(() => expect(dateIn(router)).toBe(addDays(DATE, 1)));
    await waitFor(() => expect(floors).toBe(2));
    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    expect(controls()).toBe(inDay);
    // and Meer opties keeps its zone row, so the rows below it do not move either
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    const menu = screen.getByRole('group', { name: 'Meer opties' });
    expect(within(menu).getByRole('button', { name: 'Serre' })).toBeInTheDocument();
  });

  it('another restaurant never shows the zones of the one before while its floor loads (Codex a81ed4c7)', async () => {
    fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, permissions: ALL_PERMISSIONS })),
      [`GET /orgs/${ORG}/locations`]: () =>
        ok({ items: [location(LOC_A, 'Noord Utrecht'), location(LOC_B, 'Zuid Utrecht')] }),
      [`GET ${BASE}/reservations`]: () => ok({ items: [] }),
      [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`GET ${BASE}/day-summary`]: () => ok({ items: [], today: DATE }),
      [`GET /orgs/${ORG}/locations/${LOC_B}/reservations`]: () => ok({ items: [] }),
      [`GET /orgs/${ORG}/locations/${LOC_B}/operational-day`]: () => ok(operationalDay()),
      // B's floor never answers, so B stays loading
      [`GET /orgs/${ORG}/locations/${LOC_B}/floor`]: () => new Promise(() => undefined),
      [`GET /orgs/${ORG}/locations/${LOC_B}/day-summary`]: () => ok({ items: [], today: DATE }),
    });
    const { router } = renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    await waitFor(() => expect(screen.getAllByRole('combobox')).toHaveLength(2));
    expect(screen.getAllByRole('option', { name: 'Serre' }).length).toBeGreaterThan(0);
    await router.navigate(`/l/${LOC_B}/reservations?date=${DATE}&view=list`);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_B}/reservations`));
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByRole('option', { name: 'Serre' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    const menu = screen.getByRole('group', { name: 'Meer opties' });
    expect(within(menu).queryByRole('button', { name: 'Serre' })).not.toBeInTheDocument();
  });

  it('a new render does not format the date samples again (Codex 740360c6)', async () => {
    setup();
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    await waitFor(() => expect(screen.getAllByRole('combobox')).toHaveLength(2));
    const original = Intl.DateTimeFormat;
    let made = 0;
    Intl.DateTimeFormat = new Proxy(original, {
      construct(target, args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
        made++;
        return new target(...args);
      },
      apply(target, _self, args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
        made++;
        return target(...args);
      },
    });
    try {
      fireEvent.change(screen.getByRole('combobox', { name: 'Periode' }), { target: { value: 'week' } });
      await waitFor(() => expect(screen.getByRole('combobox', { name: 'Periode' })).toHaveValue('week'));
    } finally {
      Intl.DateTimeFormat = original;
    }
    // about 500 formatted samples per render before the fix; a render now formats only what it shows
    expect(made).toBeLessThan(120);
  });

  it('search, full screen and the filters sit behind Meer opties', async () => {
    setup();
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    fireEvent.click(await screen.findByRole('button', { name: /^Meer opties/ }));
    const menu = screen.getByRole('group', { name: 'Meer opties' });
    expect(within(menu).getByRole('button', { name: /gast of tafel/i })).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Volledig scherm plannen' })).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Hele dag' })).toBeInTheDocument();
  });
});
