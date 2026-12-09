import type { GoogleIntegration } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// Block B33 component tests: Settings → Integrations → Google Reservations
// (GGL-001; FEAT-009 P1–P4, P12; DR-97). The server derives the status;
// these tests check what the screen shows, sends and never claims.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MANAGER = [...ALL_PERMISSIONS, 'settings.modify'];
const LINK = 'https://book.guestit.nl/book/noord-utrecht?ref=google';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function google(overrides: Partial<GoogleIntegration> = {}): GoogleIntegration {
  return {
    locationId: LOC_A,
    state: 'active',
    status: 'link_available',
    link: LINK,
    linkAddedAt: null,
    location: {
      matchName: null,
      matchStreet: null,
      matchPostcode: null,
      matchLocality: null,
      matchPhone: null,
      mapsUrl: null,
      placeId: null,
    },
    check: { ok: true, problems: [], checkedAt: null },
    evidence: { firstAt: null, lastAt: null, thisMonth: 0 },
    version: 0,
    ...overrides,
  };
}

function setup(handlers: Record<string, Handler> = {}, permissions = MANAGER) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/integrations/google`]: () => ok(google()),
    ...handlers,
  });
}

const open = async () => {
  renderApp(`/l/${LOC_A}/settings/google`);
  await screen.findByTestId('google-status');
  return screen.getByRole('heading', { name: 'Google Reservations', level: 1 });
};

describe('Google Reservations (block B33; FEAT-009 P12)', () => {
  it('shows the derived status, both links, the steps and only the link as available', async () => {
    setup();
    expect(await open()).toBeVisible();
    expect(screen.getByTestId('google-status')).toHaveTextContent('Reserveringslink beschikbaar');
    expect(screen.getByRole('textbox', { name: 'Link voor je Google-bedrijfsprofiel' })).toHaveValue(LINK);
    expect(screen.getByRole('textbox', { name: 'Jouw boekingspagina' })).toHaveValue(
      'https://book.guestit.nl/book/noord-utrecht',
    );
    expect(screen.getAllByRole('link', { name: 'Openen' })[1]).toHaveAttribute('href', LINK);
    expect(screen.getByText(/Kies Link toevoegen \(Add link\)/)).toBeVisible();
    const levels = screen.getByRole('region', { name: 'Verbindingsvormen' });
    expect(within(levels).getAllByText('Nog niet beschikbaar')).toHaveLength(2);
    expect(within(levels).getByText('Beschikbaar')).toBeVisible();
    // Acceptance 13 and 16: nothing claims a connection without evidence.
    expect(screen.queryByText('Verbonden')).toBeNull();
    expect(screen.queryByText('In gebruik')).toBeNull();
  });

  it('"I added the link" sends the version read and shows the waiting status from the server', async () => {
    const api = setup({
      [`PATCH ${BASE}/integrations/google`]: () =>
        ok(google({ status: 'awaiting_google', linkAddedAt: '2026-11-19T09:00:00.000Z', version: 1 })),
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ik heb de link bij Google gezet' }));
    await waitFor(() => expect(api.count(`PATCH ${BASE}/integrations/google`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PATCH ${BASE}/integrations/google`)!.body).toEqual({
      version: 0,
      linkAdded: true,
    });
  });

  it('connected shows the evidence; a paused location offers only re-enabling', async () => {
    setup({
      [`GET ${BASE}/integrations/google`]: () =>
        ok(
          google({
            state: 'paused',
            status: 'deactivated',
            evidence: { firstAt: '2026-11-02T18:00:00.000Z', lastAt: '2026-11-18T18:00:00.000Z', thisMonth: 4 },
            version: 3,
          }),
        ),
    });
    await open();
    expect(screen.getByTestId('google-status')).toHaveTextContent('Gedeactiveerd');
    expect(screen.getByText(/staat tijdelijk op pauze/)).toBeVisible();
    expect(screen.getByText('Deze maand 4 reserveringen via de Google-link.')).toBeVisible();
    expect(screen.getByText('In gebruik')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Pauzeren' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Weer aanzetten' })).toBeVisible();
  });

  it('pausing sends the state with the version; not set up lists what is missing', async () => {
    const api = setup({
      [`GET ${BASE}/integrations/google`]: () =>
        ok(
          google({
            status: 'not_set_up',
            check: { ok: false, problems: ['no_online_table'], checkedAt: null },
            version: 2,
          }),
        ),
      [`PATCH ${BASE}/integrations/google`]: () => ok(google({ state: 'paused', status: 'deactivated', version: 3 })),
    });
    await open();
    expect(screen.getByTestId('google-status')).toHaveTextContent('Niet ingesteld');
    expect(screen.getByText('Er is geen zone met een tafel die open staat voor online reserveren.')).toBeVisible();
    expect(screen.getByTestId('google-check')).toHaveTextContent('Werkt niet');
    fireEvent.click(screen.getByRole('button', { name: 'Pauzeren' }));
    await waitFor(() => expect(api.count(`PATCH ${BASE}/integrations/google`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PATCH ${BASE}/integrations/google`)!.body).toEqual({
      version: 2,
      state: 'paused',
    });
  });

  it('the check calls the server; the listing data sends only what changed and shows a refusal', async () => {
    const api = setup({
      [`POST ${BASE}/integrations/google/reachability`]: () =>
        ok(google({ check: { ok: true, problems: [], checkedAt: '2026-11-19T09:00:00.000Z' }, version: 1 })),
      [`PATCH ${BASE}/integrations/google`]: () =>
        error(422, 'VALIDATION_FAILED', [{ field: 'location.placeId', code: 'invalid_format' }]),
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Controleren' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/integrations/google/reachability`)).toBe(1));
    fireEvent.change(screen.getByLabelText('Naam'), { target: { value: 'Noord Utrecht' } });
    fireEvent.change(screen.getByLabelText('Place ID'), { target: { value: 'ChIJ!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    await waitFor(() => expect(api.count(`PATCH ${BASE}/integrations/google`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PATCH ${BASE}/integrations/google`)!.body).toEqual({
      version: 0,
      location: { matchName: 'Noord Utrecht', placeId: 'ChIJ!' },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Controleer de gemarkeerde velden');
    expect(screen.getByLabelText('Place ID')).toHaveAttribute('aria-invalid', 'true');
  });

  it('is not in the menu without settings.modify', async () => {
    setup(
      {},
      ALL_PERMISSIONS.filter((p) => p !== 'settings.modify'),
    );
    renderApp(`/l/${LOC_A}/settings/google`);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Google Reservations', level: 1 })).toBeNull());
    expect(screen.queryByRole('link', { name: /Google Reservations/ })).toBeNull();
  });
});

// FEAT-024 P10 (register DR-161 ae): the Integrations overview and More from Guestit.
describe('Integrations overview and More from Guestit (FEAT-024 P10)', () => {
  it('shows each channel with its real state; unbuilt connectors say so instead of a switch', async () => {
    setup(
      {
        [`GET ${BASE}/integrations/google`]: () =>
          ok(google({ status: 'connected', evidence: { firstAt: null, lastAt: null, thisMonth: 3 } })),
        [`GET ${BASE}/reports/channels`]: () =>
          ok({
            from: '2026-09-01',
            to: '2026-09-30',
            origins: [
              { origin: 'link', reservations: 3, guests: 8, cancellations: 0, noShows: 0 },
              { origin: 'unknown', reservations: 2, guests: 4, cancellations: 0, noShows: 0 },
            ],
            weekdays: [0, 0, 0, 0, 0, 0, 0],
            hours: Array.from({ length: 24 }, () => 0),
            allReservations: 40,
            revenue: null,
          }),
      },
      [...MANAGER, 'integration.manage', 'report.read'],
    );
    renderApp(`/l/${LOC_A}/settings/intg`);
    const googleRow = (
      await screen.findByText('Ontvang rechtstreeks reserveringen via Google Search en Google Maps.')
    ).closest('.intg') as HTMLElement;
    expect(within(googleRow).getByText('Verbonden')).toBeInTheDocument();
    expect(within(googleRow).getByRole('button', { name: 'Beheren' })).toBeInTheDocument();
    for (const name of ['Instagram & Facebook', 'TheFork', 'Mollie · Pay.nl · Adyen']) {
      const row = screen.getByText(name).closest('.intg') as HTMLElement;
      expect(within(row).getByText('Nog niet beschikbaar')).toBeInTheDocument();
      expect(within(row).queryByRole('button')).toBeNull();
    }
    // The month's Google bookings: all of them, and those through the link.
    expect((await screen.findByText('Boekingen via Google deze maand')).nextSibling).toHaveTextContent('5');
    expect(screen.getByText('Waarvan via je Google-link').nextSibling).toHaveTextContent('3');
  });

  it('More from Guestit offers no simulated advice or prices', async () => {
    setup();
    renderApp(`/l/${LOC_A}/settings/more`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Meer uit Guestit' })).toBeInTheDocument();
    expect(screen.getByText('Eén gast, één dossier')).toBeInTheDocument();
    expect(screen.queryByText(/€\s?0,00/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ik wil advies' })).toBeNull();
    expect(screen.getAllByText('Nog niet beschikbaar').length).toBeGreaterThanOrEqual(7);
  });
});
