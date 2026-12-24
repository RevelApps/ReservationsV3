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

const openHelp = () => fireEvent.click(screen.getByRole('button', { name: 'Hulp' }));
const mainMenu = () => screen.findAllByRole('navigation', { name: 'Hoofdmenu' }).then((navs) => navs[0]!);
const expand = () => fireEvent.click(screen.getByRole('button', { name: 'Menu uitklappen' }));
const storedPrefs = () => {
  const key = Object.keys(localStorage).find((k) => k.startsWith(`guestit-one.shell.v1.book.${ORG}.`));
  return key ? (JSON.parse(localStorage.getItem(key)!) as { compact: boolean; favourites: string[] }) : undefined;
};

// OS-002 (the product owner's navigation design of 20-12-2026): the guestit. one shell with Vandaag, Planning, Gasten, Inzichten
// and Beheer apart at the bottom; compact at first on an operational screen; the page search sits under Help.
describe('guestit. one navigation in the reservation workspace', () => {
  it('starts compact with the five groups, only what the user may open, and the other products in the app menu', async () => {
    setup();
    renderApp(`/l/${LOC_A}/reservations`);
    const menu = await mainMenu();
    expect(within(menu).getByRole('link', { name: 'Vandaag' })).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Planning' })).toHaveAttribute('data-active');
    expect(within(menu).getByRole('button', { name: 'Inzichten' })).toBeInTheDocument();
    expect(within(menu).getByRole('button', { name: 'Beheer' })).toBeInTheDocument();
    // Guests need guest.read, which this user lacks.
    expect(within(menu).queryByRole('button', { name: 'Gasten' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Book, Naar een andere Guestit-omgeving' }));
    const apps = screen.getByRole('menu', { name: 'Apps' });
    expect(within(apps).getByRole('menuitem', { name: 'Control' })).toHaveAttribute(
      'href',
      'https://guestitcms.netlify.app/',
    );
    expect(within(apps).getByRole('menuitem', { name: 'Teams' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gebruikersmenu' })).toHaveTextContent('MM');
  });

  it('opens a group beside the compact panel; a choice navigates and closes it, Escape gives the focus back', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    const menu = await mainMenu();
    const planning = within(menu).getByRole('button', { name: 'Planning' });
    fireEvent.click(planning);
    const popover = screen.getByRole('group', { name: 'Planning' });
    expect(within(popover).getByRole('link', { name: 'Boekingen' })).toHaveAttribute('aria-current', 'page');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Planning' })).not.toBeInTheDocument();
    expect(planning).toHaveFocus();
    fireEvent.click(planning);
    fireEvent.click(within(screen.getByRole('group', { name: 'Planning' })).getByRole('link', { name: 'Tafels' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/floor`));
    expect(screen.queryByRole('group', { name: 'Planning' })).not.toBeInTheDocument();
  });

  it('expands to the tree with one group open, keeps the choice per user and follows back and forward', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/floor`);
    await mainMenu();
    expand();
    expect(storedPrefs()).toEqual({ compact: false, favourites: [] });
    const menu = await mainMenu();
    expect(within(menu).getByRole('button', { name: 'Planning' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getByRole('link', { name: 'Tafels' })).toHaveAttribute('aria-current', 'page');
    // guestit-one 1.4.14: opening a group that is not the active one goes straight to its first page.
    fireEvent.click(within(menu).getByRole('button', { name: 'Beheer' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`));
    expect(within(menu).getByRole('link', { name: 'Restaurantgegevens' })).toHaveAttribute('aria-current', 'page');
    expect(within(menu).getByRole('button', { name: 'Planning' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(menu).getByText('Restaurant')).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('link', { name: 'Reserveringsfases' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/phases`));
    expect(within(menu).getByRole('link', { name: 'Reserveringsfases' })).toHaveAttribute('aria-current', 'page');
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`);
    await act(() => router.navigate(-1));
    expect(within(menu).getByRole('button', { name: 'Planning' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getByRole('link', { name: 'Tafels' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: 'Menu inklappen' }));
    expect(storedPrefs()?.compact).toBe(true);
  });

  it('pins and unpins a favourite, stored for this user only', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    await mainMenu();
    expand();
    const menu = await mainMenu();
    fireEvent.click(within(menu).getByRole('button', { name: 'Favorieten aanpassen' }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Wachtlijst aan favorieten toevoegen' }));
    expect(storedPrefs()?.favourites).toEqual(['waitlist']);
    const favourites = within(menu).getByRole('region', { name: 'Favorieten' });
    fireEvent.click(within(favourites).getByRole('link', { name: 'Wachtlijst' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/waitlist`));
    fireEvent.click(within(menu).getByRole('button', { name: 'Wachtlijst uit favorieten halen' }));
    expect(storedPrefs()?.favourites).toEqual([]);
  });

  it('searches only permitted pages from Help and lets the keyboard open the result', async () => {
    setup(['location.read', 'reservation.read', 'capacity.modify']);
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    await mainMenu();
    openHelp();
    const search = screen.getByRole('searchbox', { name: 'Zoek een pagina' });
    fireEvent.change(search, { target: { value: 'rapport' } });
    expect(within(screen.getByRole('search')).getByRole('status')).toHaveTextContent('0 pagina’s gevonden');
    fireEvent.change(search, { target: { value: 'fases' } });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    const result = within(screen.getByRole('search')).getByRole('link', { name: /Reserveringsfases/ });
    expect(result).toHaveFocus();
    fireEvent.click(result);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/phases`));
    expect(screen.queryByRole('searchbox', { name: 'Zoek een pagina' })).not.toBeInTheDocument();
  });

  it('opens the whole menu over the page on a narrow screen and puts the focus in the work area after a choice', async () => {
    setup(undefined, true);
    const { router } = renderApp(`/l/${LOC_A}/settings/general`);
    const toggle = await screen.findByRole('button', { name: 'Menu openen' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    const drawer = screen.getByRole('dialog', { name: 'Hoofdmenu' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(drawer).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Hoofdmenu' })).getByRole('link', { name: 'Openingstijden' }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/hours`));
    expect(screen.queryByRole('dialog', { name: 'Hoofdmenu' })).not.toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('opens when the browser blocks site storage (Codex 6bcbabab)', async () => {
    setup();
    const own = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    try {
      renderApp(`/l/${LOC_A}/reservations`);
      expect(await mainMenu()).toBeInTheDocument();
      expect(await screen.findByRole('heading', { name: 'Reserveringen' })).toBeInTheDocument();
    } finally {
      if (own) Object.defineProperty(window, 'localStorage', own);
      else Reflect.deleteProperty(window, 'localStorage');
    }
  });

  it('on a phone a deep link to a page the user may not open goes to Today (Codex 6bcbabab)', async () => {
    setup(['location.read', 'reservation.read']);
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('560px'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { router } = renderApp(`/l/${LOC_A}/messages`);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/today`));
  });

  it('a phone width never wipes the desktop favourites (Codex 6bcbabab)', async () => {
    setup();
    let phone = false;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: phone && query.includes('560px'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    renderApp(`/l/${LOC_A}/reservations`);
    await mainMenu();
    expand();
    const menu = await mainMenu();
    fireEvent.click(within(menu).getByRole('button', { name: 'Favorieten aanpassen' }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Tafels aan favorieten toevoegen' }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Boekingen aan favorieten toevoegen' }));
    expect(storedPrefs()?.favourites).toEqual(['floor', 'reservations']);
    phone = true;
    act(() => layoutMode.set('desktop'));
    await screen.findByRole('button', { name: 'Menu openen' });
    expect(storedPrefs()?.favourites).toEqual(['floor', 'reservations']);
    phone = false;
    act(() => layoutMode.set('desktop'));
    const back = await mainMenu();
    expect(
      within(within(back).getByRole('region', { name: 'Favorieten' })).getByRole('link', { name: 'Tafels' }),
    ).toBeInTheDocument();
  });

  it('the menu over the page holds the focus: the rest is inert and Tab stays inside (Codex 6bcbabab)', async () => {
    setup(undefined, true);
    renderApp(`/l/${LOC_A}/settings/general`);
    fireEvent.click(await screen.findByRole('button', { name: 'Menu openen' }));
    const drawer = screen.getByRole('dialog', { name: 'Hoofdmenu' });
    const work = document.querySelector('main')!;
    expect(work).toHaveAttribute('inert');
    const items = [
      ...drawer.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ];
    items.at(-1)!.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(items.at(-1)).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(work).not.toHaveAttribute('inert');
  });

  it('closing the menu over the page gives the focus back to an element that can take it (guestit-one 1.4.11)', async () => {
    setup(undefined, true);
    const lost: string[] = [];
    const focus = HTMLElement.prototype.focus;
    const spy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      // a browser ignores focus() on an inert element: the focus would be lost
      if (this.closest('[inert]')) lost.push(this.getAttribute('aria-label') ?? this.tagName);
      focus.call(this, options);
    });
    try {
      const { router } = renderApp(`/l/${LOC_A}/settings/general`);
      const toggle = await screen.findByRole('button', { name: 'Menu openen' });
      fireEvent.click(toggle);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(toggle).toHaveFocus();
      fireEvent.click(toggle);
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Hoofdmenu' })).getByRole('link', { name: 'Openingstijden' }),
      );
      await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/hours`));
      expect(screen.getByRole('main')).toHaveFocus();
      expect(lost).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('selects only the exact HQ page on a deep link, under Inzichten', async () => {
    fakeApi({
      'GET /me': () => ok(me({ permissions: ['location.read', 'reservation.read', 'report.read'] })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    });
    renderApp(`/l/${LOC_A}/hq/reports`);
    await mainMenu();
    expand();
    const menu = await mainMenu();
    expect(within(menu).getByRole('button', { name: 'Inzichten' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getByText('Hoofdkantoor')).toBeInTheDocument();
    const reports = within(menu).getAllByRole('link', { name: 'Rapportage' });
    expect(reports.map((a) => a.getAttribute('aria-current'))).toEqual([null, 'page']);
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
  const shellLayout = () => document.querySelector('.g1s')?.getAttribute('data-layout');

  it('keeps the panel beside the screen, as on a laptop', async () => {
    tablet();
    renderApp(`/l/${LOC_A}/settings/general`);
    await mainMenu();
    expect(shellLayout()).toBe('wide');
    expect(document.documentElement.dataset.layout).toBe('desktop');
    expect(document.documentElement.dataset.nav).toBeUndefined();
  });

  it('switches to the adapted tablet view and back, keeping the screen and its state (AC-3)', async () => {
    tablet();
    const { router } = renderApp(`/l/${LOC_A}/settings/general`);
    await mainMenu();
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
    expect(shellLayout()).toBe('narrow');
    expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`);

    const again = screen.getByRole('menuitemcheckbox', { name: 'Aangepaste tabletweergave' });
    expect(again).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(again);
    expect(document.documentElement.dataset.layout).toBe('desktop');
    expect(localStorage.getItem('guestit.layoutMode')).toBeNull();
    expect(shellLayout()).toBe('wide');
    expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`);
  });
});
