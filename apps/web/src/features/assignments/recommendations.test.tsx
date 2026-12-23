import { type Recommendation, type RecommendationList, type Reservation, ScoreComponentKey } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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
  renderAdvanced,
  renderApp,
} from '../../test/harness';
import {
  ALL_PERMISSIONS,
  DATE,
  FLOOR_STAFF,
  floor,
  K1,
  K2,
  operationalDay,
  reservation,
  S1,
} from '../../test/reservation-fixtures';

// Block B20 component tests: the suggestions on the "to be assigned" screen
// (apply through the plan application, ignore, a stale suggestion, the
// optimizer out of time) and "why this table" in the reservation editor,
// against a fake API. The flow against the real API is in
// e2e/recommendations.e2e.ts.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const SERVICE = '0192f0a0-0000-7000-8000-0000000000d1';
const PLAN = '0192f0a0-0000-7000-8000-0000000000e1';
const ASSIGNMENT = '0192f0a0-0000-7000-8000-00000000aa01';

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
  return fakeApi({
    'GET /me': () =>
      ok(me({ locationId: LOC_A, permissions: options.permissions ?? ALL_PERMISSIONS, locale: options.locale })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: options.rows ?? [] }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    ...options.handlers,
  });
}

const guest = reservation(1, {
  seatId: K1,
  guest: { name: 'Anna', email: null, phone: null },
  partySize: 2,
  time: '19:00',
  version: 3,
  assignment: { id: ASSIGNMENT, state: 'provisional', locked: false, origin: 'engine' },
});

const suggestion = (extra: Partial<Recommendation> = {}): Recommendation => ({
  id: 'rec-1',
  planId: PLAN,
  optimizerVersion: 'b19.1',
  date: DATE,
  serviceId: SERVICE,
  moves: [
    {
      reservationId: guest.id,
      reservationVersion: 3,
      assignmentId: ASSIGNMENT,
      from: { type: 'table', id: K1, label: 'K1' },
      to: { type: 'table', id: S1, label: 'S1' },
      partySize: 2,
    },
  ],
  reason: 'less-waste',
  effect: { total: 3, components: [{ key: 'seatWaste', delta: 3 }] },
  ...extra,
});

const list = (service: Partial<RecommendationList['services'][number]> = {}): RecommendationList => ({
  date: DATE,
  services: [
    {
      serviceId: SERVICE,
      name: 'Diner',
      planId: PLAN,
      cutoffPassed: false,
      trigger: { kind: 'cancel', at: '2026-09-22T16:05:00.000Z', reservationId: null },
      recommendations: [suggestion()],
      ignored: 0,
      lockCost: null,
      unavailable: false,
      ...service,
    },
  ],
});

const assignPage = `/l/${LOC_A}/assign?date=${DATE}&service=${SERVICE}`;

describe('suggestions on the "to be assigned" screen (OPT-005, OPT-006)', () => {
  it('names the guest, the move, why, the gain and the event; Apply sends the moves through the plan application', async () => {
    const api = setup({
      rows: [guest],
      handlers: {
        [`GET ${BASE}/assignments/recommendations`]: () => ok(list({ lockCost: 2.5 })),
        [`POST ${BASE}/assignments/plan/apply`]: () => ok({ planId: PLAN, applied: 1, reservations: [] }),
      },
    });
    renderApp(assignPage);
    const panel = await screen.findByRole('region', { name: /Voorstellen/ });
    expect(await within(panel).findByText('Anna')).toBeInTheDocument();
    expect(within(panel).getByText(/\(2p\) van K1 naar S1/)).toBeInTheDocument();
    expect(within(panel).getByText(/Minder lege stoelen\. · winst 3\.0/)).toBeInTheDocument();
    expect(within(panel).getByText(/na een annulering om/)).toBeInTheDocument();
    expect(within(panel).getByText(/Vastgezette tafels kosten deze service 2\.5 punten/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Toepassen' }));
    await screen.findByText('Voorstel toegepast.');
    expect(api.calls.find((c) => c.key === `POST ${BASE}/assignments/plan/apply`)!.body).toEqual({
      planId: PLAN,
      optimizerVersion: 'b19.1',
      date: DATE,
      serviceId: SERVICE,
      trigger: 'cancel',
      moves: [{ reservationId: guest.id, reservationVersion: 3, assignmentId: ASSIGNMENT, toSeatId: S1 }],
    });
    expect(
      api.calls.find((c) => c.key === `POST ${BASE}/assignments/plan/apply`)!.headers['Idempotency-Key'],
    ).toBeTruthy();
  });

  it('Ignore records it; the refreshed list says one is hidden', async () => {
    let ignored = false;
    const api = setup({
      rows: [guest],
      handlers: {
        [`GET ${BASE}/assignments/recommendations`]: () =>
          ok(ignored ? list({ recommendations: [], ignored: 1 }) : list()),
        [`POST ${BASE}/assignments/recommendations/ignore`]: () => {
          ignored = true;
          return ok({ ignored: 1 });
        },
      },
    });
    renderApp(assignPage);
    fireEvent.click(await screen.findByRole('button', { name: 'Negeren' }));
    await screen.findByText('Voorstel genegeerd.');
    expect(api.calls.find((c) => c.key.endsWith('/recommendations/ignore'))!.body).toEqual({
      planId: PLAN,
      optimizerVersion: 'b19.1',
      date: DATE,
      serviceId: SERVICE,
      trigger: 'cancel',
      moves: [{ reservationId: guest.id, reservationVersion: 3, toSeatId: S1 }],
    });
    expect(await screen.findByText(/1 genegeerd voorstel is verborgen/)).toBeInTheDocument();
  });

  it('an outdated suggestion: the server refuses it, the screen says so and refreshes', async () => {
    const api = setup({
      rows: [guest],
      handlers: {
        [`GET ${BASE}/assignments/recommendations`]: () => ok(list()),
        [`POST ${BASE}/assignments/plan/apply`]: () => error(409, 'STALE_PLAN'),
      },
    });
    renderApp(assignPage);
    fireEvent.click(await screen.findByRole('button', { name: 'Toepassen' }));
    await screen.findByText('De situatie is veranderd; de voorstellen zijn ververst.');
    await waitFor(() => expect(api.count(`GET ${BASE}/assignments/recommendations`)).toBeGreaterThan(1));
  });

  it('the optimizer out of time: assign by hand; and in English', async () => {
    setup({
      locale: 'en',
      handlers: {
        [`GET ${BASE}/assignments/recommendations`]: () =>
          ok(list({ unavailable: true, planId: null, recommendations: [], trigger: null })),
      },
    });
    renderApp(assignPage);
    expect(
      await screen.findByText('Suggestions are not available right now. Assign tables by hand.'),
    ).toBeInTheDocument();
  });

  it('Floor Staff (no table.assign) do not see suggestions and the screen does not ask for them', async () => {
    const api = setup({ permissions: [...FLOOR_STAFF] });
    renderApp(assignPage);
    await screen.findByRole('table', { name: 'Nog toe te wijzen' });
    expect(screen.queryByRole('region', { name: /Voorstellen/ })).not.toBeInTheDocument();
    expect(api.count(`GET ${BASE}/assignments/recommendations`)).toBe(0);
  });
});

describe('why this table (OPT-008)', () => {
  it('the editor tab shows who chose the table, the possible seats and why the others did not fit', async () => {
    setup({
      rows: [guest],
      handlers: {
        [`GET ${BASE}/assignments/${ASSIGNMENT}/explain`]: () =>
          ok({
            assignmentId: ASSIGNMENT,
            reservationId: guest.id,
            source: 'now',
            decision: null,
            seat: { type: 'table', id: K1, label: 'K1' },
            origin: 'engine',
            candidates: [
              {
                seat: { type: 'table', id: K1, label: 'K1' },
                seats: 4,
                status: 'chosen',
                reasons: [],
                warnings: [],
                rank: 2,
                score: -3,
              },
              {
                seat: { type: 'table', id: S1, label: 'S1' },
                seats: 2,
                status: 'feasible',
                reasons: [],
                warnings: [],
                rank: 1,
                score: 0,
              },
              {
                seat: { type: 'table', id: K2, label: 'K2' },
                seats: 4,
                status: 'discarded',
                reasons: ['occupied'],
                warnings: [],
                rank: null,
                score: null,
              },
            ],
            constraints: { candidateReasons: [], overridden: [] },
            weights: Object.fromEntries(ScoreComponentKey.options.map((key) => [key, key === 'seatWaste' ? 1 : 0])),
          }),
      },
    });
    await renderAdvanced(`/l/${LOC_A}/reservations?date=${DATE}&r=${guest.id}`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Waarom deze tafel' }));
    const why = await screen.findByRole('list', { name: 'Waarom deze tafel' });
    expect(screen.getByText(/Guestit koos K1 voor de online boeking\./)).toBeInTheDocument();
    expect(screen.getByText(/uitgelegd zoals de zaal nu is/)).toBeInTheDocument();
    const items = within(why)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items[0]).toMatch(/K1.*gekozen/);
    expect(items[1]).toMatch(/S1.*mogelijk.*optie 1 · score 0\.0/);
    expect(items[2]).toMatch(/K2.*niet mogelijk/);
  });
});
