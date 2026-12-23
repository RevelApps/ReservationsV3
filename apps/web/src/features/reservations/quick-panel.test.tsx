import type { Reservation } from '@guestit/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import {
  ALL_PERMISSIONS,
  DATE,
  floor,
  K1,
  operationalDay,
  reservation,
  ZONE_KAMER,
} from '../../test/reservation-fixtures';
import { guestLabel } from './labels';

// FEAT-023 (register DR-160): the quick "New reservation" panel against a fake API.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const page = (query = '') => `/l/${LOC_A}/reservations?date=${DATE}&view=list${query}`;
const GUEST_ID = '0192f0a0-0000-7000-8000-000000000777';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});

function setup(handlers: Record<string, Handler> = {}, permissions: string[] = ALL_PERMISSIONS) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: [] }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    [`GET ${BASE}/reservation-types`]: () => ok({ items: [] }),
    [`POST ${BASE}/assignments/feasible-draft`]: () =>
      ok({
        items: [
          {
            type: 'table',
            id: K1,
            label: 'K1',
            zoneId: ZONE_KAMER,
            seats: 4,
            spare: 2,
            excluded: false,
            belowMinimum: false,
            best: true,
          },
        ],
        reasons: [],
        durationMinutes: 120,
      }),
    ...handlers,
  });
}

const panel = async () => screen.findByRole('dialog', { name: 'Nieuwe reservering' });

describe('the quick panel (FEAT-023)', () => {
  it('opens beside the planner with 2 persons and the automatic table the server proposes', async () => {
    setup();
    renderApp(page('&r=new'));
    const dlg = await panel();
    expect(within(dlg).getByText('2')).toBeInTheDocument();
    await within(dlg).findByText(/· tafel K1 \(automatisch\)/);
    expect(within(dlg).getByText(/^17:00–19:00/)).toBeInTheDocument();
  });

  it('DR-202: who does not manage the location sees no extra options, but does write a remark', async () => {
    const api = setup(
      { [`POST ${BASE}/reservations`]: () => ok({ reservation: reservation(9, {}), overridden: [] }) },
      ALL_PERMISSIONS.filter((x) => x !== 'settings.modify'),
    );
    renderApp(page('&r=new'));
    const dlg = await panel();
    expect(dlg.querySelector('details')).toBeNull();
    expect(dlg.querySelector('input[type="file"]')).toBeNull();
    expect(within(dlg).queryByRole('button', { name: 'Alle opties openen' })).toBeNull();
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Bakker' } });
    fireEvent.change(within(dlg).getByLabelText('Telefoon, verplicht'), { target: { value: '0612345678' } });
    fireEvent.change(within(dlg).getByLabelText('Notitie'), { target: { value: 'Allergie: noten' } });
    await within(dlg).findByText(/tafel K1/);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Reservering opgeslagen.');
    const sent = api.calls.find((c) => c.key === `POST ${BASE}/reservations`)!.body as Record<string, unknown>;
    expect(sent).toMatchObject({ note: 'Allergie: noten', seat: { type: 'auto' } });
    // Nothing the server refuses from staff.
    for (const field of ['durationMinutes', 'tags', 'occasion', 'offerId', 'invoiceDetails', 'deposit', 'sourceDetail'])
      expect(sent).not.toHaveProperty(field);
  });

  it('asks the last name and a phone number before anything is sent', async () => {
    const api = setup();
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    expect(await within(dlg).findByText('Vul de achternaam in.')).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Bakker' } });
    fireEvent.change(within(dlg).getByLabelText('Telefoon, verplicht'), { target: { value: '0612' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    expect(await within(dlg).findByText('Controleer het telefoonnummer.')).toBeInTheDocument();
    expect(api.count(`POST ${BASE}/reservations`)).toBe(0);
  });

  it('a company needs its name; Save sends the parts, the automatic table and one Idempotency-Key', async () => {
    const created = reservation(9, {});
    const api = setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: created, overridden: [] }) });
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Bedrijf' }));
    fireEvent.change(within(dlg).getByLabelText('Achternaam contactpersoon, verplicht'), {
      target: { value: 'Jansen' },
    });
    fireEvent.change(within(dlg).getByLabelText('Telefoon, verplicht'), { target: { value: '06 1234 5678' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    expect(await within(dlg).findByText('Vul de bedrijfsnaam in.')).toBeInTheDocument();
    fireEvent.change(within(dlg).getByLabelText('Bedrijfsnaam, verplicht'), { target: { value: 'Aegon' } });
    fireEvent.change(within(dlg).getByLabelText('Voornaam contactpersoon'), { target: { value: 'Jan' } });
    await within(dlg).findByText(/tafel K1/);
    const save = within(dlg).getByRole('button', { name: 'Opslaan' });
    fireEvent.click(save);
    fireEvent.click(save);
    await screen.findByText('Reservering opgeslagen.');
    const posts = api.calls.filter((c) => c.key === `POST ${BASE}/reservations`);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toMatchObject({
      requestId: posts[0]!.headers['Idempotency-Key'],
      date: DATE,
      time: '17:00',
      partySize: 2,
      seat: { type: 'auto' },
      channel: 'counter',
      source: 'phone',
      guest: {
        name: 'Jan Jansen',
        salutation: 'company',
        firstName: 'Jan',
        lastName: 'Jansen',
        companyName: 'Aegon',
        phone: '+31612345678', // sent international (E.164); typed as 06 1234 5678 in the Netherlands
      },
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nieuwe reservering' })).toBeNull());
  });

  it('DR-191 (NM): "no e-mail (transferred)" is off by default, sends notifyGuest false when ticked, and is not remembered', async () => {
    const created = reservation(9, {});
    const api = setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: created, overridden: [] }) });
    renderApp(page('&r=new'));
    let dlg = await panel();
    const box = () => within(dlg).getByRole('checkbox', { name: 'Geen mail sturen (overgezet)' });
    expect(box()).not.toBeChecked();
    fireEvent.click(box());
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Bakker' } });
    fireEvent.change(within(dlg).getByLabelText('Telefoon, verplicht'), { target: { value: '06 1234 5678' } });
    await within(dlg).findAllByText(/tafel K1/);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Reservering opgeslagen.');
    const posts = () => api.calls.filter((c) => c.key === `POST ${BASE}/reservations`);
    expect(posts()[0]!.body).toMatchObject({ notifyGuest: false });

    // A new booking starts with the box off again.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nieuwe reservering' })).toBeNull());
    cleanup();
    renderApp(page('&r=new'));
    dlg = await panel();
    expect(box()).not.toBeChecked();
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Visser' } });
    fireEvent.change(within(dlg).getByLabelText('Telefoon, verplicht'), { target: { value: '06 1234 5679' } });
    await within(dlg).findAllByText(/tafel K1/);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(Object.keys(posts()[1]!.body as object)).not.toContain('notifyGuest');
  });

  it('suggests existing guests from two letters; choosing one links the guest and shows the card', async () => {
    const api = setup(
      {
        [`GET /orgs/${ORG}/guests`]: () =>
          ok({
            items: [
              {
                id: GUEST_ID,
                name: 'Bakker',
                email: 'b@example.invalid',
                phone: '+31612345678',
                phoneShared: false,
                blocked: false,
                tags: ['VIP'],
                here: null,
              },
            ],
            nextCursor: null,
            total: 1,
          }),
        [`GET /orgs/${ORG}/guests/${GUEST_ID}`]: () =>
          ok({
            id: GUEST_ID,
            organisationId: ORG,
            name: 'Bakker',
            email: 'b@example.invalid',
            phone: '+31612345678',
            phoneShared: false,
            language: 'nl',
            blocked: false,
            status: 'live',
            mergedIntoId: null,
            invoiceDetails: null,
            consent: [],
            lastActivityAt: '2026-01-01T00:00:00.000Z',
            tags: ['VIP'],
            notes: 'Graag bij het raam',
            locations: [{ locationId: LOC_A, notes: null, tags: [], visits: 3, noShows: 0 }],
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            version: 1,
          }),
      },
      [...ALL_PERMISSIONS, 'guest.read'],
    );
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Ba' } });
    // guest suggestions are debounced (200 ms) and fetched, then the chosen guest is fetched; under CI load this
    // takes more than the 1 s default
    const option = await within(dlg).findByRole('option', { name: /Bakker/ }, { timeout: 5000 });
    fireEvent.click(option);
    expect(await within(dlg).findByText('Bestaande gast', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(within(dlg).getByText(/3 bezoeken/)).toBeInTheDocument();
    // Shown in the country's own format behind the country picker (NL, +31).
    expect(within(dlg).getByLabelText('Telefoon, verplicht')).toHaveValue('06 12345678');
    expect(within(dlg).getByLabelText('Landcode')).toHaveValue('NL');
    expect(api.count(`GET /orgs/${ORG}/guests/${GUEST_ID}`)).toBe(1);
  });

  it('typing the first name suggests guests; a choice fills first and last name, phone and e-mail (owner 2026-12-10)', async () => {
    const lucas = {
      id: GUEST_ID,
      name: 'Lucas Jansen',
      email: 'lucas@example.invalid',
      phone: '+31612341023',
      phoneShared: false,
      blocked: false,
      tags: [],
    };
    const api = setup(
      {
        [`GET /orgs/${ORG}/guests`]: () => ok({ items: [{ ...lucas, here: null }], nextCursor: null, total: 1 }),
        [`GET /orgs/${ORG}/guests/${GUEST_ID}`]: () =>
          ok({
            ...lucas,
            organisationId: ORG,
            language: 'nl',
            status: 'live',
            mergedIntoId: null,
            invoiceDetails: null,
            consent: [],
            lastActivityAt: '2026-01-01T00:00:00.000Z',
            notes: null,
            locations: [],
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            version: 1,
          }),
      },
      [...ALL_PERMISSIONS, 'guest.read'],
    );
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.change(within(dlg).getByLabelText('Voornaam'), { target: { value: 'Luc' } });
    // guest suggestions are debounced (200 ms) and fetched, then the chosen guest is fetched; under CI load this
    // takes more than the 1 s default
    fireEvent.click(await within(dlg).findByRole('option', { name: /Lucas Jansen/ }, { timeout: 5000 }));
    expect(await within(dlg).findByText('Bestaande gast', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(within(dlg).getByLabelText('Voornaam')).toHaveValue('Lucas');
    expect(within(dlg).getByLabelText('Achternaam, verplicht')).toHaveValue('Jansen');
    expect(within(dlg).getByLabelText('Telefoon, verplicht')).toHaveValue('06 12341023');
    expect(within(dlg).getByLabelText(/^E-mail/)).toHaveValue('lucas@example.invalid');
    expect(api.count(`GET /orgs/${ORG}/guests`)).toBeGreaterThan(0);
  });

  it('without guest.read no guest is looked up', async () => {
    const api = setup();
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Bakker' } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(api.calls.some((c) => c.key === `GET /orgs/${ORG}/guests`)).toBe(false);
  });

  it('"Alle opties openen" carries what was typed into the full editor', async () => {
    setup();
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.change(within(dlg).getByLabelText('Voornaam'), { target: { value: 'Piet' } });
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Smit' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Eén persoon meer' }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Alle opties openen' }));
    expect(await screen.findByLabelText(/^Naam/)).toHaveValue('Piet Smit');
    expect(screen.queryByRole('dialog', { name: 'Nieuwe reservering' })?.classList.contains('qp')).not.toBe(true);
  });

  it('DR-191 (NM-2): "Alle opties openen" keeps a ticked "no e-mail (transferred)"; the full form sends notifyGuest false', async () => {
    const api = setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: reservation(9, {}), overridden: [] }) });
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.click(within(dlg).getByRole('checkbox', { name: 'Geen mail sturen (overgezet)' }));
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Bakker' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Alle opties openen' }));
    expect(await screen.findByLabelText(/^Naam/)).toHaveValue('Bakker');
    expect(screen.getByRole('checkbox', { name: 'Geen mail sturen (overgezet)' })).toBeChecked();
    await waitFor(() => expect(screen.getByLabelText(/^Tijd\*?$/)).not.toHaveValue(''));
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan als reservering' }));
    await screen.findByText('Reservering opgeslagen.');
    const posts = api.calls.filter((c) => c.key === `POST ${BASE}/reservations`);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toMatchObject({ notifyGuest: false });
  });

  it('B18: with no table free, Save first asks to take it without a table; nothing is sent before yes', async () => {
    const created = reservation(9, { seatId: null });
    const api = setup({
      [`POST ${BASE}/assignments/feasible-draft`]: () => ok({ items: [], reasons: [], durationMinutes: 120 }),
      [`POST ${BASE}/reservations`]: () => ok({ reservation: created, overridden: [] }),
    });
    renderApp(page('&r=new'));
    const dlg = await panel();
    await within(dlg).findByText(/geen tafel vrij, toewijzen kan later/);
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Bakker' } });
    fireEvent.change(within(dlg).getByLabelText('Telefoon, verplicht'), { target: { value: '06 1234 5678' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    const ask = await within(dlg).findByRole('alert');
    expect(ask).toHaveTextContent('Geen tafel vrij om 17:00 voor 2 personen. Toch aannemen zonder tafel?');
    expect(api.count(`POST ${BASE}/reservations`)).toBe(0);
    fireEvent.click(within(ask).getByRole('button', { name: 'Andere tijd kiezen' }));
    expect(within(dlg).queryByRole('alert')).toBeNull();
    expect(api.count(`POST ${BASE}/reservations`)).toBe(0);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    fireEvent.click(
      within(await within(dlg).findByRole('alert')).getByRole('button', { name: 'Toch aannemen zonder tafel' }),
    );
    await screen.findByText('Reservering opgeslagen zonder tafel. Wijs later een tafel toe.');
    expect(api.count(`POST ${BASE}/reservations`)).toBe(1);
  });

  it('B18: with a table free, Save books at once without asking', async () => {
    const api = setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: reservation(9, {}), overridden: [] }) });
    renderApp(page('&r=new'));
    const dlg = await panel();
    await within(dlg).findByText(/· tafel K1 \(automatisch\)/);
    fireEvent.change(within(dlg).getByLabelText('Achternaam, verplicht'), { target: { value: 'Bakker' } });
    fireEvent.change(within(dlg).getByLabelText('Telefoon, verplicht'), { target: { value: '06 1234 5678' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Reservering opgeslagen.');
    expect(within(dlg).queryByText(/Toch aannemen zonder tafel/)).toBeNull();
    expect(api.count(`POST ${BASE}/reservations`)).toBe(1);
  });

  it('Escape closes the panel without saving', async () => {
    const api = setup();
    renderApp(page('&r=new'));
    await panel();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('.qp')).toBeNull());
    expect(api.count(`POST ${BASE}/reservations`)).toBe(0);
  });
});

describe('the composed name (DR-160 b)', () => {
  const t = ((key: string) =>
    ({ 'res.salutation.mrs': 'Mevr.', 'res.salutation.family': 'Fam.' })[key] ?? key) as never;
  const g = (over: Partial<NonNullable<Reservation['guest']>>) =>
    ({ name: 'Jan Jansen', email: null, phone: null, ...over }) as NonNullable<Reservation['guest']>;
  it('reads Mevr. Bakker, Fam. de Vries, Aegon (Jan Jansen) and a plain name as given', () => {
    expect(guestLabel(t, g({ name: 'Bakker', salutation: 'mrs', lastName: 'Bakker' }))).toBe('Mevr. Bakker');
    expect(guestLabel(t, g({ name: 'de Vries', salutation: 'family', lastName: 'de Vries' }))).toBe('Fam. de Vries');
    expect(guestLabel(t, g({ salutation: 'company', companyName: 'Aegon', lastName: 'Jansen' }))).toBe(
      'Aegon (Jan Jansen)',
    );
    expect(guestLabel(t, g({}))).toBe('Jan Jansen');
    expect(guestLabel(t, null)).toBeNull();
  });
});
