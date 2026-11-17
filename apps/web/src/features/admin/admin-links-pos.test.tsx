import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, ok, ORG, renderApp, session } from '../../test/harness';
import { linkableLocations, sortLinks } from './model';

// Block B27b component tests: restaurant links, POS connection records and the
// trial frame of the Guestit Admin console (ADM-002, ADM-003; register DR-79 c, d).

const LOC = '0192f0a0-0000-7000-8000-00000000b001';
const LOC_B = '0192f0a0-0000-7000-8000-00000000b002';
const ORG_B = '0192f0a0-0000-7000-8000-00000000a0b2';
const LINK = '0192f0a0-0000-7000-8000-00000000b101';
const POS = '0192f0a0-0000-7000-8000-00000000b201';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const ADMIN = [
  'organisation.create',
  'organisation.read',
  'support.manage',
  'external_link.verify',
  'integration.manage',
  'trial.convert',
];

function platformMe(role: 'support' | 'platform_admin') {
  return {
    user: { id: '0192f0a0-0000-7000-8000-0000000000d9', email: 'g@test.invalid', name: 'Gina Guestit', locale: 'nl' },
    session: session(),
    memberships: [
      {
        membershipId: '0192f0a0-0000-7000-8000-0000000000e9',
        scope: 'platform',
        organisationId: null,
        locationId: null,
        role: { key: role, name: role },
        permissions: role === 'support' ? ['organisation.read', 'support.access'] : ADMIN,
      },
    ],
  };
}

const location = (id: string, organisationId: string, organisationName: string, town: string) => ({
  id,
  organisationId,
  organisationName,
  name: organisationName,
  town,
  address: 'Oudegracht 1, 3511 AA',
  phone: null,
  archived: false,
});

const link = (status: 'proposed' | 'verified' | 'rejected' | 'unlinked', version = 1) => ({
  id: LINK,
  organisationId: ORG,
  organisationName: 'De Haven',
  location: { id: LOC, name: 'De Haven', town: 'Utrecht', address: 'Oudegracht 1, 3511 AA' },
  external: { id: 'ext-42', name: 'Restaurant De Haven', town: 'Utrecht', address: 'Oudegracht 1' },
  status,
  verifiedAt: status === 'verified' || status === 'unlinked' ? '2026-11-17T10:00:00.000Z' : null,
  closedAt: status === 'rejected' || status === 'unlinked' ? '2026-11-17T11:00:00.000Z' : null,
  closedReason: status === 'unlinked' ? 'Moved' : null,
  version,
  createdAt: '2026-11-17T09:00:00.000Z',
});

const pos = (status: 'pending' | 'removed') => ({
  id: POS,
  organisationId: ORG_B,
  organisationName: 'Bistro Zuid',
  locationId: LOC_B,
  locationName: 'Bistro Zuid',
  provider: 'Guestit POS',
  mode: 'admin_managed',
  status,
  version: status === 'pending' ? 1 : 2,
  createdAt: '2026-11-17T09:00:00.000Z',
  removedAt: status === 'removed' ? '2026-11-17T12:00:00.000Z' : null,
  lastEventAt: null,
});

function setup(role: 'support' | 'platform_admin', handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(platformMe(role)),
    'GET /admin/organisations': () => ok({ items: [] }),
    'GET /admin/locations': () =>
      ok({ items: [location(LOC, ORG, 'De Haven', 'Utrecht'), location(LOC_B, ORG_B, 'Bistro Zuid', 'Zwolle')] }),
    'GET /admin/external-links': () => ok({ items: [] }),
    'GET /admin/pos-connections': () => ok({ items: [] }),
    'GET /admin/support-access': () => ok({ items: [] }),
    ...handlers,
  });
}

describe('model (block B27b)', () => {
  it('a location with an open link cannot get another proposal; open links come first', () => {
    const locations = [
      { id: 'a', archived: false },
      { id: 'b', archived: false },
      { id: 'c', archived: true },
    ];
    const links = [
      { location: { id: 'a' }, status: 'verified', createdAt: '2026-11-01' },
      { location: { id: 'b' }, status: 'rejected', createdAt: '2026-11-03' },
    ];
    expect(linkableLocations(locations, links).map((l) => l.id)).toEqual(['b']);
    expect(
      sortLinks([
        { status: 'unlinked', createdAt: '2026-11-05' },
        { status: 'verified', createdAt: '2026-11-01' },
        { status: 'proposed', createdAt: '2026-11-02' },
      ]).map((l) => l.status),
    ).toEqual(['proposed', 'verified', 'unlinked']);
  });
});

describe('restaurant links', () => {
  it('a platform_admin proposes a link entered by hand', async () => {
    const api = setup('platform_admin', {
      'POST /admin/external-links': () => ({ status: 201, body: link('proposed') }),
    });
    renderApp('/admin/links');
    expect(await screen.findByRole('heading', { name: 'Restaurantkoppelingen', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('nog geen verbinding');
    const propose = screen.getByRole('button', { name: 'Koppeling voorstellen' });
    expect(propose).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Vestiging/), { target: { value: LOC } });
    fireEvent.change(screen.getByLabelText(/^ID van het externe record/), { target: { value: ' ext-42 ' } });
    fireEvent.change(screen.getByLabelText(/^Naam in het externe systeem/), {
      target: { value: 'Restaurant De Haven' },
    });
    fireEvent.change(screen.getByLabelText(/^Plaats in het externe systeem/), { target: { value: 'Utrecht' } });
    fireEvent.click(propose);
    await waitFor(() => expect(api.count('POST /admin/external-links')).toBe(1));
    expect(api.calls.find((c) => c.key === 'POST /admin/external-links')!.body).toEqual({
      locationId: LOC,
      externalRestaurantId: 'ext-42',
      externalName: 'Restaurant De Haven',
      externalTown: 'Utrecht',
    });
  });

  it('shows both records side by side and verifies with the version', async () => {
    let verified = false;
    const api = setup('platform_admin', {
      'GET /admin/external-links': () => ok({ items: [link(verified ? 'verified' : 'proposed')] }),
      [`POST /admin/external-links/${LINK}/verify`]: () => {
        verified = true;
        return ok(link('verified', 2));
      },
    });
    renderApp('/admin/links');
    const card = await screen.findByRole('article', { name: 'De Haven · Restaurant De Haven' });
    const guestit = within(card).getByRole('region', { name: 'Guestit' });
    const external = within(card).getByRole('region', { name: 'Extern record' });
    expect(guestit).toHaveTextContent('Oudegracht 1, 3511 AA');
    expect(external).toHaveTextContent('Restaurant De Haven');
    expect(external).toHaveTextContent('ext-42');
    expect(within(card).getByText('Te verifiëren')).toBeInTheDocument();
    // The location already has an open link: it is not offered again.
    expect(within(screen.getByLabelText(/^Vestiging/)).queryByText(/De Haven/)).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: /Verifiëren/ }));
    await waitFor(() => expect(api.count(`POST /admin/external-links/${LINK}/verify`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST /admin/external-links/${LINK}/verify`)!.body).toEqual({ version: 1 });
    expect(await within(card).findByText('Geverifieerd')).toBeInTheDocument();
  });

  it('rejecting needs a reason; a conflict is explained, not reported as a stale page', async () => {
    const api = setup('platform_admin', {
      'GET /admin/external-links': () => ok({ items: [link('proposed')] }),
      [`POST /admin/external-links/${LINK}/reject`]: () => error(409, 'EXTERNAL_LINK_STATE'),
    });
    renderApp('/admin/links');
    const card = await screen.findByRole('article', { name: 'De Haven · Restaurant De Haven' });
    fireEvent.click(within(card).getByRole('button', { name: 'Afwijzen' }));
    const confirm = within(card).getAllByRole('button', { name: 'Afwijzen' }).at(-1)!;
    expect(confirm).toBeDisabled();
    fireEvent.change(within(card).getByLabelText(/^Waarom is dit het verkeerde record/), {
      target: { value: 'Wrong restaurant' },
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.count(`POST /admin/external-links/${LINK}/reject`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST /admin/external-links/${LINK}/reject`)!.body).toEqual({
      version: 1,
      reason: 'Wrong restaurant',
    });
    expect(
      await screen.findByText('Deze koppeling is intussen gewijzigd. Laad de pagina opnieuw.'),
    ).toBeInTheDocument();
  });

  it('support sees no link or POS pages in the menu and gets the no-access text', async () => {
    setup('support');
    renderApp('/admin/links');
    expect(
      await screen.findByText('Alleen een Guestit-beheerder verifieert restaurantkoppelingen.'),
    ).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Guestit Beheer' });
    expect(within(nav).queryByRole('link', { name: 'Restaurantkoppelingen' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Kassakoppelingen' })).not.toBeInTheDocument();
  });
});

describe('POS connections', () => {
  it('a platform_admin records one for a restaurant and removes it', async () => {
    let state: 'none' | 'pending' | 'removed' = 'none';
    const api = setup('platform_admin', {
      'GET /admin/pos-connections': () => ok({ items: state === 'none' ? [] : [pos(state)] }),
      [`POST /orgs/${ORG_B}/locations/${LOC_B}/pos-connections`]: () => {
        state = 'pending';
        return { status: 201, body: pos('pending') };
      },
      [`DELETE /orgs/${ORG_B}/locations/${LOC_B}/pos-connections/${POS}`]: () => {
        state = 'removed';
        return ok(pos('removed'));
      },
    });
    renderApp('/admin/pos');
    expect(await screen.findByRole('heading', { name: 'Kassakoppelingen', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('geen inloggegevens');
    fireEvent.change(screen.getByLabelText(/^Vestiging/), { target: { value: LOC_B } });
    fireEvent.change(screen.getByLabelText(/^Kassaleverancier/), { target: { value: 'Guestit POS' } });
    fireEvent.click(screen.getByRole('button', { name: 'Koppeling vastleggen' }));
    await waitFor(() => expect(api.count(`POST /orgs/${ORG_B}/locations/${LOC_B}/pos-connections`)).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith('POST /orgs/'))!.body).toEqual({ provider: 'Guestit POS' });
    const table = await screen.findByRole('table', { name: 'Kassakoppelingen' });
    expect(await within(table).findByText('Wacht op leverancier')).toBeInTheDocument();
    expect(within(table).getByText('Guestit')).toBeInTheDocument();
    fireEvent.click(within(table).getByRole('button', { name: 'Guestit POS bij Bistro Zuid verwijderen' }));
    await waitFor(() => expect(api.count(`DELETE /orgs/${ORG_B}/locations/${LOC_B}/pos-connections/${POS}`)).toBe(1));
    expect(await within(table).findByText('Verwijderd')).toBeInTheDocument();
  });
});

describe('trial frame (DR-79 d; wired in block B28)', () => {
  it('a platform_admin sees the trial panel with the conversion switched off', async () => {
    setup('platform_admin');
    renderApp('/admin');
    const panel = await screen.findByRole('region', { name: 'Proefperiodes' });
    expect(panel).toHaveTextContent('Nog geen organisatie heeft een proefperiode');
    expect(within(panel).getByRole('button', { name: 'Omzetten naar klant' })).toBeDisabled();
  });

  it('support sees the panel but no conversion button', async () => {
    setup('support', { 'GET /admin/support-access/mine': () => ok({ items: [] }) });
    renderApp('/admin');
    const panel = await screen.findByRole('region', { name: 'Proefperiodes' });
    expect(within(panel).queryByRole('button', { name: 'Omzetten naar klant' })).not.toBeInTheDocument();
  });
});
