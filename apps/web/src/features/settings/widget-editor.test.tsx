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
    renderApp(`/l/${LOC_A}/settings/widget`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    await within(preview()).findByRole('heading', { name: 'Reserveer een tafel', level: 1 });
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
    const { router } = renderApp(`/l/${LOC_A}/settings/widget`);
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
    await router.navigate(`/l/${LOC_A}/settings/widget`);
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
    renderApp(`/l/${LOC_A}/settings/widget`);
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
    renderApp(`/l/${LOC_A}/settings/widget`);
    await screen.findByText('Concept opgeslagen · nog niet gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Publiceren' }));
    await screen.findByText(/Gepubliceerd .* door Sanne Smit/);
    expect(api.calls.find((c) => c.key === `POST ${BASE}/widget-design/publish`)!.body).toEqual({ version: 3 });
    expect(screen.getByRole('button', { name: 'Herstellen' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    await screen.findByText('Concept opgeslagen · nog niet gepubliceerd', {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole('button', { name: 'Herstellen' }));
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
    renderApp(`/l/${LOC_A}/settings/widget`);
    const page = within(await screen.findByRole('region', { name: 'Voorbeeld' }));
    expect(await page.findByRole('note')).toHaveTextContent('Voorbeeld — er wordt niets geboekt of verstuurd.');
    const next = await page.findByRole('button', { name: 'Kies een tijd' });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    fireEvent.click(await page.findByRole('button', { name: '19:00' }));
    await page.findByRole('heading', { name: 'Bijna klaar', level: 1 });
    fireEvent.change(page.getByLabelText('Naam'), { target: { value: 'Test Gast' } });
    fireEvent.change(page.getByLabelText('E-mailadres'), { target: { value: 'test@example.nl' } });
    fireEvent.click(page.getByRole('button', { name: 'Reservering bevestigen' }));
    await page.findByRole('heading', { name: 'Je tafel is gereserveerd', level: 1 });
    expect(api.count(`POST ${BOOK}/holds`)).toBe(0);
    expect(api.count(`POST ${BOOK}/reservations`)).toBe(0);
    expect(api.calls.filter((c) => c.key.startsWith('POST'))).toEqual([]);
  });

  it('a typed colour that is not one gets a red border and a message, and is not saved', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/widget`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('tab', { name: 'Huisstijl' }));
    const button = screen.getByRole('textbox', { name: 'Knop' });
    fireEvent.change(button, { target: { value: '#12' } });
    expect(button).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Geen geldige kleur. Gebruik # en zes tekens, bijvoorbeeld #1E3A5F.')).toBeVisible();
    fireEvent.change(button, { target: { value: '' } });
    expect(screen.getByText('Vul een kleur in, bijvoorbeeld #1E3A5F.')).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(0);

    fireEvent.change(button, { target: { value: '#f2d16b' } });
    expect(button).not.toHaveAttribute('aria-invalid');
    expect(shell().style.getPropertyValue('--pub-btn')).toBe('#F2D16B');
    // Automatic button text picks the colour with enough contrast (AC-5).
    fireEvent.click(screen.getByRole('button', { name: 'Automatisch' }));
    expect(shell().style.getPropertyValue('--pub-btn-ink')).toBe('#000000');
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBeGreaterThan(0), { timeout: 2000 });
    const last = api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)!;
    expect(last.body).toMatchObject({ design: { palette: { button: '#F2D16B' }, buttonText: 'auto' } });
  });

  it('a package gets a description and a price; an unreadable price is marked and not saved', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/widget`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.change(await screen.findByLabelText('Korte beschrijving (Nederlands)'), {
      target: { value: 'Drie gangen' },
    });
    const price = screen.getByLabelText('Prijs (optioneel)');
    fireEvent.change(price, { target: { value: '39,5x' } });
    expect(price).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Vul een bedrag in, bijvoorbeeld 39,50.')).toBeVisible();
    fireEvent.change(price, { target: { value: '39,50' } });
    await waitFor(
      () =>
        expect(api.calls.filter((c) => c.key === `PUT ${BASE}/widget-design/draft`).at(-1)?.body).toMatchObject({
          design: { packages: { items: { [LUNCH]: { description: { nl: 'Drie gangen' }, priceCents: 3950 } } } },
        }),
      { timeout: 2000 },
    );
  });

  it('a save refused as stale says so and offers to reload', async () => {
    setup({ [`PUT ${BASE}/widget-design/draft`]: () => error(409, 'STALE_VERSION') });
    renderApp(`/l/${LOC_A}/settings/widget`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Sfeerbanner' }));
    await screen.findByText(/Iemand anders heeft het ontwerp gewijzigd/, {}, { timeout: 2000 });
    expect(screen.getByRole('button', { name: 'Opnieuw laden' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publiceren' })).toBeDisabled();
  });

  it('refuses a file that is not a JPEG, PNG or WebP image, and says why (AC-4)', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/widget`);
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
    renderApp(`/l/${LOC_A}/settings/widget`);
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
    renderApp(`/l/${LOC_A}/settings/widget`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('tab', { name: 'Insluiten' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'In de pagina' }));
    expect((await screen.findByText(/embed\.js/)).textContent).toContain('data-placement="embedded"');
    await waitFor(() => expect(api.count(`PUT ${BASE}/widget-design/draft`)).toBe(1), { timeout: 2000 });
  });

  it('FEAT-022: the e-mail target has its own logo height, heading and promotion card; the preview is the e-mail of the server (AC-1)', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/widget`);
    await screen.findByText('Standaardontwerp · nog nooit gepubliceerd');
    fireEvent.click(screen.getByRole('button', { name: 'Bevestigingsmail' }));
    expect(screen.getByRole('button', { name: 'Bevestigingsmail' })).toHaveAttribute('aria-pressed', 'true');
    const frame = screen.getByTitle('Voorbeeld bevestigingsmail');
    expect(frame).toHaveAttribute('src', `/api${BASE}/widget-design/email-preview/page?language=nl`);
    expect(screen.queryByRole('region', { name: 'Voorbeeld' })?.querySelector('.pub')).toBeFalsy();

    fireEvent.change(screen.getByRole('slider', { name: 'Hoogte logo in de mail' }), { target: { value: '64' } });
    const heading = screen.getByLabelText('Kop van de bevestigingsmail');
    expect(heading).toHaveAttribute('placeholder', 'Je reservering is bevestigd');
    fireEvent.change(heading, { target: { value: 'Tot snel!' } });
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
    expect(design.email.promotion).toMatchObject({ enabled: true, url: null });
  });
});
