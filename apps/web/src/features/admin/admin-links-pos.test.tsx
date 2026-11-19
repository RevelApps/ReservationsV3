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

const neverSynced = {
  state: 'never' as const,
  lastSuccessAt: null,
  kinds: (['reference', 'products', 'revenue'] as const).map((kind) => ({
    kind,
    lastSuccessAt: null,
    lastRunAt: null,
    lastStatus: null,
    rejected: 0,
    issues: [],
    failure: null,
  })),
  products: 0,
  revenueRecords: 0,
};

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
  sync: neverSynced,
});

const pos = (status: 'pending' | 'active' | 'removed') => ({
  id: POS,
  organisationId: ORG_B,
  organisationName: 'Bistro Zuid',
  locationId: LOC_B,
  locationName: 'Bistro Zuid',
  provider: 'Guestit POS',
  mode: 'admin_managed',
  status,
  version: status === 'pending' ? 1 : 2,
  secretIssuedAt: status === 'active' ? '2026-11-18T09:00:00.000Z' : null,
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
    'GET /admin/external-links': () => ok({ items: [], syncEnabled: false }),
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
    // Block B34: the note says whether synchronisation is switched on.
    expect(screen.getByTestId('sync-switch')).toHaveTextContent(
      'Synchronisatie met het restaurantdatasysteem staat uit',
    );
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
      'GET /admin/external-links': () => ok({ items: [link(verified ? 'verified' : 'proposed')], syncEnabled: false }),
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
      'GET /admin/external-links': () => ok({ items: [link('proposed')], syncEnabled: false }),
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
    // Since block B35 the restaurant issues the secret; the console never shows one.
    expect(screen.getByRole('note')).toHaveTextContent('de console toont nooit een geheim');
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

  it('shows a connection with an issued secret as active, without any secret (block B35)', async () => {
    setup('platform_admin', { 'GET /admin/pos-connections': () => ok({ items: [pos('active')] }) });
    renderApp('/admin/pos');
    const table = await screen.findByRole('table', { name: 'Kassakoppelingen' });
    expect(within(table).getByText('Actief')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/gpos_/);
  });
});

const trialOrg = (state: 'trial' | 'active', version = 1) => ({
  id: ORG_B,
  name: 'Bistro Zuid',
  slug: 'bistro-zuid',
  country: 'NL',
  channel: 'self_registration',
  createdAt: '2026-11-10T10:00:00.000Z',
  archived: false,
  locationCount: 1,
  firstLocationId: LOC_B,
  town: 'Zwolle',
  owner: { email: 'owner@zwolle.invalid', status: 'active' },
  trial: {
    state,
    trialEndsAt: state === 'trial' ? '2026-12-10T10:00:00.000Z' : null,
    graceEndsAt: state === 'trial' ? '2026-12-17T10:00:00.000Z' : null,
    deletionDueAt: state === 'trial' ? '2027-03-17T10:00:00.000Z' : null,
    convertedAt: state === 'active' ? '2026-11-18T10:00:00.000Z' : null,
    duplicateReason: 'Aan de Oudegracht, niet aan de haven',
    version,
  },
});

describe('trials and conversion (block B28a; DR-79 d, DR-81)', () => {
  it('without trials the panel says so and offers nothing to convert', async () => {
    setup('platform_admin');
    renderApp('/admin');
    const panel = await screen.findByRole('region', { name: 'Proefperiodes' });
    expect(panel).toHaveTextContent('Geen organisatie zit in een proefperiode.');
    expect(within(panel).queryByRole('button', { name: 'Omzetten naar klant' })).not.toBeInTheDocument();
  });

  it('a platform_admin sees the trial with its end date and sign-up reason, and converts it with the version', async () => {
    let state: 'trial' | 'active' = 'trial';
    const api = setup('platform_admin', {
      'GET /admin/organisations': () => ok({ items: [state === 'trial' ? trialOrg('trial') : trialOrg('active', 2)] }),
      [`POST /admin/organisations/${ORG_B}/convert`]: () => {
        state = 'active';
        return ok(trialOrg('active', 2));
      },
    });
    renderApp('/admin');
    const panel = await screen.findByRole('region', { name: 'Proefperiodes' });
    const row = within(panel).getByRole('row', { name: /Bistro Zuid/ });
    expect(row).toHaveTextContent('Proefperiode');
    expect(row).toHaveTextContent('Aan de Oudegracht, niet aan de haven');
    expect(row).toHaveTextContent('2026');
    fireEvent.click(within(row).getByRole('button', { name: 'Omzetten naar klant' }));
    await waitFor(() => expect(api.count(`POST /admin/organisations/${ORG_B}/convert`)).toBe(1));
    const call = api.calls.find((c) => c.key === `POST /admin/organisations/${ORG_B}/convert`)!;
    expect(call.body).toEqual({ version: 1 });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(await screen.findByText('Bistro Zuid is nu klant.')).toBeInTheDocument();
    await waitFor(() => expect(panel).toHaveTextContent('Geen organisatie zit in een proefperiode.'));
    // The organisations table shows the customer, still flagged as a look-alike.
    const table = screen.getByRole('table', { name: 'Organisaties' });
    expect(within(table).getByText('Klant')).toBeInTheDocument();
    expect(within(table).getByText('Lijkt op bestaande')).toBeInTheDocument();
  });

  it('a conversion someone else already made refreshes the list instead of failing silently', async () => {
    let refreshed = 0;
    setup('platform_admin', {
      'GET /admin/organisations': () => {
        refreshed += 1;
        return ok({ items: [refreshed > 1 ? trialOrg('active', 2) : trialOrg('trial')] });
      },
      [`POST /admin/organisations/${ORG_B}/convert`]: () => error(409, 'TRIAL_NOT_CONVERTIBLE'),
    });
    renderApp('/admin');
    const panel = await screen.findByRole('region', { name: 'Proefperiodes' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Omzetten naar klant' }));
    expect(
      await screen.findByText('Deze proefperiode is intussen gewijzigd; de lijst is ververst.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(panel).toHaveTextContent('Geen organisatie zit in een proefperiode.'));
  });

  it('support sees the trials but no conversion button', async () => {
    setup('support', {
      'GET /admin/support-access/mine': () => ok({ items: [] }),
      'GET /admin/organisations': () => ok({ items: [trialOrg('trial')] }),
    });
    renderApp('/admin');
    const panel = await screen.findByRole('region', { name: 'Proefperiodes' });
    expect(within(panel).getByRole('row', { name: /Bistro Zuid/ })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Omzetten naar klant' })).not.toBeInTheDocument();
  });
});

// Block B34: synchronisation status and onboarding from an external record (DR-98).

const record = (externalId: string, name: string, linkedLocationId: string | null = null) => ({
  externalId,
  name,
  street: 'Oudegracht 101',
  postcode: '3511 AB',
  town: 'Utrecht',
  country: 'NL',
  phone: '030 111 2233',
  vatNumber: 'NL001234567B01',
  cocNumber: '30123456',
  linkedLocationId,
});

describe('synchronisation status (block B34)', () => {
  it('shows the state, the last success, what was imported, rejected records and a failure', async () => {
    const failing = {
      ...link('verified'),
      sync: {
        state: 'failing',
        lastSuccessAt: '2026-11-18T08:25:00.000Z',
        kinds: [
          {
            ...neverSynced.kinds[0]!,
            lastSuccessAt: '2026-11-18T08:25:00.000Z',
            lastRunAt: '2026-11-19T08:25:00.000Z',
            lastStatus: 'succeeded',
          },
          {
            ...neverSynced.kinds[1]!,
            lastSuccessAt: '2026-11-18T08:25:00.000Z',
            lastRunAt: '2026-11-19T08:25:00.000Z',
            lastStatus: 'succeeded',
            rejected: 1,
            issues: [{ externalId: 'M-2', field: 'priceCents', code: 'too_small' }],
          },
          {
            ...neverSynced.kinds[2]!,
            lastSuccessAt: '2026-11-18T08:25:00.000Z',
            lastRunAt: '2026-11-19T08:25:00.000Z',
            lastStatus: 'failed',
            failure: 'provider_unavailable',
          },
        ],
        products: 2,
        revenueRecords: 70,
      },
    };
    setup('platform_admin', { 'GET /admin/external-links': () => ok({ items: [failing], syncEnabled: true }) });
    renderApp('/admin/links');
    const card = await screen.findByRole('article', { name: 'De Haven · Restaurant De Haven' });
    expect(screen.getByTestId('sync-switch')).toHaveTextContent('elk uur gesynchroniseerd');
    const sync = within(card).getByRole('region', { name: 'Synchronisatie' });
    expect(within(sync).getByTestId('sync-state')).toHaveTextContent('Synchronisatie mislukt');
    expect(sync).toHaveTextContent('2 producten · 70 omzetregels');
    expect(sync).toHaveTextContent('1 record afgewezen: M-2 (priceCents)');
    expect(within(sync).getByRole('row', { name: /Omzet/ })).toHaveTextContent('Mislukt · systeem niet bereikbaar');
    expect(sync).toHaveTextContent(/Laatst volledig gelukt: \d/);
  });

  it('a proposed link has no synchronisation panel', async () => {
    setup('platform_admin', {
      'GET /admin/external-links': () => ok({ items: [link('proposed')], syncEnabled: true }),
    });
    renderApp('/admin/links');
    const card = await screen.findByRole('article', { name: 'De Haven · Restaurant De Haven' });
    expect(within(card).queryByRole('region', { name: 'Synchronisatie' })).not.toBeInTheDocument();
  });
});

describe('a new organisation from the restaurant system (block B34; DR-98 c)', () => {
  const created = { organisationId: ORG_B, locationId: LOC_B };

  it('searches, picks a record, sends only what Guestit owns, with step-up and a key', async () => {
    const api = setup('platform_admin', {
      'GET /admin/external-records': () =>
        ok({ items: [record('SIM-1001', 'Brasserie De Zon'), record('SIM-1009', 'Zonnig', LOC)] }),
      'POST /admin/organisations/from-external': () => ({ status: 201, body: created }),
    });
    renderApp('/admin');
    fireEvent.click(await screen.findByRole('button', { name: 'Uit restaurantsysteem' }));
    const form = screen.getByRole('generic', { name: 'Nieuwe organisatie uit het restaurantsysteem' });
    fireEvent.change(within(form).getByLabelText(/^Naam, plaats of nummer/), { target: { value: 'zon' } });
    fireEvent.click(within(form).getByRole('button', { name: /Zoeken/ }));
    const results = await within(form).findByRole('list', { name: 'Gevonden restaurants' });
    expect(within(results).getByRole('button', { name: /Zonnig/ })).toBeDisabled();
    expect(within(results).getByText('Al gekoppeld')).toBeInTheDocument();
    fireEvent.click(within(results).getByRole('button', { name: /Brasserie De Zon/ }));
    expect(within(form).getByText('NL001234567B01')).toBeInTheDocument();
    expect(within(form).getByLabelText(/^Organisatiecode|^Code/)).toHaveValue('brasserie-de-zon');
    const create = within(form).getByRole('button', { name: 'Organisatie aanmaken' });
    expect(create).toBeDisabled();
    fireEvent.change(within(form).getByLabelText(/^E-mailadres van de eigenaar|^E-mail eigenaar|eigenaar/i), {
      target: { value: 'eigenaar@test.invalid' },
    });
    fireEvent.click(create);
    await waitFor(() => expect(api.count('POST /admin/organisations/from-external')).toBe(1));
    const call = api.calls.find((c) => c.key === 'POST /admin/organisations/from-external')!;
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(call.body).toEqual({
      externalRestaurantId: 'SIM-1001',
      slug: 'brasserie-de-zon',
      publicSlug: 'brasserie-de-zon',
      timezone: 'Europe/Amsterdam',
      ownerEmail: 'eigenaar@test.invalid',
    });
  });

  it('a suspected duplicate asks for a reason and sends it', async () => {
    let first = true;
    const api = setup('platform_admin', {
      'GET /admin/external-records': () => ok({ items: [record('SIM-1001', 'Brasserie De Zon')] }),
      'POST /admin/organisations/from-external': () => {
        if (!first) return { status: 201, body: created };
        first = false;
        return {
          status: 409,
          body: {
            error: {
              type: 'conflict',
              code: 'ORGANISATION_POSSIBLE_DUPLICATE',
              message: 'duplicate',
              duplicates: [{ organisationId: ORG, name: 'De Haven', town: 'Utrecht', signal: 'external_record' }],
            },
          },
        };
      },
    });
    renderApp('/admin');
    fireEvent.click(await screen.findByRole('button', { name: 'Uit restaurantsysteem' }));
    const form = screen.getByRole('generic', { name: 'Nieuwe organisatie uit het restaurantsysteem' });
    fireEvent.change(within(form).getByLabelText(/^Naam, plaats of nummer/), { target: { value: 'zon' } });
    fireEvent.click(within(form).getByRole('button', { name: /Zoeken/ }));
    fireEvent.click(await within(form).findByRole('button', { name: /Brasserie De Zon/ }));
    fireEvent.change(within(form).getByLabelText(/eigenaar/i), { target: { value: 'eigenaar@test.invalid' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Organisatie aanmaken' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('De Haven');
    fireEvent.change(within(form).getByLabelText(/^Reden/), { target: { value: 'Tweede vestiging, eigen record' } });
    fireEvent.click(within(form).getByRole('button', { name: /Toch aanmaken/ }));
    await waitFor(() => expect(api.count('POST /admin/organisations/from-external')).toBe(2));
    expect(api.calls.filter((c) => c.key === 'POST /admin/organisations/from-external')[1]!.body).toMatchObject({
      duplicateReason: 'Tweede vestiging, eigen record',
    });
  });

  it('says so when the restaurant system is not available', async () => {
    setup('platform_admin', {
      'GET /admin/external-records': () => error(503, 'EXTERNAL_DATA_UNAVAILABLE'),
    });
    renderApp('/admin');
    fireEvent.click(await screen.findByRole('button', { name: 'Uit restaurantsysteem' }));
    const form = screen.getByRole('generic', { name: 'Nieuwe organisatie uit het restaurantsysteem' });
    fireEvent.change(within(form).getByLabelText(/^Naam, plaats of nummer/), { target: { value: 'zon' } });
    fireEvent.click(within(form).getByRole('button', { name: /Zoeken/ }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Het restaurantsysteem is nu niet beschikbaar.');
  });

  it('support, without organisation.create, sees no way to create', async () => {
    setup('support');
    renderApp('/admin');
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Uit restaurantsysteem' })).not.toBeInTheDocument();
  });
});
