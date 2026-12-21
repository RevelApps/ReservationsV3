import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, operationalDay, reservation } from '../../test/reservation-fixtures';
import { printableRows } from './ServicePrint';

// DR-191 (P): the print view of the service list — the browser prints it;
// only live bookings; notes and tags under each row; the guest profile only
// with guest.read, as on screen.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const GUEST = '0192f0a0-0000-7000-8000-000000007701';
const rows = [
  reservation(1, {
    time: '19:00',
    partySize: 4,
    guestId: GUEST,
    guest: { name: 'Anna de Vries', email: null, phone: '+31 6 1111 2222' },
    note: 'Bij het raam graag',
    tags: ['vip'],
  }),
  reservation(2, { time: '18:30', guest: { name: 'Bram Bos', email: null, phone: null }, visitStatus: 'done' }),
  reservation(3, {
    time: '19:00',
    bookingStatus: 'cancelled',
    guest: { name: 'Geannuleerd', email: null, phone: null },
  }),
  reservation(4, {
    time: '19:00',
    bookingStatus: 'request',
    seatId: null,
    guest: { name: 'Aanvraag', email: null, phone: null },
  }),
  reservation(5, {
    time: '19:30',
    bookingStatus: 'no_show',
    guest: { name: 'Niet gekomen', email: null, phone: null },
  }),
];

const profile = {
  id: GUEST,
  organisationId: ORG,
  name: 'Anna de Vries',
  email: null,
  phone: '+31611112222',
  phoneShared: false,
  blocked: false,
  tags: ['stamgast'],
  language: 'nl',
  notes: 'Houdt van rode wijn',
  invoiceDetails: null,
  status: 'live',
  mergedIntoId: null,
  consent: [],
  locations: [{ locationId: LOC_A, notes: null, tags: [], visits: 3, noShows: 0 }],
  lastActivityAt: '2026-09-20T10:00:00.000Z',
  version: 1,
  createdAt: '2026-09-20T10:00:00.000Z',
  updatedAt: '2026-09-20T10:00:00.000Z',
};

function setup(permissions: string[]) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: rows }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    [`GET /orgs/${ORG}/guests/${GUEST}`]: () => ok(profile),
  });
}

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

describe('the service list print view (DR-191 (P))', () => {
  it('keeps only live bookings, sorted by time', () => {
    expect(printableRows(rows).map((r) => r.guest?.name)).toEqual(['Bram Bos', 'Anna de Vries']);
  });

  it('prints the live bookings with the phone under the name, notes, profile note, tags and totals', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    const api = setup([...ALL_PERMISSIONS, 'guest.read']);
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    const button = await screen.findByRole('button', { name: 'Servicelijst afdrukken' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const sheet = await screen.findByTestId('service-print');
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(api.count(`GET /orgs/${ORG}/guests/${GUEST}`)).toBe(1);
    const text = sheet.textContent ?? '';
    expect(text).toContain('Anna de Vries');
    expect(within(sheet).getByText('+31 6 1111 2222')).toBeInTheDocument();
    expect(text).toContain('Notitie: Bij het raam graag');
    expect(text).toContain('Gastprofiel: Houdt van rode wijn');
    expect(text).toContain('Labels: vip, stamgast');
    expect(text).toContain('Vertrokken');
    expect(text).toContain('Totaal: 2 reserveringen, 6 gasten');
    for (const hidden of ['Geannuleerd', 'Aanvraag', 'Niet gekomen']) expect(text).not.toContain(hidden);
    expect(text.indexOf('Bram Bos')).toBeLessThan(text.indexOf('Anna de Vries'));
    // Nothing about a guest in the address.
    expect(window.location.href).not.toContain('Anna');
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    await waitFor(() => expect(screen.queryByTestId('service-print')).not.toBeInTheDocument());
  });

  it('without guest.read the profile is not read and the page says so', async () => {
    vi.stubGlobal('print', vi.fn());
    const api = setup(ALL_PERMISSIONS.filter((p) => p !== 'guest.read'));
    expect(ALL_PERMISSIONS).not.toContain('guest.read');
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list`);
    const button = await screen.findByRole('button', { name: 'Servicelijst afdrukken' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const sheet = await screen.findByTestId('service-print');
    expect(api.count(`GET /orgs/${ORG}/guests/${GUEST}`)).toBe(0);
    const text = sheet.textContent ?? '';
    expect(text).toContain('je hebt geen recht om gastprofielen te lezen');
    expect(text).not.toContain('Houdt van rode wijn');
    expect(text).toContain('Notitie: Bij het raam graag');
    expect(text).toContain('Labels: vip');
  });
});
