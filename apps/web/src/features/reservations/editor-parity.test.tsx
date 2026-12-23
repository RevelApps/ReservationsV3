import type { Reservation } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderAdvanced } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, operationalDay, reservation } from '../../test/reservation-fixtures';

// FEAT-024 P5 (register DR-161): the reservation editor as the prototype's resEditor — tabs
// General · Guest · History, chips, ± steppers, autosave and the header actions.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const GUEST = '0192f0a0-0000-7000-8000-00000000f001';
const page = (query = '') => `/l/${LOC_A}/reservations?date=${DATE}&view=list${query}`;
const result = (r: Reservation) => ok({ reservation: r, overridden: [] });
const tag = (name: string, colour: string) => ({
  id: `0192f0a0-0000-7000-8000-0000000${name.length.toString().padStart(5, '0')}`,
  kind: 'reservation',
  name,
  colour,
  description: `${name} uitleg`,
  active: true,
  usage: 0,
  version: 1,
});

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const EVERYTHING = [...ALL_PERMISSIONS, 'guest.read', 'audit.activity_read'];

function setup(rows: Reservation[], handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions: EVERYTHING })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: rows }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    ...handlers,
  });
}

describe('the reservation editor as in the prototype', () => {
  it('has the tabs General, Guest and History; no Save button; the footer adds a reservation', async () => {
    const r = reservation(1);
    setup([r]);
    const { router } = await renderAdvanced(page(`&r=${r.id}`));
    const tabs = await screen.findByRole('tablist', { name: 'Onderdelen' });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Algemeen', 'Gast', 'Historie', 'Berichten', 'Waarom deze tafel']);
    expect(screen.getByText('Alle wijzigingen opgeslagen')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Wijzigingen opslaan' })).toBeNull();
    expect(screen.getByRole('heading', { name: '2. Notitie voor het team' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Toevoegen' }));
    await waitFor(() => expect(router.state.location.search).toContain('r=new'));
  });

  it('saves every choice at once, each with its own key and the version the previous one returned', async () => {
    const r = reservation(1, { partySize: 2, durationMinutes: 120 });
    let version = 1;
    const api = setup([r], {
      [`PATCH ${BASE}/reservations/${r.id}`]: (body) => {
        version += 1;
        const patch = (body as { patch: Partial<Reservation> }).patch;
        return result({ ...r, ...patch, version });
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Eén persoon meer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verblijfsduur verlengen' }));
    await waitFor(() => expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(2));
    const [first, second] = api.calls.filter((c) => c.key === `PATCH ${BASE}/reservations/${r.id}`);
    expect(first!.body).toEqual({ version: 1, patch: { partySize: 3 } });
    expect(second!.body).toEqual({ version: 2, patch: { durationMinutes: 135 } });
    expect(first!.headers['Idempotency-Key']).not.toBe(second!.headers['Idempotency-Key']);
    expect(await screen.findByText('Alle wijzigingen opgeslagen')).toBeInTheDocument();
  });

  it('a change by someone else in between reloads and says so', async () => {
    const r = reservation(1);
    let rows = [r];
    const api = fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, permissions: ALL_PERMISSIONS })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      [`GET ${BASE}/reservations`]: () => ok({ items: rows }),
      [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`PATCH ${BASE}/reservations/${r.id}`]: () => {
        rows = [{ ...r, note: 'Door een collega', version: 2 }];
        return error(409, 'STALE_VERSION');
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    const note = await screen.findByLabelText('Notitie voor het team');
    fireEvent.change(note, { target: { value: 'Mijn tekst' } });
    fireEvent.blur(note);
    expect(
      await screen.findByText(
        'Iemand anders heeft deze reservering intussen gewijzigd; je ziet nu de nieuwste versie.',
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Notitie voor het team')).toHaveValue('Door een collega'));
    expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(1);
  });

  it('the header has the visit step, Message and at most two tag pills; status chips run the commands', async () => {
    const r = reservation(1, { guestId: GUEST, tags: ['Raam', 'Allergie', 'Stil'] });
    const api = setup([r], {
      [`GET ${BASE}/tags`]: () => ok({ items: [tag('Raam', '#3E8E5A'), tag('Allergie', '#C2453A')] }),
      [`POST ${BASE}/reservations/${r.id}/cancel`]: () => ok({ ...r, bookingStatus: 'cancelled', version: 2 }),
    });
    const { router } = await renderAdvanced(page(`&r=${r.id}`));
    const region = await screen.findByRole('region', { name: 'Gast 1' });
    const chips = region.querySelector('.op-chips')!;
    expect(chips.querySelectorAll('.tagpill')).toHaveLength(2);
    expect(
      within(region.querySelector<HTMLElement>('.op-acts')!).getByRole('button', { name: 'Aangekomen' }),
    ).toBeInTheDocument();
    // Characteristics: the catalogue's pills, the reservation's own on.
    const traits = within(region).getByRole('group', { name: 'Kenmerken' });
    expect(within(traits).getByRole('button', { name: 'Raam' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(traits).getByRole('button', { name: 'Stil' })).toHaveAttribute('aria-pressed', 'true');
    const status = within(region).getByRole('group', { name: 'Boekingsstatus' });
    expect(within(status).getByRole('button', { name: 'Aangevraagd' })).toBeDisabled();
    fireEvent.click(within(status).getByRole('button', { name: 'Geannuleerd' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/reservations/${r.id}/cancel`)).toBe(1));
    fireEvent.click(within(region).getByRole('button', { name: 'Bericht' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/messages`));
    expect(router.state.location.search).toBe(`?guest=${GUEST}`);
  });

  it('a characteristic is switched with one click and saved at once', async () => {
    const r = reservation(1, { tags: [] });
    const api = setup([r], {
      [`GET ${BASE}/tags`]: () => ok({ items: [tag('Raam', '#3E8E5A')] }),
      [`PATCH ${BASE}/reservations/${r.id}`]: () => result({ ...r, tags: ['Raam'], version: 2 }),
    });
    await renderAdvanced(page(`&r=${r.id}`));
    const traits = await screen.findByRole('group', { name: 'Kenmerken' });
    const raam = await within(traits).findByRole('button', { name: 'Raam' });
    expect(raam).toHaveAttribute('title', 'Raam uitleg');
    fireEvent.click(raam);
    await waitFor(() => expect(api.count(`PATCH ${BASE}/reservations/${r.id}`)).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith('PATCH'))!.body).toEqual({ version: 1, patch: { tags: ['Raam'] } });
  });

  it('the Guest tab shows the contact details, the guest characteristics and the history from the profile', async () => {
    const r = reservation(1, { guestId: GUEST });
    setup([r], {
      [`GET ${BASE}/tags`]: () => ok({ items: [tag('Vaste gast', '#7D7B57')] }),
      [`GET /orgs/${ORG}/guests/${GUEST}`]: () =>
        ok({
          id: GUEST,
          organisationId: ORG,
          name: 'Gast 1',
          email: null,
          phone: '+31612345678',
          phoneShared: false,
          blocked: false,
          tags: ['Vaste gast'],
          language: 'nl',
          notes: null,
          invoiceDetails: null,
          status: 'live',
          mergedIntoId: null,
          consent: [],
          locations: [{ locationId: LOC_A, notes: 'Houdt van de hoektafel', tags: [], visits: 7, noShows: 1 }],
          lastActivityAt: '2026-09-01T10:00:00.000Z',
          version: 1,
          createdAt: '2026-01-01T10:00:00.000Z',
          updatedAt: '2026-09-01T10:00:00.000Z',
        }),
    });
    const { router } = await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('tab', { name: 'Gast' }));
    expect(screen.getByRole('heading', { name: '1. Contactgegevens' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Naam/)).toHaveValue('Gast 1');
    expect(await screen.findByText('Vaste gast')).toBeInTheDocument();
    expect(screen.getByText('7 bezoeken')).toBeInTheDocument();
    expect(screen.getByText('1×')).toBeInTheDocument();
    expect(screen.getByText('Houdt van de hoektafel')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open gastprofiel' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/guests`));
    expect(router.state.location.search).toBe(`?g=${GUEST}`);
  });

  it('More: Resend confirmation and Delete call the server; Delete closes the editor', async () => {
    const r = reservation(1);
    const api = setup([r], {
      [`POST ${BASE}/reservations/${r.id}/resend-confirmation`]: () => ok(r),
      [`POST ${BASE}/reservations/${r.id}/delete`]: () => ok({ ...r, bookingStatus: 'cancelled', version: 2 }),
    });
    const { router } = await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Meer acties' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Bevestiging opnieuw' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/reservations/${r.id}/resend-confirmation`)).toBe(1));
    expect(await screen.findByText('Bevestiging opnieuw klaargezet voor verzending.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Meer acties' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Verwijderen' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/reservations/${r.id}/delete`)).toBe(1));
    expect(api.calls.find((c) => c.key.endsWith('/delete'))!.body).toEqual({ version: 1 });
    await waitFor(() => expect(router.state.location.search).not.toContain('r='));
  });

  it('More: To waiting list opens a new waiting-list entry with the guest, without personal data in the address', async () => {
    const r = reservation(1, { partySize: 4, note: 'Bij het raam' });
    setup([r], { [`GET ${BASE}/waitlist`]: () => ok({ items: [] }) });
    const { router } = await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Meer acties' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Naar wachtlijst' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/waitlist`));
    expect(router.state.location.search).toBe(`?date=${DATE}&w=new`);
    expect(await screen.findByDisplayValue('Gast 1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Bij het raam')).toBeInTheDocument();
  });

  it('the Guest tab says whether a reminder goes out, and else why not', async () => {
    const r = reservation(1);
    let planned = true;
    setup([r], {
      [`GET ${BASE}/reservations/${r.id}/reminder`]: () =>
        ok({
          planned,
          sms: false,
          daysAhead: planned ? 5 : 1,
          minDays: 2,
          enabled: true,
          // ZC item 4: the stored moment, here 48 hours before arrival (not the default 24).
          dueAt: planned ? new Date(Date.parse(r.startAt) - 48 * 3_600_000).toISOString() : null,
        }),
    });
    const first = await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('tab', { name: 'Gast' }));
    expect(await screen.findByText('Herinnering: 48 uur vooraf per e-mail.')).toBeInTheDocument();
    first.unmount();
    planned = false;
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('tab', { name: 'Gast' }));
    expect(await screen.findByText('Geen herinnering: 1 dag vooruit geboekt, de drempel is 2.')).toBeInTheDocument();
  });

  it('a missing reminder never gets a wrong reason: an SMS-only reminder shows, otherwise neutral words (ZC item 4, Codex)', async () => {
    const r = reservation(1);
    let state = { planned: false, sms: false, daysAhead: 7, minDays: 0 };
    setup([r], {
      [`GET ${BASE}/reservations/${r.id}/reminder`]: () => ok({ ...state, enabled: true, dueAt: null }),
    });
    const open = async () => {
      const view = await renderAdvanced(page(`&r=${r.id}`));
      fireEvent.click(await screen.findByRole('tab', { name: 'Gast' }));
      return view;
    };
    // "Always" and booked a week ahead, but no e-mail reminder (e.g. no e-mail address): not "booked too late".
    let view = await open();
    expect(await screen.findByText('Geen herinnering gepland voor deze reservering.')).toBeInTheDocument();
    expect(screen.queryByText(/geboekt toen/)).toBeNull();
    view.unmount();
    // Past the threshold, yet none: the days and the threshold are not the reason.
    state = { planned: false, sms: false, daysAhead: 7, minDays: 2 };
    view = await open();
    expect(await screen.findByText('Geen herinnering gepland voor deze reservering.')).toBeInTheDocument();
    expect(screen.queryByText(/drempel/)).toBeNull();
    view.unmount();
    // Only a phone number: the reminder goes by text message only, never "no reminder".
    state = { planned: false, sms: true, daysAhead: 7, minDays: 0 };
    await open();
    expect(await screen.findByText('Herinnering: alleen per sms.')).toBeInTheDocument();
    expect(screen.queryByText(/Geen herinnering/)).toBeNull();
  });

  it('a night service booked the evening before (daysAhead -1) gets the neutral line, not "-1 day ahead" (ZC item 4, Codex)', async () => {
    const r = reservation(1);
    setup([r], {
      [`GET ${BASE}/reservations/${r.id}/reminder`]: () =>
        ok({ planned: false, sms: false, daysAhead: -1, minDays: 2, enabled: true, dueAt: null }),
    });
    await renderAdvanced(page(`&r=${r.id}`));
    fireEvent.click(await screen.findByRole('tab', { name: 'Gast' }));
    expect(await screen.findByText('Geen herinnering gepland voor deze reservering.')).toBeInTheDocument();
    expect(screen.queryByText(/drempel/)).toBeNull();
  });

  it('agreements: one quiet line, then the form; a discount is recorded, used and listed', async () => {
    const r = reservation(1, { partySize: 4 });
    const AG = '0192f0a0-0000-7000-8000-00000000a001';
    let items: unknown[] = [];
    const agreement = (used: number) => ({
      id: AG,
      kind: 'discount',
      productGroup: null,
      productName: null,
      quantity: null,
      per: null,
      discountKind: 'pct_bill',
      value: 15,
      discountGroup: null,
      text: null,
      conditions: 'Niet met andere acties',
      total: 1,
      used,
      usedAt: used ? '2026-09-24T18:00:00.000Z' : null,
      usedBy: used ? 'Sanne' : null,
      createdBy: 'Sanne',
      createdAt: '2026-09-24T17:00:00.000Z',
      version: used ? 2 : 1,
    });
    const api = setup([r], {
      [`GET ${BASE}/reservations/${r.id}/agreements`]: () => ok({ items }),
      [`POST ${BASE}/reservations/${r.id}/agreements`]: () => {
        items = [agreement(0)];
        return ok(agreement(0));
      },
      [`POST ${BASE}/reservations/${r.id}/agreements/${AG}/use`]: () => {
        items = [agreement(1)];
        return ok(agreement(1));
      },
    });
    await renderAdvanced(page(`&r=${r.id}`));
    expect(await screen.findByText('Geen afgesproken korting, gratis product of andere afspraak.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Afspraak toevoegen' }));
    expect(screen.getByText('gratis desserts')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Korting' }));
    fireEvent.change(screen.getByLabelText('Percentage'), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText('Voorwaarden'), { target: { value: 'Niet met andere acties' } });
    expect(screen.getByText('15% op de rekening')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Afspraak vastleggen' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/reservations/${r.id}/agreements`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/reservations/${r.id}/agreements`)!.body).toEqual({
      kind: 'discount',
      discountKind: 'pct_bill',
      value: 15,
      discountGroup: null,
      conditions: 'Niet met andere acties',
    });
    expect(await screen.findByText('Nog niet toegepast · Niet met andere acties')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gebruikt' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/reservations/${r.id}/agreements/${AG}/use`)).toBe(1));
    expect(api.calls.find((c) => c.key.endsWith('/use'))!.body).toEqual({ version: 1 });
    expect(await screen.findByText('Toegepast · Niet met andere acties · Sanne')).toBeInTheDocument();
    // Used: no removal any more.
    expect(screen.queryByRole('button', { name: 'Afspraak 15% op de rekening verwijderen' })).toBeNull();
  });
});

describe('a reservation under option (ZC item 2, Codex finding 2)', () => {
  it('after the arrival (seated, done) the option is no longer shown, in the list nor in the editor', async () => {
    const seated = reservation(1, { visitStatus: 'seated', optionUntil: '2026-09-21T10:00:00.000Z' });
    const done = reservation(2, { time: '20:00', visitStatus: 'done', optionUntil: '2026-09-21T10:00:00.000Z' });
    setup([seated, done]);
    await renderAdvanced(page(`&r=${seated.id}`));
    await screen.findByRole('button', { name: 'Meer acties' });
    expect(screen.queryAllByTestId('option-pill')).toEqual([]);
  });

  it('an expected reservation whose option ran out still shows it, and staff can lift it', async () => {
    // The fixture's day lies in the past: the arrival has passed, the guest is still expected.
    const r = reservation(1, { optionUntil: '2026-09-21T10:00:00.000Z' });
    const api = setup([r], {
      [`POST ${BASE}/reservations/${r.id}/option`]: () => ok({ ...r, optionUntil: null, version: 2 }),
    });
    await renderAdvanced(page(`&r=${r.id}`));
    expect((await screen.findAllByTestId('option-pill')).map((p) => p.textContent)).toContain('Optie verlopen');
    fireEvent.click(screen.getByRole('button', { name: 'Meer acties' }));
    expect(screen.queryByRole('menuitem', { name: 'Onder optie (1 week)' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Optie opheffen' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/reservations/${r.id}/option`)).toBe(1));
    expect(api.calls.find((c) => c.key.endsWith('/option'))!.body).toEqual({ until: null, version: 1 });
  });
});
