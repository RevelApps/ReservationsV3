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
const type = (dlg: HTMLElement, field: string, value: string) =>
  fireEvent.change(within(dlg).getByLabelText(field), { target: { value } });
const unfold = (dlg: HTMLElement) =>
  fireEvent.click(within(dlg).getByRole('button', { name: /^E-mail en arrangement/ }));
const save = (dlg: HTMLElement) => fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
const file = (name: string, mime: string, bytes = 10) => new File([new Uint8Array(bytes)], name, { type: mime });

describe('the quick panel (FEAT-023)', () => {
  it('opens beside the planner with 2 persons and the automatic table the server proposes', async () => {
    setup();
    renderApp(page('&r=new'));
    const dlg = await panel();
    expect(within(dlg).getByRole('textbox', { name: 'Personen' })).toHaveValue('2');
    await within(dlg).findByText('Tafel K1 (automatisch)');
    expect(within(dlg).getByRole('status')).toHaveTextContent(/^17:00–19:00$/);
  });

  it('DR-202: who does not manage the location sees no extra options, but does write a remark', async () => {
    const api = setup(
      { [`POST ${BASE}/reservations`]: () => ok({ reservation: reservation(9, {}), overridden: [] }) },
      ALL_PERMISSIONS.filter((x) => x !== 'settings.modify'),
    );
    renderApp(page('&r=new'));
    const dlg = await panel();
    expect(dlg.querySelector('input[type="file"]')).toBeNull();
    unfold(dlg);
    expect(within(dlg).queryByRole('button', { name: 'Alle opties openen' })).toBeNull();
    type(dlg, 'Naam', 'Bakker');
    type(dlg, 'Telefoon (optioneel)', '0612345678');
    type(dlg, 'Opmerking (optioneel)', 'Allergie: noten');
    await within(dlg).findByText(/Tafel K1/);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Reservering opgeslagen.');
    const sent = api.calls.find((c) => c.key === `POST ${BASE}/reservations`)!.body as Record<string, unknown>;
    expect(sent).toMatchObject({ note: 'Allergie: noten', seat: { type: 'auto' } });
    // Nothing the server refuses from staff.
    for (const field of ['durationMinutes', 'tags', 'occasion', 'offerId', 'invoiceDetails', 'deposit', 'sourceDetail'])
      expect(sent).not.toHaveProperty(field);
  });

  it('asks only the name; a phone number that is typed must be complete (DR-205)', async () => {
    const api = setup();
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    expect(await within(dlg).findByText('Vul een naam in.')).toBeInTheDocument();
    type(dlg, 'Naam', 'Bakker');
    expect(within(dlg).queryByText('Vul een naam in.')).toBeNull();
    type(dlg, 'Telefoon (optioneel)', '0612');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    expect(await within(dlg).findByText('Controleer het telefoonnummer.')).toBeInTheDocument();
    expect(api.count(`POST ${BASE}/reservations`)).toBe(0);
  });

  it('DR-205: a name alone is enough; nothing empty is sent, once, with the automatic table', async () => {
    const api = setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: reservation(9, {}), overridden: [] }) });
    renderApp(page('&r=new'));
    const dlg = await panel();
    type(dlg, 'Naam', 'Jan Jansen');
    await within(dlg).findByText(/Tafel K1/);
    save(dlg);
    fireEvent.click(within(dlg).getByRole('button', { name: /Opslaan|Bezig/ }));
    await screen.findByText('Reservering opgeslagen.');
    const posts = api.calls.filter((c) => c.key === `POST ${BASE}/reservations`);
    expect(posts).toHaveLength(1);
    const body = posts[0]!.body as Record<string, unknown>;
    expect(body).toMatchObject({
      requestId: posts[0]!.headers['Idempotency-Key'],
      date: DATE,
      time: '17:00',
      partySize: 2,
      seat: { type: 'auto' },
      channel: 'counter',
      source: 'phone',
      note: null,
    });
    expect(body.guest).toEqual({ name: 'Jan Jansen' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nieuwe reservering' })).toBeNull());
  });

  describe('Save before the times of a new date are there', () => {
    const NEXT = '2099-09-23'; // the field takes no past date
    const nextDay = () => ({ ...operationalDay(), businessDate: NEXT });
    const posts = `POST ${BASE}/reservations`;
    const early = async (answer: () => ReturnType<Handler>) => {
      let moved = false;
      const api = setup({
        [`GET ${BASE}/operational-day`]: () => (moved ? answer() : ok(operationalDay())),
        [posts]: () => ok({ reservation: reservation(9, {}), overridden: [] }),
      });
      renderApp(page('&r=new'));
      const dlg = await panel();
      type(dlg, 'Naam', 'Jan Jansen');
      await within(dlg).findByText(/Tafel K1/);
      moved = true;
      type(dlg, 'Datum', NEXT);
      return { api, dlg };
    };
    const notYet = /nog niet geladen. Controleer de tijd en druk nog eens op Opslaan/;

    it('says so, keeps saying it when the times arrive, and books at the second press', async () => {
      let arrive!: () => void;
      const waiting = new Promise<void>((resolve) => (arrive = resolve));
      const { api, dlg } = await early(async () => {
        await waiting;
        return ok(nextDay());
      });
      await waitFor(() => expect(within(dlg).getByRole('status')).toHaveTextContent('Tijden laden…'));
      save(dlg);
      expect(within(dlg).getByRole('status')).toHaveTextContent(notYet);
      arrive();
      await waitFor(() => expect(within(dlg).getByLabelText('Tijd')).toHaveValue(`${NEXT} 17:00`));
      expect(within(dlg).getByRole('status')).toHaveTextContent(notYet);
      expect(api.count(posts)).toBe(0);
      save(dlg);
      await screen.findByText('Reservering opgeslagen.');
      expect(api.calls.find((c) => c.key === posts)!.body).toMatchObject({ date: NEXT, time: '17:00' });
    });

    it('a day without a service is named at Save', async () => {
      const { api, dlg } = await early(() => ok({ ...nextDay(), services: [] }));
      await waitFor(() => expect(within(dlg).getByRole('status')).toHaveTextContent('Geen tijden binnen een dienst'));
      save(dlg);
      expect(within(dlg).getByRole('status')).toHaveClass('bad');
      expect(within(dlg).getByRole('status')).toHaveTextContent('Geen tijden binnen een dienst');
      expect(api.count(posts)).toBe(0);
    });
  });

  it('DR-205: phone, e-mail and remark go along; the phone number international', async () => {
    const api = setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: reservation(9, {}), overridden: [] }) });
    renderApp(page('&r=new'));
    const dlg = await panel();
    type(dlg, 'Naam', 'Jan Jansen');
    type(dlg, 'Telefoon (optioneel)', '06 1234 5678');
    unfold(dlg);
    type(dlg, 'E-mail', 'jan@example.invalid');
    unfold(dlg);
    // Folded again, the row says what is in it.
    expect(within(dlg).getByText('jan@example.invalid')).toBeInTheDocument();
    await within(dlg).findByText(/Tafel K1/);
    save(dlg);
    await screen.findByText('Reservering opgeslagen.');
    const sent = api.calls.find((c) => c.key === `POST ${BASE}/reservations`)!.body as Record<string, unknown>;
    expect(sent.guest).toEqual({ name: 'Jan Jansen', phone: '+31612345678', email: 'jan@example.invalid' });
  });

  it('DR-205: another table, or none yet, in one tap', async () => {
    const api = setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: reservation(9, {}), overridden: [] }) });
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.click(await within(dlg).findByRole('button', { name: /^Tafel K1 \(automatisch\)/ }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Nog niet kiezen' }));
    fireEvent.click(within(dlg).getByRole('button', { name: /^Nog geen tafel/ }));
    fireEvent.click(within(dlg).getByRole('button', { name: /^K1/ }));
    expect(within(dlg).getByRole('button', { name: /^Tafel K1 Wijzig/ })).toHaveFocus();
    type(dlg, 'Naam', 'Bakker');
    save(dlg);
    await screen.findByText('Reservering opgeslagen.');
    expect(api.calls.find((c) => c.key === `POST ${BASE}/reservations`)!.body).toMatchObject({
      seat: { type: 'table', id: K1 },
    });
  });

  it('DR-205: a quote or photo is chosen here and sent once the reservation exists', async () => {
    const created = reservation(9, {});
    const upload = `POST ${BASE}/reservations/${created.id}/attachments`;
    const api = setup({
      [`POST ${BASE}/reservations`]: () => ok({ reservation: created, overridden: [] }),
      [upload]: () =>
        ok({
          attachment: {
            id: '0192f0a0-0000-7000-8000-00000000f001',
            reservationId: created.id,
            filename: 'offerte.pdf',
            contentType: 'application/pdf',
            sizeBytes: 10,
            sha256: 'a'.repeat(64),
            scanStatus: 'quarantined',
            uploadedBy: null,
            createdAt: '2026-09-21T09:00:00.000Z',
          },
          duplicate: false,
        }),
    });
    renderApp(page('&r=new'));
    const dlg = await panel();
    const input = () => dlg.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input(), { target: { files: [file('lijst.docx', 'application/msword')] } });
    expect(within(dlg).getByRole('status')).toHaveTextContent(/^Alleen JPEG-/);
    fireEvent.change(input(), { target: { files: [file('groot.pdf', 'application/pdf', 10 * 1024 * 1024 + 1)] } });
    expect(within(dlg).getByRole('status')).toHaveTextContent('Een bestand mag maximaal 10 MB zijn.');
    fireEvent.change(input(), {
      target: { files: [file('offerte.pdf', 'application/pdf'), file('zaal.jpg', 'image/jpeg')] },
    });
    fireEvent.click(within(dlg).getByRole('button', { name: 'zaal.jpg verwijderen' }));
    expect(within(dlg).getByText('offerte.pdf')).toBeInTheDocument();
    type(dlg, 'Naam', 'Bakker');
    await within(dlg).findByText(/Tafel K1/);
    expect(api.calls.some((c) => c.key.startsWith(upload))).toBe(false);
    save(dlg);
    await screen.findByText('Reservering opgeslagen.');
    expect(api.calls.filter((c) => c.key.startsWith(upload))).toHaveLength(1);
  });

  it('DR-205: a file that does not arrive is named; the reservation itself is saved', async () => {
    setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: reservation(9, {}), overridden: [] }) });
    renderApp(page('&r=new'));
    const dlg = await panel();
    fireEvent.change(dlg.querySelector('input[type="file"]')!, {
      target: { files: [file('offerte.pdf', 'application/pdf')] },
    });
    type(dlg, 'Naam', 'Bakker');
    await within(dlg).findByText(/Tafel K1/);
    save(dlg);
    expect(await screen.findByText(/^Reservering opgeslagen, maar .*offerte\.pdf/)).toBeInTheDocument();
  });

  it('DR-191 (NM): "no e-mail (transferred)" is off by default, sends notifyGuest false when ticked, and is not remembered', async () => {
    const created = reservation(9, {});
    const api = setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: created, overridden: [] }) });
    renderApp(page('&r=new'));
    let dlg = await panel();
    unfold(dlg);
    const box = () => within(dlg).getByRole('checkbox', { name: 'Geen mail sturen (overgezet)' });
    expect(box()).not.toBeChecked();
    fireEvent.click(box());
    type(dlg, 'Naam', 'Bakker');
    type(dlg, 'Telefoon (optioneel)', '06 1234 5678');
    await within(dlg).findAllByText(/Tafel K1/);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Reservering opgeslagen.');
    const posts = () => api.calls.filter((c) => c.key === `POST ${BASE}/reservations`);
    expect(posts()[0]!.body).toMatchObject({ notifyGuest: false });

    // A new booking starts with the box off again.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nieuwe reservering' })).toBeNull());
    cleanup();
    renderApp(page('&r=new'));
    dlg = await panel();
    unfold(dlg);
    expect(box()).not.toBeChecked();
    type(dlg, 'Naam', 'Visser');
    type(dlg, 'Telefoon (optioneel)', '06 1234 5679');
    await within(dlg).findAllByText(/Tafel K1/);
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
    type(dlg, 'Naam', 'Ba');
    // guest suggestions are debounced (200 ms) and fetched, then the chosen guest is fetched; under CI load this
    // takes more than the 1 s default
    const option = await within(dlg).findByRole('option', { name: /Bakker/ }, { timeout: 5000 });
    fireEvent.click(option);
    expect(await within(dlg).findByText('Bestaande gast', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(within(dlg).getByText(/3 bezoeken/)).toBeInTheDocument();
    // Shown in the country's own format behind the country picker (NL, +31).
    expect(within(dlg).getByLabelText('Telefoon (optioneel)')).toHaveValue('06 12345678');
    expect(within(dlg).getByLabelText('Landcode')).toHaveValue('NL');
    expect(api.count(`GET /orgs/${ORG}/guests/${GUEST_ID}`)).toBe(1);
  });

  it('typing a first name suggests guests; a choice fills name, phone and e-mail (owner 2026-12-10)', async () => {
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
    type(dlg, 'Naam', 'Luc');
    // guest suggestions are debounced (200 ms) and fetched, then the chosen guest is fetched; under CI load this
    // takes more than the 1 s default
    fireEvent.click(await within(dlg).findByRole('option', { name: /Lucas Jansen/ }, { timeout: 5000 }));
    expect(await within(dlg).findByText('Bestaande gast', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(within(dlg).getByLabelText('Naam')).toHaveValue('Lucas Jansen');
    unfold(dlg);
    expect(within(dlg).getByLabelText('Telefoon (optioneel)')).toHaveValue('06 12341023');
    expect(within(dlg).getByLabelText(/^E-mail/)).toHaveValue('lucas@example.invalid');
    expect(api.count(`GET /orgs/${ORG}/guests`)).toBeGreaterThan(0);
  });

  it('without guest.read no guest is looked up', async () => {
    const api = setup();
    renderApp(page('&r=new'));
    const dlg = await panel();
    type(dlg, 'Naam', 'Bakker');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(api.calls.some((c) => c.key === `GET /orgs/${ORG}/guests`)).toBe(false);
  });

  it('"Alle opties openen" carries what was typed into the full editor', async () => {
    setup();
    renderApp(page('&r=new'));
    const dlg = await panel();
    type(dlg, 'Naam', 'Piet Smit');
    unfold(dlg);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Eén persoon meer' }));
    fireEvent.click(within(dlg).getByRole('button', { name: 'Alle opties openen' }));
    expect(await screen.findByLabelText(/^Naam/)).toHaveValue('Piet Smit');
    expect(screen.queryByRole('dialog', { name: 'Nieuwe reservering' })?.classList.contains('qp')).not.toBe(true);
  });

  it('DR-191 (NM-2): "Alle opties openen" keeps a ticked "no e-mail (transferred)"; the full form sends notifyGuest false', async () => {
    const api = setup({ [`POST ${BASE}/reservations`]: () => ok({ reservation: reservation(9, {}), overridden: [] }) });
    renderApp(page('&r=new'));
    const dlg = await panel();
    unfold(dlg);
    fireEvent.click(within(dlg).getByRole('checkbox', { name: 'Geen mail sturen (overgezet)' }));
    type(dlg, 'Naam', 'Bakker');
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
    await within(dlg).findByText('Geen tafel vrij');
    type(dlg, 'Naam', 'Bakker');
    type(dlg, 'Telefoon (optioneel)', '06 1234 5678');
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
    await within(dlg).findByText('Tafel K1 (automatisch)');
    type(dlg, 'Naam', 'Bakker');
    type(dlg, 'Telefoon (optioneel)', '06 1234 5678');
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
