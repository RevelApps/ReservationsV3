import type { Reservation } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import {
  ALL_PERMISSIONS,
  DATE,
  DUO,
  floor,
  K1,
  K2,
  operationalDay,
  reservation,
  S1,
  S2,
  ZONE_KAMER,
  ZONE_SERRE,
} from '../../test/reservation-fixtures';
import { bothOverrides, holdsFor, type TableChoice, withoutTable } from './TablePicker';

// DR-210 (owner of De Koncurrent, 2026-12-25): a large party gets its tables by tapping them, as easy as one table.
// The fixture floor: Kamer K1 (4) and K2 (4), Serre S1 (2) and S2 (2) with the combination S1+S2 (4).

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const page = (query = '') => `/l/${LOC_A}/reservations?date=${DATE}&view=list${query}`;
const CREATE = `POST ${BASE}/reservations`;
const DRAFT = `POST ${BASE}/assignments/feasible-draft`;
/** Chooses tables, may not override the rules of the location. */
const HOST = ALL_PERMISSIONS.filter((p) => p !== 'settings.modify' && p !== 'reservation.overbook');

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const SEATS = [
  { type: 'table', id: K1, label: 'K1', zoneId: ZONE_KAMER, seats: 4, tables: [K1] },
  { type: 'table', id: K2, label: 'K2', zoneId: ZONE_KAMER, seats: 4, tables: [K2] },
  { type: 'combination', id: DUO, label: 'S1+S2', zoneId: ZONE_SERRE, seats: 4, tables: [S1, S2] },
  { type: 'table', id: S1, label: 'S1', zoneId: ZONE_SERRE, seats: 2, tables: [S1] },
  { type: 'table', id: S2, label: 'S2', zoneId: ZONE_SERRE, seats: 2, tables: [S2] },
];
/** Answers as the server does: what fits, and with `anySize` every free table and why the others are not. */
const tables =
  (taken: Record<string, 'occupied' | 'blocked' | 'other'> = {}): Handler =>
  (body) => {
    const { partySize, anySize } = body as { partySize: number; anySize?: boolean };
    const free = SEATS.filter((s) => s.tables.every((id) => !taken[id]));
    const fits = free.filter((s) => s.seats >= partySize);
    const listed = [...fits, ...(anySize ? free.filter((s) => s.seats < partySize) : [])];
    return ok({
      items: listed.map(({ tables: _tables, ...s }, i) => ({
        ...s,
        spare: s.seats - partySize,
        excluded: false,
        belowMinimum: false,
        best: i === 0 && fits.length > 0,
      })),
      reasons: [],
      durationMinutes: 120,
      ...(anySize ? { unavailable: Object.entries(taken).map(([id, reason]) => ({ id, reason })) } : {}),
    });
  };

function setup(handlers: Record<string, Handler> = {}, permissions: string[] = HOST, rows: Reservation[] = []) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: rows }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    [DRAFT]: tables(),
    [CREATE]: () => ok({ reservation: reservation(9, {}), overridden: [] }),
    ...handlers,
  });
}
type Api = ReturnType<typeof setup>;
const sent = (api: Api, key: string) => api.calls.filter((c) => c.key === key).map((c) => c.body as never);

/** The quick panel with a name and a party of `n`. */
const panelFor = async (n: number) => {
  renderApp(page('&r=new'));
  const dlg = await screen.findByRole('dialog', { name: 'Nieuwe reservering' });
  await within(dlg).findByText(/\(automatisch\)$/);
  fireEvent.change(within(dlg).getByLabelText('Naam'), { target: { value: 'Groep' } });
  grow(dlg, n - 2);
  return dlg;
};
const grow = (dlg: HTMLElement, by: number) => {
  for (let i = 0; i < by; i++) fireEvent.click(within(dlg).getByRole('button', { name: 'Eén persoon meer' }));
};
const press = (inside: HTMLElement, name: string | RegExp) =>
  fireEvent.click(within(inside).getByRole('button', { name }));
const list = () => screen.findByRole('dialog', { name: 'Tafel kiezen' });
const closed = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tafel kiezen' })).toBeNull());
const tile = (inside: HTMLElement, table: string) =>
  within(inside).getByRole('button', { name: new RegExp(`^Tafel ${table}: `) });
const tap = (inside: HTMLElement, ...names: string[]) => {
  for (const name of names) fireEvent.click(tile(inside, name));
};

describe('a new booking for a party no table is large enough for', () => {
  it('a large party is typed at once; letters and an empty field never change it', async () => {
    const api = setup({ [DRAFT]: tables() });
    const dlg = await panelFor(2);
    const party = within(dlg).getByRole('textbox', { name: 'Personen' });
    fireEvent.change(party, { target: { value: '15' } });
    expect(party).toHaveValue('15');
    await waitFor(() => expect(sent(api, DRAFT).some((b: { partySize: number }) => b.partySize === 15)).toBe(true));
    fireEvent.change(party, { target: { value: '' } });
    expect(party).toHaveValue('');
    fireEvent.change(party, { target: { value: 'x' } });
    fireEvent.blur(party);
    expect(party).toHaveValue('15');
    press(dlg, 'Eén persoon meer');
    expect(party).toHaveValue('16');
    fireEvent.change(party, { target: { value: '5000' } });
    fireEvent.blur(party);
    expect(party).toHaveValue('1000');
  });

  it('Save shows every table; two taps and "Assign" save it, without another question', async () => {
    const api = setup({ [DRAFT]: tables({ [S2]: 'occupied' }) });
    const dlg = await panelFor(7);
    await within(dlg).findByText('Nog geen tafel');
    await waitFor(() => expect(sent(api, DRAFT).some((b: { anySize?: boolean }) => b.anySize)).toBe(true));
    press(dlg, 'Opslaan');
    const all = await list();
    expect(within(all).getByText('Groep, 7 gasten')).toBeInTheDocument();
    expect(within(all).getByRole('button', { name: 'Toewijzen' })).toBeDisabled();
    await waitFor(() => expect(tile(all, 'S2')).toBeDisabled());
    expect(tile(all, 'S2')).toHaveAccessibleName('Tafel S2: bezet');
    tap(all, 'K1');
    expect(within(all).getByText('4 plaatsen voor 7 gasten')).toBeInTheDocument();
    tap(all, 'K2');
    expect(within(all).getByText('K1 + K2')).toBeInTheDocument();
    expect(within(all).getByText('8 plaatsen voor 7 gasten')).toHaveClass('ok');
    expect(api.count(CREATE)).toBe(0);
    press(all, 'Toewijzen');
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)).toHaveLength(1);
    expect(sent(api, CREATE)[0]).toMatchObject({
      partySize: 7,
      seat: { type: 'tables', ids: [K1, K2] },
      override: { codes: ['too-small'], reason: 'Bewust gekozen: 7 gasten op K1 + K2' },
    });
  });

  it('the line under the booking opens the tables at once and saves nothing by itself', async () => {
    const api = setup({ [DRAFT]: tables() });
    const dlg = await panelFor(7);
    fireEvent.click(await within(dlg).findByRole('button', { name: /^Nog geen tafel Tafel kiezen$/ }));
    const all = await list();
    tap(all, 'K1', 'K2');
    press(all, 'Toewijzen');
    await closed();
    expect(within(dlg).getByRole('button', { name: /K1 \+ K2/ })).toBeInTheDocument();
    expect(api.count(CREATE)).toBe(0);
    press(dlg, 'Opslaan');
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)).toHaveLength(1);
    expect(sent(api, CREATE)[0]).toMatchObject({ partySize: 7, seat: { type: 'tables', ids: [K1, K2] } });
  });

  it('one table that is too small is enough too', async () => {
    const api = setup();
    const dlg = await panelFor(7);
    await waitFor(() => expect(sent(api, DRAFT).some((b: { anySize?: boolean }) => b.anySize)).toBe(true));
    await within(dlg).findByText('Nog geen tafel');
    press(dlg, 'Opslaan');
    const all = await list();
    tap(all, 'K1');
    press(all, 'Toewijzen');
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)[0]).toMatchObject({ seat: { type: 'table', id: K1 }, override: { codes: ['too-small'] } });
  });

  it('"Choose later" keeps it in the zone without a table, although nothing there is large enough', async () => {
    const api = setup();
    const dlg = await panelFor(7);
    await waitFor(() => expect(sent(api, DRAFT).some((b: { anySize?: boolean }) => b.anySize)).toBe(true));
    await within(dlg).findByText('Nog geen tafel');
    press(dlg, 'Opslaan');
    press(await list(), 'Nog niet kiezen');
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)[0]).toMatchObject({
      seat: { type: 'zone', id: ZONE_KAMER },
      override: { codes: ['too-small'], reason: 'Bewust nog zonder tafel: 7 gasten' },
    });
  });

  it('with every table taken the short question comes, not a list of taken tables', async () => {
    const api = setup({ [DRAFT]: tables({ [K1]: 'occupied', [K2]: 'occupied', [S1]: 'occupied', [S2]: 'blocked' }) });
    renderApp(page('&r=new'));
    const dlg = await screen.findByRole('dialog', { name: 'Nieuwe reservering' });
    await within(dlg).findByText('Geen tafel vrij');
    fireEvent.change(within(dlg).getByLabelText('Naam'), { target: { value: 'Groep' } });
    press(dlg, 'Opslaan');
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('Toch aannemen zonder tafel?');
    expect(screen.queryByRole('dialog', { name: 'Tafel kiezen' })).toBeNull();
    press(dlg, 'Toch aannemen zonder tafel');
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)[0]).toMatchObject({ seat: { type: 'auto' } });
  });
});

describe('the list itself', () => {
  const opened = async (n = 4) => {
    const api = setup();
    const dlg = await panelFor(n);
    press(dlg, /Wijzig$/);
    press(dlg, 'Andere tafels…');
    return { api, dlg, all: await list() };
  };

  it('proposes what fits best; "Assign" takes it, and the first tap starts an own choice', async () => {
    const { api, dlg, all } = await opened();
    await within(all).findByText('Voorstel: K1');
    expect(tile(all, 'K1')).toHaveClass('best');
    expect(tile(all, 'K1')).toHaveAttribute('aria-pressed', 'false');
    tap(all, 'S1');
    expect(tile(all, 'K1')).not.toHaveClass('best');
    expect(within(all).getByText('2 plaatsen voor 4 gasten')).toBeInTheDocument();
    // Tables together are of one zone: a tap in the other zone starts again there.
    tap(all, 'K2');
    expect(tile(all, 'S1')).toHaveAttribute('aria-pressed', 'false');
    expect(tile(all, 'K2')).toHaveAttribute('aria-pressed', 'true');
    expect(within(all).getByText('4 plaatsen voor 4 gasten')).toHaveClass('ok');
    // Tapping it again takes it off, and the proposal is back.
    tap(all, 'K2');
    expect(within(all).getByText('Voorstel: K1')).toBeInTheDocument();
    press(all, 'Toewijzen');
    await closed();
    expect(within(dlg).getByText('Tafel K1')).toBeInTheDocument();
    press(dlg, 'Opslaan');
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)[0]).toMatchObject({ seat: { type: 'table', id: K1 } });
  });

  it('a combination that exists counts the seats the restaurant gave it', async () => {
    const { all } = await opened();
    tap(all, 'S1', 'S2');
    expect(within(all).getByText('S1 + S2')).toBeInTheDocument();
    expect(within(all).getByText('4 plaatsen voor 4 gasten')).toHaveClass('ok');
  });

  it('Escape closes the list only; the booking stays as it was typed', async () => {
    const { dlg, all } = await opened();
    tap(all, 'K1');
    fireEvent.keyDown(window, { key: 'Escape' });
    await closed();
    expect(within(dlg).getByLabelText('Naam')).toHaveValue('Groep');
    expect(within(dlg).getByRole('button', { name: 'Automatisch' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the zone of the booking first', async () => {
    const r = reservation(1, { partySize: 7, seatId: null, zoneId: ZONE_SERRE });
    setup({}, HOST, [r]);
    renderApp(page(`&r=${r.id}`));
    press(await screen.findByRole('region', { name: 'Gast 1' }), 'Tafel kiezen');
    const names = within(await list()).getAllByRole('heading', { level: 3 });
    expect(names.map((h) => h.textContent)).toEqual(['Serre', 'Kamer']);
  });
});

describe('review of 24 December, 95-1 and 95-2: tables put together stay chosen until the booking is saved', () => {
  const chosen = async (permissions = HOST, handlers: Record<string, Handler> = {}) => {
    const api = setup(handlers, permissions);
    const dlg = await panelFor(7);
    press(dlg, /Wijzig$/);
    press(dlg, 'Andere tafels…');
    const all = await list();
    tap(all, 'K1', 'K2');
    press(all, 'Toewijzen');
    await closed();
    expect(within(dlg).getByText('Tafel K1 + K2')).toBeInTheDocument();
    return { api, dlg };
  };

  it('one guest more, still enough seats: saved with both tables', async () => {
    const { api, dlg } = await chosen();
    grow(dlg, 1);
    press(dlg, 'Opslaan');
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)).toHaveLength(1);
    expect(sent(api, CREATE)[0]).toMatchObject({
      partySize: 8,
      seat: { type: 'tables', ids: [K1, K2] },
      override: { reason: 'Bewust gekozen: 8 gasten op K1 + K2' },
    });
  });

  it('more guests than the tables have seats: the list again, with both tables on, and then it saves', async () => {
    const { api, dlg } = await chosen();
    grow(dlg, 3);
    press(dlg, 'Opslaan');
    const again = await list();
    expect(tile(again, 'K1')).toHaveAttribute('aria-pressed', 'true');
    expect(tile(again, 'K2')).toHaveAttribute('aria-pressed', 'true');
    expect(within(again).getByText('8 plaatsen voor 10 gasten')).toBeInTheDocument();
    expect(api.count(CREATE)).toBe(0);
    press(again, 'Toewijzen');
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)[0]).toMatchObject({ partySize: 10, seat: { type: 'tables', ids: [K1, K2] } });
  });

  const allOptions = async (dlg: HTMLElement) => {
    press(dlg, /^E-mail en arrangement/);
    press(dlg, 'Alle opties openen');
    expect(await screen.findByLabelText(/^Naam/)).toHaveValue('Groep');
    expect(screen.getByRole('button', { name: 'K1 + K2' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).not.toHaveValue(''));
  };

  it('"All options" takes both tables along', async () => {
    const { api, dlg } = await chosen(ALL_PERMISSIONS);
    await allOptions(dlg);
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)[0]).toMatchObject({
      seat: { type: 'tables', ids: [K1, K2] },
      override: { codes: ['too-small'], reason: 'Bewust gekozen: 7 gasten op K1 + K2' },
    });
  });

  it('a typed reason to book outside the service times is sent next to the choice of tables', async () => {
    const { api, dlg } = await chosen(ALL_PERMISSIONS, {
      [CREATE]: (body) =>
        (body as { override?: { codes: string[] } }).override?.codes.includes('outside-service')
          ? ok({ reservation: reservation(9, {}), overridden: ['outside-service', 'too-small'] })
          : error(422, 'VALIDATION_FAILED', [{ field: 'time', code: 'outside-service' }]),
    });
    await allOptions(dlg);
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    fireEvent.change(await screen.findByLabelText('Reden om toch te boeken'), { target: { value: 'Vaste gast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Toch boeken' }));
    await screen.findByText('Reservering opgeslagen.');
    expect(sent(api, CREATE)[1]).toMatchObject({
      seat: { type: 'tables', ids: [K1, K2] },
      override: {
        codes: ['outside-service', 'too-small'],
        reason: 'Vaste gast · Bewust gekozen: 7 gasten op K1 + K2',
      },
    });
  });
});

describe('a saved booking', () => {
  const change = (r: Reservation) => `PATCH ${BASE}/reservations/${r.id}`;
  const answer = (r: Reservation) => (body: unknown) =>
    ok({
      reservation: {
        ...r,
        version: (body as { version: number }).version + 1,
        seatId: 'zone' === (body as { patch: { seat?: { type: string } } }).patch.seat?.type ? null : K1,
      },
      overridden: [],
    });
  const group = reservation(1, { partySize: 7, seatId: null });
  const card = async (r: Reservation, permissions = HOST) => {
    const api = setup({ [change(r)]: answer(r) }, permissions, [r]);
    renderApp(page(`&r=${r.id}`));
    return { api, card: await screen.findByRole('region', { name: 'Gast 1' }) };
  };

  it('without a table: "Choose table", two taps, "Assign"; undo lets it wait again', async () => {
    const { api, card: open } = await card(group);
    expect(within(open).queryByRole('button', { name: 'Verplaats' })).toBeNull();
    press(open, 'Tafel kiezen');
    const all = await list();
    tap(all, 'K1', 'K2');
    press(all, 'Toewijzen');
    await screen.findByText('Gast 1 staat nu op tafel K1 + K2.');
    // Without `reservation.overbook` only the size of the table is waived.
    expect(sent(api, change(group))[0]).toEqual({
      version: 1,
      patch: {
        seat: { type: 'tables', ids: [K1, K2] },
        override: { codes: ['too-small'], reason: 'Bewust gekozen: 7 gasten op K1 + K2' },
      },
    });
    // The list asks about this booking itself: its own time does not hold its tables, and its type counts.
    const asked = (sent(api, DRAFT) as { anySize?: boolean }[]).filter((b) => b.anySize);
    expect(asked).toEqual([expect.objectContaining({ reservationId: group.id, partySize: 7 })]);
    fireEvent.click(screen.getByRole('button', { name: 'Ongedaan maken' }));
    await waitFor(() => expect(sent(api, change(group))).toHaveLength(2));
    expect(sent(api, change(group))[1]).toEqual({
      version: 2,
      patch: {
        seat: { type: 'zone', id: ZONE_KAMER },
        override: { codes: ['too-small'], reason: 'Bewust nog zonder tafel: 7 gasten' },
      },
    });
  });

  it('who may override the rules also keeps the time of the booking', async () => {
    const { api, card: open } = await card(group, ALL_PERMISSIONS);
    press(open, 'Tafel kiezen');
    const all = await list();
    tap(all, 'K1');
    press(all, 'Toewijzen');
    await screen.findByText('Gast 1 staat nu op tafel K1.');
    const [first] = sent(api, change(group)) as unknown as { patch: { override: { codes: string[] } } }[];
    expect(first!.patch.override.codes).toEqual(
      expect.arrayContaining(['too-small', 'outside-service', 'service-zone']),
    );
  });

  it('"+" beside the table shows every table with its own on, also for who may not override rules', async () => {
    const r = reservation(1, { partySize: 7, seatId: K1 });
    const { api, card: open } = await card(r);
    press(open, 'Wijzigen');
    press(open, 'Tafel kiezen');
    const all = await list();
    expect(tile(all, 'K1')).toHaveAttribute('aria-pressed', 'true');
    tap(all, 'K2');
    press(all, 'Toewijzen');
    await waitFor(() => expect(api.count(change(r))).toBe(1));
    expect(sent(api, change(r))[0]).toMatchObject({
      patch: { seat: { type: 'tables', ids: [K1, K2] }, override: { codes: ['too-small'] } },
    });
  });

  describe('that outgrows its table', () => {
    const r = reservation(1, { partySize: 4, seatId: K1 });
    const grown = async () => {
      const api = setup(
        {
          [change(r)]: (body) => {
            const { patch } = body as { patch: { partySize?: number; override?: { codes: string[] } } };
            return patch.override?.codes.includes('too-small')
              ? ok({ reservation: { ...r, partySize: 7, version: 2 }, overridden: ['too-small'] })
              : error(422, 'CAPACITY_CONFLICT', [{ field: 'seat', code: 'too-small' }]);
          },
        },
        HOST,
        [r],
      );
      renderApp(page(`&r=${r.id}`));
      const open = await screen.findByRole('region', { name: 'Gast 1' });
      press(open, 'Wijzigen');
      for (let i = 0; i < 3; i++) press(open, 'Eén persoon meer');
      return { api, open, all: await list() };
    };

    it('asks by itself which tables go with it, once after the last tap', async () => {
      const { api, open, all } = await grown();
      expect(within(all).getByText('Gast 1, 7 gasten')).toBeInTheDocument();
      expect(tile(all, 'K1')).toHaveAttribute('aria-pressed', 'true');
      expect(within(open).queryByText('Deze tafel is te klein voor dit gezelschap.')).toBeNull();
      tap(all, 'K2');
      press(all, 'Toewijzen');
      await closed();
      await waitFor(() =>
        expect(sent(api, change(r)).at(-1)).toMatchObject({
          patch: { partySize: 7, seat: { type: 'tables', ids: [K1, K2] }, override: { codes: ['too-small'] } },
        }),
      );
    });

    it('closed without an answer it says why nothing was saved, and does not ask again by itself', async () => {
      const { open, all } = await grown();
      press(all, 'Sluiten');
      await closed();
      expect(within(open).getByText('Deze tafel is te klein voor dit gezelschap.')).toBeInTheDocument();
      await new Promise((later) => setTimeout(later, 750));
      expect(screen.queryByRole('dialog', { name: 'Tafel kiezen' })).toBeNull();
    });
  });

  it('who may not choose tables sees no way to them', async () => {
    const { card: open } = await card(
      group,
      HOST.filter((p) => p !== 'table.assign'),
    );
    expect(within(open).queryByRole('button', { name: 'Tafel kiezen' })).toBeNull();
    press(open, 'Wijzigen');
    expect(within(open).queryByRole('button', { name: 'Tafel kiezen' })).toBeNull();
  });
});

describe('a request nothing fits', () => {
  const request = reservation(2, { bookingStatus: 'request', partySize: 16, seatId: null });
  const CONFIRM = `POST ${BASE}/reservations/${request.id}/confirm`;
  const start = () =>
    setup(
      {
        [`POST ${BASE}/assignments/feasible`]: () => ok({ reservationId: request.id, items: [], reasons: [] }),
        [CONFIRM]: (body) =>
          (body as { seat?: unknown }).seat
            ? ok({ reservation: { ...request, bookingStatus: 'confirmed' }, overridden: ['too-small'] })
            : error(422, 'CAPACITY_CONFLICT', [{ field: 'zoneId', code: 'no-fitting-seat' }]),
      },
      HOST,
      [request],
    );
  const both = {
    version: 1,
    seat: { type: 'tables', ids: [K1, K2] },
    override: { codes: ['too-small'], reason: 'Bewust gekozen: 16 gasten op K1 + K2' },
  };

  it('"Accept" at the waiting guests shows every table, and "Assign" accepts it', async () => {
    const api = start();
    renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: '1 gast wacht op antwoord' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Accepteren' }));
    const all = await list();
    tap(all, 'K1', 'K2');
    press(all, 'Toewijzen');
    await screen.findByText('Gast 2 is geaccepteerd.');
    expect(sent(api, CONFIRM)).toEqual([{ version: 1 }, both]);
  });

  it('"Other tables…" chooses first; accepting follows when staff say so', async () => {
    const api = start();
    renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: '1 gast wacht op antwoord' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Tafel kiezen voor Gast 2' }), {
      target: { value: 'other' },
    });
    const all = await list();
    tap(all, 'K1', 'K2');
    press(all, 'Toewijzen');
    await closed();
    expect(api.count(CONFIRM)).toBe(0);
    expect(screen.getByRole('option', { name: 'Tafel K1 + K2' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accepteren' }));
    await screen.findByText('Gast 2 is geaccepteerd.');
    expect(sent(api, CONFIRM)).toEqual([both]);
  });

  it('"Accept" on the card of the request does the same', async () => {
    const api = start();
    renderApp(page(`&r=${request.id}`));
    press(await screen.findByRole('region', { name: 'Gast 2' }), 'Accepteren');
    const all = await list();
    tap(all, 'K1', 'K2');
    press(all, 'Toewijzen');
    await waitFor(() => expect(sent(api, CONFIRM)).toEqual([{ version: 1 }, both]));
  });
});

describe('the overrides', () => {
  const t = ((key: string) => key) as never;
  it('two become one: every code once, the typed reason first, never longer than the server takes', () => {
    const one = { codes: ['outside-service' as const], reason: 'Vaste gast' };
    const two = { codes: ['too-small' as const, 'outside-service' as const], reason: 'Bewust' };
    expect(bothOverrides(one, two)).toEqual({ codes: ['outside-service', 'too-small'], reason: 'Vaste gast · Bewust' });
    expect(bothOverrides(undefined, two)).toBe(two);
    expect(bothOverrides(one)).toBe(one);
    expect(bothOverrides()).toBeUndefined();
    expect(bothOverrides({ ...one, reason: 'x'.repeat(500) }, two)!.reason).toHaveLength(500);
  });
  it('a choice holds for the party it was made for, and for as many as it has seats', () => {
    const choice = { party: 7, group: { seats: 8 } } as TableChoice;
    expect([7, 8, 9].map((n) => holdsFor(choice, n))).toEqual([true, true, false]);
    expect(holdsFor({ party: 15, group: { seats: 7 } } as TableChoice, 15)).toBe(true);
  });
  it('waiting without a table needs an override only where no table for guests online is large enough', () => {
    expect(withoutTable(t, 4, ZONE_KAMER, floor())).toBeUndefined();
    expect(withoutTable(t, 5, ZONE_KAMER, floor())).toMatchObject({ codes: ['too-small'] });
    const kept = floor();
    kept.combinations[0]!.onlineBookable = false;
    expect(withoutTable(t, 4, ZONE_SERRE, floor())).toBeUndefined();
    expect(withoutTable(t, 4, ZONE_SERRE, kept)).toMatchObject({ codes: ['too-small'] });
  });
});
