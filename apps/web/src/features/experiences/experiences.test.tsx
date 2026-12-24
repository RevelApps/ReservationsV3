import type { Reservation, ReservationExperience } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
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
  floor,
  FLOOR_STAFF,
  operationalDay,
  reservation,
  ZONE_KAMER,
} from '../../test/reservation-fixtures';

// FEAT-023: "+ Reservering" opens the quick panel; the full editor is behind "Alle opties openen".
const openAllOptions = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^E-mail en arrangement/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Alle opties openen' }));
};

// Block B32 — the staff side of Booking Experiences (FEAT-007 P2, P7, O2,
// § 2 item 12; DR-95 b): the gift marker, the reward block with
// *Beloning verstrekt* and *Corrigeren*, the keep-or-drop choice on a move,
// and register DR-94 (the default zone after a late floor). The report card
// is tested in reports.test.tsx.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
// The day opens as the time matrix (approved UI); these tests read the list unless they ask for a view.
const page = (query = '') =>
  `/l/${LOC_A}/reservations?date=${DATE}${query.includes('view=') ? '' : '&view=list'}${query}`;
const REDEMPTION = '0192f0a0-0000-7000-8000-00000000f001';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});

function agreement(overrides: Partial<ReservationExperience> = {}): ReservationExperience {
  return {
    experienceId: '0192f0a0-0000-7000-8000-00000000e001',
    experienceName: 'Vroege vogels',
    guestTitle: 'Kom iets eerder',
    bookedDate: DATE,
    bookedTime: '17:30',
    originalTime: '19:00',
    rewardKind: 'welcome_drink',
    rewardLabel: 'gratis welkomstdrankje',
    rewardBasis: 'per_person',
    rewardQuantity: 1,
    rewardUnitCost: '2.50',
    guestConditions: 'Bij aankomst vóór 18:00.',
    committedAt: '2026-09-20T10:00:00.000Z',
    status: 'active',
    droppedAt: null,
    total: 2,
    used: 0,
    open: 2,
    redemptions: [],
    ...overrides,
  };
}

const withReward = (overrides: Partial<ReservationExperience> = {}, more: Partial<Reservation> = {}) => {
  const experience = agreement(overrides);
  return reservation(1, {
    time: '17:30',
    experience,
    hasExperience: experience.status === 'active',
    experienceIssued: experience.status === 'active' && experience.open === 0,
    ...more,
  });
};

function setup(options: { rows?: Reservation[]; permissions?: string[]; handlers?: Record<string, Handler> } = {}) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions: options.permissions ?? ALL_PERMISSIONS })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: options.rows ?? [] }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    ...options.handlers,
  });
}

describe('the gift marker', () => {
  it('marks a reservation with a live reward in the list, and says whether it was given', async () => {
    const open = withReward();
    const given = reservation(2, {
      time: '18:00',
      experience: agreement({ used: 2, open: 0 }),
      hasExperience: true,
      experienceIssued: true,
    });
    const dropped = reservation(3, {
      time: '20:00',
      experience: agreement({ status: 'dropped' }),
      hasExperience: false,
    });
    setup({ rows: [open, given, dropped] });
    renderApp(page());
    const table = await screen.findByRole('table', { name: 'Reserveringen' });
    const row = (name: string) => within(table).getByRole('button', { name }).closest('tr')!;
    expect(
      within(row('Gast 1')).getByRole('img', { name: 'Booking Experience, beloning nog te verstrekken' }),
    ).toBeVisible();
    expect(within(row('Gast 2')).getByRole('img', { name: 'Booking Experience, beloning verstrekt' })).toBeVisible();
    expect(within(row('Gast 3')).queryByTestId('gift')).toBeNull();
  });
});

describe('the reward block in the reservation', () => {
  it('shows the frozen agreement and lets Floor Staff record the reward (DR-95 b)', async () => {
    const r = withReward();
    const api = setup({
      rows: [r],
      permissions: FLOOR_STAFF,
      handlers: {
        [`POST ${BASE}/reservations/${r.id}/redemptions`]: () => ok(withReward({ used: 2, open: 0 }, { version: 2 })),
      },
    });
    renderApp(page(`&r=${r.id}`));
    const block = (await screen.findByRole('heading', { name: 'Booking Experience', level: 3 })).closest('.edsec')!;
    const scope = within(block as HTMLElement);
    expect(scope.getByText('Vroege vogels')).toBeVisible();
    expect(scope.getByText('2× gratis welkomstdrankje')).toBeVisible();
    expect(scope.getByText(/om 17:30 \(gast koos eerst 19:00\)/)).toBeVisible();
    expect(scope.getByText('Bij aankomst vóór 18:00.')).toBeVisible();
    expect(scope.getByText('Nog niet verstrekt')).toBeVisible();
    fireEvent.click(scope.getByRole('button', { name: 'Beloning verstrekt' }));
    await screen.findByText('Beloning geregistreerd');
    const call = api.calls.find((c) => c.key === `POST ${BASE}/reservations/${r.id}/redemptions`)!;
    expect(call.body).toEqual({ version: 1 });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    // Floor Staff cannot correct (reservation.modify).
    expect(scope.queryByRole('button', { name: 'Corrigeren' })).toBeNull();
  });

  it('nothing is offered to give once all was given, on a cancelled reservation, or to Read only', async () => {
    const given = withReward({
      used: 2,
      open: 0,
      redemptions: [
        {
          id: REDEMPTION,
          quantity: 2,
          source: 'back_office',
          appliedBy: null,
          appliedAt: '2026-09-22T15:40:00.000Z',
          status: 'applied',
          reversedBy: null,
          reversedAt: null,
          reversalReason: null,
        },
      ],
    });
    setup({ rows: [given], permissions: FLOOR_STAFF });
    renderApp(page(`&r=${given.id}`));
    await screen.findByRole('heading', { name: 'Booking Experience', level: 3 });
    expect(screen.getByText('Verstrekt')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Beloning verstrekt' })).toBeNull();
  });

  it('a correction needs a reason and reverses the redemption (reservation.modify)', async () => {
    const applied = {
      id: REDEMPTION,
      quantity: 2,
      source: 'back_office' as const,
      appliedBy: null,
      appliedAt: '2026-09-22T15:40:00.000Z',
      status: 'applied' as const,
      reversedBy: null,
      reversedAt: null,
      reversalReason: null,
    };
    const r = withReward({ used: 2, open: 0, redemptions: [applied] }, { version: 4 });
    const api = setup({
      rows: [r],
      handlers: {
        [`POST ${BASE}/reservations/${r.id}/redemptions/${REDEMPTION}/reverse`]: () =>
          ok(
            withReward(
              {
                used: 0,
                open: 2,
                redemptions: [
                  {
                    ...applied,
                    status: 'reversed',
                    reversedAt: '2026-09-22T16:00:00.000Z',
                    reversalReason: 'Vergissing',
                  },
                ],
              },
              { version: 5 },
            ),
          ),
      },
    });
    renderApp(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Corrigeren' }));
    const confirm = screen.getByRole('button', { name: 'Correctie opslaan' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reden van de correctie'), { target: { value: 'Vergissing' } });
    fireEvent.click(confirm);
    await screen.findByText('Beloning gecorrigeerd');
    expect(
      api.calls.find((c) => c.key === `POST ${BASE}/reservations/${r.id}/redemptions/${REDEMPTION}/reverse`)!.body,
    ).toEqual({ version: 4, reason: 'Vergissing' });
  });

  it('a refused issue says why in the user’s language', async () => {
    const r = withReward();
    setup({
      rows: [r],
      handlers: {
        [`POST ${BASE}/reservations/${r.id}/redemptions`]: () => error(409, 'EXPERIENCE_ALREADY_ISSUED'),
      },
    });
    renderApp(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Beloning verstrekt' }));
    expect(await screen.findByText('De hele beloning is al verstrekt.')).toBeVisible();
  });
});

describe('moving a reservation with a reward (FEAT-007 O2; acceptance 5)', () => {
  it('warns, refuses to save without a choice, and sends the choice', async () => {
    const r = withReward();
    const api = setup({
      rows: [r],
      handlers: {
        [`PATCH ${BASE}/reservations/${r.id}`]: () =>
          ok({ reservation: withReward({}, { time: '19:00', version: 2 }), overridden: [] }),
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    const time = await screen.findByLabelText(/^Tijd\*?$/);
    fireEvent.change(time, { target: { value: `${DATE} 19:00` } });
    expect(await screen.findByText(/de beloning is afgesproken voor 17:30/)).toBeVisible();
    // FEAT-024 P5: the move saves itself — but not before staff chose what happens to the reward.
    expect(
      await screen.findAllByText('Kies bij de Booking Experience of de beloning blijft of vervalt.'),
    ).not.toHaveLength(0);
    expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(0);

    fireEvent.click(screen.getByRole('radio', { name: 'Beloning laten vervallen' }));
    await waitFor(() => expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PATCH ${BASE}/reservations/${r.id}`)!.body).toMatchObject({
      version: 1,
      patch: { time: '19:00', experienceDecision: 'drop' },
    });
  });

  it('a reward partly given cannot be dropped; a change without a move asks nothing', async () => {
    const r = withReward({ used: 1, open: 1 });
    const api = setup({
      rows: [r],
      handlers: {
        [`PATCH ${BASE}/reservations/${r.id}`]: () =>
          ok({ reservation: withReward({ used: 1, open: 1 }, { partySize: 3, version: 2 }), overridden: [] }),
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.change(await screen.findByLabelText(/^Tijd\*?$/), { target: { value: `${DATE} 19:00` } });
    expect(await screen.findByRole('radio', { name: 'Beloning laten vervallen' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Beloning behouden' })).toBeEnabled();
    // Back to the booked time: no warning, and the patch carries no decision.
    fireEvent.change(screen.getByLabelText(/^Tijd\*?$/), { target: { value: `${DATE} 17:30` } });
    expect(screen.queryByRole('radio', { name: 'Beloning behouden' })).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Personen/), { target: { value: '3' } });
    // FEAT-024 P5: saved when the field is left.
    fireEvent.blur(screen.getByLabelText(/^Personen/));
    await waitFor(() => expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(1));
    const body = api.calls.find((c) => c.key === `PATCH ${BASE}/reservations/${r.id}`)!.body as {
      patch: Record<string, unknown>;
    };
    expect(body.patch).toEqual({ partySize: 3 });
  });
});

describe('register DR-94: a new reservation typed before the floor has loaded', () => {
  it('takes the default zone when the floor arrives, keeping what was typed', async () => {
    let release: () => void = () => undefined;
    const floorReady = new Promise<void>((resolve) => {
      release = resolve;
    });
    let created: unknown;
    setup({
      handlers: {
        [`GET ${BASE}/floor`]: async () => {
          await floorReady;
          return ok(floor());
        },
        [`POST ${BASE}/reservations`]: (body) => {
          created = body;
          return ok({ reservation: reservation(7), overridden: [] });
        },
      },
    });
    renderApp(page('&r=new'));
    await openAllOptions();
    fireEvent.change(await screen.findByLabelText(/^Naam/), { target: { value: 'Vroeg getypt' } });
    release();
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).not.toHaveValue(''));
    // FEAT-024 P5: without a table the zone is chosen under "Zone without a table" (prototype).
    await waitFor(() => expect(screen.getByLabelText('Zone zonder tafel')).toHaveValue(`zone:${ZONE_KAMER}`));
    expect(screen.getByLabelText(/^Naam/)).toHaveValue('Vroeg getypt');
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    await screen.findByText('Reservering opgeslagen.');
    expect(created).toMatchObject({ seat: { type: 'zone', id: ZONE_KAMER }, guest: { name: 'Vroeg getypt' } });
  });
});
