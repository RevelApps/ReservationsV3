import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { openMenuGroup } from '../../test/menu';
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
  here: null,
  ...extra,
});
const { here: _here, ...createdSummary } = summary('09', 'Noor Nieuw', { email: 'noor@example.invalid' });
const created = {
  ...createdSummary,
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
          summary('01', 'Tessa de Vries', {
            phone: '+31612345678',
            tags: ['VIP'],
            here: { visits: 7, noShows: 0, lastVisit: '2026-11-28' },
          }),
          summary('02', 'Bram Bakker', { blocked: true }),
        ],
        nextCursor: null,
        total: 2,
      }),
    ...routes,
  } as never);
}

describe('Guests', () => {
  it('lists the guest profiles, with Guests in the navigation', async () => {
    setup();
    renderApp(`/l/${LOC_A}/guests`);
    // FEAT-024 P6: the prototype's table — guest and phone, visits, spent (no till data: —), last, tags.
    const list = await screen.findByRole('table', { name: 'Gasten' });
    expect(screen.getByText('2 gasten · opgebouwd uit je eigen reserveringen')).toBeInTheDocument();
    expect(
      within(list)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Gast', 'Bezoeken', 'Besteed', 'Laatst', 'Kenmerken']);
    expect(within(list).getByText('Tessa de Vries')).toBeInTheDocument();
    expect(within(list).getByText('7')).toBeInTheDocument();
    expect(within(list).getByText('28 nov', { exact: false })).toBeInTheDocument();
    expect(within(list).getByText('+31612345678')).toBeInTheDocument();
    expect(within(list).getByText('VIP')).toBeInTheDocument();
    expect(within(list).getByText('Geblokkeerd')).toBeInTheDocument();
    expect(within(list).getByText('Geen contactgegevens')).toBeInTheDocument();
    // OS-002: the guest list is "Gastenbestand" in the menu group Gasten.
    expect(within((await openMenuGroup('Gasten'))!).getByRole('link', { name: 'Gastenbestand' })).toBeInTheDocument();
  });

  it('New guest asks for a name, then creates the profile once, with an Idempotency-Key', async () => {
    const api = setup({ [`POST /orgs/${ORG}/guests`]: () => ok(created) });
    renderApp(`/l/${LOC_A}/guests`);
    await screen.findByRole('table', { name: 'Gasten' });
    fireEvent.click(screen.getByRole('button', { name: 'Gast' }));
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
    await screen.findByRole('table', { name: 'Gasten' });
    expect(screen.queryByRole('button', { name: 'Gast' })).toBeNull();
  });

  it('without guest.read the navigation has no Guests', async () => {
    setup({}, ALL_PERMISSIONS);
    renderApp(`/l/${LOC_A}/reservations`);
    const group = await openMenuGroup('Gasten');
    expect(group && within(group).queryByRole('link', { name: 'Gastenbestand' })).toBeNull();
  });

  it('a row opens the profile; a typed change is saved when the field is left, with the version (FEAT-024 P6)', async () => {
    const guest = {
      ...created,
      id: summary('01', '').id,
      name: 'Tessa de Vries',
      phone: '+31612345678',
      tags: ['VIP'],
      version: 3,
    };
    const id = guest.id;
    const api = setup({
      [`GET /orgs/${ORG}/guests/${id}`]: () => ok(guest),
      [`PUT /orgs/${ORG}/guests/${id}`]: (body) => ok({ ...guest, ...(body as object), version: 4 }),
      [`GET /orgs/${ORG}/locations/${LOC_A}/reservations/guest/${id}`]: () => ok({ items: [] }),
      [`GET /orgs/${ORG}/locations/${LOC_A}/tags`]: () =>
        ok({
          items: [
            {
              id: '0190a000-0000-7000-8000-0000000000a1',
              kind: 'guest',
              name: 'Allergie',
              colour: '#C2453A',
              description: 'Let op allergenen',
              active: true,
              usage: 0,
              version: 1,
            },
          ],
        }),
    });
    const { router } = renderApp(`/l/${LOC_A}/guests`);
    fireEvent.click(await screen.findByRole('button', { name: 'Tessa de Vries' }));
    await waitFor(() => expect(router.state.location.search).toContain('g='));
    const region = await screen.findByRole('region', { name: 'Tessa de Vries' });
    expect(within(region).getByText('Alle wijzigingen opgeslagen')).toBeInTheDocument();
    expect(within(region).getByRole('heading', { name: '1. Contactgegevens Verplicht' })).toBeInTheDocument();
    const note = within(region).getByLabelText('Notitie voor het team');
    fireEvent.change(note, { target: { value: 'Graag bij het raam' } });
    fireEvent.blur(note);
    await waitFor(() => expect(api.count(`PUT /orgs/${ORG}/guests/${id}`)).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith('PUT'))!.body).toMatchObject({
      name: 'Tessa de Vries',
      notes: 'Graag bij het raam',
      tags: ['VIP'],
      version: 3,
    });
    // A tag is switched with one click, saved with the version the first save returned.
    fireEvent.click(within(region).getByRole('button', { name: 'Allergie' }));
    await waitFor(() => expect(api.count(`PUT /orgs/${ORG}/guests/${id}`)).toBe(2));
    expect(api.calls.filter((c) => c.key.startsWith('PUT'))[1]!.body).toMatchObject({
      tags: ['VIP', 'Allergie'],
      version: 4,
    });
  });

  it('a click anywhere on another row switches the open profile, without closing it first (B18)', async () => {
    const full = (n: string, name: string) => ({ ...created, id: summary(n, '').id, name, version: 1 });
    const tessa = full('01', 'Tessa de Vries');
    const bram = full('02', 'Bram Bakker');
    setup({
      [`GET /orgs/${ORG}/guests/${tessa.id}`]: () => ok(tessa),
      [`GET /orgs/${ORG}/guests/${bram.id}`]: () => ok(bram),
      [`GET /orgs/${ORG}/locations/${LOC_A}/reservations/guest/${tessa.id}`]: () => ok({ items: [] }),
      [`GET /orgs/${ORG}/locations/${LOC_A}/reservations/guest/${bram.id}`]: () => ok({ items: [] }),
      [`GET /orgs/${ORG}/locations/${LOC_A}/tags`]: () => ok({ items: [] }),
    });
    const { router } = renderApp(`/l/${LOC_A}/guests`);
    // The contact line under the name, not the name itself.
    fireEvent.click(await screen.findByText('+31612345678'));
    await waitFor(() => expect(router.state.location.search).toContain(`g=${tessa.id}`));
    expect(await screen.findByRole('region', { name: 'Tessa de Vries' })).toBeInTheDocument();
    // The first cell of another row, outside its name button.
    const row = document.querySelector(`tr[data-guest="${bram.id}"] td`)!;
    fireEvent.click(row);
    await waitFor(() => expect(router.state.location.search).toContain(`g=${bram.id}`));
    expect(await screen.findByRole('region', { name: 'Bram Bakker' })).toBeInTheDocument();
    // The name button still switches back.
    fireEvent.click(screen.getByRole('button', { name: 'Tessa de Vries' }));
    await waitFor(() => expect(router.state.location.search).toContain(`g=${tessa.id}`));
    expect(await screen.findByRole('region', { name: 'Tessa de Vries' })).toBeInTheDocument();
  });

  it('Delete anonymises with a reason, for guest.merge only (FEAT-024 P6, DR-161 e)', async () => {
    const guest = { ...created, name: 'Wis Wendy', version: 2 };
    const id = guest.id;
    const api = setup(
      {
        [`GET /orgs/${ORG}/guests/${id}`]: () => ok(guest),
        [`GET /orgs/${ORG}/locations/${LOC_A}/reservations/guest/${id}`]: () => ok({ items: [] }),
        [`POST /orgs/${ORG}/guests/${id}/anonymise`]: () => ok(),
      },
      [...STAFF, 'guest.merge'],
    );
    const { router } = renderApp(`/l/${LOC_A}/guests?g=${id}`);
    const region = await screen.findByRole('region', { name: 'Wis Wendy' });
    fireEvent.click(within(region).getByRole('button', { name: 'Gast verwijderen' }));
    const confirm = within(region).getByRole('button', { name: 'Anonimiseren' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(region).getByLabelText('Reden'), { target: { value: 'Verzoek van de gast' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.count(`POST /orgs/${ORG}/guests/${id}/anonymise`)).toBe(1));
    expect(api.calls.find((c) => c.key.endsWith('/anonymise'))!.body).toEqual({
      version: 2,
      reason: 'Verzoek van de gast',
    });
    expect(await screen.findByText('Wis Wendy verwijderd (geanonimiseerd).')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).not.toContain('g='));
  });

  it('shows and edits the salutation, the name parts and the company (DR-189)', async () => {
    const guest = {
      ...created,
      id: summary('01', '').id,
      name: 'Tessa de Vries',
      salutation: 'mrs',
      firstName: 'Tessa',
      lastName: 'de Vries',
      companyName: 'Vries Events',
      version: 3,
    };
    const id = guest.id;
    const api = setup({
      [`GET /orgs/${ORG}/guests/${id}`]: () => ok(guest),
      [`PUT /orgs/${ORG}/guests/${id}`]: (body) => ok({ ...guest, ...(body as object), version: 4 }),
      [`GET /orgs/${ORG}/locations/${LOC_A}/reservations/guest/${id}`]: () => ok({ items: [] }),
    });
    renderApp(`/l/${LOC_A}/guests?g=${id}`);
    // The profile shows the salutation before the name and the company below it.
    const region = await screen.findByRole('region', { name: 'Mevr. Tessa de Vries' });
    expect(within(region).getByTestId('guest-company')).toHaveTextContent('Vries Events');
    const salutation = within(region).getByLabelText('Aanhef') as HTMLSelectElement;
    expect(salutation.value).toBe('mrs');
    expect(Array.from(salutation.options).map((o) => o.text)).toEqual(['Geen', 'Dhr.', 'Mevr.', 'Fam.', 'Bedrijf']);
    expect(within(region).getByLabelText('Voornaam')).toHaveValue('Tessa');
    expect(within(region).getByLabelText('Achternaam')).toHaveValue('de Vries');

    // A choice is saved at once, with every part.
    fireEvent.change(salutation, { target: { value: 'company' } });
    await waitFor(() => expect(api.count(`PUT /orgs/${ORG}/guests/${id}`)).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith('PUT'))!.body).toMatchObject({
      name: 'Tessa de Vries',
      salutation: 'company',
      firstName: 'Tessa',
      lastName: 'de Vries',
      companyName: 'Vries Events',
      version: 3,
    });
    // Typed text is saved when the field is left; an emptied part is sent as null.
    const company = within(region).getByLabelText('Bedrijfsnaam');
    fireEvent.change(company, { target: { value: '' } });
    fireEvent.blur(company);
    await waitFor(() => expect(api.count(`PUT /orgs/${ORG}/guests/${id}`)).toBe(2));
    expect(api.calls.filter((c) => c.key.startsWith('PUT'))[1]!.body).toMatchObject({
      salutation: 'company',
      companyName: null,
      version: 4,
    });
  });

  it('shows what a Zenchef import brought, read-only: customer since, its own history, review consent, allergies (DR-194)', async () => {
    const guest = {
      ...created,
      id: summary('03', '').id,
      name: 'Testgast Import',
      customerSince: '2024-03-02T08:08:07.000Z',
      locations: [
        {
          locationId: LOC_A,
          notes: null,
          tags: [],
          visits: 0,
          noShows: 0,
          importedBookings: 12,
          importedNoShow: true,
          importedSource: 'Zenchef',
        },
      ],
      reviewConsent: [
        { kind: 'review_email', granted: false, since: '2025-05-06T05:08:00.000Z' },
        { kind: 'review_sms', granted: false, since: null },
      ],
      allergies: [{ allergens: ['peanuts', 'milk'], text: 'Ernstig', source: 'import', confirmedAt: null }],
      version: 2,
    };
    const id = guest.id;
    setup({
      [`GET /orgs/${ORG}/guests/${id}`]: () => ok(guest),
      [`GET /orgs/${ORG}/locations/${LOC_A}/reservations/guest/${id}`]: () => ok({ items: [] }),
    });
    renderApp(`/l/${LOC_A}/guests?g=${id}`);
    const region = await screen.findByRole('region', { name: 'Testgast Import' });
    expect(within(region).getByTestId('guest-customer-since')).toHaveTextContent('Klant sinds');
    expect(within(region).getByTestId('guest-customer-since')).toHaveTextContent('2024');
    // The source's own number, as imported, never our visits.
    expect(within(region).getByTestId('guest-imported-history')).toHaveTextContent(
      'Reserveringen in Zenchef (geïmporteerd): 12 · No-show in Zenchef (geïmporteerd)',
    );
    expect(within(region).getByText('Nog geen bezoeken')).toBeInTheDocument();
    expect(within(region).getByTestId('guest-review-consent-review_email')).toHaveTextContent(
      'Reviewverzoeken per e-mail: ingetrokken',
    );
    // No event: not recorded, so nothing is shown.
    expect(within(region).queryByTestId('guest-review-consent-review_sms')).toBeNull();
    expect(within(region).getByTestId('guest-allergies')).toHaveTextContent(
      'Pinda’s, Melk, Ernstig (Geïmporteerd, niet bevestigd met de gast)',
    );
  });

  it('shows and edits the country and the birthday, day and month only (DR-189 part 2)', async () => {
    const guest = {
      ...created,
      id: summary('02', '').id,
      name: 'Bart Peeters',
      country: 'BE',
      birthday: { month: 7, day: 14 },
      version: 5,
    };
    const id = guest.id;
    const api = setup({
      [`GET /orgs/${ORG}/guests/${id}`]: () => ok(guest),
      [`PUT /orgs/${ORG}/guests/${id}`]: (body) => ok({ ...guest, ...(body as object), version: 6 }),
      [`GET /orgs/${ORG}/locations/${LOC_A}/reservations/guest/${id}`]: () => ok({ items: [] }),
    });
    renderApp(`/l/${LOC_A}/guests?g=${id}`);
    const region = await screen.findByRole('region', { name: 'Bart Peeters' });
    expect(within(region).getByTestId('guest-birthday')).toHaveTextContent('Jarig op 14 juli');
    const country = within(region).getByLabelText('Land') as HTMLSelectElement;
    expect(country.value).toBe('BE');
    expect(country.selectedOptions[0]!.text).toBe('België');
    const day = within(region).getByLabelText('Dag') as HTMLSelectElement;
    const month = within(region).getByLabelText('Maand') as HTMLSelectElement;
    expect([day.value, month.value]).toEqual(['14', '7']);
    // No year anywhere.
    expect(within(region).queryByLabelText(/^jaar$/i)).toBeNull();

    // February offers 29 days; a day the new month lacks is cleared and nothing is saved until a day is chosen.
    fireEvent.change(day, { target: { value: '31' } });
    await waitFor(() => expect(api.count(`PUT /orgs/${ORG}/guests/${id}`)).toBe(1));
    expect(api.calls.find((c) => c.key.startsWith('PUT'))!.body).toMatchObject({
      country: 'BE',
      birthday: { month: 7, day: 31 },
      version: 5,
    });
    fireEvent.change(month, { target: { value: '2' } });
    expect(Array.from(day.options).at(-1)!.value).toBe('29');
    expect(day.value).toBe('');
    expect(api.count(`PUT /orgs/${ORG}/guests/${id}`)).toBe(1);
    fireEvent.change(day, { target: { value: '29' } });
    await waitFor(() => expect(api.count(`PUT /orgs/${ORG}/guests/${id}`)).toBe(2));
    expect(api.calls.filter((c) => c.key.startsWith('PUT'))[1]!.body).toMatchObject({
      birthday: { month: 2, day: 29 },
      version: 6,
    });
    fireEvent.change(country, { target: { value: '' } });
    await waitFor(() => expect(api.count(`PUT /orgs/${ORG}/guests/${id}`)).toBe(3));
    expect(api.calls.filter((c) => c.key.startsWith('PUT'))[2]!.body).toMatchObject({ country: null });
  });

  it('without guest.merge there is no Delete in the profile', async () => {
    const id = created.id;
    setup({
      [`GET /orgs/${ORG}/guests/${id}`]: () => ok(created),
      [`GET /orgs/${ORG}/locations/${LOC_A}/reservations/guest/${id}`]: () => ok({ items: [] }),
    });
    renderApp(`/l/${LOC_A}/guests?g=${id}`);
    const region = await screen.findByRole('region', { name: 'Noor Nieuw' });
    expect(within(region).queryByRole('button', { name: 'Gast verwijderen' })).toBeNull();
  });
});
