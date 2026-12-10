import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layoutMode } from '../lib/layout/layout-mode';
import { fakeApi, LOC_A, LOC_B, location, me, ok, ORG, renderApp } from '../test/harness';

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  layoutMode.set('desktop');
});

function setup(permissions = ['location.read', 'reservation.read', 'settings.modify', 'report.read'], compact = false) {
  // compact: a window of 561–760 px — narrow, but wider than a phone (FEAT-017 matches the phone query apart).
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: compact && !query.includes('560px'),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () =>
      ok({ items: [location(LOC_A, 'Noord Utrecht'), location(LOC_B, 'Amersfoort')] }),
  });
}

// FEAT-024 P1 (DR-161): the prototype's shell — a flat rail; only Settings
// (and head office) has a page menu; the page search sits under Help.
const openHelp = () => fireEvent.click(screen.getByRole('button', { name: 'Hulp' }));

describe('CMS navigation in the reservation workspace', () => {
  it('shows the prototype rail with the other Guestit products at the bottom', async () => {
    setup();
    renderApp(`/l/${LOC_A}/reservations`);
    const rail = await screen.findByRole('navigation', { name: 'Hoofdmenu' });
    const names = within(rail)
      .getAllByRole('link')
      .map((a) => a.textContent);
    // Guests and Messages need permissions this user lacks; the products follow.
    expect(names).toEqual([
      'Vandaag',
      'Boekingen',
      'Toewijzen',
      'Tafels',
      'Wachtlijst',
      'Rapportage',
      'Control',
      'Teams',
    ]);
    expect(within(rail).getByRole('button', { name: 'Beheer' })).toBeInTheDocument();
    const products = within(rail).getByRole('group', { name: 'Naar een andere Guestit-omgeving' });
    expect(within(products).getByRole('link', { name: 'Naar Guestit Control' })).toHaveAttribute(
      'href',
      'https://guestitcms.netlify.app/',
    );
    expect(within(products).getByRole('link', { name: 'Naar Guestit Teams' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Paginamenu' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gebruikersmenu' })).toHaveTextContent('MMMila ManagerManager');
  });

  it('keeps the module rail in settings and returns to the last visited settings page', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/floor`);
    const rail = await screen.findByRole('navigation', { name: 'Hoofdmenu' });
    fireEvent.click(within(rail).getByRole('button', { name: 'Beheer' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`));
    expect(within(rail).getByRole('button', { name: 'Beheer' })).toHaveAttribute('aria-current', 'true');
    expect(within(rail).getByRole('link', { name: 'Rapportage' })).toBeInTheDocument();
    const pages = screen.getByRole('navigation', { name: 'Paginamenu' });
    expect(within(pages).getByRole('link', { name: 'Restaurantgegevens' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(within(pages).getByRole('link', { name: 'Reserveringsfases' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/phases`));
    fireEvent.click(within(rail).getByRole('link', { name: 'Tafels' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/floor`));
    expect(within(rail).getByRole('link', { name: 'Tafels' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(within(rail).getByRole('button', { name: 'Beheer' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/phases`));
    await act(() => router.navigate(-1));
    expect(within(rail).getByRole('link', { name: 'Tafels' })).toHaveAttribute('aria-current', 'page');
  });

  it('opens a section with one page straight from the rail, without a page menu', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/floor`);
    const rail = await screen.findByRole('navigation', { name: 'Hoofdmenu' });
    fireEvent.click(within(rail).getByRole('link', { name: 'Rapportage' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reports`));
    expect(within(rail).getByRole('link', { name: 'Rapportage' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('navigation', { name: 'Paginamenu' })).not.toBeInTheDocument();
  });

  it('searches only permitted pages from Help and lets the keyboard open the result', async () => {
    setup(['location.read', 'reservation.read']);
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    await screen.findByRole('navigation', { name: 'Hoofdmenu' });
    openHelp();
    const search = screen.getByRole('searchbox', { name: 'Zoek een pagina' });
    fireEvent.change(search, { target: { value: 'rapport' } });
    expect(within(screen.getByRole('search')).getByRole('status')).toHaveTextContent('0 pagina’s gevonden');
    expect(screen.queryByRole('link', { name: 'Rapportage' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hoofdkantoor' })).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'fases' } });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    const result = within(screen.getByRole('search')).getByRole('link', { name: /Reserveringsfases/ });
    expect(result).toHaveFocus();
    fireEvent.click(result);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/phases`));
    expect(screen.queryByRole('searchbox', { name: 'Zoek een pagina' })).not.toBeInTheDocument();
  });

  it('collapses the compact page menu after navigation and restores focus on Escape', async () => {
    setup(undefined, true);
    const { router } = renderApp(`/l/${LOC_A}/settings/general`);
    const toggle = await screen.findByRole('button', { name: 'Paginamenu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('navigation', { name: 'Paginamenu' })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    const link = screen.getByRole('link', { name: 'Openingstijden' });
    link.focus();
    fireEvent.keyDown(link, { key: 'Escape' });
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('link', { name: 'Openingstijden' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/hours`));
    expect(screen.queryByRole('navigation', { name: 'Paginamenu' })).not.toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('selects only the exact HQ page on a deep link', async () => {
    fakeApi({
      'GET /me': () => ok(me({ permissions: ['location.read', 'reservation.read', 'report.read'] })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    });
    renderApp(`/l/${LOC_A}/hq/reports`);
    const menu = await screen.findByRole('group', { name: 'Hoofdkantoor' });
    expect(within(menu).getByRole('link', { name: 'Rapportage' })).toHaveAttribute('aria-current', 'page');
    expect(within(menu).getByRole('link', { name: 'Overzicht' })).not.toHaveAttribute('aria-current');
  });
});

// FEAT-018 (register DR-143): a tablet shows the laptop layout; the adapted
// tablet view is a per-device choice in the user menu.
describe('layout on a tablet', () => {
  function tablet() {
    setup();
    // An iPad in landscape: wider than 760 px, narrower than 1280 px.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('1279px'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  }

  it('keeps the page menu beside the screen, as on a laptop', async () => {
    tablet();
    renderApp(`/l/${LOC_A}/settings/general`);
    expect(await screen.findByRole('navigation', { name: 'Paginamenu' })).toBeInTheDocument();
    expect(document.documentElement.dataset.layout).toBe('desktop');
    expect(document.documentElement.dataset.nav).toBeUndefined();
  });

  it('switches to the adapted tablet view and back, keeping the screen and its state (AC-3)', async () => {
    tablet();
    const { router } = renderApp(`/l/${LOC_A}/settings/general`);
    await screen.findByRole('navigation', { name: 'Paginamenu' });
    openHelp();
    const search = within(screen.getByRole('search')).getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'wacht' } });

    fireEvent.click(screen.getByRole('button', { name: 'Gebruikersmenu' }));
    const choice = screen.getByRole('menuitemcheckbox', { name: 'Aangepaste tabletweergave' });
    expect(choice).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(choice);

    expect(document.documentElement.dataset.layout).toBe('touch');
    expect(document.documentElement.dataset.nav).toBe('overlay');
    expect(localStorage.getItem('guestit.layoutMode')).toBe('touch');
    expect(screen.queryByRole('navigation', { name: 'Paginamenu' })).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`);
    expect(search).toHaveValue('wacht');

    fireEvent.click(screen.getByRole('button', { name: 'Gebruikersmenu' }));
    const again = screen.getByRole('menuitemcheckbox', { name: 'Aangepaste tabletweergave' });
    expect(again).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(again);
    expect(document.documentElement.dataset.layout).toBe('desktop');
    expect(localStorage.getItem('guestit.layoutMode')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Paginamenu' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`);
    expect(within(screen.getByRole('search')).getByRole('searchbox')).toBe(search);
    expect(search).toHaveValue('wacht');
  });
});
