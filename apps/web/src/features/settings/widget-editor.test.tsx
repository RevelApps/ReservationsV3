import { defaultWidgetDesign, type WidgetDesign, type WidgetDesignState } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { day, month, publicLocation, slot, TODAY } from '../../test/public-kit';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// FEAT-021 part (a) — the widget editor (register DR-146, DR-157): a change
// shows in the preview at once and is saved as a draft a moment later (AC-1);
// Publish and Restore send the version they show (AC-2, AC-3); the preview is
// the real booking page and books nothing; a typed colour that is not one is
// marked and never saved; a conflict is explained.
//
// Part (b) (DR-146, DR-158): a refused file says why (AC-4); a clean image
// shows in the preview; a click on the logo in the preview opens its field;
// the embed tab checks a host name and gives the code for the placement.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MANAGER = [...ALL_PERMISSIONS, 'settings.modify'];
const SLUG = 'noord-utrecht-pub';
const BOOK = `/public/book/${SLUG}`;
const LUNCH = '0192f0a0-0000-7000-8000-00000000c012';
const start = defaultWidgetDesign({ accent: '#7D7B57', headings: 'serif', corners: 12 });

const stateOf = (overrides: Partial<WidgetDesignState> = {}): WidgetDesignState => ({
  draft: start,
  published: start,
  everPublished: false,
  changed: false,
  version: 0,
  draftSavedAt: null,
  publishedAt: null,
  publishedBy: null,
  ...overrides,
});

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function setup(handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions: MANAGER })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/widget-design`]: () => ok(stateOf()),
    [`PUT ${BASE}/widget-design/draft`]: (body) => {
      const { version, design } = body as { version: number; design: WidgetDesign };
      return ok(
        stateOf({ draft: design, changed: true, version: version + 1, draftSavedAt: '2026-11-20T09:00:00.000Z' }),
      );
    },
    [`GET ${BASE}/reservation-types`]: () =>
      ok({
        items: [
          {
            id: LUNCH,
            name: 'Lunch',
            colour: '#A8761F',
            active: true,
            position: 1,
            usage: 0,
            translations: {},
            availability: { zoneIds: [], days: [] },
            visibility: 'public' as const,
            version: 1,
          },
        ],
      }),
    [`GET ${BOOK}`]: () => ok(publicLocation({ name: 'Noord Utrecht', design: start })),
    [`GET ${BASE}/widget-assets`]: () => ok({ items: [] }),
    [`GET ${BASE}/widget-embed`]: () => ok({ domains: [], version: 0, slug: SLUG, baseUrl: 'https://book.guestit.nl' }),
    [`GET ${BOOK}/availability/month`]: () => ok(month(2)),
    [`GET ${BOOK}/availability`]: () => ok(day(TODAY, 2, [slot('18:30'), slot('19:00')])),
    ...handlers,
  });
}

const preview = () => screen.getByRole('region', { name: 'Voorbeeld' });
const shell = () => preview().querySelector<HTMLElement>('.pub')!;

describe('the widget editor (FEAT-021)', () => {
  it('shows a change in the preview at once and saves it as a draft a moment later (AC-1)', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    await within(preview()).findByRole('heading', { name: 'Reserveer je tafel', level: 1 });
    expect(shell().dataset.layout).toBe('compact');

    fireEvent.click(screen.getByRole('button', { name: 'Fotokaarten' }));
    expect(shell().dataset.layout).toBe('cards');
    expect(screen.getByRole('button', { name: 'Fotokaarten' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(0);
    await screen.findByText('Concept opgeslagen · nog niet gepubliceerd', {}, { timeout: 2000 });
    expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(1);
    const sent = api.calls.find((c) => c.key === `PUT ${BASE}/widget-design/draft`)!;
    expect(sent.body).toMatchObject({ version: 0, design: { layout: 'cards' } });
    expect(sent.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);

    // The next save sends the version the first one returned.
    fireEvent.click(screen.getByRole('tab', { name: 'Teksten' }));
    fireEvent.change(screen.getByLabelText('Titel'), { target: { value: 'Kom bij ons eten' } });
    expect(within(preview()).getByRole('heading', { level: 1 })).toHaveTextContent('Kom bij ons eten');
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(2), { timeout: 2000 });
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`)[1]!.body).toMatchObject({
      version: 1,
      design: { texts: { nl: { title: 'Kom bij ons eten' } } },
    });
  });

  it('leaving right after a change saves it at once, and coming back shows the saved draft', async () => {
    let saved = stateOf();
    const api = setup({
      [`GET ${BASE}/widget-design`]: () => ok(saved),
      [`PUT ${BASE}/widget-design/draft`]: (body) => {
        const { version, design } = body as { version: number; design: WidgetDesign };
        saved = stateOf({
          draft: design,
          changed: true,
          version: version + 1,
          draftSavedAt: '2026-11-20T09:00:00.000Z',
        });
        return ok(saved);
      },
    });
    const { router } = renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Fotokaarten' }));
    expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(0);

    // Away before the autosave timer: the change is sent now, not dropped.
    await router.navigate(`/l/${LOC_A}/reservations`);
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(1), { timeout: 300 });
    const sent = api.calls.find((c) => c.key === `PUT ${BASE}/widget-design/draft`)!;
    expect(sent.body).toMatchObject({ version: 0, design: { layout: 'cards' } });

    // Back again: the editor reads the saved state, so the next save has the new version.
    const reads = api.count(`GET ${BASE}/widget-design`);
    await router.navigate(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Concept opgeslagen · nog niet gepubliceerd');
    expect(api.count(`GET ${BASE}/widget-design`)).toBeGreaterThan(reads);
    expect(screen.getByRole('button', { name: 'Fotokaarten' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(2), { timeout: 2000 });
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`)[1]!.body).toMatchObject({
      version: 1,
      design: { layout: 'compact' },
    });
  });

  it('closing or reloading the tab right after a change still sends it', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Sfeerbanner' }));
    window.dispatchEvent(new Event('pagehide'));
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(1), { timeout: 300 });
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/widget-design/draft`)!.body).toMatchObject({
      design: { layout: 'banner' },
    });
  });

  it('Publish and Restore send the version they show; Restore asks first (AC-2, AC-3)', async () => {
    const changed = { ...start, layout: 'banner' as const };
    const api = setup({
      [`GET ${BASE}/widget-design`]: () => ok(stateOf({ draft: changed, changed: true, version: 3 })),
      [`POST ${BASE}/widget-design/publish`]: () =>
        ok(
          stateOf({
            draft: changed,
            published: changed,
            everPublished: true,
            version: 4,
            publishedAt: '2026-11-20T09:30:00.000Z',
            publishedBy: 'Sanne Smit',
          }),
        ),
      [`POST ${BASE}/widget-design/restore`]: () =>
        ok(stateOf({ draft: changed, published: changed, everPublished: true, version: 5 })),
    });
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Concept opgeslagen · nog niet gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Publiceren' }));
    await screen.findByText(/Gepubliceerd .* door Sanne Smit/);
    expect(api.calls.find((c) => c.key === `POST ${BASE}/widget-design/publish`)!.body).toEqual({ version: 3 });
    // FEAT-024 (DR-161 ao): Restore sits under "More settings", as in the prototype, and is offered only with a change.
    fireEvent.click(screen.getByRole('button', { name: 'Meer instellingen' }));
    expect(screen.queryByRole('button', { name: 'Terug naar gepubliceerde versie' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Publiceren' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    await screen.findByText('Concept opgeslagen · nog niet gepubliceerd', {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole('button', { name: 'Terug naar gepubliceerde versie' }));
    expect(api.count(`POST ${BASE}/widget-design/restore`)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Ja, herstellen' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/widget-design/restore`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/widget-design/restore`)!.body).toEqual({ version: 5 });
    await waitFor(() => expect(shell().dataset.layout).toBe('banner'));
    expect(screen.getByRole('button', { name: 'Sfeerbanner' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('the preview is the real booking page and books nothing', async () => {
    const api = setup({
      [`POST ${BOOK}/holds`]: () => ok({}),
      [`POST ${BOOK}/reservations`]: () => ok({}),
    });
    renderApp(`/l/${LOC_A}/settings/wed`);
    const page = within(await screen.findByRole('region', { name: 'Voorbeeld' }));
    expect(await page.findByRole('note')).toHaveTextContent('Voorbeeld — er wordt niets geboekt of verstuurd.');
    fireEvent.click(await page.findByRole('button', { name: '19:00' }));
    const next = page.getByRole('button', { name: 'Verder · 19:00' });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    await page.findByRole('heading', { name: 'Je gegevens', level: 1 });
    fireEvent.change(page.getByLabelText('Naam'), { target: { value: 'Test Gast' } });
    fireEvent.change(page.getByLabelText('E-mailadres'), { target: { value: 'test@example.nl' } });
    fireEvent.click(page.getByRole('button', { name: 'Reserveren' }));
    await page.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 });
    expect(api.count(`POST ${BOOK}/holds`)).toBe(0);
    expect(api.count(`POST ${BOOK}/reservations`)).toBe(0);
    expect(api.calls.filter((c) => c.key.startsWith('POST'))).toEqual([]);
  });

  it('a colour shows at once; an unreadable button text is pointed out until Automatic fixes it (AC-5)', async () => {
    // FEAT-024 (DR-161 ao): colours are picked with the prototype's colour swatches, so no typed value can be invalid.
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('tab', { name: 'Huisstijl' }));
    expect(screen.queryByText(/De tekst op de knop is slecht leesbaar/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Knoppen'), { target: { value: '#f2d16b' } });
    expect(shell().style.getPropertyValue('--pub-btn')).toBe('#F2D16B');
    expect(screen.getByText(/De tekst op de knop is slecht leesbaar/)).toBeInTheDocument();
    // Automatic button text picks the colour with enough contrast (AC-5).
    fireEvent.click(screen.getByRole('button', { name: 'Automatisch' }));
    expect(shell().style.getPropertyValue('--pub-btn-ink')).toBe('#000000');
    expect(screen.queryByText(/De tekst op de knop is slecht leesbaar/)).toBeNull();
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBeGreaterThan(0), { timeout: 2000 });
    const last = api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)!;
    expect(last.body).toMatchObject({ design: { palette: { button: '#F2D16B' }, buttonText: 'auto' } });
  });

  it('FEAT-024 (DR-161 ao): a package card keeps a place for its photo; a click on it opens that photo in Texts', async () => {
    setup({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            name: 'Noord Utrecht',
            design: start,
            reservationTypes: [{ id: LUNCH, name: 'Lunch', translations: {}, weekdays: [] }],
          }),
        ),
    });
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Links' }));
    const lunch = await within(preview()).findByRole('radio', { name: /Lunch/ });
    const place = lunch.querySelector<HTMLElement>('.pub-pkg-photo')!;
    expect(place).toHaveAttribute('data-empty', 'true');
    expect(place).toHaveTextContent('Foto');
    fireEvent.click(place);
    // Choosing the photo does not choose the package.
    expect(lunch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('tab', { name: 'Teksten' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByRole('group', { name: 'Foto van Lunch' })).toHaveFocus());
    fireEvent.click(screen.getByRole('tab', { name: 'Indeling' }));
    fireEvent.click(screen.getByRole('button', { name: 'Geen' }));
    expect(within(preview()).getByRole('radio', { name: /Lunch/ }).querySelector('.pub-pkg-photo')).toBeNull();
  });

  it('a package gets a description and a price; an unreadable price is marked and not saved', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    // FEAT-024 (DR-161 ao): the packages' words are under Texts, as in the prototype.
    fireEvent.click(screen.getByRole('tab', { name: 'Teksten' }));
    fireEvent.change(await screen.findByLabelText('Korte beschrijving (Nederlands)'), {
      target: { value: 'Drie gangen' },
    });
    const price = screen.getByLabelText('Prijs (optioneel)');
    fireEvent.change(price, { target: { value: '39,5x' } });
    expect(price).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Vul een bedrag in, bijvoorbeeld 39,50.')).toBeVisible();
    fireEvent.change(price, { target: { value: '39,50' } });
    // ZC item 9: what the price is for.
    fireEvent.change(screen.getByLabelText('Prijs geldt'), { target: { value: 'per_person' } });
    await waitFor(
      () =>
        expect(api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)?.body).toMatchObject({
          design: {
            packages: {
              items: { [LUNCH]: { description: { nl: 'Drie gangen' }, priceCents: 3950, priceBasis: 'per_person' } },
            },
          },
        }),
      { timeout: 2000 },
    );
    // Back to "not stated": the basis is left out of the saved package, not sent as null.
    const saves = () => api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`);
    const before = saves().length;
    fireEvent.change(screen.getByLabelText('Prijs geldt'), { target: { value: '' } });
    await waitFor(() => expect(saves().length).toBeGreaterThan(before), { timeout: 2000 });
    const item = (saves().at(-1)!.body as { design: WidgetDesign }).design.packages.items[LUNCH]!;
    expect(item).toMatchObject({ description: { nl: 'Drie gangen' }, priceCents: 3950 });
    expect('priceBasis' in item).toBe(false);
  });

  it('a welcome text is written per language and saved with the draft (ZC item 10)', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('tab', { name: 'Teksten' }));
    fireEvent.change(await screen.findByLabelText('Welkomsttekst bovenaan de reserveerpagina'), {
      target: { value: 'Welkom!' },
    });
    await waitFor(
      () =>
        expect(api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)?.body).toMatchObject({
          design: { welcome: { nl: 'Welkom!' } },
        }),
      { timeout: 2000 },
    );
  });

  it('a welcome text keeps its language apart, and a cleared one is not saved at all (ZC item 10, Codex 3)', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('tab', { name: 'Teksten' }));
    const field = () => screen.getByLabelText<HTMLTextAreaElement>('Welkomsttekst bovenaan de reserveerpagina');
    const languages = () => within(field().closest<HTMLElement>('.card')!).getByRole('group', { name: 'Taal' });
    const lastSaved = () =>
      api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)?.body as
        { design: WidgetDesign } | undefined;
    fireEvent.change(await screen.findByLabelText('Welkomsttekst bovenaan de reserveerpagina'), {
      target: { value: 'Welkom!' },
    });
    fireEvent.click(within(languages()).getByRole('button', { name: 'English' }));
    expect(field()).toHaveValue('');
    fireEvent.change(field(), { target: { value: 'Welcome!' } });
    await waitFor(() => expect(lastSaved()?.design.welcome).toEqual({ nl: 'Welkom!', en: 'Welcome!' }), {
      timeout: 2000,
    });
    fireEvent.click(within(languages()).getByRole('button', { name: 'Nederlands' }));
    expect(field()).toHaveValue('Welkom!');

    // Clearing one language drops it; clearing the last drops the welcome text from the design.
    fireEvent.change(field(), { target: { value: '' } });
    await waitFor(() => expect(lastSaved()?.design.welcome).toEqual({ en: 'Welcome!' }), { timeout: 2000 });
    fireEvent.click(within(languages()).getByRole('button', { name: 'English' }));
    fireEvent.change(field(), { target: { value: '' } });
    await waitFor(
      () => {
        expect(lastSaved()?.design.welcome).toBeUndefined();
        expect(JSON.stringify(lastSaved()?.design)).not.toContain('welcome');
      },
      { timeout: 2000 },
    );
  });

  it('ZC tolerant read: a design with fields of a later release is edited, and saved without them', async () => {
    // As a newer api sends it: fields this editor does not know, at several depths.
    const later = {
      ...start,
      later: { anything: 1 },
      logo: { ...start.logo, shadow: true },
      texts: { nl: { title: 'Reserveer bij ons', subtitle: 'Welkom' } },
      packages: {
        ...start.packages,
        items: { [LUNCH]: { description: { nl: 'Drie gangen' }, priceCents: 3950, photo: null, deposit: 1000 } },
      },
      email: { ...start.email, promotion: { ...start.email.promotion, colour: '#000000' } },
    } as unknown as WidgetDesign;
    const api = setup({ [`GET ${BASE}/widget-design`]: () => ok(stateOf({ draft: later, published: later })) });
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    await within(preview()).findByRole('heading', { name: 'Reserveer bij ons', level: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Fotokaarten' }));
    await screen.findByText('Concept opgeslagen · nog niet gepubliceerd', {}, { timeout: 2000 });
    // The save is a valid (strict) request: every known value, none of the unknown fields.
    const sent = api.calls.find((c) => c.key === `PUT ${BASE}/widget-design/draft`)!.body as { design: WidgetDesign };
    expect(sent.design).toEqual({
      ...start,
      layout: 'cards',
      texts: { nl: { title: 'Reserveer bij ons' } },
      // The "Fotokaarten" layout also sets two columns with photos on top.
      packages: {
        columns: 2,
        photo: 'top',
        items: { [LUNCH]: { description: { nl: 'Drie gangen' }, priceCents: 3950, photo: null } },
      },
    });
  });

  it('a save refused as stale says so and offers to reload', async () => {
    setup({ [`PUT ${BASE}/widget-design/draft`]: () => error(409, 'STALE_VERSION') });
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Sfeerbanner' }));
    await screen.findByText(/Iemand anders heeft het ontwerp gewijzigd/, {}, { timeout: 2000 });
    expect(screen.getByRole('button', { name: 'Opnieuw laden' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publiceren' })).toBeDisabled();
  });

  it('refuses a file that is not a JPEG, PNG or WebP image, and says why (AC-4)', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('tab', { name: 'Huisstijl' }));
    const field = screen.getByRole('group', { name: 'Logo-afbeelding' });
    const input = within(field).getByLabelText('Uploaden');
    fireEvent.change(input, { target: { files: [new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' })] } });
    expect(await within(field).findByRole('alert')).toHaveTextContent('Alleen JPEG-, PNG- en WebP-afbeeldingen.');
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [big] } });
    expect(await within(field).findByRole('alert')).toHaveTextContent('Een afbeelding mag maximaal 10 MB zijn.');
    expect(api.count(`POST ${BASE}/widget-assets`)).toBe(0);
  });

  it('uploads a logo; once clean it shows in the preview, and a click on it opens its field (AC-4, behaviour 5)', async () => {
    const LOGO = '0192f0a0-0000-7000-8000-0000000000a1';
    let scanned = false;
    const asset = () => ({
      id: LOGO,
      contentType: 'image/png',
      sizeBytes: 120,
      scanStatus: scanned ? 'clean' : 'quarantined',
      createdAt: '2026-11-20T09:00:00.000Z',
    });
    const api = setup({
      [`POST ${BASE}/widget-assets`]: () => ok({ asset: asset(), duplicate: false }),
      [`GET ${BASE}/widget-assets`]: () => ok({ items: scanned ? [asset()] : [] }),
    });
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('tab', { name: 'Huisstijl' }));
    const field = screen.getByRole('group', { name: 'Logo-afbeelding' });
    fireEvent.change(within(field).getByLabelText('Uploaden'), {
      target: { files: [new File([new Uint8Array([137, 80, 78, 71])], 'logo.png', { type: 'image/png' })] },
    });
    expect(await within(field).findByText(/Wordt op virussen gecontroleerd/)).toBeInTheDocument();
    expect(api.count(`POST ${BASE}/widget-assets`)).toBe(1);
    expect(shell().querySelector('.pub-logo img')).toBeNull();
    // The draft keeps the image id; the preview shows it once the scan says clean.
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(1), { timeout: 2000 });
    const sent = api.calls.find((c) => c.key === `PUT ${BASE}/widget-design/draft`)!;
    expect((sent.body as { design: WidgetDesign }).design.logo.image).toBe(LOGO);
    scanned = true;
    await waitFor(
      () =>
        expect(shell().querySelector('.pub-logo img')).toHaveAttribute(
          'src',
          `/api${BASE}/widget-assets/${LOGO}/content`,
        ),
      { timeout: 4000 },
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Indeling' }));
    fireEvent.click(within(preview()).getByRole('button', { name: 'Logo wijzigen' }));
    expect(screen.getByRole('tab', { name: 'Huisstijl' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByRole('group', { name: 'Logo-afbeelding' })).toHaveFocus());
  });

  it('the embed tab checks the host name, saves the list at once and gives the code for the placement (item 7)', async () => {
    const api = setup({
      [`PUT ${BASE}/widget-embed`]: (body) =>
        ok({ ...(body as object), version: 1, slug: SLUG, baseUrl: 'https://book.guestit.nl' }),
    });
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    // FEAT-024 (DR-161 ao): placement and code are under "More settings", as in the prototype.
    fireEvent.click(screen.getByRole('button', { name: 'Meer instellingen' }));
    const code = await screen.findByText(/embed\.js/);
    expect(code.textContent).toContain('src="https://book.guestit.nl/embed.js"');
    expect(code.textContent).toContain(`data-guestit="${SLUG}"`);
    expect(code.textContent).toContain('data-placement="floating"');
    expect(screen.getByText(/Voeg eerst uw website toe/)).toHaveAttribute('role', 'note');

    const entry = screen.getByLabelText('Website toevoegen');
    fireEvent.change(entry, { target: { value: 'https://restaurant.nl/menu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Toevoegen' }));
    expect(screen.getByText(/Vul alleen een domeinnaam in/)).toBeInTheDocument();
    expect(entry).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(entry, { target: { value: 'Restaurant.nl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Toevoegen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Websites opslaan' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-embed`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/widget-embed`)!.body).toEqual({
      version: 0,
      domains: ['restaurant.nl'],
    });

    // The placement is part of the design: the code follows it, and the draft is saved.
    fireEvent.click(screen.getByRole('button', { name: /Ingebed op de pagina/ }));
    expect((await screen.findByText(/embed\.js/)).textContent).toContain('data-placement="embedded"');
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(1), { timeout: 2000 });
  });

  it('FEAT-022: the e-mail target has its own logo height, heading and promotion card; the preview is the e-mail of the server (AC-1)', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Bevestigingsmail' }));
    expect(screen.getByRole('button', { name: 'Bevestigingsmail' })).toHaveAttribute('aria-pressed', 'true');
    const frame = screen.getByTitle('Voorbeeld bevestigingsmail');
    expect(frame).toHaveAttribute('src', `/api${BASE}/widget-design/email-preview/page?language=nl`);
    expect(screen.queryByRole('region', { name: 'Voorbeeld' })?.querySelector('.pub')).toBeFalsy();

    // FEAT-024 (DR-161 ao): the e-mail's logo is set in Branding with "In the confirmation e-mail" chosen,
    // its words under Texts (prototype).
    fireEvent.click(screen.getByRole('tab', { name: 'Huisstijl' }));
    expect(screen.getByRole('button', { name: 'In de bevestigingsmail' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByRole('slider', { name: 'Grootte naam' }), { target: { value: '64' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Teksten' }));
    const heading = screen.getByLabelText('Kop');
    expect(heading).toHaveAttribute('placeholder', 'Je reservering is bevestigd');
    fireEvent.change(heading, { target: { value: 'Tot snel!' } });
    fireEvent.change(screen.getByLabelText('Inleiding'), { target: { value: 'Fijn dat je komt.' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Promotiekaart tonen' }));
    expect(screen.getByText(/De kaart staat pas in de mail/)).toBeInTheDocument();
    const url = screen.getByLabelText('Link van de knop');
    fireEvent.change(url, { target: { value: 'http://restaurant.nl' } });
    expect(screen.getByText('Vul een adres in dat begint met https://.')).toBeInTheDocument();
    expect(url).toHaveAttribute('aria-invalid', 'true');

    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBeGreaterThan(0), { timeout: 2000 });
    const last = api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)!;
    const design = (last.body as { design: WidgetDesign }).design;
    // The widget's logo keeps its own height (AC-1); a typed address that is not https is not saved.
    expect(design.email.logo.height).toBe(64);
    expect(design.logo.height).toBe(start.logo.height);
    expect(design.email.heading).toEqual({ nl: 'Tot snel!' });
    expect(design.email.intro).toEqual({ nl: 'Fijn dat je komt.' });
    expect(design.email.promotion).toMatchObject({ enabled: true, url: null });
  });
  it('FEAT-024 (DR-161 ao): the top photo switch, the logo place, the banner layout, the name and the bar colour', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    await within(preview()).findByRole('heading', { name: 'Reserveer je tafel', level: 1 });
    // Off at first: the widget starts with the name.
    expect(screen.getByText('Uit: de widget begint met je logo of naam.')).toBeInTheDocument();
    expect(shell().dataset.top).toBeUndefined();
    fireEvent.click(screen.getByRole('switch', { name: 'Bovenfoto tonen' }));
    expect(shell().dataset.top).toBe('photo_above_logo');
    expect(screen.getByRole('button', { name: 'Onder de foto' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Op de rand' }));
    expect(shell().dataset.top).toBe('logo_on_edge');
    // Off and on again brings back the chosen place.
    fireEvent.click(screen.getByRole('switch', { name: 'Bovenfoto tonen' }));
    expect(shell().dataset.top).toBeUndefined();
    fireEvent.click(screen.getByRole('switch', { name: 'Bovenfoto tonen' }));
    expect(shell().dataset.top).toBe('logo_on_edge');
    fireEvent.click(screen.getByRole('switch', { name: 'Bovenfoto tonen' }));

    // The atmosphere banner turns the photo on and sets the packages as the prototype does.
    fireEvent.click(screen.getByRole('button', { name: 'Sfeerbanner' }));
    expect(shell().dataset.top).toBe('photo_above_logo');
    expect(screen.getByText('Een bovenfoto met rustige keuzes eronder.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Geen' })).toHaveAttribute('aria-pressed', 'true');

    // The name and the line under it as the widget shows them.
    fireEvent.click(screen.getByRole('tab', { name: 'Teksten' }));
    fireEvent.change(screen.getByLabelText('Naam'), { target: { value: 'De Koncurrent' } });
    fireEvent.change(screen.getByLabelText('Regel eronder'), { target: { value: 'Panningen' } });
    expect(shell().querySelector('.pub-name')).toHaveTextContent('De Koncurrent');
    expect(shell().querySelector('.pub-town')).toHaveTextContent('Panningen');

    // The bar behind the logo takes the Kopbalk colour, with readable text on it.
    fireEvent.click(screen.getByRole('tab', { name: 'Huisstijl' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Balk achter het logo' }));
    fireEvent.change(screen.getByLabelText('Kopbalk'), { target: { value: '#2b2b2b' } });
    expect(shell().dataset.logoBar).toBe('true');
    expect(shell().style.getPropertyValue('--pub-bar')).toBe('#2B2B2B');
    expect(shell().style.getPropertyValue('--pub-bar-ink')).toBe('#FFFFFF');
    fireEvent.change(screen.getByLabelText('Lettertype'), { target: { value: 'rounded' } });
    expect(shell().dataset.font).toBe('rounded');

    await waitFor(
      () =>
        expect(api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)?.body).toMatchObject({
          design: {
            layout: 'banner',
            top: { variant: 'photo_above_logo' },
            packages: { columns: 1, photo: 'none' },
            identity: { name: 'De Koncurrent', sub: 'Panningen' },
            palette: { bar: '#2B2B2B' },
            logo: { bar: true },
            font: 'rounded',
          },
        }),
      { timeout: 2000 },
    );
  });

  it('FEAT-024 (DR-161 ao): the floating button gets its own text and corner, and the code says so', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Meer instellingen' }));
    expect(await screen.findByRole('button', { name: /Zwevende knop/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(await screen.findByLabelText('Tekst op de zwevende knop'), { target: { value: 'Reserveer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Linksonder' }));
    const code = (await screen.findByText(/embed\.js/)).textContent!;
    expect(code).toContain('data-label="Reserveer"');
    expect(code).toContain('data-position="left"');
    // Not floating: no corner to choose.
    fireEvent.click(screen.getByRole('button', { name: /Achter je eigen knop/ }));
    expect(screen.queryByRole('button', { name: 'Linksonder' })).toBeNull();
    await waitFor(
      () =>
        expect(api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)?.body).toMatchObject({
          design: { floatingCorner: 'left', placement: 'own_button', texts: { nl: { floatingButton: 'Reserveer' } } },
        }),
      { timeout: 2000 },
    );
  });

  it('DR-204: opening by itself has a switch for a computer and one for a phone', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/wed`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Meer instellingen' }));
    const desktop = await screen.findByRole('switch', { name: 'Automatisch openen: Op computer' });
    const mobile = screen.getByRole('switch', { name: 'Automatisch openen: Op mobiel' });
    expect(desktop).toHaveAttribute('aria-checked', 'false');
    expect(mobile).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByLabelText('Niet openen op deze pagina’s')).toBeNull();
    fireEvent.click(mobile);
    expect(desktop).toHaveAttribute('aria-checked', 'false');
    const pages = screen.getByLabelText('Niet openen op deze pagina’s');
    fireEvent.change(pages, { target: { value: 'menukaart, https://restaurant.nl/kaart?x=1' } });
    fireEvent.blur(pages);
    expect(pages).toHaveValue('/menukaart, /kaart');
    await waitFor(
      () =>
        expect(api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)?.body).toMatchObject({
          design: { autoOpen: { desktop: false, mobile: true, exceptPaths: ['/menukaart', '/kaart'] } },
        }),
      { timeout: 2000 },
    );
    // Only the floating button's panel opens by itself.
    fireEvent.click(screen.getByRole('button', { name: /Achter je eigen knop/ }));
    expect(screen.queryByRole('switch', { name: 'Automatisch openen: Op mobiel' })).toBeNull();
  });
});
