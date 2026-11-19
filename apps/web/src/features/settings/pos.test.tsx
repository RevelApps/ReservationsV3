import type { PosConnection, PosEvent } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// Block B35 component tests: Settings → Integrations → POS (POS-001; DR-99).
// The server issues the secret and decides each event's result; these tests
// check what the screen sends, that the secret is shown once, and that the
// event log explains each result.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MANAGER = [...ALL_PERMISSIONS, 'settings.modify', 'integration.manage'];
const CONN = '0192f0a0-0000-7000-8000-00000000c001';
const SECRET = 'gpos_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function connection(overrides: Partial<PosConnection> = {}): PosConnection {
  return {
    id: CONN,
    organisationId: ORG,
    locationId: LOC_A,
    provider: 'Kassa Test',
    mode: 'self_service',
    status: 'pending',
    version: 1,
    createdAt: '2026-11-18T09:00:00.000Z',
    removedAt: null,
    lastEventAt: null,
    secretIssuedAt: null,
    ...overrides,
  };
}

function event(overrides: Partial<PosEvent>): PosEvent {
  return {
    id: '0192f0a0-0000-7000-8000-00000000e001',
    connectionId: CONN,
    provider: 'Kassa Test',
    eventId: 'E-1',
    occurredAt: '2026-11-19T17:25:00.000Z',
    receivedAt: '2026-11-19T17:25:02.000Z',
    partySize: 2,
    tableRef: 'K1',
    status: 'seated',
    reason: null,
    code: null,
    issues: [],
    reservationId: '0192f0a0-0000-7000-8000-00000000f001',
    seatLabel: 'K1',
    ...overrides,
  };
}

function setup(handlers: Record<string, Handler> = {}, permissions = MANAGER) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/pos-connections`]: () => ok({ items: [connection()] }),
    [`GET ${BASE}/pos-events`]: () => ok({ items: [] }),
    ...handlers,
  });
}

const open = async () => {
  renderApp(`/l/${LOC_A}/settings/pos`);
  return screen.findByRole('heading', { name: 'Walk-ins uit de kassa', level: 1 });
};

describe('POS walk-ins (block B35; POS-001)', () => {
  it('lists the connection and says the POS only sends to Guestit', async () => {
    setup();
    expect(await open()).toBeVisible();
    expect(screen.getByRole('note')).toHaveTextContent('Guestit verandert nooit iets in je kassa');
    const row = await screen.findByTestId('pos-connection');
    expect(within(row).getByText('Kassa Test')).toBeVisible();
    expect(within(row).getByText('Nog geen geheim')).toBeVisible();
    expect(within(row).getByRole('button', { name: /Geheim uitgeven/ })).toBeVisible();
    expect(await screen.findByText('Nog geen meldingen ontvangen.')).toBeVisible();
  });

  it('issuing sends the version read, shows the secret and the address once, then hides them', async () => {
    let issued = false;
    const api = setup({
      [`GET ${BASE}/pos-connections`]: () =>
        ok({
          items: [
            issued
              ? connection({ status: 'active', version: 2, secretIssuedAt: '2026-11-19T10:00:00.000Z' })
              : connection(),
          ],
        }),
      [`POST ${BASE}/pos-connections/${CONN}/secret`]: () => {
        issued = true;
        return ok({
          connection: connection({ status: 'active', version: 2, secretIssuedAt: '2026-11-19T10:00:00.000Z' }),
          secret: SECRET,
          endpoint: `/api/integrations/pos/${CONN}/events`,
        });
      },
    });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /Geheim uitgeven/ }));
    const card = await screen.findByTestId('pos-secret');
    const post = api.calls.find((c) => c.key === `POST ${BASE}/pos-connections/${CONN}/secret`)!;
    expect(post.body).toEqual({ version: 1 });
    expect(within(card).getByRole('textbox', { name: 'Geheim' })).toHaveValue(SECRET);
    expect(within(card).getByRole('textbox', { name: 'Adres voor je kassa' })).toHaveValue(
      `${window.location.origin}/api/integrations/pos/${CONN}/events`,
    );
    expect(await screen.findByText('Actief')).toBeVisible();
    expect(screen.getByRole('button', { name: /Nieuw geheim/ })).toBeVisible();
    fireEvent.click(within(card).getByRole('button', { name: 'Ik heb het bewaard' }));
    await waitFor(() => expect(screen.queryByTestId('pos-secret')).toBeNull());
    expect(document.body.textContent).not.toContain(SECRET);
  });

  it('says so when the import is switched off', async () => {
    setup({ [`POST ${BASE}/pos-connections/${CONN}/secret`]: () => error(503, 'POS_WALKINS_UNAVAILABLE') });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: /Geheim uitgeven/ }));
    expect(await screen.findByText('De kassakoppeling staat nog niet aan.')).toBeVisible();
    expect(screen.queryByTestId('pos-secret')).toBeNull();
  });

  it('adds a connection with the provider name', async () => {
    const api = setup({
      [`POST ${BASE}/pos-connections`]: () => ({ status: 201, body: connection({ provider: 'Tweede kassa' }) }),
    });
    await open();
    fireEvent.change(screen.getByLabelText(/^Kassaleverancier/), { target: { value: ' Tweede kassa ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Toevoegen' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/pos-connections`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/pos-connections`)!.body).toEqual({
      provider: 'Tweede kassa',
    });
  });

  it('the event log shows each result with its reason', async () => {
    setup({
      [`GET ${BASE}/pos-events`]: () =>
        ok({
          items: [
            event({}),
            event({
              id: '0192f0a0-0000-7000-8000-00000000e002',
              status: 'unassigned',
              reason: 'table_taken',
              seatLabel: 'Kamer',
            }),
            event({
              id: '0192f0a0-0000-7000-8000-00000000e003',
              status: 'refused',
              reason: 'capacity',
              code: 'service-cap',
              partySize: 9,
              reservationId: null,
              seatLabel: null,
              tableRef: null,
            }),
          ],
        }),
    });
    await open();
    const table = await screen.findByRole('table', { name: 'Meldingen' });
    const rows = within(table).getAllByTestId('pos-event');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText('Geplaatst')).toBeVisible();
    expect(within(rows[1]!).getByText('Zonder tafel')).toBeVisible();
    expect(within(rows[1]!).getByText('De tafel was bezet.')).toBeVisible();
    expect(within(rows[2]!).getByText('Geweigerd')).toBeVisible();
    expect(within(rows[2]!).getByText('Het restaurant is op dit moment vol.')).toBeVisible();
  });

  it('is not in the menu without integration.manage', async () => {
    setup({}, [...ALL_PERMISSIONS, 'settings.modify']);
    renderApp(`/l/${LOC_A}/settings/pos`);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Walk-ins uit de kassa', level: 1 })).toBeNull());
    expect(screen.queryByRole('link', { name: /Kassa/ })).toBeNull();
  });
});
