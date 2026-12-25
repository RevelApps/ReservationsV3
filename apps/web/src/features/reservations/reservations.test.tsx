import type { Reservation } from '@guestit/contracts';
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
  openAdvanced,
  renderAdvanced,
  renderApp,
} from '../../test/harness';
import {
  ALL_PERMISSIONS,
  DATE,
  FLOOR_STAFF,
  floor,
  K1,
  operationalDay,
  reservation,
  ZONE_SERRE,
  ZONE_KAMER,
} from '../../test/reservation-fixtures';

// FEAT-023: "+ Reservering" opens the quick panel; the full editor is behind "Alle opties openen".
const openAllOptions = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^E-mail en arrangement/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Alle opties openen' }));
};

// Block B17 component tests: the reservations screen against a fake API.
// The end-to-end flows against the real API are in e2e/reservations.e2e.ts.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
// The day opens as the time matrix (approved UI); these tests read the list unless they ask for a view.
const page = (query = '') =>
  `/l/${LOC_A}/reservations?date=${DATE}${query.includes('view=') ? '' : '&view=list'}${query}`;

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
  const rows = options.rows ?? [];
  return fakeApi({
    'GET /me': () =>
      ok(me({ locationId: LOC_A, permissions: options.permissions ?? ALL_PERMISSIONS, locale: options.locale })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: rows }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    ...options.handlers,
  });
}

const result = (r: Reservation) => ok({ reservation: r, overridden: [] });
const header = (call: { headers: Record<string, string> }) => call.headers['Idempotency-Key'];

describe('the day and the service (acceptances 4 and 6)', () => {
  const rows = [
    reservation(1, { time: '19:00', occasion: 'Verjaardag', tags: ['Allergie'] }),
    reservation(2, { date: '2026-09-23', time: '00:30', seatId: null, zoneId: ZONE_KAMER }),
    reservation(3, { time: '15:00', seatId: null }),
  ];

  it('the day list shows every arrival in order, the Occasion, "+1" after midnight and the counts', async () => {
    setup({ rows });
    renderApp(page());
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const lines = within(table).getAllByRole('row').slice(1);
    expect(lines.map((line) => within(line).getAllByRole('cell')[0]!.textContent)).toEqual([
      '15:00',
      '19:00',
      '00:30+1',
    ]);
    expect(within(lines[1]!).getByText('Verjaardag')).toBeInTheDocument();
    // FEAT-014 item 1: the counters left the toolbar.
    expect(screen.queryByText(/3 reserveringen · 6 gasten/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    expect(screen.getByRole('button', { name: '2 zonder tafel' })).toBeInTheDocument();
  });

  it('the late service keeps its arrivals after midnight inside it, marked "+1", with until when they stay', async () => {
    setup({ rows });
    renderApp(page('&mode=service&svc=1'));
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const lines = within(table).getAllByRole('row').slice(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent('00:30+1');
    expect(lines[0]).toHaveTextContent('tot 02:15');
    expect(screen.getByRole('button', { name: 'Laat · 21:30–01:00 +1' })).toHaveAttribute('aria-pressed', 'true');
    // A reservation outside every service stays visible under its own chip.
    fireEvent.click(screen.getByRole('button', { name: 'Buiten de diensten · 1' }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(2));
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('15:00');
  });

  it('a Google booking says its route: the reservation link, or channel unknown (block B33; FEAT-009 § 5 item 4)', async () => {
    const google = [
      reservation(4, { time: '18:00', source: 'google', sourceDetail: 'link', channel: 'online' }),
      reservation(5, { time: '18:30', source: 'google', sourceDetail: null, channel: 'counter' }),
      reservation(6, { time: '20:00', source: 'google', sourceDetail: 'google', channel: 'online' }),
    ];
    setup({ rows: google });
    await renderAdvanced(page(`&r=${google[0]!.id}`));
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const lines = within(table).getAllByRole('row').slice(1);
    expect(within(lines[0]!).getByText('Google · reserveringslink')).toBeInTheDocument();
    expect(within(lines[1]!).getByText('Google · kanaal onbekend')).toBeInTheDocument();
    // A block-B37 booking with detail "google" came through the link as well (DR-96).
    expect(within(lines[2]!).getByText('Google · reserveringslink')).toBeInTheDocument();
    expect(await screen.findByTestId('origin-google')).toHaveTextContent('Google · reserveringslink');
  });

  it('DR-191 (NM): a transferred booking says no confirmation was sent; the resend stays offered', async () => {
    const rows = [reservation(4, { time: '18:00', transferred: true }), reservation(5, { time: '18:30' })];
    setup({ rows });
    await renderAdvanced(page(`&r=${rows[0]!.id}`));
    expect(await screen.findByTestId('transferred')).toHaveTextContent('Overgezet: geen bevestiging verstuurd.');
  });

  it('DR-191 (BG): a blocked guest is marked "Geblokkeerde gast" in the list and in the reservation', async () => {
    const rows = [
      reservation(4, { time: '18:00', bookingStatus: 'request', seatId: null, assignment: null, guestBlocked: true }),
      reservation(5, { time: '18:30' }),
    ];
    setup({ rows });
    renderApp(page(`&r=${rows[0]!.id}`));
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const lines = within(table).getAllByRole('row').slice(1);
    expect(within(lines[0]!).getByTestId('row-guest-blocked')).toHaveTextContent('Geblokkeerde gast');
    expect(within(lines[1]!).queryByTestId('row-guest-blocked')).toBeNull();
    expect(await screen.findByTestId('guest-blocked')).toHaveTextContent('Geblokkeerde gast');
  });

  it('DR-191 (BG): no warning for a guest who is not blocked', async () => {
    const rows = [reservation(4, { time: '18:00' })];
    setup({ rows });
    await renderAdvanced(page(`&r=${rows[0]!.id}`));
    await screen.findByRole('table', { name: 'Reserveringen' });
    // The reservation is open (its tabs are shown) before the warning is looked for.
    await screen.findAllByRole('tab');
    expect(screen.queryByTestId('guest-blocked')).toBeNull();
    expect(screen.queryByTestId('row-guest-blocked')).toBeNull();
  });

  it('a walk-in the POS reported says so; a staff walk-in stays a walk-in (block B35; DR-99 c)', async () => {
    const rows = [
      reservation(4, { time: '18:00', source: 'walkin', sourceDetail: 'pos', channel: 'counter' }),
      reservation(5, { time: '18:30', source: 'walkin', sourceDetail: null, channel: 'counter' }),
    ];
    setup({ rows });
    renderApp(page());
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const lines = within(table).getAllByRole('row').slice(1);
    expect(within(lines[0]!).getByText('Walk-in · kassa')).toBeInTheDocument();
    expect(within(lines[1]!).getByText('Walk-in')).toBeInTheDocument();
  });

  it('the Occasion is shown and editable in the editor', async () => {
    const api = setup({
      rows,
      handlers: {
        [`PATCH ${BASE}/reservations/${rows[0]!.id}`]: () => result({ ...rows[0]!, occasion: 'Jubileum', version: 2 }),
      },
    });
    await renderAdvanced(page(`&r=${rows[0]!.id}`));
    const occasion = await screen.findByLabelText('Gelegenheid');
    expect(occasion).toHaveValue('Verjaardag');
    fireEvent.change(occasion, { target: { value: 'Jubileum' } });
    // FEAT-024 P5 (DR-161 b): typed text saves itself when the field is left.
    fireEvent.blur(occasion);
    await waitFor(() => expect(api.calls.some((c) => c.key.startsWith('PATCH'))).toBe(true));
    const call = api.calls.find((c) => c.key.startsWith('PATCH'))!;
    expect(call.body).toEqual({ version: 1, patch: { occasion: 'Jubileum' } });
  });
});

describe('the approved layout (register DR-27)', () => {
  it('the day opens as the time matrix; the list is one click away', async () => {
    setup({ rows: [reservation(1)] });
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}`);
    expect(await screen.findByRole('region', { name: 'Tijdmatrix' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Reserveringen' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lijst' }));
    expect(await screen.findByRole('table', { name: 'Reserveringen' })).toBeInTheDocument();
  });

  it('no panel until a reservation is opened; it opens as a dialog above the list and Escape closes it', async () => {
    setup({ rows: [reservation(1)] });
    renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Gast 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Gast 1' });
    expect(within(dialog).getByRole('heading', { level: 2 })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('table', { name: 'Reserveringen' })).toBeInTheDocument();
  });
});

describe('a new reservation', () => {
  it('a double click on save sends one change: one Idempotency-Key, which is also the request id (acceptance 3)', async () => {
    let release: () => void = () => undefined;
    const created = reservation(7, { guest: { name: 'Bakker', email: null, phone: null } });
    const api = setup({
      handlers: {
        [`POST ${BASE}/reservations`]: () =>
          new Promise((resolve) => {
            release = () => resolve(result(created));
          }),
      },
    });
    const { router } = renderApp(page());
    fireEvent.click((await screen.findAllByRole('button', { name: 'Reservering' }))[0]!);
    await openAllOptions();
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Bakker' } });
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).toHaveValue(`${DATE} 17:00`));
    const save = screen.getByRole('button', { name: 'Opslaan als reservering' });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    release();
    await screen.findByText('Reservering opgeslagen.');
    const posts = api.calls.filter((c) => c.key === `POST ${BASE}/reservations`);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toMatchObject({
      requestId: header(posts[0]!),
      date: DATE,
      time: '17:00',
      partySize: 2,
      seat: { type: 'zone', id: ZONE_KAMER },
      channel: 'counter',
      source: 'phone',
      bookingStatus: 'confirmed',
      guest: { name: 'Bakker' },
      language: 'nl',
    });
    await waitFor(() => expect(router.state.location.search).toContain(`r=${created.id}`));
  });

  it('DR-191 (NM-2): "no e-mail (transferred)" in the full form sends notifyGuest false; off again for the next booking', async () => {
    const rows: Reservation[] = [];
    const first = reservation(7, { guest: { name: 'Bakker', email: null, phone: null }, transferred: true });
    const second = reservation(8, { guest: { name: 'Visser', email: null, phone: null } });
    const api = setup({
      rows,
      handlers: {
        [`POST ${BASE}/reservations`]: () => {
          const created = rows.length === 0 ? first : second;
          rows.push(created);
          return result(created);
        },
      },
    });
    const { router } = renderApp(page('&r=new'));
    await openAllOptions();
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Bakker' } });
    const box = () => screen.getByRole('checkbox', { name: 'Geen mail sturen (overgezet)' });
    expect(box()).not.toBeChecked();
    fireEvent.click(box());
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).not.toHaveValue(''));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    await screen.findByText('Reservering opgeslagen.');
    const posts = () => api.calls.filter((c) => c.key === `POST ${BASE}/reservations`);
    expect(posts()).toHaveLength(1);
    expect(posts()[0]!.body).toMatchObject({ notifyGuest: false });

    // The saved booking opens; the checkbox is for a new booking only.
    await waitFor(() => expect(router.state.location.search).toContain(`r=${first.id}`));
    await openAdvanced();
    await screen.findByTestId('transferred');
    expect(screen.queryByRole('checkbox', { name: 'Geen mail sturen (overgezet)' })).toBeNull();

    // The next new booking starts with the box off; unticked, the field is left out.
    fireEvent.click(screen.getByRole('button', { name: 'Toevoegen' }));
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Visser' } });
    expect(box()).not.toBeChecked();
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).not.toHaveValue(''));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(Object.keys(posts()[1]!.body as object)).not.toContain('notifyGuest');
  });

  it('DR-191 (NM-2): unticked, the full form leaves notifyGuest out', async () => {
    const api = setup({ handlers: { [`POST ${BASE}/reservations`]: () => result(reservation(9)) } });
    renderApp(page('&r=new'));
    await openAllOptions();
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Jansen' } });
    expect(screen.getByRole('checkbox', { name: 'Geen mail sturen (overgezet)' })).not.toBeChecked();
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).not.toHaveValue(''));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    await screen.findByText('Reservering opgeslagen.');
    const [post] = api.calls.filter((c) => c.key === `POST ${BASE}/reservations`);
    expect(Object.keys(post!.body as object)).not.toContain('notifyGuest');
  });

  it('DR-191 (NM-2): an existing reservation has no "no e-mail (transferred)" checkbox', async () => {
    const rows = [reservation(4, { time: '18:00', occasion: 'Verjaardag' })];
    setup({ rows });
    await renderAdvanced(page(`&r=${rows[0]!.id}`));
    expect(await screen.findByLabelText('Gelegenheid')).toHaveValue('Verjaardag');
    expect(screen.queryByRole('checkbox', { name: 'Geen mail sturen (overgezet)' })).toBeNull();
  });

  it('needs a name before anything is sent', async () => {
    const api = setup();
    renderApp(page('&r=new'));
    await openAllOptions();
    fireEvent.click(await screen.findByRole('button', { name: 'Opslaan als reservering' }));
    expect(await screen.findByText('Vul de naam van de gast in.')).toBeInTheDocument();
    expect(api.count(`POST ${BASE}/reservations`)).toBe(0);
  });

  it('an ambiguous autumn time shows both occurrences inline; the chosen one is sent (acceptance 7)', async () => {
    const bodies: Record<string, unknown>[] = [];
    const api = setup({
      handlers: {
        [`POST ${BASE}/reservations`]: (body) => {
          bodies.push(body as Record<string, unknown>);
          if (bodies.length === 1) {
            return {
              status: 422,
              body: {
                error: {
                  type: 'validation',
                  code: 'ambiguous-local-time',
                  message: 'x',
                  details: [{ field: 'time', code: 'ambiguous-local-time' }],
                  options: [
                    { occurrence: 'first', at: '2026-10-25T00:30:00.000Z', offsetMinutes: 120 },
                    { occurrence: 'second', at: '2026-10-25T01:30:00.000Z', offsetMinutes: 60 },
                  ],
                },
              },
            };
          }
          return result(reservation(8));
        },
      },
    });
    renderApp(page('&r=new'));
    await openAllOptions();
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Nacht' } });
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).not.toHaveValue(''));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    expect(await screen.findByText(/komt die nacht twee keer voor/)).toBeInTheDocument();
    const first = screen.getByRole('button', { name: /de eerste keer \(zomertijd, UTC\+2\)/ });
    expect(first).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /de tweede keer \(wintertijd, UTC\+1\)/ }));
    await screen.findByText('Reservering opgeslagen.');
    expect(bodies[1]).toMatchObject({ occurrence: 'second' });
    const [a, b] = api.calls.filter((c) => c.key === `POST ${BASE}/reservations`);
    expect(header(a!)).not.toBe(header(b!));
  });

  it('a soft limit can be waived with a reason by someone with reservation.overbook', async () => {
    const bodies: Record<string, unknown>[] = [];
    setup({
      handlers: {
        [`POST ${BASE}/reservations`]: (body) => {
          bodies.push(body as Record<string, unknown>);
          return bodies.length === 1
            ? error(422, 'VALIDATION_FAILED', [{ field: 'time', code: 'service-cap' }])
            : result(reservation(9));
        },
      },
    });
    renderApp(page('&r=new'));
    await openAllOptions();
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Groot' } });
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).not.toHaveValue(''));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    expect(await screen.findByText('Deze dienst zit vol.')).toBeInTheDocument();
    const anyway = screen.getByRole('button', { name: 'Toch boeken' });
    expect(anyway).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reden om toch te boeken'), { target: { value: 'Vaste gast' } });
    fireEvent.click(anyway);
    await screen.findByText('Reservering opgeslagen.');
    expect(bodies[1]).toMatchObject({ override: { codes: ['service-cap'], reason: 'Vaste gast' } });
  });
});

describe('a refused change (acceptance 2)', () => {
  it('says why and leaves the reservation as it was', async () => {
    const r = reservation(1, { seatId: K1 });
    setup({
      rows: [r],
      handlers: {
        [`PATCH ${BASE}/reservations/${r.id}`]: () =>
          error(422, 'VALIDATION_FAILED', [{ field: 'seatId', code: 'too-small' }]),
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    const party = await screen.findByLabelText(/^Personen/);
    fireEvent.change(party, { target: { value: '6' } });
    // FEAT-024 P5: the change saves itself when the field is left; the refusal says why.
    fireEvent.blur(party);
    // DR-210: which tables go with it is asked at once; closed without an answer, the refusal is still there.
    const all = await screen.findByRole('dialog', { name: 'Tafel kiezen' });
    expect(within(all).getByText('4 plaatsen voor 6 gasten')).toBeInTheDocument();
    fireEvent.click(within(all).getByRole('button', { name: 'Sluiten' }));
    expect(await screen.findByText('Deze tafel is te klein voor dit gezelschap.')).toBeInTheDocument();
    expect(screen.getByText('Niet opgeslagen')).toBeInTheDocument();
    const row = within(screen.getByRole('table', { name: 'Reserveringen' })).getAllByRole('row')[1]!;
    expect(within(row).getAllByRole('cell')[2]).toHaveTextContent('2');
    expect(screen.getByRole('heading', { level: 2, name: 'Gast 1' }).nextSibling).toHaveTextContent('2 gasten');
    // Undoing the change brings the form back to what the server has.
    fireEvent.click(screen.getByRole('button', { name: 'Wijziging terugdraaien' }));
    expect(screen.getByLabelText(/^Personen/)).toHaveValue(2);
  });

  it('a stale version is shown and everything is read again', async () => {
    const r = reservation(1);
    const api = setup({
      rows: [r],
      handlers: { [`POST ${BASE}/reservations/${r.id}/cancel`]: () => error(409, 'STALE_VERSION') },
    });
    renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Annuleren: Gast 1' }));
    expect((await screen.findAllByText(/intussen gewijzigd/)).length).toBeGreaterThan(0);
    await waitFor(() => expect(api.count(`GET ${BASE}/reservations`)).toBeGreaterThan(1));
  });
});

describe('Floor Staff (acceptance 5)', () => {
  it('see the day with visit actions only; no create, change, cancel or no-show controls', async () => {
    const r = reservation(1);
    const api = setup({
      rows: [r],
      permissions: FLOOR_STAFF,
      handlers: {
        [`POST ${BASE}/reservations/${r.id}/visit`]: () => ok({ ...r, visitStatus: 'arrived', version: 2 }),
      },
    });
    renderApp(page());
    await screen.findByRole('table', { name: 'Reserveringen' });
    expect(screen.queryByRole('button', { name: 'Reservering' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Annuleren: Gast 1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'No-show: Gast 1' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aangekomen: Gast 1' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/reservations/${r.id}/visit`)).toBe(1));
    expect(api.calls.find((c) => c.key.endsWith('/visit'))!.body).toEqual({ visitStatus: 'arrived', version: 1 });
    // The editor is read-only, with the visit action.
    fireEvent.click(screen.getByRole('button', { name: 'Gast 1' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Gast 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Wijzigen' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Geavanceerd' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Wijzigingen opslaan' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Personen/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Meer acties' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Historie' })).not.toBeInTheDocument();
  });

  it('see the service view too', async () => {
    setup({ rows: [reservation(1)], permissions: FLOOR_STAFF });
    renderApp(page('&mode=service&svc=0'));
    expect(await screen.findByRole('table', { name: 'Reserveringen' })).toHaveTextContent('Gast 1');
  });
});

describe('status actions in the editor', () => {
  it('cancelling says so once: the seats asked for the cancelled booking are not a conflict', async () => {
    const r = reservation(1);
    let cancelled = false;
    const api = setup({
      handlers: {
        [`GET ${BASE}/reservations`]: () =>
          ok({ items: [cancelled ? { ...r, bookingStatus: 'cancelled', version: 2 } : r] }),
        [`POST ${BASE}/assignments/feasible`]: () =>
          cancelled ? error(409, 'INVALID_TRANSITION') : ok({ reservationId: r.id, items: [], reasons: [] }),
        [`POST ${BASE}/reservations/${r.id}/cancel`]: () => {
          cancelled = true;
          return ok({ ...r, bookingStatus: 'cancelled', version: 2 });
        },
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Meer acties' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/assignments/feasible`)).toBeGreaterThan(0));
    const before = api.count(`POST ${BASE}/assignments/feasible`);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Annuleren' }));
    await screen.findByText('Reservering geannuleerd.');
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(api.count(`POST ${BASE}/assignments/feasible`)).toBeGreaterThan(before);
    expect(screen.queryByText(/Iemand anders heeft dit intussen gewijzigd/)).not.toBeInTheDocument();
    expect(api.count(`POST ${BASE}/assignments/feasible`)).toBeLessThan(before + 3);
  });

  it('cancel and restore through the menu; a request is confirmed', async () => {
    const cancelled = reservation(1, { bookingStatus: 'cancelled', version: 2 });
    const request = reservation(2, { bookingStatus: 'request' });
    const api = setup({
      rows: [cancelled, request],
      handlers: {
        [`POST ${BASE}/reservations/${cancelled.id}/restore`]: () =>
          result({ ...cancelled, bookingStatus: 'confirmed' }),
        [`POST ${BASE}/reservations/${request.id}/confirm`]: () => result({ ...request, bookingStatus: 'confirmed' }),
      },
    });
    const { router } = await renderAdvanced(page(`&r=${cancelled.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Meer acties' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Terugzetten naar bevestigd' }));
    await screen.findByText('Reservering teruggezet.');
    expect(api.calls.find((c) => c.key.endsWith('/restore'))!.body).toEqual({ version: 2 });
    await router.navigate(page(`&r=${request.id}`));
    // Another reservation starts with the simple panel again.
    await openAdvanced();
    fireEvent.click(await screen.findByRole('button', { name: 'Meer acties' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Aanvraag bevestigen' }));
    await screen.findByText('Aanvraag bevestigd.');
  });

  it('the history tab lists what happened with old → new values and who did it, by name (FEAT-016 item 9)', async () => {
    const r = reservation(1);
    const api = setup({
      rows: [r],
      permissions: [...ALL_PERMISSIONS, 'audit.activity_read'],
      handlers: {
        [`GET /orgs/${ORG}/locations/${LOC_A}/activity`]: () =>
          ok({
            items: [
              {
                id: '0192f0a0-0000-7000-8000-000000000a01',
                occurredAt: '2026-09-21T10:00:00.000Z',
                action: 'reservation.update',
                kinds: ['time', 'other'],
                actor: {
                  type: 'staff',
                  id: '0192f0a0-0000-7000-8000-0000000000d1',
                  name: 'Mila Manager',
                  via: null,
                  viaHq: false,
                },
                reservation: null,
                changes: [
                  { field: 'partySize', from: 2, to: 4 },
                  { field: 'note', from: null, to: null },
                ],
              },
              {
                id: '0192f0a0-0000-7000-8000-000000000a02',
                occurredAt: '2026-09-21T09:00:00.000Z',
                action: 'reservation.create',
                kinds: ['new'],
                // Block B22c (register DR-75 b): made by HQ.
                actor: {
                  type: 'staff',
                  id: '0192f0a0-0000-7000-8000-0000000000d2',
                  name: 'Marco de Vries',
                  via: null,
                  viaHq: true,
                },
                reservation: null,
                changes: [{ field: 'source', from: null, to: 'phone' }],
              },
            ],
            nextCursor: null,
          }),
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('tab', { name: 'Historie' }));
    expect(await screen.findByText('Groepsgrootte gewijzigd')).toBeInTheDocument();
    expect(screen.getByText('personen 2 → 4 · notitie gewijzigd · jij')).toBeInTheDocument();
    expect(screen.getByText('via Telefoon · Marco de Vries · via het hoofdkantoor')).toBeInTheDocument();
    const call = vi
      .mocked(fetch)
      .mock.calls.map(([input]) => String(input))
      .find((url) => url.includes('/activity'))!;
    expect(new URL(call, 'http://localhost').searchParams.get('reservation')).toBe(r.id);
    expect(api.count(`GET /orgs/${ORG}/audit`)).toBe(0);
  });

  it('your own entry made through head office says "jij" and keeps "via het hoofdkantoor"', async () => {
    const r = reservation(1);
    setup({
      rows: [r],
      permissions: [...ALL_PERMISSIONS, 'audit.activity_read'],
      handlers: {
        [`GET /orgs/${ORG}/locations/${LOC_A}/activity`]: () =>
          ok({
            items: [
              {
                id: '0192f0a0-0000-7000-8000-000000000a03',
                occurredAt: '2026-09-21T11:00:00.000Z',
                action: 'reservation.lock',
                kinds: ['table'],
                actor: {
                  type: 'staff',
                  id: '0192f0a0-0000-7000-8000-0000000000d1',
                  name: 'Mila Manager',
                  via: null,
                  viaHq: true,
                },
                reservation: null,
                changes: [],
              },
            ],
            nextCursor: null,
          }),
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('tab', { name: 'Historie' }));
    expect(await screen.findByText('Tafel vastgezet')).toBeInTheDocument();
    expect(screen.getByText('jij · via het hoofdkantoor')).toBeInTheDocument();
  });
});

describe('the time matrix', () => {
  it('shows a lane per table with its bookings; a click on an empty slot starts a reservation there', async () => {
    setup({ rows: [reservation(1, { time: '19:00' })] });
    const { router } = renderApp(page('&view=matrix'));
    const block = await screen.findByRole('button', { name: 'Gast 1, 19:00, 2 gasten' });
    // The matrix starts at 17:00 (the first service): 19:00 is two hours = eight columns of 64 px.
    expect(block.style.left).toBe(`${8 * 64}px`);
    const lane = screen.getByLabelText('Tafel K2, 4 plaatsen');
    lane.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.click(lane, { clientX: 64 * 8 + 10 });
    await waitFor(() => expect(router.state.location.search).toContain('r=new'));
    expect(await screen.findByLabelText(/^Tijd\*?$/)).toHaveValue(`${DATE} 19:00`);
    expect(screen.getByRole('button', { name: /^Tafel K2 Wijzig/ })).toBeInTheDocument();
  });

  it('a zone folds and unfolds on a click on its bar; the other zone stays (register DR-127)', async () => {
    setup({ rows: [reservation(1, { time: '19:00' })] });
    renderApp(page('&view=matrix'));
    const kamer = await screen.findByRole('button', { name: 'Kamer', expanded: true });
    fireEvent.click(kamer);
    expect(kamer).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Tafel K1, 4 plaatsen')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gast 1, 19:00, 2 gasten' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Tafel S1, 2 plaatsen')).toBeInTheDocument();
    fireEvent.click(kamer.closest('.mx-zone')!);
    expect(screen.getByLabelText('Tafel K1, 4 plaatsen')).toBeInTheDocument();
  });

  it('a search shows every zone, so a match is never hidden; the fold returns afterwards', async () => {
    setup({ rows: [reservation(1, { time: '19:00' })] });
    renderApp(page('&view=matrix'));
    fireEvent.click(await screen.findByRole('button', { name: 'Kamer', expanded: true }));
    // FEAT-024 P2: the search opens from its icon.
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    fireEvent.click(screen.getByRole('button', { name: /gast of/i }));
    const search = screen.getByRole('searchbox', { name: /gast of/i });
    fireEvent.change(search, { target: { value: 'Gast 1' } });
    expect(await screen.findByRole('button', { name: 'Gast 1, 19:00, 2 gasten' })).toBeInTheDocument();
    fireEvent.change(search, { target: { value: '' } });
    expect(await screen.findByRole('button', { name: 'Kamer', expanded: false })).toBeInTheDocument();
  });

  it('the zone of an opened reservation unfolds', async () => {
    setup({ rows: [reservation(1, { time: '19:00' })] });
    const { router } = renderApp(page('&view=matrix'));
    fireEvent.click(await screen.findByRole('button', { name: 'Kamer', expanded: true }));
    await act(() => router.navigate(`${page('&view=matrix')}&r=${reservation(1).id}`));
    expect(await screen.findByLabelText('Tafel K1, 4 plaatsen')).toBeInTheDocument();
  });

  it('with one zone shown its bar does not fold', async () => {
    setup({ rows: [reservation(1, { time: '19:00' })] });
    renderApp(page(`&view=matrix&zone=${floor().zones[0]!.id}`));
    expect(await screen.findByLabelText('Tafel K1, 4 plaatsen')).toBeInTheDocument();
    expect(screen.queryByRole('button', { expanded: true, name: 'Kamer' })).not.toBeInTheDocument();
  });
});

// ZC item 6: a request with an open time proposal says so in the list and in the matrix.
describe('a request with a proposed time', () => {
  const rows = [
    reservation(1, {
      time: '19:00',
      bookingStatus: 'request',
      proposal: { date: DATE, time: '20:30', startAt: `${DATE}T18:30:00.000Z` },
    }),
    reservation(2, { time: '21:00', bookingStatus: 'request' }),
  ];

  it('the list marks it "Voorgesteld", with the proposed time; a request without one has no mark', async () => {
    setup({ rows });
    renderApp(page());
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const [withProposal, without] = within(table).getAllByRole('row').slice(1);
    const badge = within(withProposal!).getByText('Voorgesteld');
    expect(badge).toHaveAttribute('title', `Voorgesteld: ${DATE} 20:30`);
    expect(within(without!).queryByText('Voorgesteld')).toBeNull();
  });

  it('the matrix marks its block "Voorgesteld", with the proposed time; a request without one has no mark', async () => {
    setup({ rows });
    renderApp(page('&view=matrix'));
    const block = await screen.findByRole('button', { name: /^Gast 1, 19:00/ });
    const badge = within(block).getByText('Voorgesteld');
    expect(badge).toHaveAttribute('title', `Voorgesteld: ${DATE} 20:30`);
    expect(block).toHaveAccessibleName(expect.stringContaining(`Voorgesteld: ${DATE} 20:30`));
    const other = screen.getByRole('button', { name: /^Gast 2, 21:00/ });
    expect(within(other).queryByText('Voorgesteld')).toBeNull();
    expect(other.getAttribute('aria-label')).not.toContain('Voorgesteld');
  });
});

// ZC item 6: the mark stands only while the reservation is an open request (as the guest's manage page decides);
// a proposal whose time has passed keeps it, so staff follow up; once confirmed or cancelled it goes.
describe('the proposed-time mark follows the open request', () => {
  const proposal = { date: DATE, time: '20:30', startAt: `${DATE}T18:30:00.000Z` };
  const rows = [
    reservation(1, { time: '18:00', bookingStatus: 'confirmed', proposal }),
    reservation(2, { time: '19:00', bookingStatus: 'cancelled', proposal }),
    reservation(3, {
      time: '21:00',
      bookingStatus: 'request',
      proposal: { date: '2026-09-21', time: '12:00', startAt: '2026-09-21T10:00:00.000Z' },
    }),
  ];

  it('the list marks only the open request, also when its proposal lies in the past', async () => {
    setup({ rows });
    renderApp(page());
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const lines = within(table).getAllByRole('row').slice(1);
    const line = (name: string) => lines.find((l) => within(l).queryByRole('button', { name }))!;
    expect(lines).toHaveLength(3);
    expect(within(line('Gast 1')).queryByText('Voorgesteld')).toBeNull();
    expect(within(line('Gast 2')).queryByText('Voorgesteld')).toBeNull();
    expect(within(line('Gast 3')).getByText('Voorgesteld')).toHaveAttribute('title', 'Voorgesteld: 2026-09-21 12:00');
  });

  it('the matrix marks only the open request, in the pill and in the name', async () => {
    setup({ rows });
    renderApp(page('&view=matrix'));
    const open = await screen.findByRole('button', { name: /^Gast 3, 21:00/ });
    expect(within(open).getByText('Voorgesteld')).toBeInTheDocument();
    const confirmed = screen.getByRole('button', { name: /^Gast 1, 18:00/ });
    expect(within(confirmed).queryByText('Voorgesteld')).toBeNull();
    expect(confirmed.getAttribute('aria-label')).not.toContain('Voorgesteld');
    expect(confirmed.getAttribute('title')).not.toContain('Voorgesteld');
    for (const block of screen.queryAllByRole('button', { name: /^Gast 2,/ })) {
      expect(within(block).queryByText('Voorgesteld')).toBeNull();
      expect(block.getAttribute('aria-label')).not.toContain('Voorgesteld');
    }
  });
});

describe('English (acceptance 9)', () => {
  it('the whole screen follows the user language', async () => {
    setup({ rows: [reservation(1, { occasion: 'Birthday' })], locale: 'en' });
    renderApp(page());
    expect(await screen.findByRole('heading', { level: 1, name: 'Reservations' })).toBeInTheDocument();
    // One create button: the empty side panel with a second one is gone (the editor is a slide-over).
    expect(screen.getAllByRole('button', { name: 'Reservation' })).toHaveLength(1);
    expect(await screen.findByRole('columnheader', { name: 'Guest' })).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gast 1' }));
    await openAdvanced();
    expect(await screen.findByLabelText('Occasion')).toHaveValue('Birthday');
    // FEAT-024 P5: no Save button — a saved reservation saves each change itself.
    expect(screen.getByText('All changes saved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });
});

describe('reservation types (block B29; FEAT-003 C5, C9–C12)', () => {
  const LUNCH = '0192f0a0-0000-7000-8000-00000000c001';
  const BORREL = '0192f0a0-0000-7000-8000-00000000c002';
  const OLD = '0192f0a0-0000-7000-8000-00000000c003';
  const type = (id: string, name: string, colour: string, active = true, position = 0) => ({
    id,
    name,
    colour,
    active,
    position,
    usage: 1,
    version: 1,
    translations: {},
    availability: { zoneIds: [], days: [] },
    visibility: 'public' as const,
  });
  const types = [
    type(LUNCH, 'Lunch', '#A8761F'),
    type(BORREL, 'Borrel', '#4D8A8C', true, 1),
    type(OLD, 'Proeverij', '#8A5A7A', false, 2),
  ];
  const rows = [
    reservation(1, { time: '18:00', reservationTypeId: LUNCH }),
    reservation(2, { time: '18:30', reservationTypeId: LUNCH }),
    reservation(3, { time: '19:00', reservationTypeId: BORREL }),
    reservation(4, { time: '19:30' }),
    reservation(5, { time: '20:00', reservationTypeId: LUNCH, bookingStatus: 'cancelled' }),
  ];
  const withTypes = (extra: Record<string, Handler> = {}) =>
    setup({ rows, handlers: { [`GET ${BASE}/reservation-types`]: () => ok({ items: types }), ...extra } });

  it('the list shows the type name with its colour; the day counts per type filter the list', async () => {
    withTypes();
    renderApp(page());
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    // FEAT-014 item 2: the counts per type are in the Filters menu, no longer a row above the list.
    expect(screen.queryByRole('group', { name: 'Reserveringen per type' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    const bar = screen.getByRole('group', { name: 'Meer opties' });
    // Cancelled bookings are not counted, as in the period report; a switched-off type without bookings is hidden.
    expect(within(bar).getByRole('button', { name: /Lunch 2/ })).toBeVisible();
    expect(within(bar).getByRole('button', { name: /Borrel 1/ })).toBeVisible();
    expect(within(bar).getByRole('button', { name: /Geen type 1/ })).toBeVisible();
    expect(within(bar).queryByRole('button', { name: /Proeverij/ })).toBeNull();
    const first = within(table).getAllByRole('row')[1]!;
    expect(first).toHaveTextContent('Lunch');
    expect(first).toHaveClass('typed');
    expect(first.style.getPropertyValue('--tc')).toBe('#A8761F');

    fireEvent.click(within(bar).getByRole('button', { name: /Borrel 1/ }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(2));
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('19:00');
    fireEvent.click(within(bar).getByRole('button', { name: /Geen type 1/ }));
    await waitFor(() => expect(within(table).getAllByRole('row')[1]).toHaveTextContent('19:30'));
    fireEvent.click(within(bar).getByRole('button', { name: /Geen type 1/ }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(6));
  });

  it('without any type the screen is as before: no counts, no type field choice', async () => {
    setup({ rows: [reservation(1)] });
    await renderAdvanced(page(`&r=${reservation(1).id}`));
    await screen.findByRole('table', { name: 'Reserveringen' });
    fireEvent.click(screen.getByRole('button', { name: /^Meer opties/ }));
    expect(within(screen.getByRole('group', { name: 'Meer opties' })).queryByText('Type')).toBeNull();
    expect(await screen.findByText(/Nog geen reserveringstypes/)).toBeVisible();
  });

  it('the editor chooses a type or none; only the change is sent', async () => {
    const api = withTypes({
      [`PATCH ${BASE}/reservations/${rows[3]!.id}`]: () =>
        result({ ...rows[3]!, reservationTypeId: BORREL, version: 2 }),
      [`PATCH ${BASE}/reservations/${rows[0]!.id}`]: () => result({ ...rows[0]!, reservationTypeId: null, version: 2 }),
    });
    await renderAdvanced(page(`&r=${rows[3]!.id}`));
    const group = await screen.findByRole('group', { name: 'Type' });
    expect(within(group).getByRole('button', { name: 'Geen type' })).toHaveAttribute('aria-pressed', 'true');
    // A switched-off type is not offered for a reservation that does not carry it.
    expect(within(group).queryByRole('button', { name: /Proeverij/ })).toBeNull();
    // FEAT-024 P5: a choice saves itself at once.
    fireEvent.click(within(group).getByRole('button', { name: 'Borrel' }));
    await waitFor(() => expect(api.calls.some((c) => c.key.startsWith('PATCH'))).toBe(true));
    expect(api.calls.find((c) => c.key.startsWith('PATCH'))!.body).toEqual({
      version: 1,
      patch: { reservationTypeId: BORREL },
    });
  });

  it('FEAT-020: a type is not offered on a day it leaves out; a refused rule is named and can be overridden', async () => {
    const BRUNCH = '0192f0a0-0000-7000-8000-00000000c004';
    const SERRE = '0192f0a0-0000-7000-8000-00000000c005';
    const limited = [
      ...types,
      {
        ...type(BRUNCH, 'Brunch', '#5B7290', true, 3),
        availability: { zoneIds: [], days: [6, 7].map((weekday) => ({ weekday, from: null, until: null })) },
      },
      { ...type(SERRE, 'Serre-diner', '#3E8E5A', true, 4), availability: { zoneIds: [ZONE_SERRE], days: [] } },
    ];
    const target = rows[3]!;
    let call = 0;
    const api = setup({
      rows,
      handlers: {
        [`GET ${BASE}/reservation-types`]: () => ok({ items: limited }),
        [`PATCH ${BASE}/reservations/${target.id}`]: () => {
          call += 1;
          return call === 1
            ? error(422, 'VALIDATION_FAILED', [{ field: 'zoneId', code: 'type-zone' }])
            : result({ ...target, reservationTypeId: SERRE, version: 2 });
        },
      },
    });
    await renderAdvanced(page(`&r=${target.id}`));
    const group = await screen.findByRole('group', { name: 'Type' });
    // DATE is a Tuesday: the weekend brunch is not offered (AC-1).
    expect(within(group).queryByRole('button', { name: /Brunch/ })).toBeNull();
    fireEvent.click(within(group).getByRole('button', { name: /Serre-diner/ }));
    expect(await screen.findByText('Dit reserveringstype is in deze zone niet te reserveren.')).toBeVisible();
    expect(screen.getByText('Serre-diner is te reserveren: in Serre.')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Reden om toch te boeken'), { target: { value: 'Gast wil binnen zitten' } });
    fireEvent.click(screen.getByRole('button', { name: 'Toch boeken' }));
    await waitFor(() => expect(api.calls.filter((c) => c.key.startsWith('PATCH'))).toHaveLength(2));
    const sent = api.calls.filter((c) => c.key.startsWith('PATCH')).at(-1)!.body as {
      patch: { override?: { codes: string[] } };
    };
    expect(sent.patch.override?.codes).toEqual(['type-zone']);
  });

  it('a reservation keeps a switched-off type, marked as off', async () => {
    const kept = reservation(6, { reservationTypeId: OLD });
    setup({ rows: [kept], handlers: { [`GET ${BASE}/reservation-types`]: () => ok({ items: types }) } });
    await renderAdvanced(page(`&r=${kept.id}`));
    const group = await screen.findByRole('group', { name: 'Type' });
    expect(within(group).getByRole('button', { name: /Proeverij \(uit\)/ })).toHaveAttribute('aria-pressed', 'true');
  });
});
