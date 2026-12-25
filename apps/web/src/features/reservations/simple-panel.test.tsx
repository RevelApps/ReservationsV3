import { ATTACHMENT_LIMITS, type Reservation, type WaitlistEntry } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import {
  ALL_PERMISSIONS,
  DATE,
  FLOOR_STAFF,
  floor,
  operationalDay,
  reservation,
} from '../../test/reservation-fixtures';

// The simple panel and the guests who wait for an answer (owner of De Koncurrent, 2026-12-23): staff see
// only what they need; the rest is behind "Advanced", for who manages the location.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const page = (query = '') => `/l/${LOC_A}/reservations?date=${DATE}&view=list${query}`;
const result = (r: Reservation) => ok({ reservation: r, overridden: [] });
const HOST = ALL_PERMISSIONS.filter((p) => p !== 'settings.modify');
const entry = (over: Partial<WaitlistEntry> = {}): WaitlistEntry => ({
  id: '0192f0a0-0000-7000-8000-00000000e001',
  locationId: LOC_A,
  businessDate: DATE,
  name: 'Van Dam',
  phone: '+31612345676',
  email: null,
  language: 'nl',
  partySize: 4,
  wantedTime: '18:30',
  quotedMinutes: null,
  priority: 'normal',
  note: 'Notenallergie',
  status: 'waiting',
  offer: null,
  reservationId: null,
  version: 3,
  createdAt: '2026-09-21T09:00:00.000Z',
  closedAt: null,
  ...over,
});

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function setup(rows: Reservation[], permissions: string[], handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: rows }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    ...handlers,
  });
}

describe('the simple reservation panel', () => {
  it('staff see the facts, the remark and the next step; no tabs and no way to the full editor', async () => {
    const r = reservation(1, { note: 'Kinderstoel nodig' });
    setup([r], HOST);
    renderApp(page(`&r=${r.id}`));
    const panel = await screen.findByRole('region', { name: 'Gast 1' });
    expect(within(panel).getByText('Kinderstoel nodig')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Aangekomen' })).toBeInTheDocument();
    expect(within(panel).queryByRole('tab')).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Geavanceerd' })).toBeNull();
    expect(within(panel).queryByText('Factuurgegevens')).toBeNull();
  });

  const pdf = {
    id: '0192f0a0-0000-7000-8000-00000000f001',
    reservationId: reservation(1, {}).id,
    sha256: 'a'.repeat(64),
    filename: 'offerte.pdf',
    contentType: 'application/pdf',
    sizeBytes: 1000,
    scanStatus: 'clean',
    uploadedBy: null,
    createdAt: '2026-09-21T09:00:00.000Z',
  };
  it('DR-205: staff see the files of a reservation and open one, but add none', async () => {
    const r = reservation(1, { attachmentCount: 1 });
    setup([r], HOST, {
      [`GET ${BASE}/reservations/${r.id}/attachments`]: () =>
        ok({ items: [pdf], limits: ATTACHMENT_LIMITS, locationBytes: 1000 }),
      [`GET ${BASE}/attachments/${pdf.id}/link`]: () =>
        ok({ url: `${BASE}/attachments/${pdf.id}/content?token=123.abc`, expiresAt: '2026-09-21T09:05:00.000Z' }),
    });
    renderApp(page(`&r=${r.id}`));
    const files = await screen.findByTestId('reservation-files');
    fireEvent.click(await within(files).findByRole('button', { name: /^offerte\.pdf Bekijken/ }));
    expect(await within(files).findByTitle('offerte.pdf')).toBeInTheDocument();
    expect(files.querySelector('input[type="file"]')).toBeNull();
  });

  it('DR-205: without files staff see nothing; who manages the location adds one on the card', async () => {
    const r = reservation(1, {});
    setup([r], HOST);
    const first = renderApp(page(`&r=${r.id}`));
    await screen.findByRole('region', { name: 'Gast 1' });
    expect(screen.queryByTestId('reservation-files')).toBeNull();
    first.unmount();
    let sent = false;
    setup([r], ALL_PERMISSIONS, {
      [`POST ${BASE}/reservations/${r.id}/attachments`]: () => {
        sent = true;
        return ok({ attachment: pdf, duplicate: false });
      },
      [`GET ${BASE}/reservations/${r.id}/attachments`]: () =>
        ok({ items: sent ? [pdf] : [], limits: ATTACHMENT_LIMITS, locationBytes: 1000 }),
    });
    renderApp(page(`&r=${r.id}`));
    const files = await screen.findByTestId('reservation-files');
    fireEvent.change(files.querySelector('input[type="file"]')!, {
      target: { files: [new File(['x'], 'offerte.pdf', { type: 'application/pdf' })] },
    });
    expect(await within(files).findByText('offerte.pdf')).toBeInTheDocument();
  });

  it('a booking through Google says so; another source stays quiet (FEAT-009 § 5 item 4)', async () => {
    const r = reservation(1, { note: null, source: 'google', sourceDetail: 'link', channel: 'online' });
    const other = reservation(2, { note: null });
    setup([r, other], HOST);
    const view = renderApp(page(`&r=${r.id}`));
    expect(await screen.findByTestId('origin-google')).toHaveTextContent('Google · reserveringslink');
    view.unmount();
    renderApp(page(`&r=${other.id}`));
    expect(await screen.findByRole('region', { name: 'Gast 2' })).toBeInTheDocument();
    expect(screen.queryByTestId('origin-google')).toBeNull();
  });

  it('who manages the location opens the full editor and goes back', async () => {
    const r = reservation(1);
    setup([r], ALL_PERMISSIONS);
    renderApp(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Geavanceerd' }));
    expect(screen.getByRole('button', { name: 'Bijlagen' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Factuurgegevens' }));
    expect(await screen.findByLabelText('Naam (bedrijf)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Eenvoudig' }));
    expect(await screen.findByRole('button', { name: 'Geavanceerd' })).toBeInTheDocument();
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('Change shows the fields; one more guest is saved at once and cancelling asks first', async () => {
    const r = reservation(1, { partySize: 2 });
    const api = setup([r], HOST, {
      [`PATCH ${BASE}/reservations/${r.id}`]: () => result({ ...r, partySize: 3, version: 2 }),
      [`POST ${BASE}/reservations/${r.id}/cancel`]: () => result({ ...r, bookingStatus: 'cancelled', version: 3 }),
    });
    renderApp(page(`&r=${r.id}`));
    expect(await screen.findByRole('button', { name: 'Wijzigen' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Tijd')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Wijzigen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Eén persoon meer' }));
    await waitFor(() => expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith('PATCH'))!.body).toEqual({ version: 1, patch: { partySize: 3 } });
    fireEvent.click(screen.getByRole('button', { name: 'Annuleren' }));
    expect(api.count(`POST ${BASE}/reservations/${r.id}/cancel`)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Ja, annuleren' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/reservations/${r.id}/cancel`)).toBe(1));
  });

  it('a large party is typed at once and saved once, when the field is left', async () => {
    const r = reservation(1, { partySize: 2, seatId: null });
    const api = setup([r], HOST, {
      [`PATCH ${BASE}/reservations/${r.id}`]: () => result({ ...r, partySize: 15, version: 2 }),
    });
    renderApp(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Wijzigen' }));
    const party = screen.getByRole('textbox', { name: 'Personen' });
    // A phone that leaves the cursor behind the number: the first digit still starts a new one.
    fireEvent.input(party, { target: { value: '21' }, data: '1' });
    expect(party).toHaveValue('1');
    fireEvent.input(party, { target: { value: '15' }, data: '5' });
    expect(party).toHaveValue('15');
    expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(0);
    fireEvent.blur(party);
    await waitFor(() => expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith('PATCH'))!.body).toMatchObject({
      version: 1,
      patch: { partySize: 15 },
    });
  });

  it('+ after typing counts on from the typed number, also while the field keeps the focus', async () => {
    const r = reservation(1, { partySize: 2, seatId: null });
    let saved = r;
    const api = setup([r], HOST, {
      [`PATCH ${BASE}/reservations/${r.id}`]: (body) => {
        const { patch } = body as { patch: { partySize: number } };
        saved = { ...saved, partySize: patch.partySize, version: saved.version + 1 };
        return result(saved);
      },
    });
    renderApp(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Wijzigen' }));
    const party = screen.getByRole('textbox', { name: 'Personen' });
    fireEvent.change(party, { target: { value: '15' } });
    expect(party).toHaveValue('15');
    // An iPhone leaves the field focused when a button is tapped: no blur comes first.
    fireEvent.click(screen.getByRole('button', { name: 'Eén persoon meer' }));
    expect(party).toHaveValue('16');
    await waitFor(() => expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith('PATCH'))!.body).toMatchObject({ patch: { partySize: 16 } });
    // The next digit starts a new number again, and an empty field keeps the last one.
    fireEvent.input(party, { target: { value: '168' }, data: '8' });
    expect(party).toHaveValue('8');
    fireEvent.input(party, { target: { value: '' } });
    expect(party).toHaveValue('');
    fireEvent.blur(party);
    expect(party).toHaveValue('8');
  });

  it('Floor Staff read it and mark the arrival; they change and cancel nothing', async () => {
    const r = reservation(1);
    setup([r], FLOOR_STAFF);
    renderApp(page(`&r=${r.id}`));
    expect(await screen.findByRole('button', { name: 'Aangekomen' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Wijzigen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Annuleren' })).toBeNull();
  });
});

describe('the guests who wait for an answer', () => {
  it('lights up with the requests and the waiting list of the day; accepting keeps the remark', async () => {
    const request = reservation(2, { bookingStatus: 'request', partySize: 14 });
    const booked = reservation(3, { note: null });
    const api = setup([reservation(1), request], HOST, {
      [`GET ${BASE}/waitlist`]: () => ok({ items: [entry(), entry({ id: booked.id, status: 'booked' })] }),
      [`POST ${BASE}/reservations/${request.id}/confirm`]: () => result({ ...request, bookingStatus: 'confirmed' }),
      [`POST ${BASE}/waitlist/${entry().id}/convert`]: () =>
        ok({ entry: entry({ status: 'booked' }), outcome: 'booked', reservation: booked }),
      [`PATCH ${BASE}/reservations/${booked.id}`]: () => result({ ...booked, note: 'Notenallergie', version: 2 }),
    });
    renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: '2 gasten wachten op antwoord' }));
    const card = (name: string) => within(screen.getByRole('heading', { level: 2, name }).closest('article')!);
    fireEvent.click(card('Gast 2').getByRole('button', { name: 'Accepteren' }));
    await screen.findByText('Gast 2 is geaccepteerd.');
    expect(api.count(`POST ${BASE}/reservations/${request.id}/confirm`)).toBe(1);
    fireEvent.click(card('Van Dam').getByRole('button', { name: 'Accepteren' }));
    await screen.findByText('Van Dam is geaccepteerd.');
    expect(api.calls.find((c) => c.key.endsWith('/convert'))!.body).toEqual({ version: 3 });
    expect(api.calls.find((c) => c.key.startsWith('PATCH'))!.body).toMatchObject({ patch: { note: 'Notenallergie' } });
  });

  it('lights up by itself when a request comes in while the screen stays open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let rows = [reservation(1)];
      setup([], HOST, {
        [`GET ${BASE}/reservations`]: () => ok({ items: rows }),
        [`GET ${BASE}/waitlist`]: () => ok({ items: [] }),
      });
      renderApp(page());
      await screen.findByRole('button', { name: 'Gast 1' });
      expect(screen.queryByTestId('day-waiting')).toBeNull();
      rows = [reservation(2, { bookingStatus: 'request' })];
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await screen.findByRole('button', { name: '1 gast wacht op antwoord' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  describe('a large party that does not fit in the first zone (RES-014)', () => {
    const request = reservation(2, { bookingStatus: 'request', partySize: 16, seatId: null });
    const seat = {
      type: 'combination',
      id: '0192f0a0-0000-7000-8000-00000000f002',
      label: '311-316',
      zoneId: request.zoneId,
      seats: 16,
      spare: 0,
      excluded: false,
      belowMinimum: false,
      best: true,
    };
    const CONFIRM = `POST ${BASE}/reservations/${request.id}/confirm`;
    const refusal = () => error(422, 'CAPACITY_CONFLICT', [{ field: 'zoneId', code: 'no-fitting-seat' }]);
    const start = (items: (typeof seat)[], permissions = HOST) =>
      setup([request], permissions, {
        [`GET ${BASE}/waitlist`]: () => ok({ items: [] }),
        [`POST ${BASE}/assignments/feasible`]: () => ok({ reservationId: request.id, items, reasons: [] }),
        [CONFIRM]: (body) =>
          (body as { seat?: unknown }).seat ? result({ ...request, bookingStatus: 'confirmed' }) : refusal(),
      });
    const accept = async () => {
      renderApp(page());
      fireEvent.click(await screen.findByRole('button', { name: '1 gast wacht op antwoord' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Accepteren' }));
    };
    const bodies = (api: ReturnType<typeof start>) => api.calls.filter((c) => c.key === CONFIRM).map((c) => c.body);

    it('accepting takes the best free table of the location', async () => {
      const api = start([{ ...seat, id: '0192f0a0-0000-7000-8000-00000000f003', best: false }, seat]);
      await accept();
      await screen.findByText('Gast 2 is geaccepteerd.');
      expect(bodies(api)).toEqual([{ version: 1 }, { version: 1, seat: { type: 'combination', id: seat.id } }]);
    });

    it('accepting in the panel does the same', async () => {
      const api = start([seat]);
      renderApp(page(`&r=${request.id}`));
      const panel = await screen.findByRole('region', { name: 'Gast 2' });
      fireEvent.click(within(panel).getByRole('button', { name: 'Accepteren' }));
      await waitFor(() => expect(bodies(api)).toHaveLength(2));
      expect(bodies(api)[1]).toEqual({ version: 1, seat: { type: 'combination', id: seat.id } });
    });

    it('with nothing free the guest stays, with the reason', async () => {
      const api = start([]);
      await accept();
      expect(await screen.findByText('Er is geen tafel die bij dit gezelschap past.')).toBeInTheDocument();
      expect(bodies(api)).toEqual([{ version: 1 }]);
    });

    it('who may not assign tables gets the refusal, not a table', async () => {
      const api = start(
        [seat],
        HOST.filter((p) => p !== 'table.assign'),
      );
      await accept();
      expect(await screen.findByText('Er is geen tafel die bij dit gezelschap past.')).toBeInTheDocument();
      expect(api.count(`POST ${BASE}/assignments/feasible`)).toBe(0);
    });
  });

  it('never says nobody waits when the waiting list could not be read', async () => {
    setup([reservation(1)], HOST, { [`GET ${BASE}/waitlist`]: () => error(500, 'INTERNAL') });
    renderApp(page());
    await screen.findByRole('button', { name: 'Gast 1' });
    expect(screen.queryByTestId('day-waiting')).toBeNull();
  });

  it('staff choose a free table for a request before accepting it; no advanced actions for them', async () => {
    const request = reservation(2, { bookingStatus: 'request', seatId: null });
    const seat = { type: 'table', id: '0192f0a0-0000-7000-8000-00000000f001', label: '12', zoneId: request.zoneId };
    const api = setup([request], HOST, {
      [`GET ${BASE}/waitlist`]: () => ok({ items: [] }),
      [`POST ${BASE}/assignments/feasible`]: () =>
        ok({
          reservationId: request.id,
          items: [{ ...seat, seats: 4, spare: 2, excluded: false, belowMinimum: false, best: true }],
          reasons: [],
        }),
      [`POST ${BASE}/reservations/${request.id}/confirm`]: () => result({ ...request, bookingStatus: 'confirmed' }),
    });
    renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: '1 gast wacht op antwoord' }));
    const choice = screen.getByRole('combobox', { name: 'Tafel kiezen voor Gast 2' });
    await within(choice).findByRole('option', { name: 'Tafel 12' });
    fireEvent.change(choice, { target: { value: seat.id } });
    expect(screen.queryByRole('button', { name: 'Geavanceerd' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Accepteren' }));
    await screen.findByText('Gast 2 is geaccepteerd.');
    expect(api.calls.find((c) => c.key.endsWith('/confirm'))!.body).toEqual({
      version: 1,
      seat: { type: 'table', id: seat.id },
    });
  });

  it('who manages the location adds a note and declines, after a question', async () => {
    const request = reservation(2, { bookingStatus: 'request' });
    const api = setup([request], ALL_PERMISSIONS, {
      [`GET ${BASE}/waitlist`]: () => ok({ items: [] }),
      [`PATCH ${BASE}/reservations/${request.id}`]: () => result({ ...request, note: 'Belt terug', version: 2 }),
      [`POST ${BASE}/reservations/${request.id}/cancel`]: () => ok({ ...request, bookingStatus: 'cancelled' }),
    });
    renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: '1 gast wacht op antwoord' }));
    expect(screen.queryByRole('button', { name: 'Aanvraag afwijzen' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Geavanceerd' }));
    expect(screen.getByRole('button', { name: 'Ander tijdstip voorstellen' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Interne notitie toevoegen' }));
    fireEvent.change(screen.getByLabelText('Interne notitie'), { target: { value: 'Belt terug' } });
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Notitie opgeslagen.');
    expect(api.calls.find((c) => c.key.startsWith('PATCH'))!.body).toMatchObject({ patch: { note: 'Belt terug' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aanvraag afwijzen' }));
    expect(api.count(`POST ${BASE}/reservations/${request.id}/cancel`)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Ja, afwijzen' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/reservations/${request.id}/cancel`)).toBe(1));
  });

  it('nothing free: the reason shows and the guest stays; nobody waiting shows no button at all', async () => {
    const request = reservation(2, { bookingStatus: 'request' });
    let rows = [request];
    setup([], HOST, {
      [`GET ${BASE}/reservations`]: () => ok({ items: rows }),
      [`GET ${BASE}/waitlist`]: () => ok({ items: [] }),
      [`POST ${BASE}/reservations/${request.id}/confirm`]: () => error(409, 'STALE_VERSION'),
    });
    const first = renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: '1 gast wacht op antwoord' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accepteren' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Gast 2' })).toBeInTheDocument();
    first.unmount();
    rows = [];
    setup([reservation(1)], HOST, { [`GET ${BASE}/waitlist`]: () => ok({ items: [] }) });
    renderApp(page());
    await screen.findByRole('button', { name: 'Gast 1' });
    expect(screen.queryByTestId('day-waiting')).toBeNull();
  });
});
