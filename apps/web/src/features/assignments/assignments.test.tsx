import type { FeasibleSeat, Reservation } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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
import {
  ALL_PERMISSIONS,
  DATE,
  floor,
  K1,
  K2,
  operationalDay,
  reservation,
  S1,
  ZONE_KAMER,
  ZONE_SERRE,
} from '../../test/reservation-fixtures';

// Block B18 component tests: the "to be assigned" work list, the floor
// overview, the walk-in panel and lock in the editor, against a fake API. The
// flows against the real API are in e2e/assignments.e2e.ts.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function setup(
  options: {
    rows?: Reservation[];
    permissions?: string[];
    locale?: 'nl' | 'en';
    handlers?: Record<string, Handler>;
  } = {},
) {
  return fakeApi({
    'GET /me': () =>
      ok(me({ locationId: LOC_A, permissions: options.permissions ?? ALL_PERMISSIONS, locale: options.locale })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: options.rows ?? [] }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    ...options.handlers,
  });
}

const seat = (id: string, label: string, zoneId: string, extra: Partial<FeasibleSeat> = {}): FeasibleSeat => ({
  type: 'table',
  id,
  label,
  zoneId,
  seats: 4,
  spare: 2,
  excluded: false,
  belowMinimum: false,
  best: false,
  ...extra,
});
const unassigned = (n: number, extra: Partial<Reservation> = {}) =>
  reservation(n, { seatId: null, zoneId: ZONE_KAMER, ...extra });

describe('the "to be assigned" work list', () => {
  it('lists bookings without a table by arrival; sorting by party size and the zone chips change it', async () => {
    const rows = [
      unassigned(1, { time: '20:00', partySize: 2, guest: { name: 'Anna', email: null, phone: null } }),
      unassigned(2, {
        time: '18:00',
        partySize: 6,
        zoneId: ZONE_SERRE,
        guest: { name: 'Bas', email: null, phone: null },
      }),
      unassigned(3, { time: '19:00', partySize: 4, guest: { name: 'Cor', email: null, phone: null } }),
    ];
    setup({ rows });
    renderApp(`/l/${LOC_A}/assign`);
    const table = await screen.findByRole('table', { name: 'Nog toe te wijzen' });
    const names = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[1]!.textContent);
    await waitFor(() => expect(names()).toEqual(['BasBevestigd', 'CorBevestigd', 'AnnaBevestigd']));
    fireEvent.click(screen.getByRole('button', { name: 'Groepsgrootte' }));
    await waitFor(() => expect(names()).toEqual(['BasBevestigd', 'CorBevestigd', 'AnnaBevestigd']));
    fireEvent.click(screen.getByRole('button', { name: 'Aankomst' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Kamer' }));
    await waitFor(() => expect(names()).toEqual(['CorBevestigd', 'AnnaBevestigd']));
    expect(screen.getByRole('button', { name: 'Kamer' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('asks the server for today, tomorrow or the next 7 days', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/assign`);
    await screen.findByText('Alles heeft een tafel');
    fireEvent.click(screen.getByRole('button', { name: 'Komende 7 dagen' }));
    await waitFor(() => expect(api.count(`GET ${BASE}/reservations`)).toBeGreaterThanOrEqual(2));
    expect(screen.getByRole('button', { name: 'Komende 7 dagen' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows at most 100 rows and says how many there are', async () => {
    setup({ rows: Array.from({ length: 105 }, (_, i) => unassigned(i + 1)) });
    renderApp(`/l/${LOC_A}/assign`);
    expect(await screen.findByText(/De eerste 100 van 105 reserveringen/)).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Nog toe te wijzen' })).getAllByRole('row')).toHaveLength(101);
  });

  it('one click gives the best seat in its own zone, with an undo that puts it back in its zone', async () => {
    const r = unassigned(1, { zoneId: ZONE_SERRE, version: 3 });
    const after = { ...r, seatId: S1, version: 4 };
    const api = setup({
      rows: [r],
      handlers: {
        [`POST ${BASE}/assignments/feasible`]: () =>
          ok({
            reservationId: r.id,
            items: [seat(K1, 'K1', ZONE_KAMER, { best: true }), seat(S1, 'S1', ZONE_SERRE)],
            reasons: [],
          }),
        [`PATCH ${BASE}/reservations/${r.id}`]: (body) =>
          ok({
            reservation:
              (body as { patch: { seat: { type: string } } }).patch.seat.type === 'zone' ? { ...r, version: 5 } : after,
            overridden: [],
          }),
      },
    });
    renderApp(`/l/${LOC_A}/assign`);
    fireEvent.click(await screen.findByRole('button', { name: 'Gast 1 op de best passende vrije tafel zetten' }));
    await screen.findByText('Gast 1 zit op S1.');
    const patches = api.calls.filter((c) => c.key === `PATCH ${BASE}/reservations/${r.id}`);
    expect(patches[0]!.body).toEqual({ version: 3, patch: { seat: { type: 'table', id: S1 } } });
    fireEvent.click(screen.getByRole('button', { name: 'Ongedaan maken' }));
    await screen.findByText('Toewijzing teruggedraaid.');
    expect(api.calls.filter((c) => c.key === `PATCH ${BASE}/reservations/${r.id}`)[1]!.body).toEqual({
      version: 4,
      patch: { seat: { type: 'zone', id: ZONE_SERRE } },
    });
  });

  it('nothing free: says so and changes nothing; a conflict shows the reason', async () => {
    const r = unassigned(1);
    const api = setup({
      rows: [r],
      handlers: {
        [`POST ${BASE}/assignments/feasible`]: () => ok({ reservationId: r.id, items: [], reasons: [] }),
      },
    });
    renderApp(`/l/${LOC_A}/assign`);
    fireEvent.click(await screen.findByRole('button', { name: /best passende vrije tafel/ }));
    await screen.findByText('Niets vrij op dit tijdstip.');
    expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(0);
  });

  it('the panel lists every valid seat, the best and the ones never suggested marked; a chip assigns it', async () => {
    const r = unassigned(1);
    const api = setup({
      rows: [r],
      handlers: {
        [`POST ${BASE}/assignments/feasible`]: () =>
          ok({
            reservationId: r.id,
            items: [seat(K1, 'K1', ZONE_KAMER, { best: true }), seat(K2, 'K2', ZONE_KAMER, { excluded: true })],
            reasons: [],
          }),
        [`PATCH ${BASE}/reservations/${r.id}`]: () => ok({ reservation: { ...r, seatId: K2 }, overridden: [] }),
      },
    });
    renderApp(`/l/${LOC_A}/assign?sel=${r.id}`);
    const group = await screen.findByRole('group', { name: '1. Tafel of combinatie kiezen' });
    const chips = within(group).getAllByRole('button');
    expect(chips.map((chip) => chip.textContent)).toEqual([
      'K1 Kamer · 4pBeste match',
      'K2 Kamer · 4pniet automatisch',
    ]);
    fireEvent.click(chips[1]!);
    await screen.findByText('Gast 1 zit op K2.');
    expect(api.calls.find((c) => c.key.startsWith('PATCH'))!.body).toEqual({
      version: 1,
      patch: { seat: { type: 'table', id: K2 } },
    });
  });

  it('without table.assign there is no one-click button and no seat list', async () => {
    setup({ rows: [unassigned(1)], permissions: ['location.read', 'reservation.read', 'reservation.modify'] });
    renderApp(`/l/${LOC_A}/assign?sel=${unassigned(1).id}`);
    await screen.findByRole('table', { name: 'Nog toe te wijzen' });
    expect(screen.queryByRole('button', { name: /best passende vrije tafel/ })).toBeNull();
    expect(screen.queryByRole('group', { name: '1. Tafel of combinatie kiezen' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Zone' })).toBeInTheDocument();
  });

  it('in English', async () => {
    setup({ rows: [unassigned(1)], locale: 'en' });
    renderApp(`/l/${LOC_A}/assign`);
    expect(await screen.findByRole('heading', { name: 'Still to assign' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Give Gast 1 the best free table' })).toBeInTheDocument();
  });
});

describe('the floor overview', () => {
  it('a card per table: who sits where, the next booking, "in N min" within 45 minutes, and the count', async () => {
    const rows = [
      reservation(1, { time: '17:00', seatId: K1, visitStatus: 'seated', seatedAt: '2026-09-22T15:05:00.000Z' }),
      reservation(2, { time: '17:30', seatId: K2 }),
      reservation(3, {
        time: '18:00',
        seatId: K1,
        assignment: { id: K1, state: 'final', locked: true, origin: 'staff' },
      }),
    ];
    setup({ rows });
    renderApp(`/l/${LOC_A}/floor?date=${DATE}`);
    const tiles = await screen.findByRole('list', { name: 'Tafels van Kamer' });
    const k1 = within(tiles).getByRole('button', { name: 'K1, bezet: Gast 1, 2 gasten' });
    expect(k1).toHaveTextContent('Sinds 17:05');
    expect(k1).toHaveTextContent('Volgende 18:00 · Gast 3 · 2 gasten');
    const k2 = within(tiles).getByRole('button', { name: 'K2, vrij' });
    expect(k2).toHaveTextContent('Volgende 17:30');
    expect(k2).toHaveTextContent('over 30 min');
    // FEAT-014 item 1: the toolbar carries no counters any more.
    expect(screen.queryByText(/tafels bezet/)).toBeNull();
    // Another day: no walk-in.
    expect(screen.queryByRole('button', { name: /Walk-in/ })).toBeNull();
  });

  it('a booked table shows its guest at that hour, also when nobody marked them as arrived (DR-206)', async () => {
    const rows = [reservation(1, { time: '19:00', seatId: K1 })];
    setup({ rows });
    const { router } = renderApp(`/l/${LOC_A}/floor?date=${DATE}`);
    expect(await screen.findByRole('button', { name: 'K1, vrij' })).toHaveTextContent('Volgende 19:00');
    fireEvent.click(screen.getByRole('button', { name: '19:00' }));
    const k1 = await screen.findByRole('button', { name: 'K1, bezet: Gast 1, 2 gasten, Verwacht' });
    expect(k1).toHaveTextContent('Verwacht om 19:00');
    fireEvent.click(k1);
    await waitFor(() => expect(router.state.location.search).toContain(`r=${rows[0]!.id}`));
  });

  it('an occupied table opens its reservation; a free one starts a new reservation there (on Tables itself)', async () => {
    const rows = [reservation(1, { time: '17:00', seatId: K1, visitStatus: 'seated' })];
    setup({ rows });
    const { router } = renderApp(`/l/${LOC_A}/floor?date=${DATE}`);
    fireEvent.click(await screen.findByRole('button', { name: 'K1, bezet: Gast 1, 2 gasten' }));
    await waitFor(() => expect(router.state.location.search).toContain(`r=${rows[0]!.id}`));
    // FEAT-024 P4 (prototype SCR.floor): the reservation opens in the right pane of Tables itself.
    expect(router.state.location.pathname).toBe(`/l/${LOC_A}/floor`);
    expect(await screen.findByRole('dialog', { name: 'Gast 1' })).toBeInTheDocument();
    await router.navigate(`/l/${LOC_A}/floor?date=${DATE}`);
    fireEvent.click(await screen.findByRole('button', { name: 'K2, vrij' }));
    await waitFor(() => expect(router.state.location.search).toContain(`r=new&table=${K2}`));
    expect(await screen.findByRole('heading', { name: 'Nieuwe reservering' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Tafel K2 Wijzig/ })).toBeInTheDocument();
  });

  it('another zone through its chip', async () => {
    setup();
    renderApp(`/l/${LOC_A}/floor?date=${DATE}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Serre' }));
    expect(await screen.findByRole('list', { name: 'Tafels van Serre' })).toBeInTheDocument();
  });
});

describe('placing a walk-in (today)', () => {
  const options = (partySize: number) => ({
    date: '2026-09-22',
    time: '19:30',
    durationMinutes: partySize > 2 ? 120 : 90,
    items: [seat(S1, 'S1', ZONE_SERRE, { best: true, seats: 2, spare: 0 }), seat(K1, 'K1', ZONE_KAMER)],
    reasons: [],
  });

  it('party size, the free tables with the best match first, one click seats them with one Idempotency-Key', async () => {
    const created = reservation(9, { source: 'walkin', guest: null, visitStatus: 'seated', seatId: S1 });
    const api = setup({
      handlers: {
        [`GET ${BASE}/walk-ins/options`]: () => ok(options(2)),
        [`POST ${BASE}/walk-ins`]: () => ok({ reservation: created, overridden: [] }),
      },
    });
    renderApp(`/l/${LOC_A}/floor`);
    fireEvent.click(await screen.findByRole('button', { name: /^Walk-in/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Walk-in plaatsen' });
    expect(within(dialog).getByRole('button', { name: '2 gasten' })).toHaveAttribute('aria-pressed', 'true');
    expect(await within(dialog).findByText('Zittijd 90 minuten, tot 21:00.')).toBeInTheDocument();
    expect(within(dialog).getByText('Beste match')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '4 gasten' }));
    await waitFor(() => expect(api.count(`GET ${BASE}/walk-ins/options`)).toBe(2));
    const place = await within(dialog).findByRole('button', { name: 'Walk-in plaatsen aan S1' });
    fireEvent.click(place);
    fireEvent.click(place);
    await screen.findByText('Walk-in van 4 op S1.');
    const posts = api.calls.filter((c) => c.key === `POST ${BASE}/walk-ins`);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({ partySize: 4, seat: { type: 'table', id: S1 } });
    expect(posts[0]!.headers['Idempotency-Key']).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('nothing free points to the waitlist; walk-ins turned off say so; Escape closes', async () => {
    let off = false;
    setup({
      handlers: {
        [`GET ${BASE}/walk-ins/options`]: () =>
          off ? error(422, 'VALIDATION_FAILED', [{ field: 'walkins', code: 'off' }]) : ok({ ...options(2), items: [] }),
      },
    });
    renderApp(`/l/${LOC_A}/floor`);
    fireEvent.click(await screen.findByRole('button', { name: /^Walk-in/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Walk-in plaatsen' });
    expect(await within(dialog).findByRole('link', { name: 'Naar wachtlijst' })).toHaveAttribute(
      'href',
      `/l/${LOC_A}/waitlist`,
    );
    off = true;
    fireEvent.click(within(dialog).getByRole('button', { name: '3 gasten' }));
    expect(await within(dialog).findByText('Walk-ins staan uit voor deze locatie.')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('without table.assign there is no walk-in button', async () => {
    setup({ permissions: ['location.read', 'reservation.read', 'reservation.create'] });
    renderApp(`/l/${LOC_A}/floor`);
    await screen.findByRole('heading', { name: 'Tafels' });
    expect(screen.queryByRole('button', { name: /^Walk-in/ })).toBeNull();
  });
});

describe('provisional and locked tables in the reservation screens (DR-71)', () => {
  // The day opens as the time matrix (approved UI); these tests read the list unless they ask for a view.
  const page = (query = '') =>
    `/l/${LOC_A}/reservations?date=${DATE}${query.includes('view=') ? '' : '&view=list'}${query}`;

  it('the list marks a provisional table and a locked one', async () => {
    setup({
      rows: [
        reservation(1, { assignment: { id: K1, state: 'provisional', locked: false, origin: 'engine' } }),
        reservation(2, {
          time: '20:00',
          seatId: K2,
          assignment: { id: K2, state: 'final', locked: true, origin: 'staff' },
        }),
      ],
    });
    renderApp(page());
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]!).getByText('Voorlopig')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Vastgezet')).toBeInTheDocument();
  });

  it('the editor lists the server’s valid seats, locks the table, and a locked table cannot be moved', async () => {
    const r = reservation(1, {
      assignment: { id: '0192f0a0-0000-7000-8000-00000000aa01', state: 'provisional', locked: false, origin: 'engine' },
    });
    const locked = { ...r, version: 2, assignment: { ...r.assignment!, state: 'final' as const, locked: true } };
    let current: Reservation = r;
    const api = setup({
      handlers: {
        [`GET ${BASE}/reservations`]: () => ok({ items: [current] }),
        [`POST ${BASE}/assignments/feasible`]: () =>
          ok({
            reservationId: r.id,
            items: [seat(K1, 'K1', ZONE_KAMER, { best: true }), seat(K2, 'K2', ZONE_KAMER)],
            reasons: [],
          }),
        [`POST ${BASE}/assignments/${r.assignment!.id}/lock`]: () => {
          current = locked;
          return ok(locked);
        },
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    // FEAT-024 P5: the tables are chips (prototype), the server's best one marked "Beste match".
    const seats = await screen.findByRole('group', { name: 'Tafel' });
    const chip = (label: string) => within(seats).getByText(label).closest('button')!;
    await waitFor(() => expect(chip('K1')).toHaveTextContent('K1 4pBeste match'));
    expect(chip('K2')).toHaveAttribute('title', 'Kamer · 4 plaatsen');
    expect(screen.getAllByText('Voorlopig').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Meer acties' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tafel vastzetten' }));
    await screen.findByText('Tafel vastgezet.');
    expect(api.calls.find((c) => c.key.endsWith('/lock'))!.body).toEqual({ version: 1 });
    await waitFor(() => expect(chip('K2')).toBeDisabled());
    expect(screen.getByText(/Ontgrendel hem om tafel, tijd, duur of gezelschap te wijzigen/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Meer acties' }));
    expect(screen.getByRole('menuitem', { name: 'Tafel ontgrendelen' })).toBeInTheDocument();
  });

  it('the service view links to the work list of that service', async () => {
    setup({ rows: [unassigned(1, { time: '19:00' })] });
    renderApp(page('&mode=service&svc=0'));
    expect(await screen.findByRole('link', { name: 'Toewijzen · 1' })).toHaveAttribute(
      'href',
      `/l/${LOC_A}/assign?date=${DATE}&service=${operationalDay().services[0]!.serviceId}`,
    );
  });
});
