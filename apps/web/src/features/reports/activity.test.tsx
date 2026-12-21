import type { ActivityEntry } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { openMenuGroup } from '../../test/menu';

// FEAT-016 component tests: Reports → Log against a fake API. The server
// filters and resolves names (apps/api/test/audit/activity.integration.test.ts);
// here: the tab, the filters sent, the words of an entry, the CSV download, a
// row that opens its reservation, and who sees the tab. The flow against the
// real API is in e2e/activity-log.e2e.ts.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const RES = '0192f0a0-0000-7000-8000-0000000000e1';
const STAFF = '0192f0a0-0000-7000-8000-0000000000d1';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const entry = (extra: Partial<ActivityEntry>): ActivityEntry => ({
  id: '0192f0a0-0000-7000-8000-000000000a01',
  occurredAt: new Date().toISOString(),
  action: 'reservation.update',
  kinds: ['table'],
  actor: { type: 'staff', id: STAFF, name: 'Ming Hua Huang', via: null, viaHq: false },
  reservation: { id: RES, guestName: 'Okonkwo', date: today, time: '18:30', partySize: 2, table: 'T7' },
  changes: [{ field: 'table', from: 'T4', to: 'T7' }],
  ...extra,
});

const ENTRIES: ActivityEntry[] = [
  entry({}),
  entry({
    id: '0192f0a0-0000-7000-8000-000000000a02',
    action: 'reservation.cancel',
    kinds: ['status'],
    actor: { type: 'guest', id: null, name: null, via: 'email', viaHq: false },
    changes: [{ field: 'status', from: 'confirmed', to: 'cancelled' }],
  }),
  entry({
    id: '0192f0a0-0000-7000-8000-000000000a03',
    action: 'reservation.create',
    kinds: ['new'],
    actor: { type: 'guest', id: null, name: null, via: 'google', viaHq: false },
    changes: [{ field: 'source', from: null, to: 'google' }],
  }),
  entry({
    id: '0192f0a0-0000-7000-8000-000000000a04',
    kinds: ['table', 'time'],
    changes: [
      { field: 'table', from: 'T4', to: 'T7' },
      { field: 'time', from: '19:00', to: '19:30' },
      { field: 'note', from: null, to: null },
    ],
  }),
];

function setup(options: { permissions?: string[]; handlers?: Record<string, Handler> } = {}) {
  return fakeApi({
    'GET /me': () =>
      ok(
        me({
          locationId: LOC_A,
          permissions: options.permissions ?? [
            'location.read',
            'report.read',
            'reservation.read',
            'audit.activity_read',
          ],
        }),
      ),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/activity`]: () => ok({ items: ENTRIES, nextCursor: null }),
    [`GET ${BASE}/activity/people`]: () => ok({ items: [{ id: STAFF, name: 'Ming Hua Huang' }] }),
    ...options.handlers,
  });
}

const activityUrls = () =>
  vi
    .mocked(fetch)
    .mock.calls.map(([input]) => new URL(String(input), 'http://localhost'))
    .filter((url) => url.pathname.endsWith('/activity'));

describe('Reports → Log (FEAT-016)', () => {
  it('lists who did what, with the reservation and old → new values', async () => {
    setup();
    renderApp(`/l/${LOC_A}/reports/log`);
    expect(await screen.findByRole('heading', { name: 'Rapportage' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Logboek' })).toHaveAttribute('aria-current', 'page');
    expect((await screen.findAllByText('Tafel gewijzigd')).length).toBe(2);
    const rows = screen.getAllByRole('button', { name: /Okonkwo/ });
    expect(rows[0]).toHaveTextContent(/Tafel gewijzigd.*T4 → T7.*Okonkwo · 18:30 · 2p · T7.*Ming Hua Huang/);
    expect(rows[1]).toHaveTextContent(/Geannuleerd door de gast \(selfservice\).*Bevestigd → Geannuleerd/);
    expect(rows[1]).toHaveTextContent('Gast via de bevestigingsmail');
    expect(rows[2]).toHaveTextContent(/Reservering aangemaakt.*via Google.*Gast via Google/);
    // One save of table and time: both changes, the note only as changed.
    expect(rows[3]).toHaveTextContent('tafel T4 → T7 · tijd 19:00 → 19:30 · notitie gewijzigd');
    expect(screen.getByRole('heading', { name: 'Vandaag' })).toBeInTheDocument();
    expect(screen.getByText('4 activiteiten')).toHaveAttribute('role', 'status');
    const [first] = activityUrls();
    expect(Object.fromEntries(first!.searchParams)).toMatchObject({ from: today, to: today, limit: '100' });
  });

  it('an option set and lifted reads as such, with its deadline (ZC item 2)', async () => {
    setup({
      handlers: {
        [`GET ${BASE}/activity`]: () =>
          ok({
            items: [
              entry({
                action: 'reservation.option_set',
                kinds: ['status'],
                changes: [{ field: 'option', from: null, to: '2026-09-22 14:00' }],
              }),
              entry({
                id: '0192f0a0-0000-7000-8000-000000000a05',
                action: 'reservation.option_cleared',
                kinds: ['status'],
                changes: [{ field: 'option', from: '2026-09-22 14:00', to: null }],
              }),
            ],
            nextCursor: null,
          }),
      },
    });
    renderApp(`/l/${LOC_A}/reports/log`);
    const rows = await screen.findAllByRole('button', { name: /Okonkwo/ });
    expect(rows[0]).toHaveTextContent(/Onder optie gezet.*— → .*22 sep.*14:00/);
    expect(rows[1]).toHaveTextContent(/Optie opgeheven.*22 sep.*14:00 → —/);
  });

  it('period, kind, who and text go to the server together', async () => {
    setup();
    renderApp(`/l/${LOC_A}/reports/log`);
    await screen.findAllByText('Tafel gewijzigd');
    fireEvent.click(screen.getByRole('button', { name: '7 dagen' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Soort activiteit' })).getByRole('button', { name: 'Tafels' }),
    );
    await screen.findByRole('option', { name: 'Ming Hua Huang' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Door wie' }), { target: { value: STAFF } });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Zoeken in het logboek' }), { target: { value: ' T4 ' } });
    await waitFor(() =>
      expect(Object.fromEntries(activityUrls().at(-1)!.searchParams)).toEqual({
        from: new Date(Date.parse(`${today}T12:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10),
        to: today,
        kind: 'table',
        actor: STAFF,
        q: 'T4',
        limit: '100',
      }),
    );
  });

  it('exports exactly the filter shown as CSV', async () => {
    setup();
    const createObjectURL = vi.fn(() => 'blob:log');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    renderApp(`/l/${LOC_A}/reports/log`);
    await screen.findAllByText('Tafel gewijzigd');
    fireEvent.click(screen.getByRole('button', { name: 'Status en annuleringen' }));
    fireEvent.click(await screen.findByRole('button', { name: /Exporteren \(csv\)/ }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    const csv = activityUrls().find((url) => url.searchParams.get('format') === 'csv')!;
    expect(Object.fromEntries(csv.searchParams)).toEqual({ from: today, to: today, kind: 'status', format: 'csv' });
  });

  it('a row opens its reservation on its day', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/reports/log`);
    await screen.findAllByText('Tafel gewijzigd');
    fireEvent.click(screen.getAllByRole('button', { name: /Okonkwo/ })[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reservations`));
    expect(router.state.location.search).toBe(`?date=${today}&r=${RES}`);
  });

  it('says so when nothing matches', async () => {
    setup({ handlers: { [`GET ${BASE}/activity`]: () => ok({ items: [], nextCursor: null }) } });
    renderApp(`/l/${LOC_A}/reports/log`);
    expect(await screen.findByText('Niets gevonden')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Exporteren/ })).not.toBeInTheDocument();
  });

  it('pages with the server cursor when there is more', async () => {
    let call = 0;
    setup({
      handlers: {
        [`GET ${BASE}/activity`]: () => {
          call += 1;
          return call === 1
            ? ok({ items: ENTRIES.slice(0, 2), nextCursor: 'next-1' })
            : ok({ items: ENTRIES.slice(2), nextCursor: null });
        },
      },
    });
    renderApp(`/l/${LOC_A}/reports/log`);
    await screen.findAllByText('Tafel gewijzigd');
    expect(screen.getByText('De nieuwste 2 activiteiten')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Toon meer' }));
    expect(await screen.findByText('4 activiteiten')).toBeInTheDocument();
    expect(activityUrls().at(-1)!.searchParams.get('cursor')).toBe('next-1');
    expect(screen.queryByRole('button', { name: 'Toon meer' })).not.toBeInTheDocument();
  });

  it('the Log tab needs "view activity log"; with it alone Reports opens on the Log', async () => {
    setup({ permissions: ['location.read', 'reservation.read', 'report.read'] });
    renderApp(`/l/${LOC_A}/reports`);
    await screen.findByRole('heading', { name: 'Rapportage' });
    expect(screen.queryByRole('link', { name: 'Logboek' })).not.toBeInTheDocument();
  });

  it('a user who may only view the log reaches it from the menu', async () => {
    setup({ permissions: ['location.read', 'reservation.read', 'audit.activity_read'] });
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    fireEvent.click(within((await openMenuGroup('Inzichten'))!).getByRole('link', { name: 'Rapportage' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reports/log`));
    expect((await screen.findAllByText('Tafel gewijzigd')).length).toBe(2);
    expect(screen.queryByRole('link', { name: 'Overzicht' })).not.toBeInTheDocument();
  });
});
