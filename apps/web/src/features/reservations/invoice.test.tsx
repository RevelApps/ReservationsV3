import type { Guest, InvoiceDetails, Reservation } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderAdvanced, renderApp } from '../../test/harness';
import {
  ALL_PERMISSIONS,
  DATE,
  FLOOR_STAFF,
  floor,
  operationalDay,
  reservation,
} from '../../test/reservation-fixtures';

// FEAT-023: "+ Reservering" opens the quick panel; the full editor is behind "Alle opties openen".
const openAllOptions = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^E-mail en arrangement/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Alle opties openen' }));
};

// Block B31 component tests: invoice details in the reservation editor
// (FEAT-006 P1–P5, P8) and the paperclip (FEAT-004 P2–P6) against a fake API.
// The end-to-end flows against the real API are in e2e/invoice-details.e2e.ts.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
// The day opens as the time matrix (approved UI); these tests read the list unless they ask for a view.
const page = (query = '') =>
  `/l/${LOC_A}/reservations?date=${DATE}${query.includes('view=') ? '' : '&view=list'}${query}`;
const GUEST_ID = '0192f0a0-0000-7000-8000-000000009001';
const WITH_GUEST = [...ALL_PERMISSIONS, 'guest.read', 'guest.modify'];

const PANNINGEN: InvoiceDetails = {
  name: 'Panningenevents',
  address: 'Kerkstraat 1\n5981 AA Panningen',
  email: 'facturen@panningenevents.test',
  attn: 'Administratie',
  vatNumber: 'NL123456789B01',
  kvkNumber: '12345678',
  description: 'Kerstborrel Haton',
};
const EMPTY: InvoiceDetails = {
  name: null,
  address: null,
  email: null,
  attn: null,
  vatNumber: null,
  kvkNumber: null,
  description: null,
};

function guest(invoiceDetails: InvoiceDetails | null, version = 1): Guest {
  return {
    id: GUEST_ID,
    organisationId: ORG,
    name: 'Gast 1',
    email: 'gast1@example.test',
    phone: null,
    phoneShared: false,
    blocked: false,
    tags: [],
    language: 'nl',
    notes: null,
    invoiceDetails,
    status: 'live',
    mergedIntoId: null,
    consent: [],
    locations: [],
    lastActivityAt: '2026-09-01T10:00:00.000Z',
    version,
    createdAt: '2026-09-01T10:00:00.000Z',
    updatedAt: '2026-09-01T10:00:00.000Z',
  };
}

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function setup(options: { rows?: Reservation[]; permissions?: string[]; handlers?: Record<string, Handler> } = {}) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions: options.permissions ?? WITH_GUEST })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: options.rows ?? [] }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    ...Object.fromEntries(
      (options.rows ?? []).map((r) => [`GET ${BASE}/reservations/${r.id}/attachments`, () => ok({ items: [] })]),
    ),
    ...options.handlers,
  });
}

const result = (r: Reservation) => ok({ reservation: r, overridden: [] });
const withInvoice = (n: number, details: InvoiceDetails, extra: Partial<Reservation> = {}) =>
  reservation(n, { invoiceDetails: details, hasInvoiceDetails: true, ...extra });

describe('the paperclip (FEAT-004)', () => {
  it('shows only for a remark, a file or invoice details, with a count only for files, naming what is there', async () => {
    setup({
      rows: [
        withInvoice(1, PANNINGEN, { note: 'Allergie noten', attachmentCount: 2 }),
        reservation(2),
        reservation(3, { note: '  ' }),
        reservation(4, { attachmentCount: 1 }),
      ],
    });
    renderApp(page());
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const rows = within(table).getAllByRole('row').slice(1);
    const clip = within(rows[0]!).getByRole('button', {
      name: 'Extra informatie: opmerking, 2 bijlagen en factuurgegevens',
    });
    expect(clip).toHaveTextContent('2');
    expect(within(rows[1]!).queryByTestId('paperclip')).not.toBeInTheDocument();
    expect(within(rows[2]!).queryByTestId('paperclip')).not.toBeInTheDocument();
    expect(within(rows[3]!).getByRole('button', { name: 'Extra informatie: 1 bijlage' })).toHaveTextContent('1');
  });

  it('opens the details at the invoice details, with the focus on its heading (P4)', async () => {
    const r = withInvoice(1, PANNINGEN);
    setup({ rows: [r] });
    const { router } = renderApp(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Extra informatie: factuurgegevens' }));
    await waitFor(() => expect(router.state.location.search).toContain(`r=${r.id}`));
    const heading = await screen.findByRole('button', { name: 'Factuurgegevens' });
    expect(heading).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByLabelText('Naam (bedrijf)')).toHaveValue('Panningenevents');
  });

  it('the header names the information in one line that jumps to it (P5)', async () => {
    setup({ rows: [withInvoice(1, PANNINGEN, { note: 'Allergie noten', attachmentCount: 1 })] });
    await renderAdvanced(page(`&r=${reservation(1).id}`));
    const line = await screen.findByTestId('info-line');
    expect(line).toHaveTextContent('opmerking · 1 bijlage · Panningenevents');
    fireEvent.click(line);
    // FEAT-024 P5: the remark is in the prototype's "2. Note for the team".
    await waitFor(() => expect(screen.getByRole('heading', { name: '2. Notitie voor het team' })).toHaveFocus());
  });
});

describe('invoice details in the editor (FEAT-006)', () => {
  it('collapsed with a one-line summary; a change is saved with the reservation as the whole set (P1, P3, P5)', async () => {
    const r = withInvoice(1, PANNINGEN);
    const api = setup({
      rows: [r],
      handlers: {
        [`PATCH ${BASE}/reservations/${r.id}`]: () =>
          result({ ...r, invoiceDetails: { ...PANNINGEN, description: 'Nieuwjaarsborrel' }, version: 2 }),
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    expect(await screen.findByTestId('invoice-summary')).toHaveTextContent('Panningenevents · Kerstborrel Haton');
    expect(screen.queryByLabelText('Omschrijving')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Factuurgegevens' }));
    fireEvent.change(screen.getByLabelText('Omschrijving'), { target: { value: 'Nieuwjaarsborrel' } });
    // FEAT-024 P5: the set saves itself when the focus leaves the invoice section.
    fireEvent.blur(screen.getByLabelText('Omschrijving'));
    await waitFor(() => expect(api.calls.some((c) => c.key.startsWith('PATCH'))).toBe(true));
    const call = api.calls.find((c) => c.key.startsWith('PATCH'))!;
    expect(call.body).toEqual({
      version: 1,
      patch: { invoiceDetails: { ...PANNINGEN, description: 'Nieuwjaarsborrel' } },
    });
  });

  it('clearing every field removes the invoice details', async () => {
    const r = withInvoice(1, PANNINGEN);
    const api = setup({
      rows: [r],
      handlers: {
        [`PATCH ${BASE}/reservations/${r.id}`]: () =>
          result({ ...r, invoiceDetails: null, hasInvoiceDetails: false, version: 2 }),
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Factuurgegevens' }));
    fireEvent.click(screen.getByRole('button', { name: 'Wissen' }));
    // FEAT-024 P5: saved when the focus leaves the invoice section.
    fireEvent.blur(screen.getByRole('button', { name: 'Factuurgegevens' }));
    await waitFor(() => expect(api.calls.some((c) => c.key.startsWith('PATCH'))).toBe(true));
    expect(api.calls.find((c) => c.key.startsWith('PATCH'))!.body).toEqual({
      version: 1,
      patch: { invoiceDetails: null },
    });
  });

  it('a new reservation: name and e-mail are taken over on a click only, the hints never block, the details go with the create', async () => {
    const created = withInvoice(7, { ...EMPTY, name: 'Bakker', email: 'bakker@example.test', vatNumber: 'BE0123' });
    const api = setup({ handlers: { [`POST ${BASE}/reservations`]: () => result(created) } });
    renderApp(page('&r=new'));
    await openAllOptions();
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Bakker' } });
    // FEAT-024 P5: the contact details are on the Guest tab (prototype).
    fireEvent.click(screen.getByRole('tab', { name: 'Gast' }));
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'bakker@example.test' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Algemeen' }));
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).toHaveValue(`${DATE} 17:00`));
    fireEvent.click(screen.getByRole('button', { name: 'Factuurgegevens' }));
    // Nothing is filled in automatically (P4).
    expect(screen.getByLabelText('Naam (bedrijf)')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Naam en e-mail van de gast overnemen' }));
    expect(screen.getByLabelText('Naam (bedrijf)')).toHaveValue('Bakker');
    expect(screen.getByLabelText('E-mail voor de factuur')).toHaveValue('bakker@example.test');
    fireEvent.change(screen.getByLabelText('Btw-nummer'), { target: { value: 'BE0123' } });
    expect(screen.getByText(/Dit lijkt geen Nederlands btw-nummer/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('KvK-nummer'), { target: { value: '1234' } });
    expect(screen.getByText(/Een KvK-nummer heeft 8 cijfers/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('KvK-nummer'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    await screen.findByText('Reservering opgeslagen.');
    expect(api.calls.find((c) => c.key === `POST ${BASE}/reservations`)!.body).toMatchObject({
      invoiceDetails: { ...EMPTY, name: 'Bakker', email: 'bakker@example.test', vatNumber: 'BE0123' },
    });
  });

  it('a new reservation without invoice details sends none', async () => {
    const api = setup({ handlers: { [`POST ${BASE}/reservations`]: () => result(reservation(7)) } });
    renderApp(page('&r=new'));
    await openAllOptions();
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Bakker' } });
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).toHaveValue(`${DATE} 17:00`));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    await screen.findByText('Reservering opgeslagen.');
    expect(api.calls.find((c) => c.key === `POST ${BASE}/reservations`)!.body).not.toHaveProperty('invoiceDetails');
  });

  it('the guest’s saved details are used on a click, and the current ones saved to the guest profile (P4; DR-93)', async () => {
    const r = reservation(1, { guestId: GUEST_ID });
    const api = setup({
      rows: [r],
      handlers: {
        [`GET /orgs/${ORG}/guests/${GUEST_ID}`]: () => ok(guest(PANNINGEN, 3)),
        [`PUT /orgs/${ORG}/guests/${GUEST_ID}/invoice-details`]: () => ok(guest({ ...PANNINGEN, attn: 'Inkoop' }, 4)),
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Factuurgegevens' }));
    expect(screen.getByLabelText('Naam (bedrijf)')).toHaveValue('');
    fireEvent.click(await screen.findByRole('button', { name: 'Opgeslagen gegevens van Gast 1 gebruiken' }));
    expect(screen.getByLabelText('Naam (bedrijf)')).toHaveValue('Panningenevents');
    expect(screen.getByLabelText('Omschrijving')).toHaveValue('Kerstborrel Haton');
    fireEvent.change(screen.getByLabelText('T.a.v.'), { target: { value: 'Inkoop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan bij het gastprofiel' }));
    await screen.findByText('Factuurgegevens opgeslagen bij de gast');
    const put = api.calls.find((c) => c.key.startsWith('PUT'))!;
    expect(put.body).toEqual({ version: 3, invoiceDetails: { ...PANNINGEN, attn: 'Inkoop' } });
    expect(header(put)).toBeTruthy();
  });

  it('without guest.modify there is no save to the guest profile', async () => {
    const r = reservation(1, { guestId: GUEST_ID });
    setup({
      rows: [r],
      permissions: [...ALL_PERMISSIONS, 'guest.read'],
      handlers: { [`GET /orgs/${ORG}/guests/${GUEST_ID}`]: () => ok(guest(PANNINGEN)) },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Factuurgegevens' }));
    await screen.findByRole('button', { name: 'Opgeslagen gegevens van Gast 1 gebruiken' });
    expect(screen.queryByRole('button', { name: 'Opslaan bij het gastprofiel' })).not.toBeInTheDocument();
  });

  it('who manages the location but may not change bookings reads the invoice details and changes nothing (P6)', async () => {
    const r = withInvoice(1, PANNINGEN);
    setup({ rows: [r], permissions: [...FLOOR_STAFF, 'settings.modify'] });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Factuurgegevens' }));
    expect(screen.getByText('NL123456789B01')).toBeInTheDocument();
    expect(screen.queryByLabelText('Naam (bedrijf)')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Wissen' })).not.toBeInTheDocument();
  });

  it('English follows the user language', async () => {
    const r = withInvoice(1, PANNINGEN);
    fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, permissions: WITH_GUEST, locale: 'en' })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      [`GET ${BASE}/reservations`]: () => ok({ items: [r] }),
      [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`GET ${BASE}/reservations/${r.id}/attachments`]: () => ok({ items: [] }),
    });
    renderApp(page());
    expect(await screen.findByRole('button', { name: 'Additional information: invoice details' })).toBeInTheDocument();
  });
});

const header = (call: { headers: Record<string, string> }) => call.headers['Idempotency-Key'];
