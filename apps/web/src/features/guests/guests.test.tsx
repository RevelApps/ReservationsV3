import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// FEAT-014 item 6 (DR-145): Guests lists the guest profiles, and New guest
// creates one without a reservation through POST /orgs/{orgId}/guests.

const STAFF = [...ALL_PERMISSIONS, 'guest.read', 'guest.modify'];
const summary = (id: string, name: string, extra: object = {}) => ({
  id: `0190a000-0000-7000-8000-00000000b0${id}`,
  name,
  email: null,
  phone: null,
  phoneShared: false,
  blocked: false,
  tags: [],
  ...extra,
});
const created = {
  ...summary('09', 'Noor Nieuw', { email: 'noor@example.invalid' }),
  organisationId: ORG,
  language: 'en',
  notes: null,
  invoiceDetails: null,
  status: 'live',
  mergedIntoId: null,
  consent: [],
  locations: [],
  lastActivityAt: '2026-12-05T09:00:00.000Z',
  version: 1,
  createdAt: '2026-12-05T09:00:00.000Z',
  updatedAt: '2026-12-05T09:00:00.000Z',
};

beforeEach(() => {
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function setup(routes: Record<string, (body: unknown) => unknown> = {}, permissions = STAFF) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET /orgs/${ORG}/locations/${LOC_A}/messages`]: () => ok({ unread: 0, items: [] }),
    [`GET /orgs/${ORG}/guests`]: () =>
      ok({
        items: [
          summary('01', 'Tessa de Vries', { phone: '+31612345678', tags: ['VIP'] }),
          summary('02', 'Bram Bakker', { blocked: true }),
        ],
        nextCursor: null,
      }),
    ...routes,
  } as never);
}

describe('Guests', () => {
  it('lists the guest profiles, with Guests in the navigation', async () => {
    setup();
    renderApp(`/l/${LOC_A}/guests`);
    const list = await screen.findByRole('list', { name: 'Gasten' });
    expect(within(list).getByText('Tessa de Vries')).toBeInTheDocument();
    expect(within(list).getByText('+31612345678')).toBeInTheDocument();
    expect(within(list).getByText('VIP')).toBeInTheDocument();
    expect(within(list).getByText('Geblokkeerd')).toBeInTheDocument();
    expect(within(list).getByText('Geen contactgegevens')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Gasten' })).toBeInTheDocument();
  });

  it('New guest asks for a name, then creates the profile once, with an Idempotency-Key', async () => {
    const api = setup({ [`POST /orgs/${ORG}/guests`]: () => ok(created) });
    renderApp(`/l/${LOC_A}/guests`);
    await screen.findByRole('list', { name: 'Gasten' });
    fireEvent.click(screen.getByRole('button', { name: 'Nieuwe gast' }));
    const save = await screen.findByRole('button', { name: 'Gast aanmaken' });
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent('Vul de naam van de gast in.');
    expect(api.count(`POST /orgs/${ORG}/guests`)).toBe(0);

    fireEvent.change(screen.getByLabelText('Naam'), { target: { value: ' Noor Nieuw ' } });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'noor@example.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    fireEvent.click(save);
    fireEvent.click(save);
    expect(await screen.findByText('Gast Noor Nieuw aangemaakt.')).toBeInTheDocument();
    expect(api.count(`POST /orgs/${ORG}/guests`)).toBe(1);
    const sent = api.calls.find((c) => c.key === `POST /orgs/${ORG}/guests`)!;
    expect(sent.body).toEqual({ name: 'Noor Nieuw', email: 'noor@example.invalid', language: 'en' });
    expect(sent.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Gast aanmaken' })).toBeNull());
  });

  it('a guest with the same e-mail is explained, and the form stays open', async () => {
    setup({
      [`POST /orgs/${ORG}/guests`]: () => ({
        status: 409,
        body: { error: { type: 'conflict', code: 'GUEST_EMAIL_EXISTS', message: 'x' } },
      }),
    });
    renderApp(`/l/${LOC_A}/guests?g=new`);
    fireEvent.change(await screen.findByLabelText('Naam'), { target: { value: 'Noor Nieuw' } });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'tessa@example.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gast aanmaken' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Er is al een gast met dit e-mailadres.');
    expect(screen.getByRole('button', { name: 'Gast aanmaken' })).toBeEnabled();
  });

  it('without guest.modify there is no New guest', async () => {
    setup({}, [...ALL_PERMISSIONS, 'guest.read']);
    renderApp(`/l/${LOC_A}/guests`);
    await screen.findByRole('list', { name: 'Gasten' });
    expect(screen.queryByRole('button', { name: 'Nieuwe gast' })).toBeNull();
  });

  it('without guest.read the navigation has no Guests', async () => {
    setup({}, ALL_PERMISSIONS);
    renderApp(`/l/${LOC_A}/reservations`);
    await screen.findByRole('navigation', { name: /hoofd/i });
    expect(screen.queryByRole('link', { name: 'Gasten' })).toBeNull();
  });
});
