import type { WaitlistEntry } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import {
  ALL_PERMISSIONS,
  DATE,
  floor,
  FLOOR_STAFF,
  K2,
  reservation,
  waitlistEntry,
} from '../../test/reservation-fixtures';

// Block B17 component tests: the waitlist screen (RES-009; register DR-68).

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const page = (query = '') => `/l/${LOC_A}/waitlist?date=${DATE}${query}`;

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function setup(entries: () => WaitlistEntry[], handlers: Record<string, Handler> = {}, permissions = ALL_PERMISSIONS) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/waitlist`]: () => ok({ items: entries() }),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    ...handlers,
  });
}

describe('the waitlist', () => {
  it('lists the guests in the order the server gives, with priority and an open offer', async () => {
    setup(() => [
      waitlistEntry(1, { name: 'Voorrang', priority: 'high' }),
      waitlistEntry(2, {
        name: 'Aangeboden',
        status: 'offered',
        offer: {
          seatId: K2,
          offeredAt: '2026-09-22T17:00:00.000Z',
          expiresAt: '2026-09-22T17:15:00.000Z',
          expired: true,
        },
      }),
    ]);
    renderApp(page());
    const table = await screen.findByRole('table', { name: 'Wachtlijst' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]!).getByRole('button', { name: 'Voorrang' })).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Wachtend')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Voorrang', { selector: '.pill' })).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Aanbod verlopen');
  });

  it('adds a guest with one submit', async () => {
    const api = setup(() => [], {
      [`POST ${BASE}/waitlist`]: () => ok(waitlistEntry(5, { name: 'Jansen' })),
    });
    renderApp(page('&w=new'));
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Jansen' } });
    fireEvent.change(screen.getByLabelText('Telefoon'), { target: { value: '06 12345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Voorrang' }));
    const add = screen.getAllByRole('button', { name: 'Gast toevoegen' }).at(-1)!;
    fireEvent.click(add);
    fireEvent.click(add);
    await screen.findByText('Gast op de wachtlijst gezet.');
    const posts = api.calls.filter((c) => c.key === `POST ${BASE}/waitlist`);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({
      businessDate: DATE,
      name: 'Jansen',
      // Block B22b (DR-74 i): the guest's language always travels with the entry.
      language: 'nl',
      partySize: 2,
      priority: 'high',
      // The phone field sends the number with its country code (ui/PhoneField; NL by default).
      phone: '+31612345678',
    });
  });

  it('offer, then the guest accepts: seated at the table, the entry closes', async () => {
    let entry = waitlistEntry(1);
    const api = setup(() => (entry.closedAt ? [] : [entry]), {
      [`POST ${BASE}/waitlist/${entry.id}/offer`]: () => {
        entry = {
          ...entry,
          status: 'offered',
          version: 2,
          offer: {
            seatId: K2,
            offeredAt: '2026-09-22T17:00:00.000Z',
            expiresAt: '2026-09-22T17:15:00.000Z',
            expired: false,
          },
        };
        return ok(entry);
      },
      [`POST ${BASE}/waitlist/${entry.id}/answer`]: () => {
        entry = { ...entry, status: 'seated', offer: null, closedAt: '2026-09-22T17:05:00.000Z', version: 3 };
        return ok({ entry, outcome: 'seated', reservation: reservation(40, { seatId: K2, visitStatus: 'seated' }) });
      },
    });
    const { router } = renderApp(page(`&w=${entry.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Tafel aanbieden' }));
    expect(await screen.findByText('Tafel K2 aangeboden. Bel de gast.')).toBeInTheDocument();
    expect(await screen.findByText(/Tafel K2 aangeboden; de gast kan antwoorden tot 19:15/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /\+31612345678/ })).toHaveAttribute('href', 'tel:+31612345678');
    fireEvent.click(screen.getByRole('button', { name: 'Gast komt' }));
    expect(await screen.findByText('De gast zit aan tafel K2.')).toBeInTheDocument();
    expect(api.calls.find((c) => c.key.endsWith('/answer'))!.body).toEqual({ answer: 'accepted', version: 2 });
    await waitFor(() => expect(router.state.location.search).not.toContain('w='));
  });

  it('a refused offer says why (no phone)', async () => {
    const entry = waitlistEntry(1, { phone: null });
    setup(() => [entry], {
      [`POST ${BASE}/waitlist/${entry.id}/offer`]: () =>
        error(422, 'VALIDATION_FAILED', [{ field: 'phone', code: 'required' }]),
    });
    renderApp(page(`&w=${entry.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Tafel aanbieden' }));
    expect(await screen.findByText('Vul de verplichte velden in.')).toBeInTheDocument();
  });

  it('Floor Staff see the list but cannot add, change or offer', async () => {
    const entry = waitlistEntry(1);
    setup(() => [entry], {}, FLOOR_STAFF);
    renderApp(page(`&w=${entry.id}`));
    expect(await screen.findByRole('heading', { level: 2, name: 'Wachter 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gast toevoegen' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tafel aanbieden' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Van de lijst halen' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Naam/)).not.toBeInTheDocument();
  });
});
