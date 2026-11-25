import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, LOC_A, LOC_B, location, me, ok, ORG, renderApp } from '../test/harness';

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

function setup(permissions = ['location.read', 'reservation.read', 'settings.modify', 'report.read'], compact = false) {
  vi.stubGlobal('matchMedia', () => ({ matches: compact, addEventListener: () => {}, removeEventListener: () => {} }));
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () =>
      ok({ items: [location(LOC_A, 'Noord Utrecht'), location(LOC_B, 'Amersfoort')] }),
  });
}

describe('CMS navigation in the reservation workspace', () => {
  it('keeps the module rail in settings and returns to the last visited page of a module', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/floor`);
    const rail = await screen.findByRole('navigation', { name: 'Hoofdmenu' });
    fireEvent.click(within(rail).getByRole('button', { name: 'Instellingen' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`));
    expect(within(rail).getByRole('button', { name: 'Instellingen' })).toHaveAttribute('aria-current', 'true');
    expect(within(rail).getByRole('link', { name: 'Rapportages' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: 'Paginamenu' })).getByRole('link', { name: 'Restaurantgegevens' }),
    ).toHaveAttribute('aria-current', 'page');
    fireEvent.click(within(rail).getByRole('button', { name: 'Boekingen' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/floor`));
    expect(screen.getByRole('link', { name: 'Tafeloverzicht' })).toHaveAttribute('aria-current', 'page');
    await act(() => router.navigate(-1));
    expect(within(rail).getByRole('button', { name: 'Instellingen' })).toHaveAttribute('aria-current', 'true');
  });

  it('opens a section with one page straight from the rail, without a page menu', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/floor`);
    const rail = await screen.findByRole('navigation', { name: 'Hoofdmenu' });
    fireEvent.click(within(rail).getByRole('link', { name: 'Rapportages' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reports`));
    expect(within(rail).getByRole('link', { name: 'Rapportages' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('navigation', { name: 'Paginamenu' })).not.toBeInTheDocument();
  });

  it('searches only permitted pages and lets the keyboard open the result', async () => {
    setup(['location.read', 'reservation.read']);
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    const search = await screen.findByRole('searchbox', { name: 'Zoek een pagina' });
    fireEvent.change(search, { target: { value: 'rapport' } });
    expect(within(screen.getByRole('search')).getByRole('status')).toHaveTextContent('0 pagina’s gevonden');
    expect(screen.queryByRole('link', { name: 'Rapportages' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hoofdkantoor' })).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'fases' } });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    const result = within(screen.getByRole('search')).getByRole('link', { name: /Reserveringsfases/ });
    expect(result).toHaveFocus();
    fireEvent.click(result);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/phases`));
    expect(search).toHaveValue('');
    expect(within(screen.getByRole('search')).queryByRole('status')).not.toBeInTheDocument();
  });

  it('collapses the compact page menu after navigation and restores focus on Escape', async () => {
    setup(undefined, true);
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    const toggle = await screen.findByRole('button', { name: 'Paginamenu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('navigation', { name: 'Paginamenu' })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    const link = screen.getByRole('link', { name: 'Wachtlijst' });
    link.focus();
    fireEvent.keyDown(link, { key: 'Escape' });
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('link', { name: 'Wachtlijst' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/waitlist`));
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
