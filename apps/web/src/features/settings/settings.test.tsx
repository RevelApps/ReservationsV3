import type { LocationSettings, Offer, Phase } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, FLOOR_STAFF, reservation } from '../../test/reservation-fixtures';

// Block B22a component tests: the settings screens (SET-001 … SET-004,
// HQ-003; register DR-72, DR-73). The server decides every value; these
// tests check what the screens send, show and refuse.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MANAGER = [...ALL_PERMISSIONS, 'settings.modify', 'capacity.modify', 'location.manage'];

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function settings(overrides: Partial<LocationSettings> = {}): LocationSettings {
  const hq = <T,>(value: T) => ({ value, source: 'organisation' as const, organisation: value });
  return {
    locationId: LOC_A,
    inherited: {
      leadMinutes: hq(60),
      horizonDays: hq(90),
      onlineMaxParty: hq(8),
      cancelHours: hq(24),
      widgetStyle: hq('classic'),
      widgetAccent: hq('#7D7B57'),
      widgetHeadings: hq('serif'),
      widgetCorners: hq(12),
    },
    groupRequestsEnabled: true,
    noShowFee: null,
    deposit: null,
    waitlistEnabled: true,
    waitlistQuotedMinutes: null,
    waitlistAnswerMinutes: 15,
    walkinsEnabled: true,
    widgetAskPhone: true,
    widgetAskOccasion: true,
    widgetAskNote: true,
    widgetAskMarketing: false,
    widgetFullerTimesHint: true,
    widgetShowOffers: true,
    widgetAskReservationType: false,
    widgetBookingExperiences: true,
    smsEnabled: false,
    reminderEnabled: true,
    reminderMinDays: 2,
    cancellationEmailEnabled: true,
    waitlistOfferEmailEnabled: true,
    version: 3,
    ...overrides,
  };
}

function phase(n: number, overrides: Partial<Phase> = {}): Phase {
  return {
    id: `0192f0a0-0000-7000-8000-0000000003${String(n).padStart(2, '0')}`,
    stage: 'before',
    icon: 'check',
    name: `Fase ${n}`,
    description: null,
    active: true,
    position: n,
    usage: 0,
    version: 1,
    ...overrides,
  };
}

function offer(n: number, overrides: Partial<Offer> = {}): Offer {
  return {
    id: `0192f0a0-0000-7000-8000-0000000004${String(n).padStart(2, '0')}`,
    scope: 'location',
    locationId: LOC_A,
    name: `Aanbieding ${n}`,
    description: 'Drie gangen',
    weekdays: [],
    fromTime: null,
    toTime: null,
    minParty: 1,
    maxParty: null,
    validFrom: null,
    validTo: null,
    active: true,
    online: true,
    archived: false,
    enabledHere: true,
    usage: { upcoming: 0, total: 0 },
    version: 1,
    ...overrides,
  };
}

function setup(
  handlers: Record<string, Handler> = {},
  options: { permissions?: string[]; organisation?: boolean } = {},
) {
  return fakeApi({
    'GET /me': () =>
      ok(
        me(
          options.organisation
            ? { permissions: options.permissions ?? MANAGER }
            : { locationId: LOC_A, permissions: options.permissions ?? MANAGER },
        ),
      ),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/settings`]: () => ok(settings()),
    ...handlers,
  });
}

describe('the settings menu', () => {
  it('opens from the gear, shows the grouped screens and leads back to the reservations', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/reservations?date=${DATE}`);
    fireEvent.click(await screen.findByRole('link', { name: 'Instellingen' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`));
    const restaurant = await screen.findByRole('group', { name: 'Restaurant' });
    expect(within(restaurant).getByRole('link', { name: 'Boekbaarheid' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Gast & reservering' })).toBeInTheDocument();
    // A location membership does not change HQ's defaults (register DR-72 b).
    expect(screen.queryByRole('link', { name: 'Hoofdkantoor' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Terug naar reserveringen' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reservations`));
  });

  it('shows Floor Staff only the screens they may read, read only, without HQ', async () => {
    setup({ [`GET ${BASE}/phases`]: () => ok({ items: [phase(1)] }) }, { permissions: FLOOR_STAFF });
    renderApp(`/l/${LOC_A}/settings/phases`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Reserveringsfases' })).toBeInTheDocument();
    await screen.findByText('Fase 1');
    expect(screen.queryByRole('button', { name: 'Fase' })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Fase 1 actief' })).toBeDisabled();
    expect(screen.queryByRole('group', { name: 'Restaurant' })).not.toBeInTheDocument();
  });

  it('answers a screen the user may not open, or does not exist, as not found', async () => {
    setup({}, { permissions: FLOOR_STAFF });
    renderApp(`/l/${LOC_A}/settings/avail`);
    expect(await screen.findByRole('heading', { name: /niet gevonden/i })).toBeInTheDocument();
  });
});

describe('bookability with HQ inheritance', () => {
  it('shows HQ’s value, lets the location choose its own, and saves the full set with the version', async () => {
    const api = setup({
      [`PUT ${BASE}/settings`]: (body) => ok({ ...settings(), version: 4, ...(body as object) }),
    });
    renderApp(`/l/${LOC_A}/settings/avail`);
    expect(await screen.findAllByText('Van het hoofdkantoor')).not.toHaveLength(0);
    const save = screen.getByRole('button', { name: 'Opslaan' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Eigen waarde kiezen' })[0]!);
    fireEvent.click(save);
    await screen.findByText('Instelling opgeslagen');
    const put = api.calls.find((c) => c.key === `PUT ${BASE}/settings`)!;
    expect(put.headers['Idempotency-Key']).toBeTruthy();
    expect(put.body).toMatchObject({
      version: 3,
      overrides: {
        leadMinutes: 60,
        horizonDays: null,
        onlineMaxParty: null,
        cancelHours: null,
        widgetStyle: null,
      },
    });
  });

  it('reloads and says so when someone else changed the settings first', async () => {
    setup({ [`PUT ${BASE}/settings`]: () => error(409, 'STALE_VERSION') });
    renderApp(`/l/${LOC_A}/settings/avail`);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Eigen waarde kiezen' }))[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    expect(await screen.findByText(/Iemand anders heeft dit net gewijzigd/)).toBeInTheDocument();
  });
});

describe('phases and offers', () => {
  it('refuses to delete a phase that is on a reservation and says why', async () => {
    const used = phase(1, { usage: 2 });
    setup({
      [`GET ${BASE}/phases`]: () => ok({ items: [used] }),
      [`DELETE ${BASE}/phases/${used.id}`]: () => error(409, 'PHASE_IN_USE'),
    });
    renderApp(`/l/${LOC_A}/settings/phases`);
    fireEvent.click(await screen.findByRole('button', { name: 'Fase 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verwijderen' }));
    expect(await screen.findByText(/Zet haar uit in plaats van te verwijderen/)).toBeInTheDocument();
    // The phase stays in the list.
    expect(screen.getByRole('button', { name: 'Fase 1' })).toBeInTheDocument();
  });

  it('switches an HQ offer off for this location only', async () => {
    const hq = offer(1, { scope: 'organisation', locationId: null, name: 'Vroege vogel' });
    const api = setup({
      [`GET ${BASE}/offers`]: () => ok({ items: [hq, offer(2)] }),
      [`PUT ${BASE}/offers/${hq.id}/state`]: () => ok({ ...hq, enabledHere: false }),
    });
    renderApp(`/l/${LOC_A}/settings/offers`);
    fireEvent.click(await screen.findByRole('switch', { name: 'Vroege vogel aan voor deze vestiging' }));
    await screen.findByText('Instelling opgeslagen');
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/offers/${hq.id}/state`)!.body).toEqual({ enabled: false });
    // Only HQ offers have the switch; the location's own offer is changed in its editor.
    expect(screen.queryByRole('switch', { name: /Aanbieding 2/ })).not.toBeInTheDocument();
  });

  it('creates an offer with what the form says', async () => {
    const api = setup({
      [`GET ${BASE}/offers`]: () => ok({ items: [] }),
      [`POST ${BASE}/offers`]: (body) => ok({ ...offer(3), ...(body as object) }),
    });
    renderApp(`/l/${LOC_A}/settings/offers`);
    fireEvent.click(await screen.findByRole('button', { name: 'Aanbieding' }));
    fireEvent.change(screen.getByLabelText(/^Naam/), { target: { value: 'Vroeg diner' } });
    fireEvent.change(screen.getByLabelText(/^Omschrijving/), { target: { value: 'Twee gangen voor 18:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'vr' }));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Instelling opgeslagen');
    expect(api.calls.find((c) => c.key === `POST ${BASE}/offers`)!.body).toMatchObject({
      name: 'Vroeg diner',
      description: 'Twee gangen voor 18:30',
      weekdays: [5],
      minParty: 1,
      active: true,
      online: true,
    });
  });
});

describe('HQ defaults', () => {
  it('are shown to an organisation membership and saved for the organisation', async () => {
    const api = setup(
      {
        [`GET /orgs/${ORG}/settings`]: () =>
          ok({
            organisationId: ORG,
            leadMinutes: 60,
            horizonDays: 90,
            onlineMaxParty: 8,
            cancelHours: 24,
            widgetStyle: 'classic',
            widgetAccent: '#7D7B57',
            widgetHeadings: 'serif',
            widgetCorners: 12,
            version: 0,
          }),
        [`GET /orgs/${ORG}/offers`]: () => ok({ items: [] }),
        [`PUT /orgs/${ORG}/settings`]: (body) => ok({ organisationId: ORG, ...(body as object), version: 1 }),
      },
      { organisation: true },
    );
    renderApp(`/l/${LOC_A}/settings/hq`);
    const lead = await screen.findByLabelText('Minimale vooraankondiging');
    fireEvent.change(lead, { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Instelling opgeslagen');
    expect(api.calls.find((c) => c.key === `PUT /orgs/${ORG}/settings`)!.body).toMatchObject({
      leadMinutes: 120,
      version: 0,
    });
  });
});

describe('the reservation editor (block B22a)', () => {
  it('sets a reservation’s phase with the version it shows', async () => {
    const r = reservation(1);
    const p = phase(1, { name: 'Bevestiging gebeld' });
    const api = setup({
      [`GET ${BASE}/reservations`]: () => ok({ items: [r] }),
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`GET ${BASE}/phases`]: () => ok({ items: [p] }),
      [`POST ${BASE}/reservations/${r.id}/phase`]: () => ok({ ...r, phaseId: p.id, version: r.version + 1 }),
    });
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&r=${r.id}`);
    const picker = await screen.findByRole('combobox', { name: 'Reserveringsfase' });
    fireEvent.change(picker, { target: { value: p.id } });
    await screen.findByText('Fase bijgewerkt');
    expect(api.calls.find((c) => c.key === `POST ${BASE}/reservations/${r.id}/phase`)!.body).toEqual({
      phaseId: p.id,
      version: r.version,
    });
  });
});

describe('reservation types (block B29; FEAT-003 C4, C8, C13; register DR-78 c)', () => {
  const T1 = '0192f0a0-0000-7000-8000-00000000c021';
  const T2 = '0192f0a0-0000-7000-8000-00000000c022';
  const types = [
    { id: T1, name: 'Lunch', colour: '#A8761F', active: true, position: 0, usage: 3, version: 1 },
    { id: T2, name: 'Borrel', colour: '#4D8A8C', active: true, position: 1, usage: 0, version: 2 },
  ];
  const typesApi = (extra: Record<string, Handler> = {}, permissions?: string[]) =>
    setup({ [`GET ${BASE}/reservation-types`]: () => ok({ items: types }), ...extra }, { permissions });

  it('lists the types; a used type cannot be deleted, an unused one can', async () => {
    const api = typesApi({ [`DELETE ${BASE}/reservation-types/${T2}`]: () => ok() });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Reserveringstypes' })).toBeInTheDocument();
    expect(screen.getByText('2 types · 2 actief')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }));
    expect(await screen.findByText(/dus het kan niet weg/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Verwijderen' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Borrel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Verwijderen' }));
    await waitFor(() => expect(api.count(`DELETE ${BASE}/reservation-types/${T2}`)).toBe(1));
  });

  it('adds a type with a name and a colour; a name in use is shown at the field', async () => {
    const api = typesApi({
      [`POST ${BASE}/reservation-types`]: () => error(422, 'VALIDATION_FAILED', [{ field: 'name', code: 'taken' }]),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: /^Type/ }));
    fireEvent.change(screen.getByLabelText(/^Naam/), { target: { value: 'lunch' } });
    fireEvent.click(screen.getByRole('button', { name: '#5B7290' }));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    expect(await screen.findByText(/bestaat al|al in gebruik/)).toBeVisible();
    expect(api.calls.find((c) => c.key === `POST ${BASE}/reservation-types`)!.body).toEqual({
      name: 'lunch',
      colour: '#5B7290',
      active: true,
    });
  });

  it('switching a type off sends its version; order buttons send the whole order', async () => {
    const api = typesApi({
      [`PUT ${BASE}/reservation-types/${T1}`]: () => ok({ ...types[0], active: false, version: 2 }),
      [`PUT ${BASE}/reservation-types/order`]: () => ok({ items: [types[1], types[0]] }),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('switch', { name: 'Reserveringstype Lunch actief' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.key === `PUT ${BASE}/reservation-types/${T1}`)!.body).toEqual({
        name: 'Lunch',
        colour: '#A8761F',
        active: false,
        version: 1,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Borrel omhoog' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.key === `PUT ${BASE}/reservation-types/order`)!.body).toEqual({ ids: [T2, T1] }),
    );
  });

  it('floor staff see the list read only', async () => {
    typesApi({}, FLOOR_STAFF);
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    await screen.findByRole('heading', { level: 1, name: 'Reserveringstypes' });
    expect(screen.queryByRole('button', { name: /^Type/ })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Reserveringstype Lunch actief' })).toBeDisabled();
  });

  it('the widget question shows the server’s refusal when no type is active', async () => {
    setup({
      [`PUT ${BASE}/settings`]: () =>
        error(422, 'VALIDATION_FAILED', [{ field: 'widgetAskReservationType', code: 'reservation_type_needed' }]),
    });
    renderApp(`/l/${LOC_A}/settings/widget`);
    fireEvent.click(await screen.findByRole('switch', { name: 'Vraag naar het reserveringstype' }));
    fireEvent.click(screen.getByRole('button', { name: /Opslaan/ }));
    expect(await screen.findByText('Zet eerst minstens één reserveringstype aan.')).toBeVisible();
  });
});
