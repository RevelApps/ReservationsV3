import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, LOC_B, location, me, ok, ORG, renderApp } from '../../test/harness';
import { openMenuGroup } from '../../test/menu';
import { DATE } from '../../test/reservation-fixtures';

// Block B22c component tests: the HQ area (register DR-75 c–f).

const HQ = ['reservation.read', 'reservation.group_manage', 'location.read', 'location.manage', 'settings.modify'];
const RES = '0192f0a0-0000-7000-8000-00000000c001';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const totals = (reservations: number, covers: number, requests = 0, unassigned = 0) => ({
  reservations,
  covers,
  requests,
  unassigned,
});

function setup(
  handlers: Record<string, Handler> = {},
  membership: { locationId?: string; permissions?: string[] } = {},
) {
  return fakeApi({
    'GET /me': () => ok(me({ permissions: HQ, ...membership })),
    [`GET /orgs/${ORG}/locations`]: () =>
      ok({ items: [location(LOC_A, 'Noord Utrecht'), location(LOC_B, 'Amersfoort')] }),
    [`GET /orgs/${ORG}/reservations`]: () =>
      ok({
        businessDate: DATE,
        totals: totals(1, 4, 1, 1),
        locations: [
          {
            locationId: LOC_B,
            name: 'Amersfoort',
            timeZone: 'Europe/Amsterdam',
            totals: totals(1, 4, 1, 1),
            items: [
              {
                id: RES,
                locationId: LOC_B,
                time: '19:30',
                startAt: `${DATE}T17:30:00.000Z`,
                partySize: 4,
                guestName: 'De Vries',
                hasRemark: false,
                attachmentCount: 1,
                hasInvoiceDetails: true,
                bookingStatus: 'request',
                visitStatus: 'expected',
                seat: null,
              },
            ],
          },
          { locationId: LOC_A, name: 'Noord Utrecht', timeZone: 'Europe/Amsterdam', totals: totals(0, 0), items: [] },
        ],
      }),
    [`GET /orgs/${ORG}/reservations/week`]: () =>
      ok({
        from: DATE,
        dates: Array.from({ length: 7 }, (_, i) => `2026-09-${String(22 + i).padStart(2, '0')}`),
        locations: [
          {
            locationId: LOC_B,
            name: 'Amersfoort',
            days: Array.from({ length: 7 }, (_, i) => ({ reservations: i, covers: i * 2 })),
          },
        ],
      }),
    ...handlers,
  });
}

describe('the HQ area', () => {
  it('an organisation membership gets the HQ menu; the overview shows every location and opens a booking in its own', async () => {
    setup();
    renderApp(`/l/${LOC_A}/hq?date=${DATE}`);
    // OS-002: HQ is a section of the menu group Inzichten.
    const nav = within((await openMenuGroup('Inzichten'))!).getByRole('group', { name: 'Hoofdkantoor' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Overzicht', 'Locaties', 'Andere locaties tonen']);
    expect(await screen.findByRole('heading', { name: 'Amersfoort' })).toBeInTheDocument();
    expect(screen.getByText('Geen reserveringen op deze dag.')).toBeInTheDocument();
    expect(screen.getByText(/1 aanvraag · 1 zonder tafel/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'De Vries' })).toHaveAttribute(
      'href',
      `/l/${LOC_B}/reservations?date=${DATE}&r=${RES}`,
    );
    expect(screen.getByRole('table', { name: 'Gasten per locatie deze week' })).toHaveTextContent('12 gasten');
    // Block B31: the paperclip as a marker only — the facts, never the details (FEAT-004; B31 acceptance 3).
    expect(screen.getByRole('img', { name: 'Extra informatie: 1 bijlage en factuurgegevens' })).toHaveTextContent('1');
  });

  it('a location membership has no HQ menu', async () => {
    setup({}, { locationId: LOC_A, permissions: ['reservation.read', 'reservation.create'] });
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}`);
    const insights = await openMenuGroup('Inzichten');
    expect(insights && within(insights).queryByRole('group', { name: 'Hoofdkantoor' })).toBeNull();
  });

  it('creates a location with one submit and reloads the list', async () => {
    const api = setup({
      [`POST /orgs/${ORG}/locations`]: () => ({ status: 201, body: location(LOC_B, 'Zeist') }),
    });
    renderApp(`/l/${LOC_A}/hq/locations`);
    fireEvent.click(await screen.findByRole('button', { name: 'Nieuwe locatie' }));
    fireEvent.change(screen.getByLabelText(/^Naam/), { target: { value: 'Zeist' } });
    fireEvent.change(screen.getByLabelText(/^Interne naam/), { target: { value: 'Zeist-Centrum' } });
    fireEvent.change(screen.getByLabelText(/^Plaats/), { target: { value: 'Zeist' } });
    fireEvent.change(screen.getByLabelText(/^Adres van de boekingspagina/), { target: { value: 'zeist' } });
    const save = screen.getByRole('button', { name: 'Opslaan' });
    fireEvent.click(save);
    fireEvent.click(save);
    await screen.findByText('Locatie Zeist aangemaakt.');
    const posts = api.calls.filter((c) => c.key === `POST /orgs/${ORG}/locations`);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({
      name: 'Zeist',
      slug: 'zeist-centrum',
      publicSlug: 'zeist',
      timezone: 'Europe/Amsterdam',
      address: { line: null, postalCode: null, town: 'Zeist', country: 'NL' },
      phone: null,
      email: null,
    });
  });

  it('sibling links: hiding a location sends its id with the version read', async () => {
    const api = setup({
      [`GET /orgs/${ORG}/sibling-links`]: () =>
        ok({
          enabled: true,
          version: 3,
          locations: [
            { locationId: LOC_B, name: 'Amersfoort', town: 'Amersfoort', shown: true },
            { locationId: LOC_A, name: 'Noord Utrecht', town: 'Utrecht', shown: true },
          ],
        }),
      [`PUT /orgs/${ORG}/sibling-links`]: () => ok({ enabled: true, version: 4, locations: [] }),
    });
    renderApp(`/l/${LOC_A}/hq/siblings`);
    fireEvent.click(await screen.findByRole('switch', { name: 'Amersfoort voorstellen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    await waitFor(() => expect(api.calls.some((c) => c.key === `PUT /orgs/${ORG}/sibling-links`)).toBe(true));
    expect(api.calls.find((c) => c.key === `PUT /orgs/${ORG}/sibling-links`)!.body).toEqual({
      enabled: true,
      hidden: [LOC_B],
      version: 3,
    });
  });
});
