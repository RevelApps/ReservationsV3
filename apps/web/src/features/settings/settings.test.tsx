import { defaultWidgetDesign, type LocationSettings, type Offer, type Phase } from '@guestit/contracts';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  error,
  fakeApi,
  type Handler,
  LOC_A,
  location,
  me,
  ok,
  ORG,
  renderAdvanced,
  renderApp,
} from '../../test/harness';
import { openMenuGroup } from '../../test/menu';
import { ALL_SECTIONS } from './sections';
import { ALL_PERMISSIONS, DATE, floor, FLOOR_STAFF, reservation, ZONE_SERRE } from '../../test/reservation-fixtures';

// Block B22a component tests: the settings screens (SET-001 … SET-004,
// HQ-003; register DR-72, DR-73). The server decides every value; these
// tests check what the screens send, show and refuse.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MANAGER = [...ALL_PERMISSIONS, 'settings.modify', 'capacity.modify', 'location.manage'];

/** The host role (docs/security/AUTHORIZATION-MATRIX.md), and the shift lead who also changes the capacity. */
const HOST = [
  ...FLOOR_STAFF,
  'reservation.create',
  'reservation.modify',
  'reservation.cancel',
  'table.assign',
  'table.lock',
  'guest.read',
  'guest.modify',
  'report.read',
  'giftcard.sell',
];
const SHIFT_LEAD = [...HOST, 'capacity.modify'];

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
    changeEmailEnabled: true,
    reviewRequestEnabled: false,
    reviewLink: null,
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
    translations: {},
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
    // FEAT-024 P8: Bookability also shows the exceptions and the calendar of the services.
    [`GET ${BASE}/services`]: () => ok({ items: [] }),
    [`GET ${BASE}/service-exceptions`]: () => ok({ items: [] }),
    // FEAT-024 P8: General and Reservation rules also read the capacity and stay records.
    [`GET ${BASE}/capacity-settings`]: () =>
      ok({
        locationId: LOC_A,
        serviceCap: null,
        arrivalSlotMinutes: 15,
        arrivalMaxPerSlot: 14,
        overbookingEnabled: false,
        holdMinutes: 10,
        arrivalWindows: [],
        version: 1,
      }),
    [`GET ${BASE}/service-settings`]: () =>
      ok({
        locationId: LOC_A,
        defaultStayMinutes: 90,
        turnMinutes: 15,
        autoCheckoutMinutes: 0,
        partySizeRules: [],
        customRules: [],
        version: 1,
      }),
    ...handlers,
  });
}

describe('the settings menu', () => {
  it('opens from the gear, shows the grouped screens and the rail leads back to the reservations', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/reservations?date=${DATE}`);
    // OS-002: Beheer opens its group; the first destination is the general settings.
    const admin = (await openMenuGroup('Beheer'))!;
    fireEvent.click(
      within(admin)
        .getAllByRole('link')
        .find((a) => a.getAttribute('href')?.endsWith('/settings/general'))!,
    );
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`));
    // The settings sections are named groups inside Beheer (OS-002).
    const settings = (await openMenuGroup('Beheer'))!;
    const restaurant = within(settings).getByRole('group', { name: 'Restaurant' });
    expect(within(restaurant).getByRole('link', { name: 'Boekbaarheid' })).toBeInTheDocument();
    expect(within(settings).getByRole('group', { name: 'Gast & reservering' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    // A location membership does not change HQ's defaults (register DR-72 b).
    expect(screen.queryByRole('link', { name: 'Hoofdkantoor' })).not.toBeInTheDocument();
    // FEAT-024 P1: as in the prototype, the rail (not a back link) leads back.
    fireEvent.click(within((await openMenuGroup('Planning'))!).getByRole('link', { name: 'Boekingen' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reservations`));
  });

  // DR-202: Management is for who may change something of the location.
  it('hides Management from staff who change nothing there, also by a direct address', async () => {
    setup({}, { permissions: HOST });
    const { router } = renderApp(`/l/${LOC_A}/settings`);
    expect(await screen.findByRole('heading', { name: /niet gevonden/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Beheer/ })).not.toBeInTheDocument();
    for (const section of ALL_SECTIONS) {
      await act(() => router.navigate(`/l/${LOC_A}/settings/${section.key}`));
      expect(await screen.findByRole('heading', { name: /niet gevonden/i })).toBeInTheDocument();
    }
  });

  it('shows a shift lead the screens they may read, read only, without HQ', async () => {
    setup({ [`GET ${BASE}/phases`]: () => ok({ items: [phase(1)] }) }, { permissions: SHIFT_LEAD });
    renderApp(`/l/${LOC_A}/settings/phases`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Reserveringsfases' })).toBeInTheDocument();
    await screen.findByText('Fase 1');
    expect(screen.queryByRole('button', { name: 'Fase' })).not.toBeInTheDocument();
    // FEAT-024 P9: the switch is named as in v48 ("Fase <name> actief").
    expect(screen.getByRole('switch', { name: 'Fase Fase 1 actief' })).toBeDisabled();
    expect(screen.queryByRole('group', { name: 'Restaurant' })).not.toBeInTheDocument();
  });

  it('answers a screen the user may not open, or does not exist, as not found', async () => {
    setup({}, { permissions: FLOOR_STAFF });
    renderApp(`/l/${LOC_A}/settings/avail`);
    expect(await screen.findByRole('heading', { name: /niet gevonden/i })).toBeInTheDocument();
  });
});

// FEAT-024 P8 part 4: HQ's defaults now live on Reservation rules → Online booking (and
// General → Bookings), saved at once instead of with a Save button (DR-161 b, u).
describe('reservation rules with HQ inheritance', () => {
  it('shows HQ’s value, lets the location choose its own, and saves the full set with the version', async () => {
    const api = setup({
      [`PUT ${BASE}/settings`]: (body) => ok({ ...settings(), version: 4, ...(body as object) }),
    });
    renderApp(`/l/${LOC_A}/settings/rules?part=online`);
    expect(await screen.findAllByText('Van het hoofdkantoor')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Opslaan' })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Eigen waarde kiezen' })[0]!);
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(1));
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
    renderApp(`/l/${LOC_A}/settings/rules?part=online`);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Eigen waarde kiezen' }))[0]!);
    expect(await screen.findByText(/Iemand anders heeft dit net gewijzigd/)).toBeInTheDocument();
  });
});

describe('group headings that fold (register DR-126)', () => {
  const common = { locationId: LOC_A, onlineBookable: true, priority: 1, archived: false, version: 1 };
  const stamps = { createdAt: '2026-09-20T10:00:00Z', updatedAt: '2026-09-20T10:00:00Z', archivedAt: null };
  const id = (n: number) => `0192f0a0-0000-7000-8000-0000000006${String(n).padStart(2, '0')}`;
  const zone = (n: number, name: string) => ({
    ...common,
    ...stamps,
    id: id(n),
    name,
    overbookPct: 0,
    bookingMode: 'instant' as const,
    sortOrder: n,
  });
  const table = (n: number, zoneId: string, label: string) => ({
    ...common,
    ...stamps,
    id: id(n),
    zoneId,
    label,
    seats: 4,
    minParty: 2,
    shape: 'square',
    excluded: false,
    attributes: [],
    sortOrder: n,
  });
  const floorOf = (zones: unknown[]) => ({
    [`GET ${BASE}/zones`]: () => ok({ items: zones }),
    [`GET ${BASE}/tables`]: () =>
      ok({ items: [table(11, id(1), 'R1'), table(12, id(1), 'R2'), table(13, id(2), 'S1')] }),
  });
  const noCombos = { [`GET ${BASE}/table-combinations`]: () => ok({ items: [] }) };

  const combination = (n: number, zoneId: string, name: string, tableIds: string[]) => ({
    ...common,
    ...stamps,
    id: id(n),
    zoneId,
    name,
    tableIds,
    seats: 8,
    minParty: 5,
    sortOrder: n,
  });

  // FEAT-024 P8: Tables & zones as in the prototype v48 — three tabs, inline
  // Online switches, autosaving editors and the combinations editor.
  it('shows the zones, tables and combinations as three tabs, the tables per zone', async () => {
    setup({ ...floorOf([zone(1, 'Restaurant'), zone(2, 'Serre')]), ...noCombos });
    renderApp(`/l/${LOC_A}/settings/zones`);
    expect(await screen.findByText('12 plaatsen · 3 tafels · grootste groep 4 gasten')).toBeInTheDocument();
    const zones = screen.getByRole('table', { name: 'Zones' });
    expect(within(zones).getByText('Restaurant')).toBeInTheDocument();
    expect(within(zones).getByText('· 8 pl.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hoe grote groepen bij je terechtkunnen' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Tafels' }));
    const tables = screen.getByRole('table', { name: 'Tafels' });
    expect(within(tables).getByRole('button', { name: 'R1' })).toBeInTheDocument();
    expect(within(tables).queryByRole('button', { name: 'S1' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Serre/ }));
    expect(
      within(screen.getByRole('table', { name: 'Tafels' })).getByRole('button', { name: 'S1' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Combinaties' }));
    expect(screen.getByText('Geen combinaties in Serre')).toBeInTheDocument();
    expect(screen.getByText('Zonder combinatie past hier geen groep groter dan 4.')).toBeInTheDocument();
  });

  it('switches a zone online or off in the list, with its version and a key', async () => {
    const api = setup({
      ...floorOf([zone(1, 'Restaurant'), zone(2, 'Serre')]),
      ...noCombos,
      [`PUT ${BASE}/zones/${id(2)}`]: (body) => ok({ ...zone(2, 'Serre'), ...(body as object), version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/zones`);
    fireEvent.click(await screen.findByRole('switch', { name: 'Zone Serre online boekbaar' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/zones/${id(2)}`)).toBe(1));
    const put = api.calls.find((c) => c.key === `PUT ${BASE}/zones/${id(2)}`)!;
    expect(put.body).toMatchObject({ name: 'Serre', onlineBookable: false, version: 1, archived: false });
    expect(put.headers['Idempotency-Key']).toBeTruthy();
  });

  it('sets how guests book a zone online: at once or as a request only (DR-191 (B))', async () => {
    const api = setup({
      ...floorOf([zone(1, 'Restaurant'), zone(2, 'Serre')]),
      ...noCombos,
      [`PUT ${BASE}/zones/${id(2)}`]: (body) => ok({ ...zone(2, 'Serre'), ...(body as object), version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/zones`);
    const select = await screen.findByRole('combobox', { name: 'Serre: hoe gasten online boeken' });
    expect(select).toHaveValue('instant');
    fireEvent.change(select, { target: { value: 'request' } });
    await waitFor(() => expect(api.count(`PUT ${BASE}/zones/${id(2)}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/zones/${id(2)}`)!.body).toMatchObject({
      name: 'Serre',
      bookingMode: 'request',
      onlineBookable: true,
      version: 1,
    });
  });

  it('table blocks: one block per ticked table, edit one, lift one after a confirmation (DR-191 (T))', async () => {
    const blockOf = (n: number, tableId: string) => ({
      id: id(n),
      locationId: LOC_A,
      tableId,
      startsAt: '2026-09-23T15:00:00.000Z',
      endsAt: '2026-09-23T21:00:00.000Z',
      localFrom: { date: '2026-09-23', time: '17:00' },
      localUntil: { date: '2026-09-23', time: '23:00' },
      reason: 'damaged' as const,
      note: 'poot los',
      createdBy: null,
      version: 1,
      createdAt: stamps.createdAt,
      updatedAt: stamps.updatedAt,
    });
    const existing = blockOf(41, id(11));
    const api = setup({
      ...floorOf([zone(1, 'Restaurant'), zone(2, 'Serre')]),
      ...noCombos,
      [`GET ${BASE}/table-blocks`]: () => ok({ items: [existing] }),
      [`POST ${BASE}/table-blocks`]: (body) => ({
        status: 201,
        body: blockOf(42, (body as { tableId: string }).tableId),
      }),
      [`PUT ${BASE}/table-blocks/${id(41)}`]: (body) => ok({ ...existing, ...(body as object), version: 2 }),
      [`DELETE ${BASE}/table-blocks/${id(41)}`]: () => ok(),
    });
    renderApp(`/l/${LOC_A}/settings/zones?tab=blocks`);
    const panel = await screen.findByTestId('table-blocks');
    expect(await within(panel).findByText('R1')).toBeInTheDocument();
    expect(within(panel).getByText(/Beschadigd/)).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole('button', { name: 'Blokkade toevoegen' }));
    const form = within(panel).getByRole('form', { name: 'Nieuwe blokkade' });
    fireEvent.click(within(form).getByRole('checkbox', { name: 'R2' }));
    fireEvent.click(within(form).getByRole('checkbox', { name: 'S1' }));
    fireEvent.change(within(form).getByLabelText('Reden'), { target: { value: 'private_hire' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Opslaan' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/table-blocks`)).toBe(2));
    const posted = api.calls.filter((c) => c.key === `POST ${BASE}/table-blocks`).map((c) => c.body);
    expect(posted).toEqual([
      expect.objectContaining({ tableId: id(12), reason: 'private_hire', note: null }),
      expect.objectContaining({ tableId: id(13), reason: 'private_hire', note: null }),
    ]);

    fireEvent.click(await within(panel).findByRole('button', { name: 'Blokkade van R1 wijzigen' }));
    const edit = within(panel).getByRole('form', { name: 'Blokkade wijzigen' });
    fireEvent.change(within(edit).getByLabelText('Vanaf tijd'), { target: { value: '18:00' } });
    fireEvent.click(within(edit).getByRole('button', { name: 'Opslaan' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/table-blocks/${id(41)}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/table-blocks/${id(41)}`)!.body).toMatchObject({
      tableId: id(11),
      from: { date: '2026-09-23', time: '18:00' },
      version: 1,
    });

    fireEvent.click(await within(panel).findByRole('button', { name: 'Blokkade van R1 opheffen' }));
    expect(api.count(`DELETE ${BASE}/table-blocks/${id(41)}`)).toBe(0);
    fireEvent.click(within(panel).getByRole('button', { name: 'Ja, blokkade van R1 opheffen' }));
    await waitFor(() => expect(api.count(`DELETE ${BASE}/table-blocks/${id(41)}`)).toBe(1));
  });

  it('saves each change of a table on its own and refuses a minimum above the maximum', async () => {
    let version = 1;
    const api = setup({
      ...floorOf([zone(1, 'Restaurant')]),
      ...noCombos,
      [`PUT ${BASE}/tables/${id(11)}`]: (body) =>
        ok({ ...table(11, id(1), 'R1'), ...(body as object), version: ++version }),
    });
    renderApp(`/l/${LOC_A}/settings/zones?tab=tables`);
    fireEvent.click(await screen.findByRole('button', { name: 'R1' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Tafel R1' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Opslaan' })).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Soort' }), { target: { value: 'round' } });
    await waitFor(() => expect(api.count(`PUT ${BASE}/tables/${id(11)}`)).toBe(1));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Maximaal hoger' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/tables/${id(11)}`)).toBe(2));
    const puts = api.calls.filter((c) => c.key === `PUT ${BASE}/tables/${id(11)}`);
    expect(puts[0]!.body).toMatchObject({ shape: 'round', version: 1 });
    // The second change carries the version the first one returned.
    expect(puts[1]!.body).toMatchObject({ seats: 5, shape: 'round', version: 2 });
    expect(puts[0]!.headers['Idempotency-Key']).not.toBe(puts[1]!.headers['Idempotency-Key']);
    // Minimum 2 → 6 passes the maximum of 5: shown, not sent.
    for (let i = 0; i < 4; i++) fireEvent.click(within(dialog).getByRole('button', { name: 'Minimaal hoger' }));
    expect(await within(dialog).findByText('Het minimum kan niet boven het maximum liggen.')).toBeInTheDocument();
    await waitFor(() => expect(api.count(`PUT ${BASE}/tables/${id(11)}`)).toBe(5));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/tables/${id(11)}`).at(-1)!.body).toMatchObject({
      minParty: 5,
    });
  });

  it('makes a combination once it has a name and two tables, and lists it on its tables', async () => {
    const made = combination(30, id(1), 'Lange tafel', [id(11), id(12)]);
    let saved: unknown[] = [];
    const api = setup({
      ...floorOf([zone(1, 'Restaurant')]),
      [`GET ${BASE}/table-combinations`]: () => ok({ items: saved }),
      [`POST ${BASE}/table-combinations`]: () => {
        saved = [made];
        return ok(made);
      },
    });
    renderApp(`/l/${LOC_A}/settings/zones?tab=combos`);
    fireEvent.click(await screen.findByRole('button', { name: 'Combinatie' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Naam/), { target: { value: 'Lange tafel' } });
    fireEvent.blur(within(dialog).getByLabelText(/^Naam/));
    expect(within(dialog).getByText('Kies minstens twee tafels')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tafel R1 toevoegen' }));
    expect(api.count(`POST ${BASE}/table-combinations`)).toBe(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tafel R2 toevoegen' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/table-combinations`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/table-combinations`)!.body).toMatchObject({
      zoneId: id(1),
      name: 'Lange tafel',
      tableIds: [id(11), id(12)],
    });
    // The editor goes on with the saved combination, and the list shows it.
    expect(await screen.findByRole('heading', { name: 'Lange tafel' })).toBeInTheDocument();
    expect(screen.getByText('Samen goed voor 8 plaatsen als je alle stoelen gebruikt.')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Combinaties' })).getByText('R1, R2')).toBeInTheDocument();
  });

  it('a table shows its combinations and a combination still in use is not deleted', async () => {
    const used = combination(30, id(1), 'Lange tafel', [id(11), id(12)]);
    setup({
      ...floorOf([zone(1, 'Restaurant')]),
      [`GET ${BASE}/table-combinations`]: () => ok({ items: [used] }),
      [`DELETE ${BASE}/table-combinations/${id(30)}`]: () => error(409, 'COMBINATION_IN_USE'),
    });
    renderApp(`/l/${LOC_A}/settings/zones?tab=tables`);
    fireEvent.click(await screen.findByRole('button', { name: 'R1' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Lange tafel')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Openen' }));
    expect(await screen.findByRole('heading', { name: 'Lange tafel' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Verwijderen' }));
    expect(await screen.findByText('Deze combinatie is in gebruik.')).toBeInTheDocument();
  });

  it('a single zone cannot be dragged or removed', async () => {
    setup({ ...floorOf([zone(1, 'Restaurant')]), ...noCombos });
    renderApp(`/l/${LOC_A}/settings/zones`);
    expect(await screen.findByRole('button', { name: 'Zone Restaurant wijzigen' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Restaurant verplaatsen/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restaurant verwijderen' })).not.toBeInTheDocument();
  });

  // FEAT-013 (register DR-137, DR-140, DR-153): order, removal with relocation, undo.
  it('the grip puts the zones in a new order with the arrow keys; the first cannot go up', async () => {
    const api = setup({
      ...floorOf([zone(1, 'Restaurant'), zone(2, 'Serre')]),
      ...noCombos,
      [`PUT ${BASE}/zones/order`]: () => ok({ items: [zone(2, 'Serre'), zone(1, 'Restaurant')] }),
    });
    renderApp(`/l/${LOC_A}/settings/zones`);
    const first = await screen.findByRole('button', { name: /^Restaurant verplaatsen, positie 1 van 2/ });
    fireEvent.keyDown(first, { key: 'ArrowUp' });
    expect(api.count(`PUT ${BASE}/zones/order`)).toBe(0);
    fireEvent.keyDown(screen.getByRole('button', { name: /^Serre verplaatsen, positie 2 van 2/ }), { key: 'ArrowUp' });
    await waitFor(() => expect(api.count(`PUT ${BASE}/zones/order`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/zones/order`)!.body).toEqual({ ids: [id(2), id(1)] });
    expect(await screen.findByText('Serre staat nu op plaats 1 van 2')).toBeInTheDocument();
  });

  it('removing a zone shows what it touches first, then reports the relocation with Undo', async () => {
    const api = setup({
      ...floorOf([zone(1, 'Restaurant'), zone(2, 'Serre')]),
      ...noCombos,
      [`GET ${BASE}/zones/${id(2)}/removal`]: () =>
        ok({ zoneId: id(2), tables: 1, combinations: 0, reservations: 14, lastZone: false, undoMinutes: 15 }),
      [`POST ${BASE}/zones/${id(2)}/removal`]: () =>
        ok({ removalId: id(90), zoneId: id(2), moved: 12, toAssign: 2, undoUntil: '2026-09-24T10:15:00.000Z' }),
      [`POST ${BASE}/zone-removals/${id(90)}/undo`]: () => ok({ zoneId: id(2), restored: 14, notRestored: 0 }),
    });
    renderApp(`/l/${LOC_A}/settings/zones`);
    // The trash in the list opens the zone with the check already shown.
    fireEvent.click(await screen.findByRole('button', { name: 'Serre verwijderen' }));
    const dialog = await screen.findByRole('dialog');
    const check = await within(dialog).findByRole('region', { name: 'Serre verwijderen?' });
    expect(await within(check).findByText('14 komende reserveringen verplaatst')).toBeInTheDocument();
    expect(within(check).getByText('1 tafel gearchiveerd')).toBeInTheDocument();
    expect(within(check).getByText(/Je kunt dit 15 minuten ongedaan maken/)).toBeInTheDocument();
    expect(api.count(`POST ${BASE}/zones/${id(2)}/removal`)).toBe(0);

    fireEvent.click(within(check).getByRole('button', { name: 'Verwijderen en reserveringen verplaatsen' }));
    expect(await screen.findByText('Serre verwijderd: 12 verplaatst, 2 toe te wijzen')).toBeInTheDocument();
    expect(api.calls.find((c) => c.key === `POST ${BASE}/zones/${id(2)}/removal`)!.body).toEqual({ version: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Ongedaan maken' }));
    expect(await screen.findByText('Serre is terug, met de reserveringen')).toBeInTheDocument();
    expect(api.count(`POST ${BASE}/zone-removals/${id(90)}/undo`)).toBe(1);
  });

  it('cancel leaves the zone alone; the last zone cannot be removed (AC-6)', async () => {
    const api = setup({
      ...floorOf([zone(1, 'Restaurant'), zone(2, 'Serre')]),
      ...noCombos,
      [`GET ${BASE}/zones/${id(2)}/removal`]: () =>
        ok({ zoneId: id(2), tables: 1, combinations: 0, reservations: 0, lastZone: false, undoMinutes: 15 }),
    });
    renderApp(`/l/${LOC_A}/settings/zones`);
    fireEvent.click(await screen.findByRole('button', { name: 'Zone Serre wijzigen' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zone verwijderen' }));
    const check = await within(dialog).findByRole('region', { name: 'Serre verwijderen?' });
    expect(await within(check).findByText('Er staan geen komende reserveringen in deze zone.')).toBeInTheDocument();
    fireEvent.click(within(check).getByRole('button', { name: 'Annuleren' }));
    expect(within(dialog).queryByRole('region', { name: 'Serre verwijderen?' })).not.toBeInTheDocument();
    expect(api.count(`POST ${BASE}/zones/${id(2)}/removal`)).toBe(0);
  });

  it('with one zone the remove button is off', async () => {
    setup({ ...floorOf([zone(1, 'Restaurant')]), ...noCombos });
    renderApp(`/l/${LOC_A}/settings/zones`);
    fireEvent.click(await screen.findByRole('button', { name: 'Zone Restaurant wijzigen' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Zone verwijderen' })).toBeDisabled();
  });

  // FEAT-024 P9: v48's two groups are fixed headings, not folds (the fold of block B22a is gone).
  it('the kitchen-screen row in the phases explanation leads to More from Guestit (FEAT-024 P10)', async () => {
    setup({ [`GET ${BASE}/phases`]: () => ok({ items: [phase(1)] }) });
    renderApp(`/l/${LOC_A}/settings/phases`);
    const row = (await screen.findByText('De keuken laten meelezen')).closest('.linkrow') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Bekijken' }));
    expect(await screen.findByRole('heading', { name: 'Meer uit Guestit', level: 1 })).toBeInTheDocument();
  });

  it('the phases stand in two fixed groups, before seating and at the table', async () => {
    setup({ [`GET ${BASE}/phases`]: () => ok({ items: [phase(1), phase(2, { stage: 'seated' })] }) });
    renderApp(`/l/${LOC_A}/settings/phases`);
    const list = await screen.findByRole('table', { name: 'Reserveringsfases' });
    const rows = within(list)
      .getAllByRole('row')
      .map((r) => r.textContent ?? '');
    expect(rows.findIndex((r) => r.includes('Voor het zitten'))).toBeLessThan(
      rows.findIndex((r) => r.includes('Fase 1')),
    );
    expect(rows.findIndex((r) => r.includes('Aan tafel'))).toBeLessThan(rows.findIndex((r) => r.includes('Fase 2')));
    expect(rows.findIndex((r) => r.includes('Fase 1'))).toBeLessThan(rows.findIndex((r) => r.includes('Aan tafel')));
    expect(within(list).queryByRole('button', { name: 'Voor het zitten' })).not.toBeInTheDocument();
  });

  it('the phase editor saves the icon and the moment on their own, with the version', async () => {
    const p1 = phase(1);
    const api = setup({
      [`GET ${BASE}/phases`]: () => ok({ items: [p1] }),
      [`PUT ${BASE}/phases/${p1.id}`]: (body) => ok({ ...p1, ...(body as object), version: p1.version + 1 }),
    });
    renderApp(`/l/${LOC_A}/settings/phases`);
    expect(await screen.findByRole('heading', { name: 'Wat fases doen' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fase 1' }));
    expect(await screen.findByText('Tijdmatrix')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Opslaan' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Moment' }), { target: { value: 'seated' } });
    await waitFor(() => expect(api.count(`PUT ${BASE}/phases/${p1.id}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/phases/${p1.id}`)!.body).toMatchObject({
      stage: 'seated',
      version: p1.version,
    });
  });
});

// FEAT-024 P8 part 2: Opening hours and Bookability as in the prototype v48.
describe('opening hours, closing days and bookability (FEAT-024 P8)', () => {
  const sid = (n: number) => `0192f0a0-0000-7000-8000-0000000007${String(n).padStart(2, '0')}`;
  const stamps = { createdAt: '2026-09-20T10:00:00Z', updatedAt: '2026-09-20T10:00:00Z' };
  const svc = (n: number, weekday: number, name: string, startTime: string, endTime: string, extra = {}) => ({
    ...stamps,
    id: sid(n),
    locationId: LOC_A,
    weekday,
    name,
    startTime,
    endTime,
    crossesMidnight: endTime <= startTime,
    channels: { online: { mode: 'inherit' }, counter: { mode: 'inherit' } },
    capacity: { mode: 'inherit' },
    sortOrder: 0,
    active: true,
    zoneIds: [] as string[],
    archived: false,
    archivedAt: null,
    version: 1,
    ...extra,
  });
  const exc = (n: number, extra = {}) => ({
    ...stamps,
    id: sid(50 + n),
    locationId: LOC_A,
    kind: 'close',
    dateFrom: '2026-12-24',
    dateTo: '2026-12-24',
    online: true,
    counter: true,
    reason: null,
    shifts: [],
    name: 'Kerstavond',
    closedFrom: null,
    closedTo: null,
    widgetNotice: true,
    guestText: null,
    note: null,
    archived: false,
    version: 1,
    ...extra,
  });
  const week = [
    svc(1, 2, 'Diner', '17:00', '22:00'),
    svc(2, 2, 'Lunch', '12:00', '14:30'),
    svc(3, 5, 'Nacht', '22:00', '01:00'),
  ];

  it('shows the services per day with (+1) past midnight, closes a day and copies a service', async () => {
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: week }),
      [`GET ${BASE}/service-exceptions`]: () => ok({ items: [exc(1)] }),
      [`GET ${BASE}/capacity-settings`]: () =>
        ok({
          locationId: LOC_A,
          serviceCap: 80,
          arrivalSlotMinutes: 15,
          arrivalMaxPerSlot: null,
          overbookingEnabled: false,
          holdMinutes: 10,
          arrivalWindows: [],
          version: 1,
        }),
      [`PUT ${BASE}/services/${sid(1)}`]: (body) => ok({ ...week[0], ...(body as object), version: 2 }),
      [`PUT ${BASE}/services/${sid(2)}`]: (body) => ok({ ...week[1], ...(body as object), version: 2 }),
      [`POST ${BASE}/services`]: (body) => ok({ ...week[0], ...(body as object), id: sid(9) }),
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    const friday = await screen.findByRole('group', { name: 'Vrijdag' });
    expect(within(friday).getByRole('button', { name: 'Nacht · 22:00–01:00 (+1)' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Maandag' })).getByText('Gesloten')).toBeInTheDocument();
    expect(screen.getByText('Kerstavond')).toBeInTheDocument();
    // Close Tuesday: both services switched off, each with its own version.
    fireEvent.click(screen.getByRole('button', { name: 'Dinsdag sluiten' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(2)}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/services/${sid(1)}`)!.body).toMatchObject({
      active: false,
      version: 1,
    });
    // The service editor: an own online window is saved at once; Copy creates the service on Thursday.
    fireEvent.click(within(screen.getByRole('group', { name: 'Dinsdag' })).getByRole('button', { name: /Diner/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Diner · Dinsdag' })).toBeInTheDocument();
    expect(
      await within(dialog).findByRole('option', { name: 'Volgt de algemene bovengrens (80 gasten)' }),
    ).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Online'), { target: { value: 'own' } });
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(1)}`)).toBe(2));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/services/${sid(1)}`)[1]!.body).toMatchObject({
      channels: { online: { mode: 'own', from: '17:00', to: '22:00' } },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kopiëren naar Donderdag' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/services`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/services`)!.body).toMatchObject({
      weekday: 4,
      name: 'Diner',
      startTime: '17:00',
      endTime: '22:00',
    });
    expect(await screen.findByText('Diner gekopieerd naar donderdag.')).toBeInTheDocument();
  });

  it('the zones of a service: none ticked is every zone; ticking one saves it (DR-191 (A))', async () => {
    const zoneOf = (id: string, name: string, sortOrder: number) => ({
      ...stamps,
      id,
      locationId: LOC_A,
      name,
      onlineBookable: true,
      overbookPct: 0,
      bookingMode: 'instant' as const,
      priority: 1,
      sortOrder,
      archived: false,
      archivedAt: null,
      version: 1,
    });
    const binnen = zoneOf(sid(81), 'Binnen', 0);
    const terras = zoneOf(sid(80), 'Terras', 1);
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: week }),
      [`GET ${BASE}/zones`]: () => ok({ items: [binnen, terras] }),
      [`PUT ${BASE}/services/${sid(2)}`]: (body) => ok({ ...week[1], ...(body as object), version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Lunch · 12:00–14:30' }));
    const dialog = await screen.findByRole('dialog');
    const zones = within(dialog).getByTestId('service-zones');
    expect(within(zones).getByText('Deze dienst gebruikt alle zones.')).toBeInTheDocument();
    fireEvent.click(await within(zones).findByRole('checkbox', { name: /Terras/ }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(2)}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/services/${sid(2)}`)!.body).toMatchObject({
      zoneIds: [terras.id],
      version: 1,
    });
    expect(await within(zones).findByText(/alleen de aangevinkte zones \(1\)/)).toBeInTheDocument();
  });

  it('refuses a time that is not hh:mm instead of correcting it', async () => {
    const api = setup({ [`GET ${BASE}/services`]: () => ok({ items: week }) });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Lunch · 12:00–14:30' }));
    const dialog = await screen.findByRole('dialog');
    const first = within(dialog).getByLabelText(/^Eerste aankomst/);
    fireEvent.change(first, { target: { value: '25:00' } });
    fireEvent.blur(first);
    expect(await screen.findByText(/Tijden schrijf je als uu:mm/)).toBeInTheDocument();
    expect(first).toHaveValue('12:00');
    expect(api.count(`PUT ${BASE}/services/${sid(2)}`)).toBe(0);
  });

  it('copies the arrival times closed online that are still being saved (ZC item 14, Codex)', async () => {
    let release = () => {};
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: week }),
      // The save of the closed time answers only after Copy was clicked.
      [`PUT ${BASE}/services/${sid(1)}`]: (body) =>
        new Promise((resolve) => {
          release = () => resolve(ok({ ...week[0], ...(body as object), version: 2 }));
        }),
      [`POST ${BASE}/services`]: (body) => ok({ ...week[0], ...(body as object), id: sid(9) }),
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Diner · 17:00–22:00' }));
    const dialog = await screen.findByRole('dialog');
    const closed = within(dialog).getByLabelText('Online gesloten aankomsttijden');
    fireEvent.change(closed, { target: { value: '19:00' } });
    fireEvent.blur(closed);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kopiëren naar Donderdag' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(1)}`)).toBe(1));
    release();
    await waitFor(() => expect(api.count(`POST ${BASE}/services`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/services`)!.body).toMatchObject({
      weekday: 4,
      name: 'Diner',
      onlineClosedTimes: ['19:00'],
    });
  });

  it('the closed online times use a text keyboard, with the colon and comma (ZC item 14, Codex)', async () => {
    setup({ [`GET ${BASE}/services`]: () => ok({ items: week }) });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Diner · 17:00–22:00' }));
    const dialog = await screen.findByRole('dialog');
    // "19:00, 19:15" needs a colon and a comma, which numeric phone keyboards often leave out.
    expect(within(dialog).getByLabelText('Online gesloten aankomsttijden')).not.toHaveAttribute('inputmode', 'numeric');
  });

  it('a refused closed time goes back to the saved times instead of looking saved (ZC item 14, Codex)', async () => {
    const diner = svc(1, 2, 'Diner', '17:00', '22:00', { onlineClosedTimes: ['18:00'] });
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: [diner, ...week.slice(1)] }),
      [`PUT ${BASE}/services/${sid(1)}`]: () => error(422, 'VALIDATION_FAILED'),
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Diner · 17:00–22:00' }));
    const dialog = await screen.findByRole('dialog');
    const closed = within(dialog).getByLabelText('Online gesloten aankomsttijden');
    expect(closed).toHaveValue('18:00');
    fireEvent.change(closed, { target: { value: '18:00, 19:00' } });
    fireEvent.blur(closed);
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(1)}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/services/${sid(1)}`)!.body).toMatchObject({
      onlineClosedTimes: ['18:00', '19:00'],
    });
    // The refusal is shown, and the field shows what is stored, not the refused times.
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(closed).toHaveValue('18:00'));
  });

  it('does not copy the service when the save still running is refused (ZC item 14, Codex)', async () => {
    let refuse = () => {};
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: week }),
      // The save of the closed time is refused only after Copy was clicked.
      [`PUT ${BASE}/services/${sid(1)}`]: () =>
        new Promise((resolve) => {
          refuse = () => resolve(error(422, 'VALIDATION_FAILED'));
        }),
      [`POST ${BASE}/services`]: (body) => ok({ ...week[0], ...(body as object), id: sid(9) }),
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Diner · 17:00–22:00' }));
    const dialog = await screen.findByRole('dialog');
    const closed = within(dialog).getByLabelText('Online gesloten aankomsttijden');
    fireEvent.change(closed, { target: { value: '19:00' } });
    fireEvent.blur(closed);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kopiëren naar Donderdag' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(1)}`)).toBe(1));
    refuse();
    // The refusal is shown, and no copy is made of a service whose change was not saved.
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.count(`POST ${BASE}/services`)).toBe(0);
  });

  it('a late refusal keeps the closed times typed since (ZC item 14, Codex)', async () => {
    let refuse = () => {};
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: week }),
      [`PUT ${BASE}/services/${sid(1)}`]: () =>
        new Promise((resolve) => {
          refuse = () => resolve(error(422, 'VALIDATION_FAILED'));
        }),
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Diner · 17:00–22:00' }));
    const dialog = await screen.findByRole('dialog');
    const closed = within(dialog).getByLabelText('Online gesloten aankomsttijden');
    fireEvent.change(closed, { target: { value: '19:00' } });
    fireEvent.blur(closed);
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(1)}`)).toBe(1));
    // The user types on before the first save answers; its refusal must not erase that.
    fireEvent.change(closed, { target: { value: '20:00' } });
    refuse();
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closed).toHaveValue('20:00');
  });

  it('a cancelled copy keeps its own message when a later save goes through (ZC item 14, Codex)', async () => {
    let puts = 0;
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: week }),
      // The closed time is refused; the rename after it is saved.
      [`PUT ${BASE}/services/${sid(1)}`]: (body) =>
        ++puts === 1 ? error(422, 'VALIDATION_FAILED') : ok({ ...week[0], ...(body as object), version: 2 }),
      [`POST ${BASE}/services`]: (body) => ok({ ...week[0], ...(body as object), id: sid(9) }),
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Diner · 17:00–22:00' }));
    const dialog = await screen.findByRole('dialog');
    const closed = within(dialog).getByLabelText('Online gesloten aankomsttijden');
    fireEvent.change(closed, { target: { value: '19:00' } });
    fireEvent.blur(closed);
    const name = within(dialog).getByLabelText(/^Naam van de dienst/);
    fireEvent.change(name, { target: { value: 'Avond' } });
    fireEvent.blur(name);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kopiëren naar Donderdag' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(1)}`)).toBe(2));
    // The rename's success does not hide that the copy was not made.
    expect(
      await within(dialog).findByText('Kopiëren niet uitgevoerd: een wijziging werd geweigerd.'),
    ).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(dialog).getByText('Kopiëren niet uitgevoerd: een wijziging werd geweigerd.')).toBeInTheDocument();
    expect(api.count(`POST ${BASE}/services`)).toBe(0);
  });

  it('a late refusal keeps closed times retyped to the refused text (ZC item 14, Codex)', async () => {
    let refuse = () => {};
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: week }),
      [`PUT ${BASE}/services/${sid(1)}`]: () =>
        new Promise((resolve) => {
          refuse = () => resolve(error(422, 'VALIDATION_FAILED'));
        }),
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Diner · 17:00–22:00' }));
    const dialog = await screen.findByRole('dialog');
    const closed = within(dialog).getByLabelText('Online gesloten aankomsttijden');
    fireEvent.change(closed, { target: { value: '19:00' } });
    fireEvent.blur(closed);
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(1)}`)).toBe(1));
    // Edited since, back to the same text: still a newer edit, which the refusal must not erase.
    fireEvent.change(closed, { target: { value: '20:00' } });
    fireEvent.change(closed, { target: { value: '19:00' } });
    refuse();
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closed).toHaveValue('19:00');
  });

  it('a late refusal after an overlapping save shows the times that were saved (ZC item 14, Codex)', async () => {
    const answers: Array<(body: unknown) => void> = [];
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: week }),
      // Each save waits for the test: 19:00 is saved, 20:00 is refused after it.
      [`PUT ${BASE}/services/${sid(1)}`]: (body) =>
        new Promise((resolve) => {
          answers.push(() =>
            resolve(
              answers.length === 1
                ? ok({ ...week[0], ...(body as object), version: 2 })
                : error(422, 'VALIDATION_FAILED'),
            ),
          );
        }),
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: 'Diner · 17:00–22:00' }));
    const dialog = await screen.findByRole('dialog');
    const closed = within(dialog).getByLabelText('Online gesloten aankomsttijden');
    fireEvent.change(closed, { target: { value: '19:00' } });
    fireEvent.blur(closed);
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(1)}`)).toBe(1));
    fireEvent.change(closed, { target: { value: '20:00' } });
    fireEvent.blur(closed);
    answers[0]!(undefined);
    await waitFor(() => expect(api.count(`PUT ${BASE}/services/${sid(1)}`)).toBe(2));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/services/${sid(1)}`)[1]!.body).toMatchObject({
      onlineClosedTimes: ['20:00'],
    });
    answers[1]!(undefined);
    // 20:00 is refused; 19:00 is what is stored, so the field shows 19:00, not the empty start.
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closed).toHaveValue('19:00');
  });

  it('a closing day can close part of the day, with a notice for guests and a preview', async () => {
    let current = exc(1);
    const api = setup({
      [`GET ${BASE}/service-exceptions`]: () => ok({ items: [current] }),
      [`PUT ${BASE}/service-exceptions/${sid(51)}`]: (body) => {
        current = { ...current, ...(body as object), version: current.version + 1 };
        return ok(current);
      },
    });
    renderApp(`/l/${LOC_A}/settings/hours`);
    fireEvent.click(await screen.findByRole('button', { name: /Kerstavond/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('We zijn op donderdag 24 december gesloten.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Hele dag gesloten' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/service-exceptions/${sid(51)}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/service-exceptions/${sid(51)}`)!.body).toMatchObject({
      closedFrom: '14:00',
      closedTo: '17:00',
      version: 1,
    });
    // An end before the start is shown, not sent.
    fireEvent.change(within(dialog).getByLabelText('Tot'), { target: { value: '13:00' } });
    expect(within(dialog).getByText('De eindtijd moet na de begintijd liggen.')).toBeInTheDocument();
    expect(api.count(`PUT ${BASE}/service-exceptions/${sid(51)}`)).toBe(1);
  });

  it('bookability lists the exceptions, draws the calendar and refuses an exception without a channel', async () => {
    const amend = exc(2, {
      kind: 'amend',
      dateFrom: '2026-12-29',
      dateTo: '2026-12-29',
      name: null,
      reason: 'Personeelsuitje',
      counter: false,
      shifts: [{ serviceId: sid(1), mode: 'override', from: '18:00', to: '21:00' }],
    });
    const api = setup({
      [`GET ${BASE}/services`]: () => ok({ items: week }),
      [`GET ${BASE}/service-exceptions`]: () => ok({ items: [exc(1), amend] }),
    });
    renderApp(`/l/${LOC_A}/settings/avail`);
    const table = await screen.findByRole('table', { name: 'Uitzonderingen' });
    expect(within(table).getByText('Andere tijden')).toBeInTheDocument();
    expect(within(table).getByText('Personeelsuitje')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Beschikbaarheidskalender' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Beschikbaarheid' })).toBeInTheDocument();
    fireEvent.click(within(table).getByText('Personeelsuitje'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('tab', { name: 'Tijden aanpassen' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).getByLabelText('Diner eerste aankomst')).toHaveValue('18:00');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Online' }));
    expect(within(dialog).getByText('Kies minstens één kanaal')).toBeInTheDocument();
    expect(api.count(`PUT ${BASE}/service-exceptions/${sid(52)}`)).toBe(0);
  });
});

// FEAT-024 P8 part 3: Length of stay and Arrival management as in the prototype v48.
describe('length of stay and arrival management (FEAT-024 P8)', () => {
  const stay = {
    locationId: LOC_A,
    defaultStayMinutes: 90,
    turnMinutes: 15,
    autoCheckoutMinutes: 0,
    partySizeRules: [{ partySize: 6, minMinutes: 120, maxMinutes: 150 }],
    customRules: [
      { partySize: 2, weekdays: [1, 2, 3, 4, 5], from: '12:00', to: '15:00', minMinutes: 60, maxMinutes: 75 },
    ],
    version: 4,
  };
  const capacity = {
    locationId: LOC_A,
    serviceCap: 100,
    arrivalSlotMinutes: 15,
    arrivalMaxPerSlot: 14,
    overbookingEnabled: false,
    holdMinutes: 10,
    arrivalWindows: [
      { weekday: 2, from: '17:30', to: '17:59', maxGuests: 60 },
      { weekday: 2, from: '18:00', to: '18:29', maxGuests: 48 },
    ],
    version: 7,
  };

  it('shows a row for 1 to 14 guests, edits a range and refuses a second custom rule for one size', async () => {
    let current = stay;
    const api = setup({
      [`GET ${BASE}/service-settings`]: () => ok(current),
      [`GET ${BASE}/capacity-settings`]: () => ok(capacity),
      [`PUT ${BASE}/service-settings`]: (body) => {
        current = { ...current, ...(body as object), version: current.version + 1 };
        return ok(current);
      },
    });
    renderApp(`/l/${LOC_A}/settings/stay`);
    const table = await screen.findByRole('table', { name: 'Verblijfsduur' });
    expect(within(table).getAllByRole('row')).toHaveLength(1 + 14 + 1);
    expect(within(table).getByText('(aangepast)')).toBeInTheDocument();
    expect(screen.getByText('Standaard 1,5 u · 1 aangepaste regel')).toBeInTheDocument();
    // Row 4 follows the default; it gets its own range.
    fireEvent.click(within(table).getByRole('button', { name: 'Verblijfsduur voor 4 gasten bewerken' }));
    fireEvent.change(within(table).getByLabelText('Langste verblijf voor 4 gasten'), { target: { value: '120' } });
    fireEvent.click(within(table).getByRole('button', { name: 'Verblijfsduur voor 4 gasten opslaan' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/service-settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/service-settings`)!.body).toMatchObject({
      partySizeRules: [
        { partySize: 4, minMinutes: 90, maxMinutes: 120 },
        { partySize: 6, minMinutes: 120, maxMinutes: 150 },
      ],
      version: 4,
    });
    fireEvent.click(within(table).getByRole('button', { name: 'Aangepaste tijd toevoegen voor 2 gasten' }));
    expect(await screen.findByText(/Er is al een aangepaste regel voor 2 gasten/)).toBeInTheDocument();
    // The turnover time steps by 5 minutes and is saved at once.
    fireEvent.click(screen.getByRole('button', { name: 'Omdektijd hoger' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/service-settings`)).toBe(2));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/service-settings`)[1]!.body).toMatchObject({
      turnMinutes: 20,
      version: 5,
    });
  });

  it('a custom rule needs a day and must not overlap; the bulk change sets several sizes', async () => {
    let current = { ...stay, customRules: [] };
    const api = setup({
      [`GET ${BASE}/service-settings`]: () => ok(current),
      [`GET ${BASE}/capacity-settings`]: () => ok(capacity),
      [`PUT ${BASE}/service-settings`]: (body) => {
        current = { ...current, ...(body as object), version: current.version + 1 };
        return ok(current);
      },
    });
    renderApp(`/l/${LOC_A}/settings/stay`);
    const table = await screen.findByRole('table', { name: 'Verblijfsduur' });
    fireEvent.click(within(table).getByRole('button', { name: 'Aangepaste tijd toevoegen voor 3 gasten' }));
    for (const day of ['Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag']) {
      fireEvent.click(within(table).getByRole('button', { name: day }));
    }
    fireEvent.click(within(table).getByRole('button', { name: 'Aangepaste regel opslaan' }));
    expect(await screen.findByText('Kies minstens één dag waarop deze regel geldt.')).toBeInTheDocument();
    expect(api.count(`PUT ${BASE}/service-settings`)).toBe(0);
    fireEvent.click(within(table).getByRole('button', { name: 'Zaterdag' }));
    fireEvent.click(within(table).getByRole('button', { name: 'Aangepaste regel opslaan' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/service-settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/service-settings`)!.body).toMatchObject({
      customRules: [{ partySize: 3, weekdays: [6], from: '12:00', to: '15:00' }],
    });

    fireEvent.click(screen.getByRole('button', { name: /Meerdere groepsgroottes tegelijk aanpassen/ }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Van groepsgrootte' }), { target: { value: '8' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Tot en met' }), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verblijfsduur bijwerken' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/service-settings`)).toBe(2));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/service-settings`)[1]!.body).toMatchObject({
      partySizeRules: [
        { partySize: 6, minMinutes: 120, maxMinutes: 150 },
        { partySize: 8, minMinutes: 90, maxMinutes: 120 },
        { partySize: 9, minMinutes: 90, maxMinutes: 120 },
      ],
    });
    expect(await screen.findByText('Verblijfsduur bijgewerkt voor 8 t/m 9 gasten.')).toBeInTheDocument();
  });

  it('arrival: the week grid, the day total over the upper limit, a new window and a copy', async () => {
    let current = capacity;
    const api = setup({
      [`GET ${BASE}/capacity-settings`]: () => ok(current),
      [`PUT ${BASE}/capacity-settings`]: (body) => {
        current = { ...current, ...(body as object), version: current.version + 1 };
        return ok(current);
      },
    });
    renderApp(`/l/${LOC_A}/settings/arrival`);
    const tuesday = await screen.findByRole('group', { name: 'Dinsdag' });
    expect(within(tuesday).getByText('108 gasten in 2 vensters')).toBeInTheDocument();
    expect(screen.getByText(/op dinsdag tellen je vensters samen boven de bovengrens van 100/)).toBeInTheDocument();
    expect(screen.getByText('2 vensters over 1 dag')).toBeInTheDocument();
    // "+ Window" starts after the last one, 29 minutes long, with the same guests.
    fireEvent.click(within(tuesday).getByRole('button', { name: 'Venster toevoegen op Dinsdag' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/capacity-settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/capacity-settings`)!.body).toMatchObject({
      arrivalWindows: [
        { weekday: 2, from: '17:30' },
        { weekday: 2, from: '18:00' },
        { weekday: 2, from: '18:30', to: '18:59', maxGuests: 48 },
      ],
      serviceCap: 100,
      version: 7,
    });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: '18:30 – 18:59' })).toBeInTheDocument();
    // An end before the start is shown, not sent.
    const last = within(dialog).getByLabelText(/^Laatste aankomst/);
    fireEvent.change(last, { target: { value: '18:00' } });
    fireEvent.blur(last);
    expect(within(dialog).getByText('Eindtijd moet na de starttijd liggen')).toBeInTheDocument();
    expect(api.count(`PUT ${BASE}/capacity-settings`)).toBe(1);
    fireEvent.change(last, { target: { value: '18:59' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kopiëren naar Vrijdag' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/capacity-settings`)).toBe(2));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/capacity-settings`)[1]!.body).toMatchObject({
      arrivalWindows: expect.arrayContaining([{ weekday: 5, from: '18:30', to: '18:59', maxGuests: 48 }]),
    });
  });
});

// FEAT-024 P8 part 4: General and Reservation rules as parts lists, as in the prototype v48.
describe('general and reservation rules as parts (FEAT-024 P8)', () => {
  const zone = {
    id: '0192f0a0-0000-7000-8000-000000000801',
    locationId: LOC_A,
    name: 'Terras',
    onlineBookable: true,
    overbookPct: 0,
    bookingMode: 'instant' as const,
    priority: 1,
    sortOrder: 1,
    archived: false,
    archivedAt: null,
    createdAt: '2026-09-20T10:00:00Z',
    updatedAt: '2026-09-20T10:00:00Z',
    version: 3,
  };

  it('lists the parts with what is set now and opens one from the address', async () => {
    setup({ [`GET ${BASE}`]: () => ok(location(LOC_A, 'Noord Utrecht')) });
    const { router } = renderApp(`/l/${LOC_A}/settings/general?part=wait`);
    const list = await screen.findByRole('table', { name: 'Algemeen' });
    // Nine parts, and since DR-191 (2) the opening hours shown to guests.
    expect(within(list).getAllByRole('row')).toHaveLength(1 + 10);
    expect(within(list).getByText('sloten van 15 min · max 8 gasten')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Wachtlijst' })).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: 'Boekingen' }));
    await waitFor(() => expect(router.state.location.search).toBe('?part=book'));
    const book = screen.getByRole('region', { name: 'Boekingen' });
    // What this version does not have is shown as such, never as a working switch (DR-161 u).
    expect(within(book).getAllByText('Nog niet beschikbaar').length).toBeGreaterThan(0);
  });

  it('the overbooking margin of a zone is saved with its version', async () => {
    const api = setup({
      [`GET ${BASE}`]: () => ok(location(LOC_A, 'Noord Utrecht')),
      [`GET ${BASE}/capacity-settings`]: () =>
        ok({
          locationId: LOC_A,
          serviceCap: null,
          arrivalSlotMinutes: 15,
          arrivalMaxPerSlot: 14,
          overbookingEnabled: true,
          holdMinutes: 10,
          arrivalWindows: [],
          version: 1,
        }),
      [`GET ${BASE}/zones`]: () => ok({ items: [zone] }),
      [`GET ${BASE}/tables`]: () => ok({ items: [] }),
      [`PUT ${BASE}/zones/${zone.id}/overbooking`]: (body) => ok({ ...zone, ...(body as object), version: 4 }),
    });
    renderApp(`/l/${LOC_A}/settings/general?part=floor`);
    const margin = await screen.findByLabelText('Overboekmarge voor Terras in procenten');
    fireEvent.change(margin, { target: { value: '40' } });
    fireEvent.blur(margin);
    expect(await screen.findByText('Kies een hele marge van 0 tot 30%.')).toBeInTheDocument();
    expect(api.count(`PUT ${BASE}/zones/${zone.id}/overbooking`)).toBe(0);
    fireEvent.change(margin, { target: { value: '10' } });
    fireEvent.blur(margin);
    await waitFor(() => expect(api.count(`PUT ${BASE}/zones/${zone.id}/overbooking`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/zones/${zone.id}/overbooking`)!.body).toEqual({
      overbookPct: 10,
      version: 3,
    });
  });

  it('rules: spread saves the arrivals per quarter, no-shows the deposit with the full settings', async () => {
    const api = setup({
      [`PUT ${BASE}/capacity-settings`]: (body) => ok({ ...(body as object), locationId: LOC_A, version: 2 }),
      [`PUT ${BASE}/settings`]: (body) => ok({ ...settings(), version: 4, ...(body as object) }),
    });
    const { router } = renderApp(`/l/${LOC_A}/settings/rules`);
    const spread = await screen.findByRole('region', { name: 'Spreiding' });
    expect(within(spread).getByRole('heading', { name: /Aankomsten per kwartier/ })).toBeInTheDocument();
    fireEvent.click(within(spread).getByRole('button', { name: 'Maximaal aantal gasten hoger' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/capacity-settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/capacity-settings`)!.body).toMatchObject({
      arrivalMaxPerSlot: 16,
      version: 1,
    });
    fireEvent.click(within(spread).getAllByRole('button', { name: 'Instellen' })[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/general`));
    expect(router.state.location.search).toBe('?part=book');

    router.navigate(`/l/${LOC_A}/settings/rules?part=noshow`);
    const noshow = await screen.findByRole('region', { name: 'No-shows en annuleren' });
    fireEvent.click(within(noshow).getByRole('switch', { name: 'Aanbetaling' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/settings`)!.body).toMatchObject({
      deposit: { fromParty: 8, perGuest: '15', currency: 'EUR' },
      version: 3,
    });
  });
});

describe('the change window of its own (ZC item 3)', () => {
  it('off by default; on starts from the cancellation window, the stepper saves, off sends null', async () => {
    let current = settings();
    const api = setup({
      [`GET ${BASE}/settings`]: () => ok(current),
      [`PUT ${BASE}/settings`]: (body) => {
        current = { ...current, ...(body as Partial<LocationSettings>), version: current.version + 1 };
        return ok(current);
      },
    });
    const puts = () => api.calls.filter((c) => c.key === `PUT ${BASE}/settings`).map((c) => c.body);
    renderApp(`/l/${LOC_A}/settings/rules?part=noshow`);
    const noshow = await screen.findByRole('region', { name: 'No-shows en annuleren' });
    const own = within(noshow).getByRole('switch', { name: 'Eigen termijn voor wijzigen' });
    expect(own).toHaveAttribute('aria-checked', 'false');
    expect(within(noshow).queryByRole('group', { name: 'Online wijzigen tot' })).toBeNull();

    fireEvent.click(own);
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toMatchObject({ changeHours: 24, version: 3 });
    const stepper = await within(noshow).findByRole('group', { name: 'Online wijzigen tot' });
    expect(within(stepper).getByText('24 uur vooraf')).toBeInTheDocument();

    fireEvent.click(within(stepper).getByRole('button', { name: 'Online wijzigen tot lager' }));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]).toMatchObject({ changeHours: 23, version: 4 });

    fireEvent.click(within(noshow).getByRole('switch', { name: 'Eigen termijn voor wijzigen' }));
    await waitFor(() => expect(puts()).toHaveLength(3));
    expect(puts()[2]).toMatchObject({ changeHours: null, version: 5 });
    await waitFor(() => expect(within(noshow).queryByRole('group', { name: 'Online wijzigen tot' })).toBeNull());
  });

  it('shows a stored window as switched on with its hours', async () => {
    setup({ [`GET ${BASE}/settings`]: () => ok(settings({ changeHours: 1 })) });
    renderApp(`/l/${LOC_A}/settings/rules?part=noshow`);
    const noshow = await screen.findByRole('region', { name: 'No-shows en annuleren' });
    expect(within(noshow).getByRole('switch', { name: 'Eigen termijn voor wijzigen' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const stepper = within(noshow).getByRole('group', { name: 'Online wijzigen tot' });
    expect(within(stepper).getByText('1 uur vooraf')).toBeInTheDocument();
  });
});

// FEAT-024 P9: the tag catalogues with colour, explanation and the active switch, as in v48.
describe('tag catalogues as in the prototype (FEAT-024 P9)', () => {
  const tag = (over: Record<string, unknown> = {}) => ({
    id: '0192f0a0-0000-7000-8000-000000000901',
    kind: 'guest',
    name: 'Notenallergie',
    colour: '#C84B4B',
    description: 'Altijd doorgeven aan de keuken.',
    active: true,
    usage: 2,
    version: 4,
    ...over,
  });

  it('lists the tags with colour, explanation and a switch that saves at once', async () => {
    const api = setup({
      [`GET ${BASE}/tags`]: () =>
        ok({
          items: [
            tag(),
            tag({
              id: '0192f0a0-0000-7000-8000-000000000902',
              name: 'Vaste gast',
              active: false,
              usage: 0,
              description: null,
            }),
          ],
        }),
      [`PUT ${BASE}/tags/${tag().id}`]: (body) => ok({ ...tag(), ...(body as object), version: 5 }),
    });
    renderApp(`/l/${LOC_A}/settings/gtags`);
    const list = await screen.findByRole('table', { name: 'Gastkenmerken' });
    expect(screen.getByText('2 kenmerken · 1 in gebruik')).toBeInTheDocument();
    expect(screen.getByText(/Een kenmerk hoort bij de gast/)).toBeInTheDocument();
    expect(within(list).getByText('Altijd doorgeven aan de keuken.')).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('switch', { name: 'Gastkenmerk Notenallergie actief' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/tags/${tag().id}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/tags/${tag().id}`)!.body).toEqual({
      name: 'Notenallergie',
      colour: '#C84B4B',
      description: 'Altijd doorgeven aan de keuken.',
      active: false,
      version: 4,
    });
    expect(await screen.findByText('Notenallergie staat uit.')).toBeInTheDocument();
  });

  it('the editor saves the colour and the name on their own, lists the guests with the tag and refuses to delete one in use', async () => {
    const api = setup(
      {
        [`GET ${BASE}/tags`]: () => ok({ items: [tag()] }),
        [`PUT ${BASE}/tags/${tag().id}`]: (body) => ok({ ...tag(), ...(body as object), version: 5 }),
        [`GET /orgs/${ORG}/guests`]: () =>
          ok({
            items: [
              {
                id: '0192f0a0-0000-7000-8000-000000000911',
                name: 'Karin Kenmerk',
                email: null,
                phone: null,
                phoneShared: false,
                blocked: false,
                tags: ['Notenallergie'],
                here: { visits: 3, noShows: 0, lastVisit: '2026-11-02' },
              },
            ],
            nextCursor: null,
            total: 1,
          }),
      },
      // The guest list needs guest.read; without it the editor leaves the list out.
      { permissions: [...MANAGER, 'guest.read'] },
    );
    const { router } = renderApp(`/l/${LOC_A}/settings/gtags`);
    fireEvent.click(await screen.findByRole('button', { name: 'Notenallergie' }));
    const colour = await screen.findByRole('button', { name: 'Kleur #3E8E5A' });
    fireEvent.click(colour);
    await waitFor(() => expect(api.count(`PUT ${BASE}/tags/${tag().id}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/tags/${tag().id}`)!.body).toMatchObject({
      colour: '#3E8E5A',
      version: 4,
    });
    // An empty name is shown, not sent.
    const name = screen.getByLabelText(/^Naam/);
    fireEvent.change(name, { target: { value: ' ' } });
    fireEvent.blur(name);
    expect(screen.getAllByText(/Naam mag niet leeg zijn/).length).toBeGreaterThan(0);
    fireEvent.change(name, { target: { value: 'Pinda-allergie' } });
    fireEvent.blur(name);
    await waitFor(() => expect(api.count(`PUT ${BASE}/tags/${tag().id}`)).toBe(2));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/tags/${tag().id}`)[1]!.body).toMatchObject({
      name: 'Pinda-allergie',
      colour: '#3E8E5A',
      version: 5,
    });
    // The guests that carry it, asked by the tag's name.
    expect(await screen.findByText('Karin Kenmerk')).toBeInTheDocument();
    const asked = vi
      .mocked(fetch)
      .mock.calls.map(([u]) => String(u))
      .find((u) => u.includes('/guests?'));
    expect(asked).toContain('tag=Notenallergie');
    // In use: refused with "switch it off instead", nothing deleted.
    fireEvent.click(screen.getByRole('button', { name: /Verwijderen/ }));
    expect(await screen.findByText(/Zet hem op uit in plaats van te verwijderen/)).toBeInTheDocument();
    expect(api.count(`DELETE ${BASE}/tags/${tag().id}`)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Karin Kenmerk openen' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/guests`));
    expect(router.state.location.search).toBe('?g=0192f0a0-0000-7000-8000-000000000911');
  });

  it('a new tag is made once it has a name; reservation tags show the explanation when none is open', async () => {
    const api = setup({
      [`GET ${BASE}/tags`]: () => ok({ items: [] }),
      [`POST ${BASE}/tags`]: (body) =>
        ok({ ...tag({ kind: 'reservation', usage: 0 }), ...(body as object), version: 1 }),
    });
    renderApp(`/l/${LOC_A}/settings/rtags`);
    expect(await screen.findByRole('heading', { name: 'Hoe kenmerken werken' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Kenmerk/ }));
    const name = await screen.findByLabelText(/^Naam/);
    fireEvent.blur(name);
    expect(api.count(`POST ${BASE}/tags`)).toBe(0);
    fireEvent.change(name, { target: { value: 'Taart' } });
    fireEvent.blur(name);
    await waitFor(() => expect(api.count(`POST ${BASE}/tags`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/tags`)!.body).toEqual({
      kind: 'reservation',
      name: 'Taart',
      colour: '#7D7B57',
      description: null,
      active: true,
    });
  });
});

// FEAT-024 P9 (DR-161 ab): menu cards as PDF.
describe('menus (FEAT-024 P9)', () => {
  const M1 = '0192f0a0-0000-7000-8000-00000000a0e1';
  const M2 = '0192f0a0-0000-7000-8000-00000000a0e2';
  const menu = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    name: 'Lunchkaart',
    description: null,
    position: 0,
    published: false,
    file: null,
    viewsMonth: 0,
    updatedAt: '2026-11-20T09:00:00.000Z',
    version: 1,
    ...overrides,
  });
  const clean = {
    name: 'lunch.pdf',
    sizeBytes: 2_400_000,
    scanStatus: 'clean',
    uploadedAt: '2026-11-20T09:00:00.000Z',
  };

  it('lists the cards in order, moves one, and publishes a card with a clean file with its version', async () => {
    const api = setup({
      [`GET ${BASE}/menus`]: () =>
        ok({ items: [menu(M1, { file: clean }), menu(M2, { name: 'Dinerkaart', position: 1 })] }),
      [`PUT ${BASE}/menus/order`]: (body) =>
        ok({
          items: (body as { ids: string[] }).ids.map((id, i) =>
            menu(id, id === M1 ? { position: i, file: clean } : { name: 'Dinerkaart', position: i }),
          ),
        }),
      [`PUT ${BASE}/menus/${M1}`]: (body) => ok(menu(M1, { ...(body as object), file: clean, version: 2 })),
    });
    renderApp(`/l/${LOC_A}/settings/menus`);
    expect(await screen.findByRole('heading', { name: "Menu's", level: 1 })).toBeInTheDocument();
    expect(screen.getByText('2 kaarten · 0 gepubliceerd')).toBeInTheDocument();
    expect(screen.getByText('nog geen bestand')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dinerkaart omhoog' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/menus/order`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/menus/order`)!.body).toEqual({ ids: [M2, M1] });

    fireEvent.click(screen.getByRole('button', { name: 'Lunchkaart' }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Menu Lunchkaart gepubliceerd' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/menus/${M1}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/menus/${M1}`)!.body).toEqual({
      name: 'Lunchkaart',
      description: null,
      published: true,
      version: 1,
    });
  });

  it('cannot publish without a checked PDF, and refuses a non-PDF before uploading', async () => {
    const api = setup({
      [`GET ${BASE}/menus`]: () =>
        ok({ items: [menu(M1, { file: { ...clean, scanStatus: 'quarantined' } }), menu(M2, { name: 'Dinerkaart' })] }),
    });
    renderApp(`/l/${LOC_A}/settings/menus`);
    fireEvent.click(await screen.findByRole('button', { name: 'Lunchkaart' }));
    expect(await screen.findByRole('switch', { name: 'Menu Lunchkaart gepubliceerd' })).toBeDisabled();
    expect(screen.getByText(/wordt op virussen gecontroleerd/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dinerkaart' }));
    const input = await screen.findByLabelText('Kies een pdf');
    fireEvent.change(input, { target: { files: [new File(['x'], 'kaart.docx', { type: 'application/msword' })] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Alleen pdf-bestanden');
    expect(api.calls.some((c) => c.key.startsWith('POST'))).toBe(false);
  });
});

// FEAT-024 P9: the booking widget overview, with the visual editor as its own entry.
describe('booking widget overview (FEAT-024 P9)', () => {
  const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'serif', corners: 12 });
  const widget = {
    [`GET ${BASE}/widget-design`]: () =>
      ok({
        draft: design,
        published: design,
        everPublished: true,
        changed: true,
        version: 3,
        draftSavedAt: null,
        publishedAt: null,
        publishedBy: null,
      }),
    [`GET ${BASE}/widget-embed`]: () =>
      ok({ domains: [], version: 0, slug: 'noord', baseUrl: 'https://book.guestit.nl' }),
    [`GET ${BASE}/widget-assets`]: () => ok({ items: [] }),
  };

  it('shows the code, the design at a glance and saves a question at once', async () => {
    const api = setup({
      ...widget,
      [`PUT ${BASE}/settings`]: (body) => ok({ ...settings(), ...(body as object), version: 4 }),
    });
    const { router } = renderApp(`/l/${LOC_A}/settings/widget`);
    expect(await screen.findByRole('heading', { name: 'Boekingswidget', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText(/data-guestit="noord"/)).toBeInTheDocument();
    expect(screen.getByText('book.guestit.nl/book/noord')).toBeInTheDocument();
    expect(screen.getByText('Concept wacht op publiceren')).toBeInTheDocument();
    // The fuller-times hint is not on the booking page yet: shown as not available, not as a switch.
    expect(screen.getByText('Vollere tijden eerlijk benoemen').closest('.linkrow')!.textContent).toContain(
      'Nog niet beschikbaar',
    );
    fireEvent.click(
      screen.getByRole('switch', { name: screen.getAllByRole('switch')[0]!.getAttribute('aria-label')! }),
    );
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/settings`)!.body).toMatchObject({ version: 3 });
    fireEvent.click(screen.getByRole('button', { name: /Ontwerp aanpassen/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/settings/wed`));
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
    // FEAT-024 P9: saved at once with a toast, as v48.
    await screen.findByText('Vroege vogel staat uit.');
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/offers/${hq.id}/state`)!.body).toEqual({ enabled: false });
    // FEAT-024 P9: as in v48 the location's own offer has its active switch in the list too.
    expect(screen.getByRole('switch', { name: 'Aanbieding Aanbieding 2 actief' })).toBeInTheDocument();
  });

  it('the offer editor saves each change with the version, holds what is not in order, and archives a booked offer (FEAT-024 P9)', async () => {
    const own = offer(2, { usage: { upcoming: 1, total: 3, month: 2 } });
    const api = setup({
      [`GET ${BASE}/offers`]: () => ok({ items: [own] }),
      [`PUT ${BASE}/offers/${own.id}`]: (body) => ok({ ...own, ...(body as object), version: own.version + 1 }),
    });
    renderApp(`/l/${LOC_A}/settings/offers`);
    const list = await screen.findByRole('table', { name: 'Aanbiedingen' });
    expect(within(list).getByText('2')).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: 'Aanbieding 2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Minimaal aantal gasten hoger' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/offers/${own.id}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/offers/${own.id}`)!.body).toMatchObject({
      minParty: own.minParty + 1,
      archived: false,
      version: own.version,
    });
    // Only one arrival time: shown as not in order, nothing sent.
    const from = screen.getByLabelText('Aankomst vanaf');
    fireEvent.change(from, { target: { value: '17:00' } });
    fireEvent.blur(from);
    expect(await screen.findByText('Nog niet in orde.')).toBeInTheDocument();
    expect(api.count(`PUT ${BASE}/offers/${own.id}`)).toBe(1);
    fireEvent.change(from, { target: { value: '' } });
    fireEvent.blur(from);
    // Booked, so it is archived rather than deleted.
    expect(screen.queryByRole('button', { name: /Verwijderen/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /Archiveren/ }).at(-1)!);
    await waitFor(() => expect(api.count(`PUT ${BASE}/offers/${own.id}`)).toBe(2));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/offers/${own.id}`)[1]!.body).toMatchObject({
      archived: true,
      version: own.version + 1,
    });
  });

  it('creates an offer with what the form says', async () => {
    const api = setup({
      [`GET ${BASE}/offers`]: () => ok({ items: [] }),
      [`POST ${BASE}/offers`]: (body) => ok({ ...offer(3), ...(body as object) }),
    });
    renderApp(`/l/${LOC_A}/settings/offers`);
    fireEvent.click(await screen.findByRole('button', { name: 'Aanbieding' }));
    fireEvent.change(screen.getByLabelText(/^Naam\b(?! ·)/), { target: { value: 'Vroeg diner' } });
    fireEvent.change(screen.getByLabelText(/^Omschrijving\b(?! ·)/), { target: { value: 'Twee gangen voor 18:30' } });
    // FEAT-019 item 4: the offer as English guests read it.
    fireEvent.change(screen.getByLabelText('Naam · English'), { target: { value: 'Early dinner' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vrijdag' }));
    // FEAT-024 P9: no Save button; the offer is made once name and description are in order.
    expect(screen.queryByRole('button', { name: 'Opslaan' })).not.toBeInTheDocument();
    fireEvent.blur(screen.getByLabelText(/^Omschrijving\b(?! ·)/));
    await waitFor(() => expect(api.count(`POST ${BASE}/offers`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/offers`)!.body).toMatchObject({
      name: 'Vroeg diner',
      description: 'Twee gangen voor 18:30',
      weekdays: [5],
      minParty: 1,
      active: true,
      online: true,
      translations: { en: { name: 'Early dinner' } },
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
    await renderAdvanced(`/l/${LOC_A}/reservations?date=${DATE}&r=${r.id}`);
    // FEAT-024 P5: the phases are chips in the editor (prototype), no longer a header select.
    const picker = await screen.findByRole('group', { name: 'Fase' });
    fireEvent.click(within(picker).getByRole('button', { name: 'Bevestiging gebeld' }));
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
  const NONE = {
    zoneIds: [] as string[],
    days: [] as { weekday: number; from: string | null; until: string | null }[],
  };
  const types = [
    {
      id: T1,
      name: 'Lunch',
      colour: '#A8761F',
      active: true,
      position: 0,
      usage: 3,
      version: 1,
      translations: {},
      availability: NONE,
      visibility: 'public' as const,
    },
    {
      id: T2,
      name: 'Borrel',
      colour: '#4D8A8C',
      active: true,
      position: 1,
      usage: 0,
      version: 2,
      translations: {},
      availability: NONE,
      visibility: 'public' as const,
    },
  ];
  const typesApi = (extra: Record<string, Handler> = {}, permissions?: string[]) =>
    setup({ [`GET ${BASE}/reservation-types`]: () => ok({ items: types }), ...extra }, { permissions });

  it('lists the types; a used type cannot be deleted, an unused one can', async () => {
    const api = typesApi({ [`DELETE ${BASE}/reservation-types/${T2}`]: () => ok() });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Reserveringstypes' })).toBeInTheDocument();
    // FEAT-024 P9: the venue in the summary and today's count per type, as in the prototype.
    expect(screen.getByText('2 types · 2 actief · Noord Utrecht')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Vandaag' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }));
    expect(await screen.findByText(/dus het kan niet weg/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Verwijderen' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Borrel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Verwijderen' }));
    await waitFor(() => expect(api.count(`DELETE ${BASE}/reservation-types/${T2}`)).toBe(1));
  });

  // FEAT-024 P9 (DR-161 b): the editor saves on its own; a name in use is shown as you type and nothing is sent.
  it('adds a type with a name and a colour; a name in use is shown at the field', async () => {
    const api = typesApi({
      [`POST ${BASE}/reservation-types`]: (body) =>
        ok({ ...types[1], ...(body as object), id: '0192f0a0-0000-7000-8000-00000000c023', usage: 0, version: 1 }),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: /^Type/ }));
    // FEAT-019 item 4: the name for guests booking in another language (Dutch is the location's own).
    expect(screen.queryByLabelText('Naam · Nederlands')).toBeNull();
    fireEvent.change(screen.getByLabelText('Naam · Deutsch'), { target: { value: 'Mittagessen' } });
    fireEvent.click(screen.getByRole('button', { name: '#5B7290' }));
    const name = screen.getByLabelText(/^Naam\b(?! ·)/);
    fireEvent.change(name, { target: { value: 'lunch' } });
    fireEvent.blur(name);
    expect(screen.getByText('Deze naam bestaat al')).toBeVisible();
    expect(api.count(`POST ${BASE}/reservation-types`)).toBe(0);
    fireEvent.change(name, { target: { value: 'High Wine' } });
    fireEvent.blur(name);
    await waitFor(() => expect(api.count(`POST ${BASE}/reservation-types`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/reservation-types`)!.body).toEqual({
      name: 'High Wine',
      colour: '#5B7290',
      active: true,
      translations: { de: { name: 'Mittagessen' } },
      // FEAT-020: a new type starts without restrictions (DR-191 (K): no period either).
      availability: { zoneIds: [], days: [], validFrom: null, validUntil: null },
      visibility: 'public' as const,
      // ZC item 8: and with the usual stay rule.
      durationMinutes: null,
    });
  });

  it('ZC item 8: a type’s length of stay is chosen and saved on its own', async () => {
    const api = typesApi({
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`PUT ${BASE}/reservation-types/${T1}`]: () => ok({ ...types[0], durationMinutes: 150, version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: 'Lunch' }));
    const stay = await screen.findByRole('combobox', { name: 'Verblijfsduur' });
    expect(stay).toHaveValue('rule');
    fireEvent.change(stay, { target: { value: '150' } });
    await waitFor(() => expect(api.count(`PUT ${BASE}/reservation-types/${T1}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/reservation-types/${T1}`)!.body).toMatchObject({
      name: 'Lunch',
      durationMinutes: 150,
      version: 1,
    });
  });

  // e2e type-availability: leaving the name and a click arrive together, and changes go on while the new type is
  // being created and saved; it is created once, and the last change is saved before the editor reopens on it.
  it('a new type is created once and every change made while it is created is saved', async () => {
    const NEW = '0192f0a0-0000-7000-8000-00000000c023';
    const POST = `POST ${BASE}/reservation-types`;
    const PUT = `PUT ${BASE}/reservation-types/${NEW}`;
    const gates: (() => void)[] = [];
    const later = <T,>(answer: T) => new Promise<T>((done) => gates.push(() => done(answer)));
    let stored: (typeof types)[number] | null = null;
    const keep = (body: unknown, version: number) =>
      (stored = { ...types[1]!, ...(body as object), id: NEW, usage: 0, version } as (typeof types)[number]);
    const api = typesApi({
      [`GET ${BASE}/reservation-types`]: () => ok({ items: stored ? [...types, stored] : types }),
      [POST]: (body) => later(ok(keep(body, 1))),
      [PUT]: (body) => later(ok(keep(body, (stored?.version ?? 1) + 1))),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: /^Type/ }));
    const name = screen.getByLabelText(/^Naam\b(?! ·)/);
    fireEvent.change(name, { target: { value: 'Weekendbrunch' } });
    fireEvent.blur(name);
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Snelkeuze dagen' })).getByRole('button', { name: 'Weekend' }),
    );
    await waitFor(() => expect(gates).toHaveLength(1));
    fireEvent.change(screen.getByRole('combobox', { name: 'zaterdag: laatste aankomst' }), {
      target: { value: '20:00' },
    });
    // The create answers; the changes so far are saved.
    gates.shift()!();
    await waitFor(() => expect(api.count(PUT)).toBe(1));
    // Sunday gets Saturday's times while that save is on its way.
    fireEvent.click(screen.getByRole('button', { name: 'Tijden van zaterdag ook op zondag' }));
    gates.shift()!();
    await waitFor(() => expect(api.count(PUT)).toBe(2));
    gates.shift()!();
    await waitFor(() => expect(stored?.version).toBe(3));
    expect(api.count(POST)).toBe(1);
    expect((api.calls.filter((c) => c.key === PUT).at(-1)!.body as { availability: unknown }).availability).toEqual({
      zoneIds: [],
      days: [6, 7].map((weekday) => ({ weekday, from: null, until: '20:00' })),
      // DR-191 (K): a new type's period, empty.
      validFrom: null,
      validUntil: null,
    });
  });

  it('a change set back while its save is on its way is saved too', async () => {
    const PUT = `PUT ${BASE}/reservation-types/${T1}`;
    const gates: (() => void)[] = [];
    let version = types[0]!.version;
    const api = typesApi({
      [PUT]: (body) =>
        new Promise((done) =>
          gates.push(() => done(ok({ ...types[0]!, ...(body as object), version: (version += 1) }))),
        ),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: 'Lunch' }));
    fireEvent.click(await screen.findByRole('button', { name: '#5B7290' }));
    await waitFor(() => expect(gates).toHaveLength(1));
    // Back to the stored colour before that save answers: the server must end with it.
    fireEvent.click(screen.getByRole('button', { name: types[0]!.colour }));
    gates.shift()!();
    await waitFor(() => expect(api.count(PUT)).toBe(2));
    gates.shift()!();
    expect(api.calls.filter((c) => c.key === PUT).map((c) => (c.body as { colour: string }).colour)).toEqual([
      '#5B7290',
      types[0]!.colour,
    ]);
  });

  // Codex (autosave): saves are queued by sequence, not by body. A → B → A → B and then A while the last B is on
  // its way: the final A is saved, although an earlier save also carried B.
  it('a change made after repeated reversals is saved while the last queued save is on its way', async () => {
    const PUT = `PUT ${BASE}/reservation-types/${T1}`;
    const A = types[0]!.colour;
    const B = '#5B7290';
    const gates: (() => void)[] = [];
    let version = types[0]!.version;
    const api = typesApi({
      [PUT]: (body) =>
        new Promise((done) =>
          gates.push(() => done(ok({ ...types[0]!, ...(body as object), version: (version += 1) }))),
        ),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: 'Lunch' }));
    fireEvent.click(await screen.findByRole('button', { name: B }));
    await waitFor(() => expect(gates).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: A }));
    fireEvent.click(screen.getByRole('button', { name: B }));
    gates.shift()!();
    await waitFor(() => expect(api.count(PUT)).toBe(2));
    gates.shift()!();
    await waitFor(() => expect(api.count(PUT)).toBe(3));
    // The third save (B) is on its way: A again must still be sent.
    fireEvent.click(screen.getByRole('button', { name: A }));
    gates.shift()!();
    await waitFor(() => expect(api.count(PUT)).toBe(4));
    gates.shift()!();
    expect(api.calls.filter((c) => c.key === PUT).map((c) => (c.body as { colour: string }).colour)).toEqual([
      B,
      A,
      B,
      A,
    ]);
  });

  // Codex (autosave, ZC item 8 point 2): a refused save does not drop the later edits. A → B → C, B is refused as
  // stale, then A while C is on its way: A is saved after C.
  it('a refused save does not throw away a change made while a later save is on its way', async () => {
    const PUT = `PUT ${BASE}/reservation-types/${T1}`;
    const A = types[0]!.colour;
    const B = '#5B7290';
    const C = '#7D7B57';
    const gates: ((refuse?: boolean) => void)[] = [];
    let version = types[0]!.version;
    const api = typesApi({
      [PUT]: (body) =>
        new Promise((done) =>
          gates.push((refuse) =>
            done(
              refuse ? error(409, 'STALE_VERSION') : ok({ ...types[0]!, ...(body as object), version: (version += 1) }),
            ),
          ),
        ),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: 'Lunch' }));
    fireEvent.click(await screen.findByRole('button', { name: B }));
    await waitFor(() => expect(gates).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: C }));
    gates.shift()!(true);
    await waitFor(() => expect(api.count(PUT)).toBe(2));
    // C is on its way: A must still be sent.
    fireEvent.click(screen.getByRole('button', { name: A }));
    gates.shift()!();
    await waitFor(() => expect(api.count(PUT)).toBe(3));
    gates.shift()!();
    expect(api.calls.filter((c) => c.key === PUT).map((c) => (c.body as { colour: string }).colour)).toEqual([B, C, A]);
  });

  // Codex (autosave, ZC item 8 point 3): the create succeeds and the follow-up save is refused. The created type is
  // kept: the next change updates it with its id and version; it is never created a second time.
  it('a refused save after the create keeps the created type and never creates it again', async () => {
    const NEW = '0192f0a0-0000-7000-8000-00000000c023';
    const POST = `POST ${BASE}/reservation-types`;
    const PUT = `PUT ${BASE}/reservation-types/${NEW}`;
    let release: (() => void) | null = null;
    let stored: (typeof types)[number] | null = null;
    let puts = 0;
    const keep = (body: unknown, version: number) =>
      (stored = { ...types[1]!, ...(body as object), id: NEW, usage: 0, version } as (typeof types)[number]);
    const api = typesApi({
      [`GET ${BASE}/reservation-types`]: () => ok({ items: stored ? [...types, stored] : types }),
      [POST]: (body) => new Promise((done) => (release = () => done(ok(keep(body, 1))))),
      [PUT]: (body) => {
        puts += 1;
        // The first follow-up save is refused (e.g. a name in use on the server).
        if (puts === 1) return error(409, 'NAME_TAKEN');
        return ok(keep(body, (stored?.version ?? 1) + 1));
      },
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: /^Type/ }));
    const name = screen.getByLabelText(/^Naam\b(?! ·)/);
    fireEvent.change(name, { target: { value: 'High Wine' } });
    fireEvent.blur(name);
    await waitFor(() => expect(release).not.toBeNull());
    // A change while the create is on its way: its save is refused.
    fireEvent.click(screen.getByRole('button', { name: '#5B7290' }));
    release!();
    await waitFor(() => expect(api.count(PUT)).toBe(1));
    // The next change updates the created type with the version the create returned.
    fireEvent.click(screen.getByRole('button', { name: '#7D7B57' }));
    await waitFor(() => expect(api.count(PUT)).toBe(2));
    await waitFor(() => expect(stored?.version).toBe(2));
    expect(api.count(POST)).toBe(1);
    expect(api.calls.filter((c) => c.key === PUT).at(-1)!.body).toMatchObject({ colour: '#7D7B57', version: 1 });
  });

  // A change made while the refused follow-up save was on its way gets its own save; nothing is created again.
  it('a change made while a refused save after the create is on its way is still saved', async () => {
    const NEW = '0192f0a0-0000-7000-8000-00000000c023';
    const POST = `POST ${BASE}/reservation-types`;
    const PUT = `PUT ${BASE}/reservation-types/${NEW}`;
    const gates: (() => void)[] = [];
    let stored: (typeof types)[number] | null = null;
    let puts = 0;
    const keep = (body: unknown, version: number) =>
      (stored = { ...types[1]!, ...(body as object), id: NEW, usage: 0, version } as (typeof types)[number]);
    const api = typesApi({
      [`GET ${BASE}/reservation-types`]: () => ok({ items: stored ? [...types, stored] : types }),
      [POST]: (body) => new Promise((done) => gates.push(() => done(ok(keep(body, 1))))),
      [PUT]: (body) => {
        puts += 1;
        // The first follow-up save is refused once it answers.
        if (puts === 1) return new Promise((done) => gates.push(() => done(error(409, 'NAME_TAKEN'))));
        return ok(keep(body, (stored?.version ?? 1) + 1));
      },
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: /^Type/ }));
    const name = screen.getByLabelText(/^Naam\b(?! ·)/);
    fireEvent.change(name, { target: { value: 'High Wine' } });
    fireEvent.blur(name);
    await waitFor(() => expect(gates).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '#5B7290' }));
    gates.shift()!();
    await waitFor(() => expect(gates).toHaveLength(1));
    // Another change while the follow-up save is on its way; then that save is refused.
    fireEvent.click(screen.getByRole('button', { name: '#7D7B57' }));
    gates.shift()!();
    await waitFor(() => expect(api.count(PUT)).toBe(2));
    await waitFor(() => expect(stored?.version).toBe(2));
    expect(api.count(POST)).toBe(1);
    expect(api.calls.filter((c) => c.key === PUT).at(-1)!.body).toMatchObject({ colour: '#7D7B57', version: 1 });
  });

  // Codex (autosave, last round): someone else changed the new type meanwhile. The stale save is refused, the
  // editor reads the type again and replaces the whole draft with the server copy, so nothing old is left to send.
  const staleAfterCreate = (refuseNext: boolean) => {
    const NEW = '0192f0a0-0000-7000-8000-00000000c023';
    const paths = {
      POST: `POST ${BASE}/reservation-types`,
      PUT: `PUT ${BASE}/reservation-types/${NEW}`,
      LIST: `GET ${BASE}/reservation-types`,
    };
    const state: { release: (() => void) | null; stored: (typeof types)[number] | null } = {
      release: null,
      stored: null,
    };
    const api = typesApi({
      [paths.LIST]: () => ok({ items: state.stored ? [...types, state.stored] : types }),
      [paths.POST]: (body) =>
        new Promise((done) => {
          state.release = () => {
            const created = { ...types[1]!, ...(body as object), id: NEW, usage: 0, version: 1 };
            // Someone else saves the new type before our follow-up save arrives.
            state.stored = { ...created, name: 'Afternoon Tea', colour: '#4D8A8C', version: 2 };
            done(ok(created));
          };
        }),
      // The server checks the version.
      [paths.PUT]: (body) => {
        const { version, ...rest } = body as { version: number };
        if (version !== state.stored!.version) return error(409, 'STALE_VERSION');
        if (refuseNext) return error(422, 'VALIDATION_FAILED', [{ field: 'name', code: 'too_long' }]);
        state.stored = { ...state.stored!, ...rest, version: version + 1 } as (typeof types)[number];
        return ok(state.stored);
      },
    });
    return { api, paths, state };
  };
  const STALE_TEXT =
    'Dit type is intussen door iemand anders gewijzigd. Jouw laatste wijziging is niet opgeslagen; voer hem opnieuw in.';
  const reachStale = async (state: { release: (() => void) | null }) => {
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: /^Type/ }));
    const name = screen.getByLabelText(/^Naam\b(?! ·)/);
    fireEvent.change(name, { target: { value: 'High Wine' } });
    fireEvent.blur(name);
    await waitFor(() => expect(state.release).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '#5B7290' }));
    state.release!();
    expect(await screen.findByText(STALE_TEXT)).toBeVisible();
    return name;
  };

  it('a stale save after the create replaces the draft with the server copy; leaving the name sends nothing', async () => {
    const { api, paths, state } = staleAfterCreate(false);
    const name = await reachStale(state);
    expect(api.count(paths.PUT)).toBe(1);
    expect(api.count(paths.LIST)).toBeGreaterThan(0);
    // The draft is the server copy.
    expect(name).toHaveValue('Afternoon Tea');
    expect(screen.getByRole('button', { name: '#4D8A8C' })).toHaveAttribute('aria-pressed', 'true');
    // Leaving the name sends nothing: nothing old is left to overwrite the other change.
    fireEvent.blur(name);
    await new Promise((done) => setTimeout(done, 50));
    expect(api.count(paths.PUT)).toBe(1);
    expect(screen.getByText(STALE_TEXT)).toBeVisible();
    // The next edit clears the message and saves with the server's version.
    fireEvent.click(screen.getByRole('button', { name: '#7D7B57' }));
    expect(screen.queryByText(STALE_TEXT)).toBeNull();
    await waitFor(() => expect(state.stored?.version).toBe(3));
    expect(api.count(paths.POST)).toBe(1);
    expect(api.calls.filter((c) => c.key === paths.PUT).map((c) => (c.body as { version: number }).version)).toEqual([
      1, 2,
    ]);
    expect(state.stored).toMatchObject({ name: 'Afternoon Tea', colour: '#7D7B57', version: 3 });
  });

  it('an error after the stale save is shown, not hidden by the stale message', async () => {
    const { api, paths, state } = staleAfterCreate(true);
    await reachStale(state);
    fireEvent.click(screen.getByRole('button', { name: '#7D7B57' }));
    await waitFor(() => expect(api.count(paths.PUT)).toBe(2));
    await waitFor(() => expect(screen.getByRole('alert')).not.toHaveTextContent(STALE_TEXT));
    expect(screen.getByRole('alert').textContent).not.toBe('');
  });

  it('FEAT-020: zones, days and arrival times with quick picks, copies and a summary', async () => {
    const api = typesApi({
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`PUT ${BASE}/reservation-types/${T1}`]: () => ok({ ...types[0], version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: 'Lunch' }));
    const zones = await screen.findByRole('group', { name: 'Zones voor dit type' });
    fireEvent.click(await within(zones).findByRole('button', { name: /^Serre/ }));
    expect(screen.getByText('Alleen te reserveren in Serre.')).toBeInTheDocument();

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Snelkeuze dagen' })).getByRole('button', { name: 'Doordeweeks' }),
    );
    expect(screen.getByRole('switch', { name: 'zaterdag te reserveren' })).toHaveAttribute('aria-checked', 'false');
    fireEvent.change(screen.getByRole('combobox', { name: 'maandag: laatste aankomst' }), {
      target: { value: '19:30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tijden van maandag voor di t/m vr' }));
    expect(screen.getByRole('combobox', { name: 'vrijdag: laatste aankomst' })).toHaveValue('19:30');
    fireEvent.click(screen.getByRole('switch', { name: 'zaterdag te reserveren' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'zaterdag: laatste aankomst' }), {
      target: { value: '20:00' },
    });
    fireEvent.click(screen.getByRole('switch', { name: 'zondag te reserveren' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tijden van zaterdag ook op zondag' }));
    expect(screen.getByText(/Te reserveren: ma t\/m vr tot 19:30 · za en zo tot 20:00\./)).toBeInTheDocument();
    expect(screen.getByText(/Bestaande reserveringen blijven staan\./)).toBeInTheDocument();

    // A window that ends before it starts cannot be saved.
    fireEvent.change(screen.getByRole('combobox', { name: 'maandag: eerste aankomst' }), {
      target: { value: '20:00' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('De eerste aankomst moet vóór de laatste liggen.');
    // FEAT-024 P9: each valid change saved on its own; the invalid one is not sent.
    await waitFor(() => expect(api.count(`PUT ${BASE}/reservation-types/${T1}`)).toBeGreaterThan(0));
    const sent = api.count(`PUT ${BASE}/reservation-types/${T1}`);
    expect(
      api.calls
        .filter((c) => c.key === `PUT ${BASE}/reservation-types/${T1}`)
        .some((c) => JSON.stringify(c.body).includes('"from":"20:00"')),
    ).toBe(false);
    fireEvent.change(screen.getByRole('combobox', { name: 'maandag: eerste aankomst' }), { target: { value: '' } });
    await waitFor(() => expect(api.count(`PUT ${BASE}/reservation-types/${T1}`)).toBeGreaterThan(sent));
    const body = api.calls.filter((c) => c.key === `PUT ${BASE}/reservation-types/${T1}`).at(-1)!.body as {
      availability: unknown;
    };
    expect(body.availability).toEqual({
      zoneIds: [ZONE_SERRE],
      days: [
        ...[1, 2, 3, 4, 5].map((weekday) => ({ weekday, from: null, until: '19:30' })),
        ...[6, 7].map((weekday) => ({ weekday, from: null, until: '20:00' })),
      ],
      validFrom: null,
      validUntil: null,
    });
  });

  it('DR-191 (K): a period and who may choose the type are saved; an end before the start is not', async () => {
    const api = typesApi({
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`PUT ${BASE}/reservation-types/${T1}`]: () => ok({ ...types[0], version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    fireEvent.click(await screen.findByRole('button', { name: 'Lunch' }));
    const period = await screen.findByRole('group', { name: 'Periode' });
    const puts = () => api.calls.filter((c) => c.key === `PUT ${BASE}/reservation-types/${T1}`);
    fireEvent.change(within(period).getByLabelText('Geldig vanaf'), { target: { value: '2026-12-25' } });
    fireEvent.change(within(period).getByLabelText('Geldig tot en met'), { target: { value: '2026-12-26' } });
    await waitFor(() =>
      expect((puts().at(-1)!.body as { availability: object }).availability).toMatchObject({
        validFrom: '2026-12-25',
        validUntil: '2026-12-26',
      }),
    );
    fireEvent.change(screen.getByLabelText('Wie kan dit type kiezen'), { target: { value: 'staff' } });
    await waitFor(() => expect(puts().at(-1)!.body).toMatchObject({ visibility: 'staff' }));

    const sent = puts().length;
    fireEvent.change(within(period).getByLabelText('Geldig vanaf'), { target: { value: '2026-12-27' } });
    expect(within(period).getByRole('alert')).toHaveTextContent('De einddatum ligt voor de begindatum.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(puts().length).toBe(sent);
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
        translations: {},
        availability: NONE,
        version: 1,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Borrel omhoog' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.key === `PUT ${BASE}/reservation-types/order`)!.body).toEqual({ ids: [T2, T1] }),
    );
  });

  it('FEAT-024 P9: today’s count and list per type; the last type off tells that the question goes away', async () => {
    const lunch = reservation(1, { reservationTypeId: T1, time: '12:30', partySize: 4 });
    const gone = reservation(2, { reservationTypeId: T1, bookingStatus: 'cancelled' });
    const one = [
      { ...types[0]!, active: true },
      { ...types[1]!, active: false },
    ];
    typesApi({
      [`GET ${BASE}/reservation-types`]: () => ok({ items: one }),
      [`GET ${BASE}/reservations`]: () => ok({ items: [lunch, gone] }),
      [`GET ${BASE}/settings`]: () => ok(settings({ widgetAskReservationType: true })),
      [`PUT ${BASE}/reservation-types/${T1}`]: () => ok({ ...one[0], active: false, version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    const row = (await screen.findByRole('button', { name: 'Lunch' })).closest('tr')!;
    // The cancelled reservation does not count.
    await waitFor(() => expect(within(row).getAllByRole('cell')[2]).toHaveTextContent('1'));
    fireEvent.click(screen.getByRole('button', { name: 'Lunch' }));
    expect(await screen.findByText('1 reservering op vandaag')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `${lunch.guest!.name} openen` })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Reserveringstype Lunch actief' }));
    expect(await screen.findByText('Geen type staat meer aan; de widget stelt de vraag niet meer.')).toBeVisible();
  });

  it('a shift lead sees the list read only', async () => {
    typesApi({}, SHIFT_LEAD);
    renderApp(`/l/${LOC_A}/settings/rtypes`);
    await screen.findByRole('heading', { level: 1, name: 'Reserveringstypes' });
    expect(screen.queryByRole('button', { name: /^Type/ })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Reserveringstype Lunch actief' })).toBeDisabled();
  });

  it('the widget question shows the server’s refusal when no type is active', async () => {
    setup({
      [`PUT ${BASE}/settings`]: () =>
        error(422, 'VALIDATION_FAILED', [{ field: 'widgetAskReservationType', code: 'reservation_type_needed' }]),
      [`GET ${BASE}/widget-design`]: () => {
        const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'serif', corners: 12 });
        return ok({
          draft: design,
          published: design,
          everPublished: false,
          changed: false,
          version: 0,
          draftSavedAt: null,
          publishedAt: null,
          publishedBy: null,
        });
      },
    });
    // FEAT-024 P9: the visual editor is its own entry (`wed`); its Questions tab stays.
    renderApp(`/l/${LOC_A}/settings/wed`);
    // FEAT-021: the questions moved to their own tab of the widget editor.
    // FEAT-024 (DR-161 ao): they sit under "More settings" in the Layout tab.
    fireEvent.click(await screen.findByRole('button', { name: 'Meer instellingen' }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Vraag naar het reserveringstype' }));
    fireEvent.click(screen.getByRole('button', { name: /Opslaan/ }));
    expect(await screen.findByText('Zet eerst minstens één reserveringstype aan.')).toBeVisible();
  });
});

describe('setup steps (FEAT-024 P10; register DR-161 ad)', () => {
  const steps = (done: string[], marked: Record<string, string> = {}) => ({
    items: ['zones', 'hours', 'widget', 'emails', 'users'].map((key) => ({
      key,
      done: done.includes(key),
      manual: key === 'widget' || key === 'emails',
      doneAt: marked[key] ?? null,
    })),
    done: done.length,
    total: 5,
  });

  it('shows the next step as the hero, the others in order, progress and a badge on Settings', async () => {
    setup({ [`GET ${BASE}/setup-steps`]: () => ok(steps(['zones', 'hours'])) });
    renderApp(`/l/${LOC_A}/settings/setup`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Reserveringen' })).toBeInTheDocument();
    expect(screen.getByText('Volgende stap')).toBeInTheDocument();
    expect(document.querySelector('.hmhero')).toHaveTextContent('Boekingswidget koppelen');
    const rows = [...document.querySelectorAll('.hmstep')].map((row) => row.querySelector('b')!.textContent);
    expect(rows).toEqual([
      'Tafels & zones instellen',
      'Boekbaarheid instellen',
      'Bevestigings- en herinneringsmails',
      'Medewerkers toegang geven',
    ]);
    expect(screen.getByText('2 van 5 stappen afgerond')).toBeInTheDocument();
    expect(screen.getByText('40% afgerond')).toBeInTheDocument();
    // The open steps as a badge in the settings menu.
    expect(screen.getAllByLabelText('3 instapstappen open').length).toBeGreaterThan(0);
    // Staff is read from the data: no hand mark.
    const staffRow = screen.getByText('Medewerkers toegang geven').closest('.hmstep')!;
    expect(within(staffRow as HTMLElement).getByText('Nog niet gedaan')).toBeInTheDocument();
  });

  it('marks the e-mail step on the server and says how many steps are left', async () => {
    const api = setup({
      [`GET ${BASE}/setup-steps`]: () => ok(steps(['zones', 'hours'])),
      [`POST ${BASE}/setup-steps/emails/done`]: () =>
        ok(steps(['zones', 'hours', 'emails'], { emails: '2026-09-22T10:00:00.000Z' })),
    });
    renderApp(`/l/${LOC_A}/settings/setup`);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Bevestigings- en herinneringsmails: markeer als klaar' }),
    );
    expect(await screen.findByText('Opgeslagen. Nog 2 stappen te gaan.')).toBeVisible();
    expect(
      api.calls.find((c) => c.key === `POST ${BASE}/setup-steps/emails/done`)!.headers['Idempotency-Key'],
    ).toBeTruthy();
    const row = screen.getByText('Bevestigings- en herinneringsmails').closest('.hmstep') as HTMLElement;
    expect(within(row).getByText('Klaar')).toBeInTheDocument();
  });
});

describe('Booking Experiences (block B32; EXP-001; FEAT-007 S5, P15, P16, P18)', () => {
  const X1 = '0192f0a0-0000-7000-8000-00000000e001';
  const X2 = '0192f0a0-0000-7000-8000-00000000e002';
  const experience = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    name: 'Vroege vogels',
    internalDescription: null,
    guestTitle: 'Kom iets eerder',
    guestText: 'Kies {alternative} in plaats van {chosen} en krijg {reward}.',
    mode: 'manual',
    weekdays: [5, 6],
    validFrom: null,
    validUntil: null,
    windowStart: '17:00',
    windowEnd: '18:00',
    excludedDates: [],
    serviceName: null,
    minParty: 1,
    maxParty: 8,
    fixedTimes: ['17:30'],
    shiftEarlier: [],
    shiftLater: [],
    dailyCap: 10,
    totalCap: null,
    durationMinutes: null,
    minLeadMinutes: 60,
    rewardKind: 'welcome_drink',
    rewardLabel: 'een gratis welkomstdrankje',
    rewardBasis: 'per_person',
    rewardQuantity: 1,
    rewardUnitCost: '2.50',
    guestConditions: null,
    translations: {},
    status: 'active',
    usage: { today: 3, total: 12, ever: 12 },
    smart: { available: true, limitation: null },
    version: 2,
    createdAt: '2026-09-01T10:00:00.000Z',
    updatedAt: '2026-09-01T10:00:00.000Z',
    ...overrides,
  });
  const list = (items: unknown[], enabled = true) => ok({ enabled, today: DATE, items });
  const bxApi = (extra: Record<string, Handler> = {}, permissions?: string[]) =>
    setup(
      {
        [`GET ${BASE}/booking-experiences`]: () =>
          list([
            experience(X1),
            experience(X2, { name: 'Late tafel', status: 'paused', usage: { today: 0, total: 0, ever: 0 } }),
          ]),
        [`GET ${BASE}/services`]: () => ok({ items: [] }),
        ...extra,
      },
      { permissions },
    );

  it('lists the experiences with today’s use against the cap and the master switch', async () => {
    bxApi();
    renderApp(`/l/${LOC_A}/settings/bx`);
    expect(await screen.findByRole('heading', { name: 'Booking Experiences', level: 1 })).toBeVisible();
    // FEAT-024 P9: as in v48 the master switch sits in the header ("In de widget").
    expect(screen.getByRole('switch', { name: 'Booking Experiences in de widget aan' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const row = screen.getByRole('button', { name: /Vroege vogels/ }).closest('tr')!;
    expect(row.textContent).toContain('3 / 10');
    expect(within(row).getByText('vr za · 17:00–18:00')).toBeVisible();
    expect(within(row).getByRole('switch', { name: 'Experience Vroege vogels actief' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('the master switch saves the location settings with the version read', async () => {
    const api = bxApi({
      [`PUT ${BASE}/settings`]: () => ok(settings({ widgetBookingExperiences: false, version: 4 })),
    });
    renderApp(`/l/${LOC_A}/settings/bx`);
    fireEvent.click(await screen.findByRole('switch', { name: 'Booking Experiences in de widget aan' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/settings`)!.body).toMatchObject({
      widgetBookingExperiences: false,
      version: 3,
    });
  });

  it('a new experience is created paused from the editor and the server’s refusal marks the field', async () => {
    const api = bxApi({
      [`POST ${BASE}/booking-experiences`]: () =>
        error(422, 'VALIDATION_FAILED', [{ field: 'fixedTimes.0', code: 'invalid' }]),
    });
    renderApp(`/l/${LOC_A}/settings/bx`);
    fireEvent.click(await screen.findByRole('button', { name: /^Experience/ }));
    expect(screen.getByText('Een nieuwe experience start gepauzeerd.')).toBeVisible();
    expect(screen.getByText('Kies minstens één tijd of verschuiving om te kunnen publiceren.')).toBeVisible();
    fireEvent.change(screen.getByLabelText(/^Naam/), { target: { value: 'Vroeg op vrijdag' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Vaste tijden' })).getByRole('button', { name: '17:30' }));
    // FEAT-024 P9: no Save button; it is created when a field is left, and a refusal is shown in the editor.
    expect(screen.queryByRole('button', { name: 'Opslaan' })).not.toBeInTheDocument();
    fireEvent.blur(screen.getByLabelText(/^Naam/));
    await waitFor(() => expect(api.count(`POST ${BASE}/booking-experiences`)).toBe(1));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    const body = api.calls.find((c) => c.key === `POST ${BASE}/booking-experiences`)!.body as Record<string, unknown>;
    expect(body).toMatchObject({ name: 'Vroeg op vrijdag', fixedTimes: ['17:30'], dailyCap: 10, mode: 'manual' });
    expect(body).not.toHaveProperty('status');
    expect(body).not.toHaveProperty('version');
  });

  it('a used experience is paused, never deleted; an unused one can be deleted', async () => {
    const api = bxApi({
      [`POST ${BASE}/booking-experiences/${X1}/pause`]: () => ok(experience(X1, { status: 'paused', version: 3 })),
      [`DELETE ${BASE}/booking-experiences/${X2}`]: () => ok(),
    });
    renderApp(`/l/${LOC_A}/settings/bx`);
    fireEvent.click(await screen.findByRole('button', { name: /Vroege vogels/ }));
    expect(screen.queryByRole('button', { name: /Verwijderen/ })).toBeNull();
    expect(screen.getByText(/Pauzeer haar in plaats van te verwijderen/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Pauzeren' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/booking-experiences/${X1}/pause`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/booking-experiences/${X1}/pause`)!.body).toEqual({
      version: 2,
    });

    fireEvent.click(screen.getByRole('button', { name: /Late tafel/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Verwijderen/ }));
    await waitFor(() => expect(api.count(`DELETE ${BASE}/booking-experiences/${X2}`)).toBe(1));
  });

  it('the preview fills the placeholders as the guest will read them', async () => {
    bxApi();
    renderApp(`/l/${LOC_A}/settings/bx`);
    fireEvent.click(await screen.findByRole('button', { name: /Vroege vogels/ }));
    expect(
      await screen.findByText('Kies 17:30 in plaats van 19:00 en krijg een gratis welkomstdrankje per persoon.'),
    ).toBeVisible();
  });

  it('is not in the menu without settings.modify', async () => {
    setup({}, { permissions: FLOOR_STAFF });
    renderApp(`/l/${LOC_A}/settings/bx`);
    expect(await screen.findByRole('heading', { level: 1 })).not.toHaveTextContent('Booking Experiences');
  });
});

describe('restaurant details linked to the restaurant system (block B34; DR-98 b)', () => {
  const linked = {
    ...location(LOC_A, 'Brasserie De Zon'),
    phone: '030 111 2233',
    vatNumber: 'NL001234567B01',
    cocNumber: '30123456',
    externallyOwned: true,
  };

  it('name, address and phone are read-only with a note; VAT and KvK are shown; email still saves', async () => {
    const api = setup({
      [`GET ${BASE}`]: () => ok(linked),
      [`PUT ${BASE}`]: (body) => ok({ ...linked, ...(body as object), version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/general`);
    expect(await screen.findByTestId('externally-owned')).toHaveTextContent('komen uit het restaurantsysteem');
    for (const label of [/^Naam/, /^Telefoon/, /^Adres/, /^Postcode/, /^Plaats/]) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    expect(screen.getByText('NL001234567B01')).toBeInTheDocument();
    expect(screen.getByText('30123456')).toBeInTheDocument();
    const email = screen.getByLabelText(/^E-mail/);
    expect(email).toBeEnabled();
    fireEvent.change(email, { target: { value: 'zon@test.invalid' } });
    // FEAT-024 P8 (DR-161 b): saved when the field is left.
    fireEvent.blur(email);
    await waitFor(() => expect(api.count(`PUT ${BASE}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}`)!.body).toMatchObject({
      name: 'Brasserie De Zon',
      phone: '030 111 2233',
      email: 'zon@test.invalid',
    });
  });

  it('a location that is not linked keeps every field editable and shows no VAT or KvK', async () => {
    setup({ [`GET ${BASE}`]: () => ok(location(LOC_A, 'Noord Utrecht')) });
    renderApp(`/l/${LOC_A}/settings/general`);
    expect(await screen.findByLabelText(/^Naam/)).toBeEnabled();
    expect(screen.queryByTestId('externally-owned')).not.toBeInTheDocument();
    expect(screen.queryByText('Btw-nummer')).not.toBeInTheDocument();
  });
});

describe('restaurant details: what guests see (DR-191)', () => {
  it('hiding the phone from guests saves the switch with the rest of the details; the number stays for staff', async () => {
    const shown = { ...location(LOC_A, 'Noord Utrecht'), phone: '030 111 2233' };
    const api = setup({
      [`GET ${BASE}`]: () => ok(shown),
      [`PUT ${BASE}`]: (body) => ok({ ...shown, ...(body as object), version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/general`);
    const hide = await screen.findByRole('switch', { name: 'Verberg het telefoonnummer voor gasten' });
    expect(hide).not.toBeChecked();
    fireEvent.click(hide);
    await waitFor(() => expect(api.count(`PUT ${BASE}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}`)!.body).toMatchObject({
      phone: '030 111 2233',
      hidePhoneInGuestMessages: true,
      version: 1,
    });
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Verberg het telefoonnummer voor gasten' })).toBeChecked(),
    );
  });

  it('a linked location may still hide its phone: the switch is Guestit’s own', async () => {
    const linked = { ...location(LOC_A, 'Brasserie De Zon'), phone: '030 111 2233', externallyOwned: true };
    setup({ [`GET ${BASE}`]: () => ok(linked) });
    renderApp(`/l/${LOC_A}/settings/general`);
    expect(await screen.findByLabelText(/^Telefoon/)).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Verberg het telefoonnummer voor gasten' })).toBeEnabled();
  });

  it('opening hours for guests: blocks per day, past midnight allowed, an overlap blocks saving (DR-191 (2))', async () => {
    const plain = location(LOC_A, 'Noord Utrecht');
    const api = setup({
      [`GET ${BASE}`]: () => ok(plain),
      [`PUT ${BASE}`]: (body) => ok({ ...plain, ...(body as object), version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/general?part=guestHours`);
    await screen.findByTestId('opening-hours-editor');
    expect(screen.getAllByText('Gesloten')).toHaveLength(7);
    const day = 'vrijdag';
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Blok toevoegen op ${day}$`, 'i') }));
    fireEvent.change(screen.getByRole('combobox', { name: new RegExp(`${day}: open vanaf`, 'i') }), {
      target: { value: '18:00' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: new RegExp(`${day}: sluit om`, 'i') }), {
      target: { value: '23:00' },
    });
    // A second block, from 22:00 past midnight: it overlaps the first, so saving waits.
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Blok toevoegen op ${day}$`, 'i') }));
    const opens = screen.getAllByRole('combobox', { name: new RegExp(`${day}: open vanaf`, 'i') });
    const closes = screen.getAllByRole('combobox', { name: new RegExp(`${day}: sluit om`, 'i') });
    fireEvent.change(opens[1]!, { target: { value: '22:00' } });
    fireEvent.change(closes[1]!, { target: { value: '03:00' } });
    expect(screen.getByText('Overlapt een ander blok')).toBeInTheDocument();
    expect(screen.getByText('volgende dag')).toBeInTheDocument();
    const saveButton = screen.getByRole('button', { name: 'Openingstijden opslaan' });
    expect(saveButton).toBeDisabled();
    fireEvent.change(screen.getAllByRole('combobox', { name: new RegExp(`${day}: open vanaf`, 'i') })[1]!, {
      target: { value: '23:00' },
    });
    expect(screen.queryByText('Overlapt een ander blok')).not.toBeInTheDocument();
    fireEvent.click(saveButton);
    await waitFor(() => expect(api.count(`PUT ${BASE}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}`)!.body).toMatchObject({
      openingHours: [
        { weekday: 5, opens: '18:00', closes: '23:00', closesNextDay: false },
        { weekday: 5, opens: '23:00', closes: '03:00', closesNextDay: true },
      ],
      version: 1,
    });
  });
});

describe('Settings → Staff (FEAT-015; register DR-133, DR-152)', () => {
  const HOST_ROLE = [
    'reservation.read',
    'reservation.create',
    'reservation.modify',
    'reservation.cancel',
    'reservation.service',
    'table.assign',
    'table.lock',
    'guest.read',
    'guest.modify',
    'prediction.read',
    'report.read',
  ];
  const FLOOR_ROLE = ['reservation.read', 'reservation.service', 'guest.read'];
  const id = (n: number) => `0192f0a0-0000-7000-8000-0000000015${String(n).padStart(2, '0')}`;
  const member = (
    n: number,
    name: string,
    role: { key: string; name: string },
    defaults: string[],
    extra: object = {},
  ) => ({
    membershipId: id(n),
    userId: id(n + 50),
    name,
    email: `${name.split(' ')[0]!.toLowerCase()}@example.nl`,
    status: 'active',
    scope: 'location',
    role,
    roleDefaults: defaults,
    permissions: defaults,
    overrides: [],
    different: 0,
    editable: true,
    hasPin: true,
    version: 1,
    ...extra,
  });
  const host = member(1, 'Hanna Host', { key: 'host', name: 'Host' }, HOST_ROLE);
  const floorStaff = member(2, 'Femke Floor', { key: 'floor_staff', name: 'Floor staff' }, FLOOR_ROLE, {
    overrides: [{ permission: 'report.read', granted: true, redundant: false }],
    permissions: [...FLOOR_ROLE, 'report.read'],
    different: 1,
  });
  const owner = member(3, 'Olaf Owner', { key: 'organisation_admin', name: 'Organisation admin' }, HOST_ROLE, {
    scope: 'organisation',
    editable: false,
  });
  const list = {
    items: [owner, host, floorStaff],
    roles: [
      { key: 'floor_staff', name: 'Floor staff', permissions: FLOOR_ROLE },
      { key: 'host', name: 'Host', permissions: HOST_ROLE },
    ],
    grantable: [...HOST_ROLE, 'guest.export', 'settings.modify'],
  };
  const staffApi = (extra: Record<string, Handler> = {}, permissions = [...MANAGER, 'user.manage']) =>
    setup({ [`GET ${BASE}/staff`]: () => ok(list), ...extra }, { permissions });

  it('lists the staff with role and permissions; only with user.manage', async () => {
    staffApi();
    renderApp(`/l/${LOC_A}/settings/staff`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Medewerkers' })).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Olaf Owner');
    expect(rows[1]).toHaveTextContent('Hoofdkantoor');
    expect(rows[2]).toHaveTextContent('Gastvrouw/-heer');
    expect(rows[3]).toHaveTextContent('Bediening');
    // FEAT-024 P11: the prototype's "n/20" count with an "afwijkend" pill, and the active count in the subtitle.
    expect(rows[3]).toHaveTextContent('afwijkend');
    expect(screen.getByText('3 actief · 3 in totaal')).toBeInTheDocument();
  });

  it('without user.manage there is no staff screen', async () => {
    staffApi({}, MANAGER);
    renderApp(`/l/${LOC_A}/settings/staff`);
    expect((await screen.findAllByText(/niet gevonden|bestaat niet/i)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { level: 1, name: 'Medewerkers' })).toBeNull();
  });

  // FEAT-024 P11 (DR-161 b): autosave — each switch is its own request (was: switches, then Save).
  it('a permission switch is saved at once, after the step-up', async () => {
    let calls = 0;
    const api = staffApi({
      [`PUT ${BASE}/staff/${host.membershipId}/permissions`]: () => {
        calls += 1;
        return calls === 1 ? error(403, 'STEP_UP_REQUIRED') : ok({ ...host, version: 2 });
      },
    });
    renderApp(`/l/${LOC_A}/settings/staff`);
    fireEvent.click(await screen.findByRole('button', { name: 'Hanna Host' }));
    expect(await screen.findByText('volgt de functie')).toBeInTheDocument();
    // A permission the manager does not hold cannot be switched.
    expect(screen.getByRole('switch', { name: 'Medewerkers beheren' })).toBeDisabled();
    const exportSwitch = screen.getByRole('switch', { name: 'Gastgegevens exporteren' });
    expect(exportSwitch).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(exportSwitch);
    // The step-up panel asks for fresh proof before the change goes through.
    expect(await screen.findByRole('region', { name: /bevestig/i })).toBeInTheDocument();
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/staff/${host.membershipId}/permissions`)!.body).toEqual({
      version: 1,
      overrides: [{ permission: 'guest.export', granted: true }],
    });
    expect(screen.queryByRole('button', { name: 'Opslaan' })).toBeNull();
  });

  it('back to the default of the role sends no overrides', async () => {
    const api = staffApi({
      [`PUT ${BASE}/staff/${floorStaff.membershipId}/permissions`]: () =>
        ok({ ...floorStaff, overrides: [], permissions: FLOOR_ROLE, different: 0, version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/staff`);
    fireEvent.click(await screen.findByRole('button', { name: 'Femke Floor' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Terug naar de standaard van Bediening' }));
    expect(await screen.findByText('volgt de functie')).toBeInTheDocument();
    expect(api.calls.find((c) => c.key.endsWith('/permissions'))!.body).toEqual({ version: 1, overrides: [] });
  });

  it('floor staff never get change or cancel; head office is read only', async () => {
    staffApi();
    renderApp(`/l/${LOC_A}/settings/staff`);
    fireEvent.click(await screen.findByRole('button', { name: 'Femke Floor' }));
    const change = await screen.findByRole('switch', { name: 'Boekingen wijzigen' });
    expect(change).toBeDisabled();
    expect(screen.getAllByText(/Nooit voor bediening/).length).toBe(2);
    expect(screen.getByRole('switch', { name: 'Rapportage' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Olaf Owner' }));
    expect(await screen.findByText(/Het hoofdkantoor beheert de eigenaar/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Functie' })).toBeDisabled();
    // Read only: no PIN, no delete.
    expect(screen.queryByRole('button', { name: 'Verwijderen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Nieuwe pincode' })).toBeNull();
  });

  it('a role change is saved at once, keeps the overrides and names the ones that now equal the role', async () => {
    const api = staffApi({
      [`PUT ${BASE}/staff/${floorStaff.membershipId}/role`]: () =>
        ok({
          ...floorStaff,
          role: { key: 'host', name: 'Host' },
          roleDefaults: HOST_ROLE,
          permissions: HOST_ROLE,
          overrides: [{ permission: 'report.read', granted: true, redundant: true }],
          different: 0,
          version: 2,
        }),
    });
    renderApp(`/l/${LOC_A}/settings/staff`);
    fireEvent.click(await screen.findByRole('button', { name: 'Femke Floor' }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Functie' }), { target: { value: 'host' } });
    expect(await screen.findByText(/Nu gelijk aan de functie: Rapportage\./)).toBeInTheDocument();
    expect(screen.getByText('Femke Floor volgt nu de rechten van Gastvrouw/-heer.')).toBeInTheDocument();
    expect(api.calls.find((c) => c.key.endsWith('/role'))!.body).toEqual({ version: 1, roleKey: 'host' });
    expect(api.count(`PUT ${BASE}/staff/${floorStaff.membershipId}/permissions`)).toBe(0);
  });

  it('the Active switch in the list turns access off (FEAT-024 P11)', async () => {
    const api = staffApi({
      [`PUT ${BASE}/staff/${host.membershipId}/active`]: () => ok({ ...host, status: 'suspended', version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/staff`);
    const access = await screen.findByRole('switch', { name: 'Toegang Hanna Host actief' });
    expect(access).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(access);
    expect(await screen.findByText('Hanna Host kan niet meer inloggen.')).toBeInTheDocument();
    expect(api.calls.find((c) => c.key.endsWith('/active'))!.body).toEqual({ active: false, version: 1 });
    expect(screen.getByRole('switch', { name: 'Toegang Hanna Host actief' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('2 actief · 3 in totaal')).toBeInTheDocument();
    // Head office has no switch here.
    expect(screen.queryByRole('switch', { name: 'Toegang Olaf Owner actief' })).toBeNull();
  });

  it('a new PIN is shown once; "no PIN" shows in the list (FEAT-024 P11)', async () => {
    const noPin = { ...host, hasPin: false };
    staffApi({
      [`GET ${BASE}/staff`]: () => ok({ ...list, items: [owner, noPin, floorStaff] }),
      [`POST ${BASE}/staff/${host.membershipId}/pin`]: () =>
        ok({ pin: '482913', member: { ...noPin, hasPin: true, version: 2 } }),
    });
    renderApp(`/l/${LOC_A}/settings/staff`);
    expect(await screen.findByText('geen pincode')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hanna Host' }));
    expect(await screen.findByText('Pincode ontbreekt')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Nieuwe pincode' })[0]!);
    expect(await screen.findByText('482913')).toBeInTheDocument();
    expect(screen.getByText(/maar één keer getoond/)).toBeInTheDocument();
    expect(screen.getByText('Pincode ingesteld')).toBeInTheDocument();
    expect(screen.queryByText('geen pincode')).toBeNull();
  });

  it('Delete asks first, then revokes the access (FEAT-024 P11)', async () => {
    const api = staffApi({ [`DELETE /memberships/${host.membershipId}`]: () => ok() });
    renderApp(`/l/${LOC_A}/settings/staff`);
    fireEvent.click(await screen.findByRole('button', { name: 'Hanna Host' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Verwijderen' }));
    expect(api.count(`DELETE /memberships/${host.membershipId}`)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Ja, verwijderen' }));
    expect(await screen.findByText('Hanna Host verwijderd.')).toBeInTheDocument();
    expect(api.count(`DELETE /memberships/${host.membershipId}`)).toBe(1);
  });

  it('"Staff member +" invites by e-mail with the role (FEAT-024 P11)', async () => {
    const api = staffApi({
      [`POST /orgs/${ORG}/users/invite`]: (body) =>
        ok({
          id: id(9),
          userId: id(59),
          organisationId: ORG,
          locationId: LOC_A,
          role: { key: (body as { roleKey: string }).roleKey, name: 'Floor staff' },
          status: 'invited',
          invitedAt: '2026-12-09T10:00:00.000Z',
          acceptedAt: null,
        }),
    });
    renderApp(`/l/${LOC_A}/settings/staff`);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Medewerker' }))[0]!);
    expect(await screen.findByText('Vul voor- en achternaam in')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Uitnodiging versturen' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Voornaam/), { target: { value: 'Ivo' } });
    fireEvent.change(screen.getByLabelText(/Achternaam/), { target: { value: 'Invite' } });
    fireEvent.change(screen.getByLabelText(/E-mailadres/), { target: { value: 'ivo@example.nl' } });
    fireEvent.click(send);
    expect(await screen.findByText('Uitnodiging verstuurd naar ivo@example.nl.')).toBeInTheDocument();
    expect(api.calls.find((c) => c.key.endsWith('/users/invite'))!.body).toMatchObject({
      email: 'ivo@example.nl',
      name: 'Ivo Invite',
      roleKey: 'floor_staff',
      locationId: LOC_A,
    });
  });
});
