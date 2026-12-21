import type { GiftCard, GiftCardDetail, GiftCardList, GiftCardProduct } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { openMenuGroup } from '../../test/menu';
import { ALL_PERMISSIONS, DATE, floor, operationalDay, reservation } from '../../test/reservation-fixtures';

// FEAT-025 P1 slice 3b (§ 4; DR-169, DR-170): the staff screens —
// the Gift cards list with the month's totals, search and status filter;
// selling at the counter (the code shown once); redeeming by code; the card
// panel with corrections; Settings → Gift cards & packages; and the line in
// the reservation editor. The server decides; these tests check what is sent.

// The QR decoder is loaded lazily by the camera view; here it is a stub the tests steer.
const jsqr = vi.hoisted(() => ({ decode: vi.fn() }));
vi.mock('jsqr', () => ({ default: jsqr.decode }));

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const GC = ['giftcard.read', 'giftcard.sell', 'giftcard.redeem', 'giftcard.adjust', 'giftcard.manage'];
const OWNER = [...ALL_PERMISSIONS, 'settings.modify', ...GC];
const CARD_ID = '00000000-0000-7000-8000-00000000c001';
const PRODUCT_ID = '00000000-0000-7000-8000-00000000d001';
const PACKAGE_ID = '00000000-0000-7000-8000-00000000d002';
const TYPE_ID = '00000000-0000-7000-8000-00000000e001';
const CLAIM_ID = '00000000-0000-7000-8000-00000000f001';
const IMAGE_ID = '00000000-0000-7000-8000-0000000aa001';
const OTHER_IMAGE_ID = '00000000-0000-7000-8000-0000000aa002';
const asset = (id: string) => ({
  id,
  contentType: 'image/png',
  sizeBytes: 1200,
  scanStatus: 'clean',
  createdAt: '2026-12-01T10:00:00.000Z',
});

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function product(overrides: Partial<GiftCardProduct> = {}): GiftCardProduct {
  return {
    id: PRODUCT_ID,
    kind: 'gift_card',
    name: 'Cadeaubon',
    description: null,
    currency: 'EUR',
    amountsCents: [2500, 5000],
    customMinCents: 1000,
    customMaxCents: 20000,
    priceCents: null,
    guests: null,
    includes: null,
    validityMonths: 12,
    reservationTypeId: null,
    expiryReminder: true,
    designColour: null,
    designImageId: null,
    messageEnabled: true,
    shared: false,
    locationsMayLinkType: false,
    active: true,
    position: 0,
    version: 1,
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

const pkg = product({
  id: PACKAGE_ID,
  kind: 'package',
  name: 'Chef’s menu',
  amountsCents: [],
  customMinCents: null,
  customMaxCents: null,
  priceCents: 17900,
  guests: 2,
  includes: 'Vijf gangen',
  reservationTypeId: TYPE_ID,
});

function card(overrides: Partial<GiftCard> = {}): GiftCard {
  return {
    id: CARD_ID,
    kind: 'gift_card',
    productId: PRODUCT_ID,
    productName: 'Cadeaubon',
    codeLast4: 'NPQR',
    status: 'active',
    currency: 'EUR',
    initialCents: 5000,
    balanceCents: 3000,
    issuedOn: '2026-12-01',
    expiresOn: '2027-12-01',
    buyerName: 'Anna de Boer',
    recipientName: 'Sanne',
    language: 'nl',
    shared: false,
    locationId: LOC_A,
    version: 2,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function detail(overrides: Partial<GiftCardDetail> = {}): GiftCardDetail {
  return {
    ...card(),
    buyerEmail: 'anna@example.test',
    message: null,
    packageGuests: null,
    packageIncludes: null,
    paymentMethod: 'card',
    entries: [
      {
        id: '00000000-0000-7000-8000-0000000e0001',
        kind: 'issue',
        amountCents: 5000,
        balanceAfterCents: 5000,
        businessDate: '2026-12-01',
        locationId: LOC_A,
        reservationId: null,
        reversesEntryId: null,
        reversedByEntryId: null,
        reason: null,
        expiresOn: null,
        actorUserId: '00000000-0000-7000-8000-0000000a0001',
        actorName: 'Jan',
        occurredAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: '00000000-0000-7000-8000-0000000e0002',
        kind: 'redeem',
        amountCents: -2000,
        balanceAfterCents: 3000,
        businessDate: '2026-12-05',
        locationId: LOC_A,
        reservationId: null,
        reversesEntryId: null,
        reversedByEntryId: null,
        reason: null,
        expiresOn: null,
        actorUserId: '00000000-0000-7000-8000-0000000a0001',
        actorName: 'Jan',
        occurredAt: '2026-12-05T19:00:00.000Z',
      },
    ],
    claims: [],
    ...overrides,
  };
}

const list = (items: GiftCard[]): GiftCardList => ({
  items,
  nextCursor: null,
  totals: { currency: 'EUR', soldMonthCents: 12500, redeemedMonthCents: 2000, outstandingCents: 30000 },
});

function setup(handlers: Record<string, Handler> = {}, permissions = OWNER) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/gift-cards`]: () => ok(list([card()])),
    [`GET ${BASE}/gift-card-products`]: () => ok({ items: [product(), pkg] }),
    [`GET ${BASE}/gift-cards/${CARD_ID}`]: () => ok(detail()),
    // The product editor reads the location's images through the gift card route (DR-174 a).
    [`GET ${BASE}/gift-card-images`]: () => ok({ items: [asset(IMAGE_ID), asset(OTHER_IMAGE_ID)] }),
    [`GET ${BASE}/reservation-types`]: () =>
      ok({
        items: [
          {
            id: TYPE_ID,
            name: 'Chef’s table',
            colour: '#AA3311',
            active: true,
            position: 0,
            usage: 0,
            translations: {},
            availability: { zoneIds: [], days: [] },
            visibility: 'public' as const,
            version: 1,
          },
        ],
      }),
    ...handlers,
  });
}

const money = (text: string) => new RegExp(text.replace(/\s/g, '\\s?').replace('€', '€\\s?'));

describe('the Gift cards list (FEAT-025 § 4)', () => {
  it('shows the month’s totals, the cards and a filter by status; the menu has the item', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/gift-cards`);
    expect(await screen.findByRole('heading', { name: 'Cadeaubonnen', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Verkochte bonnen, wat er nog openstaat en wat er is ingewisseld.')).toBeInTheDocument();
    await screen.findByText('Anna de Boer');
    const outstanding = document.querySelector('[data-total="outstanding"]') as HTMLElement;
    expect(within(outstanding).getByText(money('€ 300,00'))).toBeInTheDocument();
    expect(screen.getByText('Voor Sanne')).toBeInTheDocument();
    expect(screen.getByText(/•••• NPQR/)).toBeInTheDocument();
    // OS-002: in the menu group Gasten.
    expect(within((await openMenuGroup('Gasten'))!).getByRole('link', { name: 'Cadeaubonnen' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    const before = api.count(`GET ${BASE}/gift-cards`);
    fireEvent.click(screen.getByRole('button', { name: 'Verlopen' }));
    expect(screen.getByRole('button', { name: 'Verlopen' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(api.count(`GET ${BASE}/gift-cards`)).toBeGreaterThan(before));
  });

  it('opens a card with its balance and history; staff undo a redemption with a reason', async () => {
    const api = setup({
      [`POST ${BASE}/gift-cards/${CARD_ID}/reversals`]: () => ok(detail({ balanceCents: 5000, version: 3 })),
    });
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Cadeaubon' }));
    const panel = await screen.findByRole('dialog', { name: 'Bon' });
    expect(await within(panel).findByTestId('gc-balance')).toHaveTextContent(money('€ 30,00'));
    expect(within(panel).getByText(/Pin/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Terugdraaien' }));
    const undo = within(panel).getByRole('textbox', { name: 'Reden' });
    fireEvent.change(undo, { target: { value: 'Verkeerd bedrag' } });
    fireEvent.click(within(panel).getAllByRole('button', { name: 'Terugdraaien' }).at(-1)!);
    await screen.findByText('De inwisseling is teruggedraaid.');
    const call = api.calls.find((c) => c.key === `POST ${BASE}/gift-cards/${CARD_ID}/reversals`)!;
    expect(call.body).toEqual({
      entryId: '00000000-0000-7000-8000-0000000e0002',
      reason: 'Verkeerd bedrag',
      version: 2,
    });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
  });

  it('has the tabs Cadeaubonnen and Arrangementen (DR-164) and a product filter (§ 4), both sent to the server', async () => {
    setup();
    renderApp(`/l/${LOC_A}/gift-cards`);
    await screen.findByText('Anna de Boer');
    // Only the query string tells the requests apart: the fake API keys on the path.
    const listQueries = () =>
      vi
        .mocked(fetch)
        .mock.calls.map(([input]) => new URL(String(input), 'http://localhost'))
        .filter((url) => url.pathname.endsWith(`${BASE}/gift-cards`))
        .map((url) => Object.fromEntries(url.searchParams));
    const tabs = screen.getByRole('tablist', { name: 'Soort' });
    expect(within(tabs).getByRole('tab', { name: 'Cadeaubonnen' })).toHaveAttribute('aria-selected', 'true');
    expect(listQueries()[0]).toEqual({ kind: 'gift_card' });

    fireEvent.click(within(tabs).getByRole('tab', { name: 'Arrangementen' }));
    expect(within(tabs).getByRole('tab', { name: 'Arrangementen' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(listQueries().at(-1)).toEqual({ kind: 'package' }));

    // The filter offers the products of the open tab only.
    const filter = screen.getByRole('combobox', { name: 'Product' });
    await within(filter).findByRole('option', { name: 'Chef’s menu' });
    expect(within(filter).queryByRole('option', { name: 'Cadeaubon' })).toBeNull();
    fireEvent.change(filter, { target: { value: PACKAGE_ID } });
    await waitFor(() => expect(listQueries().at(-1)).toEqual({ kind: 'package', productId: PACKAGE_ID }));

    // Back to the other tab: the product filter is cleared.
    fireEvent.click(within(tabs).getByRole('tab', { name: 'Cadeaubonnen' }));
    await waitFor(() => expect(listQueries().at(-1)).toEqual({ kind: 'gift_card' }));
  });

  it('without giftcard.read there is no menu item and the page is not found', async () => {
    setup({}, [...ALL_PERMISSIONS, 'settings.modify']);
    renderApp(`/l/${LOC_A}/gift-cards`);
    expect(await screen.findByRole('heading', { level: 1 })).not.toHaveTextContent('Cadeaubonnen');
    const group = await openMenuGroup('Gasten');
    expect(group && within(group).queryByRole('link', { name: 'Cadeaubonnen' })).toBeNull();
  });
});

describe('selling at the counter (§ 3.3)', () => {
  it('sends the product, amount, buyer and payment label, and shows the code once', async () => {
    const api = setup({
      [`POST ${BASE}/gift-cards`]: () =>
        ok({ code: 'ABCD-EFGH-JKLM-NPQR', card: detail({ balanceCents: 5000, entries: [], version: 1 }) }),
    });
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Bon verkopen' }));
    const panel = await screen.findByRole('dialog', { name: 'Bon verkopen' });
    fireEvent.click(await within(panel).findByRole('button', { name: money('€ 50,00') }));
    fireEvent.change(within(panel).getByLabelText(/Naam van de koper/), { target: { value: 'Anna de Boer' } });
    fireEvent.change(within(panel).getByLabelText('E-mailadres van de koper'), {
      target: { value: 'anna@example.test' },
    });
    fireEvent.click(within(panel).getByRole('radio', { name: 'Pin' }));
    fireEvent.click(within(panel).getByRole('button', { name: /^Verkopen/ }));
    expect(await within(panel).findByTestId('gc-code')).toHaveTextContent('ABCD-EFGH-JKLM-NPQR');
    expect(
      within(panel).getByText('Je ziet deze code alleen nu. Hij staat ook op de bon en in de e-mail.'),
    ).toBeVisible();
    const call = api.calls.find((c) => c.key === `POST ${BASE}/gift-cards`)!;
    expect(call.body).toEqual({
      productId: PRODUCT_ID,
      amountCents: 5000,
      buyerName: 'Anna de Boer',
      buyerEmail: 'anna@example.test',
      recipientName: null,
      message: null,
      paymentMethod: 'card',
    });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
  });

  it('hides the message field for a product that takes no message, and sends none (DR-171 e)', async () => {
    const api = setup({
      [`GET ${BASE}/gift-card-products`]: () => ok({ items: [product({ messageEnabled: false }), pkg] }),
      [`POST ${BASE}/gift-cards`]: () =>
        ok({ code: 'ABCD-EFGH-JKLM-NPQR', card: detail({ balanceCents: 2500, entries: [], version: 1 }) }),
    });
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Bon verkopen' }));
    const panel = await screen.findByRole('dialog', { name: 'Bon verkopen' });
    await within(panel).findByRole('group', { name: 'Bedrag' });
    expect(within(panel).queryByLabelText('Boodschap (optioneel)')).toBeNull();
    // The package allows a message: the field is back.
    fireEvent.change(within(panel).getByLabelText('Product'), { target: { value: PACKAGE_ID } });
    const message = within(panel).getByLabelText('Boodschap (optioneel)');
    fireEvent.change(message, { target: { value: 'Proost!' } });
    // Back to the gift card: what was typed is not sent.
    fireEvent.change(within(panel).getByLabelText('Product'), { target: { value: PRODUCT_ID } });
    expect(within(panel).queryByLabelText('Boodschap (optioneel)')).toBeNull();
    fireEvent.change(within(panel).getByLabelText(/Naam van de koper/), { target: { value: 'Anna' } });
    fireEvent.click(within(panel).getByRole('button', { name: /^Verkopen/ }));
    await within(panel).findByTestId('gc-code');
    expect(api.calls.find((c) => c.key === `POST ${BASE}/gift-cards`)?.body).toMatchObject({
      productId: PRODUCT_ID,
      message: null,
    });
  });

  it('a free amount outside the product’s range cannot be sold', async () => {
    setup();
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Bon verkopen' }));
    const panel = await screen.findByRole('dialog', { name: 'Bon verkopen' });
    fireEvent.change(await within(panel).findByLabelText('Ander bedrag'), { target: { value: '500' } });
    fireEvent.change(within(panel).getByLabelText(/Naam van de koper/), { target: { value: 'Anna' } });
    expect(within(panel).getByRole('button', { name: /^Verkopen/ })).toBeDisabled();
  });
});

describe('redeeming by code (§ 3.4)', () => {
  it('finds the card by code in a POST body and takes the amount off with the version', async () => {
    const api = setup({
      [`POST ${BASE}/gift-cards/lookup`]: () => ok(detail()),
      [`POST ${BASE}/gift-cards/${CARD_ID}/redemptions`]: () => ok(detail({ balanceCents: 1250, version: 3 })),
    });
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Inwisselen' }));
    const panel = await screen.findByRole('dialog', { name: 'Inwisselen' });
    fireEvent.change(within(panel).getByLabelText('Code'), { target: { value: 'abcd efgh jklm npqr' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Zoek bon' }));
    const amount = await within(panel).findByLabelText('Bedrag dat de gast gebruikt');
    expect(api.calls.find((c) => c.key === `POST ${BASE}/gift-cards/lookup`)?.body).toEqual({
      code: 'abcd efgh jklm npqr',
    });
    fireEvent.change(amount, { target: { value: '17,50' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Inwisselen' }));
    await screen.findByText(/ingewisseld\. Er staat nog/);
    expect(api.calls.find((c) => c.key === `POST ${BASE}/gift-cards/${CARD_ID}/redemptions`)?.body).toEqual({
      amountCents: 1750,
      reservationId: null,
      version: 2,
    });
  });

  it('an unknown code is one plain answer; more than the balance cannot be sent', async () => {
    setup({ [`POST ${BASE}/gift-cards/lookup`]: () => error(404, 'GIFT_CARD_NOT_FOUND') });
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Inwisselen' }));
    const panel = await screen.findByRole('dialog', { name: 'Inwisselen' });
    fireEvent.change(within(panel).getByLabelText('Code'), { target: { value: 'ABCDEFGHJKLMNPQ2' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Zoek bon' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent(
      'Deze code is hier niet bekend. Controleer de tekens.',
    );
  });
});

describe('redeeming by the voucher QR (§ 3.4; DR-171 f)', () => {
  const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ-_01234';
  const PAGE = `https://book.guestit.test/bon/${TOKEN}`;
  const saved: [object, string, PropertyDescriptor | undefined][] = [];
  const override = (target: object, key: string, descriptor: PropertyDescriptor) => {
    saved.push([target, key, Object.getOwnPropertyDescriptor(target, key)]);
    Object.defineProperty(target, key, { configurable: true, ...descriptor });
  };

  /** A camera that plays 640×480 frames, and a canvas that hands them to the (stubbed) decoder. */
  function camera(open: () => Promise<unknown>) {
    const track = { stop: vi.fn() };
    const getUserMedia = vi.fn(open);
    override(navigator, 'mediaDevices', { value: { getUserMedia } });
    override(HTMLMediaElement.prototype, 'readyState', { get: () => 4 });
    override(HTMLMediaElement.prototype, 'play', { value: () => Promise.resolve() });
    override(HTMLVideoElement.prototype, 'videoWidth', { get: () => 640 });
    override(HTMLVideoElement.prototype, 'videoHeight', { get: () => 480 });
    override(HTMLCanvasElement.prototype, 'getContext', {
      value: () => ({
        drawImage: vi.fn(),
        getImageData: (_x: number, _y: number, width: number, height: number) => ({
          data: new Uint8ClampedArray(width * height * 4),
          width,
          height,
        }),
      }),
    });
    return { track, getUserMedia, stream: { getTracks: () => [track] } };
  }

  afterEach(() => {
    for (const [target, key, descriptor] of saved.reverse()) {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else delete (target as Record<string, unknown>)[key];
    }
    saved.length = 0;
    jsqr.decode.mockReset();
  });

  async function openRedeem() {
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Inwisselen' }));
    return screen.findByRole('dialog', { name: 'Inwisselen' });
  }

  it('scans the QR with the back camera, stops it and looks the card up by token', async () => {
    const api = setup({ [`POST ${BASE}/gift-cards/lookup`]: () => ok(detail()) });
    const cam = camera(() => Promise.resolve(cam.stream));
    jsqr.decode.mockReturnValue({ data: PAGE });
    const panel = await openRedeem();
    fireEvent.click(within(panel).getByRole('button', { name: 'Scan QR' }));
    expect(within(panel).getByLabelText('Camerabeeld voor de QR-code van de bon').tagName).toBe('VIDEO');
    await within(panel).findByLabelText('Bedrag dat de gast gebruikt', {}, { timeout: 3000 });
    expect(cam.getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' }, audio: false });
    expect(api.calls.find((c) => c.key === `POST ${BASE}/gift-cards/lookup`)?.body).toEqual({ token: TOKEN });
    expect(cam.track.stop).toHaveBeenCalled();
    // The decoder read a frame of the camera's size, scaled to at most 640 wide.
    expect(jsqr.decode).toHaveBeenCalledWith(expect.any(Uint8ClampedArray), 640, 480, {
      inversionAttempts: 'dontInvert',
    });
  });

  it('announces the active camera; another QR is ignored with a note and scanning goes on', async () => {
    const api = setup({ [`POST ${BASE}/gift-cards/lookup`]: () => ok(detail()) });
    const cam = camera(() => Promise.resolve(cam.stream));
    jsqr.decode.mockReturnValue(null);
    const panel = await openRedeem();
    fireEvent.click(within(panel).getByRole('button', { name: 'Scan QR' }));
    expect(await within(panel).findByRole('status')).toHaveTextContent('Camera actief.');
    jsqr.decode.mockReturnValue({ data: 'https://example.test/menu' });
    await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent('Dit is geen QR-code van een bon'));
    expect(api.count(`POST ${BASE}/gift-cards/lookup`)).toBe(0);
    expect(cam.track.stop).not.toHaveBeenCalled();
  });

  it('stops every camera track when the camera is closed, and when the panel closes', async () => {
    setup();
    const cam = camera(() => Promise.resolve(cam.stream));
    jsqr.decode.mockReturnValue(null);
    const panel = await openRedeem();
    fireEvent.click(within(panel).getByRole('button', { name: 'Scan QR' }));
    await within(panel).findByText(/Camera actief/);
    fireEvent.click(within(panel).getByRole('button', { name: 'Stop camera' }));
    expect(cam.track.stop).toHaveBeenCalledTimes(1);
    expect(within(panel).queryByTestId('gc-scanner')).toBeNull();
    // Open it again and close the whole panel: the new track is stopped too.
    const second = { stop: vi.fn() };
    cam.getUserMedia.mockImplementation(() => Promise.resolve({ getTracks: () => [second] }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Scan QR' }));
    await within(panel).findByText(/Camera actief/);
    fireEvent.click(within(panel).getByRole('button', { name: 'Sluiten' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Inwisselen' })).toBeNull());
    expect(second.stop).toHaveBeenCalledTimes(1);
  });

  it('a refused permission says so and falls back to typing; no camera says that', async () => {
    setup();
    camera(() => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')));
    const panel = await openRedeem();
    fireEvent.click(within(panel).getByRole('button', { name: 'Scan QR' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent(
      'De camera mag niet worden gebruikt. Geef toestemming in de browser, of typ de code.',
    );
    expect(within(panel).queryByTestId('gc-scanner')).toBeNull();
    expect(within(panel).getByLabelText('Code')).toHaveFocus();

    override(navigator, 'mediaDevices', { value: undefined });
    fireEvent.click(within(panel).getByRole('button', { name: 'Scan QR' }));
    await waitFor(() =>
      expect(within(panel).getByRole('alert')).toHaveTextContent(
        'Er is geen camera gevonden. Typ de code of gebruik een scanner.',
      ),
    );
  });

  it('a handheld scanner types the page URL: looked up by token; a bare token too; a code by code', async () => {
    const api = setup({ [`POST ${BASE}/gift-cards/lookup`]: () => error(404, 'NOT_FOUND') });
    const panel = await openRedeem();
    const field = within(panel).getByLabelText('Code');
    const bodies = () => api.calls.filter((c) => c.key === `POST ${BASE}/gift-cards/lookup`).map((c) => c.body);

    fireEvent.change(field, { target: { value: PAGE } });
    fireEvent.submit(field.closest('form')!);
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Deze bon is hier niet bekend.');
    expect(bodies()).toEqual([{ token: TOKEN }]);

    fireEvent.change(field, { target: { value: TOKEN } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Zoek bon' }));
    await waitFor(() => expect(bodies()).toHaveLength(2));
    expect(bodies()[1]).toEqual({ token: TOKEN });

    fireEvent.change(field, { target: { value: 'ABCD-EFGH-JKLM-NPQR' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Zoek bon' }));
    await waitFor(() => expect(bodies()).toHaveLength(3));
    expect(bodies()[2]).toEqual({ code: 'ABCD-EFGH-JKLM-NPQR' });
  });
});

describe('Settings → Gift cards & packages', () => {
  it('lists the products and saves a new package with its reservation type and reminder', async () => {
    const api = setup({
      [`POST ${BASE}/gift-card-products`]: (body) => ok(product({ ...(body as object), id: PACKAGE_ID })),
    });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    expect(await screen.findByRole('heading', { name: 'Cadeaubonnen & arrangementen', level: 1 })).toBeVisible();
    expect(await screen.findByText('Chef’s menu')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Arrangement toevoegen' }));
    const editor = await screen.findByRole('dialog', { name: 'Arrangement toevoegen' });
    fireEvent.change(within(editor).getByLabelText(/^Naam/), { target: { value: 'Wijnarrangement' } });
    fireEvent.change(within(editor).getByLabelText(/^Prijs/), { target: { value: '89,50' } });
    fireEvent.change(within(editor).getByLabelText(/^Personen/), { target: { value: '2' } });
    fireEvent.change(within(editor).getByLabelText(/Geldig \(maanden\)/), { target: { value: '6' } });
    fireEvent.change(await within(editor).findByLabelText('Reserveringstype'), { target: { value: TYPE_ID } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Wijnarrangement is opgeslagen.');
    expect(api.calls.find((c) => c.key === `POST ${BASE}/gift-card-products`)?.body).toEqual({
      kind: 'package',
      name: 'Wijnarrangement',
      description: null,
      amountsCents: [],
      customMinCents: null,
      customMaxCents: null,
      priceCents: 8950,
      guests: 2,
      includes: null,
      validityMonths: 6,
      active: true,
      reservationTypeId: TYPE_ID,
      expiryReminder: true,
      designColour: null,
      designImageId: null,
      messageEnabled: true,
      // DR-174 h: only head office's packages carry the switch.
      locationsMayLinkType: false,
    });
  });

  it('sends the voucher design: an own colour, a widget image and the message switch (DR-171 e)', async () => {
    const api = setup({
      [`PUT ${BASE}/gift-card-products/${PRODUCT_ID}`]: (body) => ok(product({ ...(body as object), version: 2 })),
    });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Cadeaubon' }));
    const editor = await screen.findByRole('dialog', { name: 'Cadeaubon' });
    expect(within(editor).queryByLabelText('Kleur van de bon')).toBeNull();
    fireEvent.click(within(editor).getByRole('switch', { name: 'Kleur van de boekingswidget gebruiken' }));
    const colour = within(editor).getByLabelText('Kleur van de bon');
    expect(colour).toHaveAttribute('type', 'color');
    fireEvent.input(colour, { target: { value: '#aa3366' } });
    fireEvent.click(await within(editor).findByRole('button', { name: 'Afbeelding 2 kiezen' }));
    fireEvent.click(within(editor).getByRole('switch', { name: 'Persoonlijk bericht toestaan' }));
    fireEvent.click(within(editor).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Cadeaubon is opgeslagen.');
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/gift-card-products/${PRODUCT_ID}`)?.body).toMatchObject({
      designColour: '#AA3366',
      designImageId: OTHER_IMAGE_ID,
      messageEnabled: false,
      version: 1,
    });
  });

  it('a gift card manager without settings.modify picks and uploads a voucher image through the gift card routes (DR-174 a)', async () => {
    const NEW_IMAGE = '00000000-0000-7000-8000-0000000aa003';
    const api = setup(
      {
        [`POST ${BASE}/gift-card-images`]: () => ok({ asset: asset(NEW_IMAGE), duplicate: false }),
        [`PUT ${BASE}/gift-card-products/${PRODUCT_ID}`]: (body) => ok(product({ ...(body as object), version: 2 })),
      },
      [...ALL_PERMISSIONS, ...GC],
    );
    renderApp(`/l/${LOC_A}/settings/gcards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Cadeaubon' }));
    const editor = await screen.findByRole('dialog', { name: 'Cadeaubon' });
    // The choice of the location's images is there, read through the gift card route.
    const thumb = await within(editor).findByRole('button', { name: 'Afbeelding 1 kiezen' });
    expect(thumb.querySelector('img')).toHaveAttribute('src', `/api${BASE}/gift-card-images/${IMAGE_ID}/content`);
    // A new upload goes to the gift card route, never to the widget editor's.
    const field = within(editor).getByRole('group', { name: 'Afbeelding' });
    fireEvent.change(within(field).getByLabelText('Uploaden'), {
      target: { files: [new File([new Uint8Array([137, 80, 78, 71])], 'bon.png', { type: 'image/png' })] },
    });
    // Once uploaded the field holds the new image: it offers to replace it.
    expect(await within(field).findByRole('button', { name: 'Vervangen' })).toBeVisible();
    expect(api.count(`POST ${BASE}/gift-card-images`)).toBe(1);
    expect(api.calls.find((c) => c.key === `POST ${BASE}/gift-card-images`)?.headers['Idempotency-Key']).toBeTruthy();
    fireEvent.click(within(editor).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Cadeaubon is opgeslagen.');
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/gift-card-products/${PRODUCT_ID}`)?.body).toMatchObject({
      designImageId: NEW_IMAGE,
    });
    expect(api.count(`GET ${BASE}/widget-assets`)).toBe(0);
    expect(api.count(`POST ${BASE}/widget-assets`)).toBe(0);
  });

  it('HQ makes a package for all locations, without a reservation type (DR-171 d)', async () => {
    const SHARED = `/orgs/${ORG}/gift-card-products`;
    const api = fakeApi({
      'GET /me': () => ok(me({ permissions: OWNER })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      [`GET /orgs/${ORG}/offers`]: () => ok({ items: [] }),
      [`GET ${SHARED}`]: () => ok({ items: [product({ id: PRODUCT_ID, name: 'Bon voor alle zaken', shared: true })] }),
      [`POST ${SHARED}`]: (body) => ok(product({ ...(body as object), id: PACKAGE_ID, shared: true })),
    });
    renderApp(`/l/${LOC_A}/settings/hq`);
    const heading = await screen.findByRole('heading', {
      name: 'Cadeaubonnen & arrangementen voor alle locaties',
      level: 2,
    });
    const card = within(heading.closest('section')!);
    expect(await card.findByText('Bon voor alle zaken')).toBeVisible();
    fireEvent.click(card.getByRole('button', { name: 'Arrangement toevoegen' }));
    const editor = await screen.findByRole('dialog', { name: 'Arrangement toevoegen' });
    expect(within(editor).getByText('Geldt in elke locatie van de organisatie.')).toBeVisible();
    expect(within(editor).queryByLabelText('Reserveringstype')).toBeNull();
    // No image for head office (DR-171 e): a hint instead of the image field.
    expect(within(editor).getByText(/heeft geen afbeelding/)).toBeVisible();
    expect(within(editor).queryByRole('group', { name: 'Afbeelding' })).toBeNull();
    fireEvent.change(within(editor).getByLabelText(/^Naam/), { target: { value: 'Proeverij overal' } });
    fireEvent.change(within(editor).getByLabelText(/^Prijs/), { target: { value: '65' } });
    fireEvent.change(within(editor).getByLabelText(/^Personen/), { target: { value: '2' } });
    fireEvent.change(within(editor).getByLabelText(/Geldig \(maanden\)/), { target: { value: '12' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Proeverij overal is opgeslagen.');
    const call = api.calls.find((c) => c.key === `POST ${SHARED}`)!;
    expect(call.body).toEqual({
      kind: 'package',
      name: 'Proeverij overal',
      description: null,
      amountsCents: [],
      customMinCents: null,
      customMaxCents: null,
      priceCents: 6500,
      guests: 2,
      includes: null,
      validityMonths: 12,
      active: true,
      reservationTypeId: null,
      expiryReminder: true,
      designColour: null,
      designImageId: null,
      messageEnabled: true,
      // DR-174 h: off by default.
      locationsMayLinkType: false,
    });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    // Nothing went to the location's own product route, and no types were read.
    expect(api.count(`POST ${BASE}/gift-card-products`)).toBe(0);
    expect(api.count(`GET ${BASE}/reservation-types`)).toBe(0);
    // Head office has no image store (DR-171 e): no widget images read.
    expect(api.count(`GET ${BASE}/widget-assets`)).toBe(0);
    expect(api.count(`GET ${BASE}/gift-card-images`)).toBe(0);
  });

  it('HQ lets the locations link their own type to a shared package; a gift card has no such switch (DR-174 h)', async () => {
    const SHARED = `/orgs/${ORG}/gift-card-products`;
    const sharedPkg = { ...pkg, reservationTypeId: null, shared: true, name: 'Proeverij alle vestigingen' };
    const api = fakeApi({
      'GET /me': () => ok(me({ permissions: OWNER })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      [`GET /orgs/${ORG}/offers`]: () => ok({ items: [] }),
      [`GET ${SHARED}`]: () => ok({ items: [product({ shared: true, name: 'Bon voor alle zaken' }), sharedPkg] }),
      [`PUT ${SHARED}/${PACKAGE_ID}`]: (body) => ok({ ...sharedPkg, ...(body as object), version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/hq`);
    const heading = await screen.findByRole('heading', {
      name: 'Cadeaubonnen & arrangementen voor alle locaties',
      level: 2,
    });
    const section = within(heading.closest('section')!);
    fireEvent.click(await section.findByRole('button', { name: 'Bon voor alle zaken' }));
    const cardEditor = await screen.findByRole('dialog', { name: 'Bon voor alle zaken' });
    expect(within(cardEditor).queryByRole('switch', { name: /eigen reserveringstype koppelen/ })).toBeNull();
    fireEvent.click(within(cardEditor).getByRole('button', { name: 'Sluiten' }));
    fireEvent.click(await section.findByRole('button', { name: 'Proeverij alle vestigingen' }));
    const editor = await screen.findByRole('dialog', { name: 'Proeverij alle vestigingen' });
    const toggle = within(editor).getByRole('switch', {
      name: 'Vestigingen mogen een eigen reserveringstype koppelen',
    });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    fireEvent.click(within(editor).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Proeverij alle vestigingen is opgeslagen.');
    expect(api.calls.find((c) => c.key === `PUT ${SHARED}/${PACKAGE_ID}`)?.body).toMatchObject({
      kind: 'package',
      reservationTypeId: null,
      locationsMayLinkType: true,
      version: 1,
    });
  });

  it('a location links one of its own types to a shared package when HQ allows it, else HQ decides (DR-174 h)', async () => {
    const SHARED_PKG = '00000000-0000-7000-8000-00000000d003';
    const OTHER_PKG = '00000000-0000-7000-8000-00000000d004';
    const LINK = `${BASE}/gift-card-products/${SHARED_PKG}/reservation-type`;
    const shared = (id: string, name: string, allowed: boolean) =>
      product({ ...pkg, id, name, reservationTypeId: null, shared: true, locationsMayLinkType: allowed });
    const api = setup({
      [`GET ${BASE}/gift-card-products`]: () =>
        ok({
          items: [shared(SHARED_PKG, 'Proeverij alle vestigingen', true), shared(OTHER_PKG, 'Brunch overal', false)],
        }),
      [`GET ${LINK}`]: () => ok({ productId: SHARED_PKG, allowed: true, reservationTypeId: null, version: 0 }),
      [`PUT ${LINK}`]: (body) => ok({ productId: SHARED_PKG, allowed: true, ...(body as object), version: 1 }),
      [`GET ${BASE}/gift-card-products/${OTHER_PKG}/reservation-type`]: () =>
        ok({ productId: OTHER_PKG, allowed: false, reservationTypeId: null, version: 0 }),
    });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Proeverij alle vestigingen' }));
    const editor = await screen.findByRole('dialog', { name: 'Proeverij alle vestigingen' });
    const select = await within(editor).findByLabelText('Reserveringstype voor deze vestiging');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Geen — gewone tafel', 'Chef’s table']);
    // The product itself stays head office's: its fields are read only, the link is not.
    expect(within(editor).getByLabelText(/^Naam/)).toBeDisabled();
    expect(select).toBeEnabled();
    fireEvent.change(select, { target: { value: TYPE_ID } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Type opslaan' }));
    await screen.findByText('Het reserveringstype voor deze vestiging is opgeslagen.');
    const call = api.calls.find((c) => c.key === `PUT ${LINK}`)!;
    expect(call.body).toEqual({ reservationTypeId: TYPE_ID, version: 0 });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    fireEvent.click(within(editor).getByRole('button', { name: 'Sluiten' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Brunch overal' }));
    const other = await screen.findByRole('dialog', { name: 'Brunch overal' });
    expect(await within(other).findByText(/Het hoofdkantoor bepaalt/)).toBeVisible();
    expect(within(other).queryByLabelText('Reserveringstype voor deze vestiging')).toBeNull();
  });

  it('is not in the menu without giftcard.manage', async () => {
    setup({}, [...ALL_PERMISSIONS, 'settings.modify', 'giftcard.read']);
    renderApp(`/l/${LOC_A}/settings/gcards`);
    await screen.findAllByRole('heading', { level: 1 });
    expect(screen.queryByRole('heading', { name: 'Cadeaubonnen & arrangementen', level: 1 })).toBeNull();
  });
});

describe('the line in the reservation editor (DR-170)', () => {
  it('shows a reserved package and releases it with the card version', async () => {
    const r = reservation(1, { time: '19:00' });
    const packageCard = card({ kind: 'package', productName: 'Chef’s menu', balanceCents: 17900, version: 4 });
    const api = fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, permissions: OWNER })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      [`GET ${BASE}/reservations`]: () => ok({ items: [r] }),
      [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`GET ${BASE}/reservations/${r.id}/gift-card`]: () =>
        ok({
          line: {
            claim: {
              id: CLAIM_ID,
              reservationId: r.id,
              giftCardId: CARD_ID,
              kind: 'package',
              status: 'reserved',
              createdAt: '2026-12-01T10:00:00.000Z',
            },
            card: packageCard,
          },
        }),
      [`POST ${BASE}/gift-cards/${CARD_ID}/claims/${CLAIM_ID}/release`]: () => ok(detail({ version: 5 })),
    });
    renderApp(`/l/${LOC_A}/reservations?date=${DATE}&view=list&r=${r.id}`);
    const block = (await screen.findByRole('heading', { name: 'Arrangement', level: 3 })).closest('.edsec')!;
    const scope = within(block as HTMLElement);
    expect(scope.getByText('Gereserveerd')).toBeVisible();
    expect(scope.getByText(/Chef’s menu/)).toBeVisible();
    fireEvent.click(scope.getByRole('button', { name: 'Vrijgeven' }));
    await screen.findByText('Het arrangement is vrijgegeven en kan opnieuw worden geboekt.');
    expect(
      api.calls.find((c) => c.key === `POST ${BASE}/gift-cards/${CARD_ID}/claims/${CLAIM_ID}/release`)?.body,
    ).toEqual({ version: 4 });
  });
});

describe('the online shop: switch and refund (FEAT-025 P2; ADR 0020, Proposed)', () => {
  const SHOP = `${BASE}/gift-card-shop`;
  const REFUND = `POST ${BASE}/gift-cards/${CARD_ID}/refund`;
  const settings = (overrides: Record<string, unknown> = {}) => ({
    enabled: false,
    version: 0,
    available: true,
    provider: 'simulated',
    simulated: true,
    shopUrl: 'https://book.example.test/shop/noord-utrecht-pub',
    termsExtra: null,
    paynlServiceId: null,
    paynlUsesDefault: false,
    testMode: false,
    ...overrides,
  });
  const online = detail({ paymentMethod: 'online', balanceCents: 5000, entries: detail().entries.slice(0, 1) });

  it('switches the shop on with the version read, shows the provider and copies the link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const api = setup({
      [`GET ${SHOP}`]: () => ok(settings()),
      [`PUT ${SHOP}`]: (body) => ok(settings({ ...(body as object), version: 1 })),
    });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    const card = within(await screen.findByTestId('gc-webshop'));
    expect(await card.findByText('Betaalprovider: testprovider')).toBeVisible();
    expect(card.getByText(/er wordt niet echt betaald/)).toBeVisible();
    expect(card.getByText('book.example.test/shop/noord-utrecht-pub')).toBeVisible();
    const toggle = card.getByRole('switch', { name: 'Webshop aan' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    await screen.findByText('De webshop staat aan.');
    const call = api.calls.find((c) => c.key === `PUT ${SHOP}`)!;
    expect(call.body).toEqual({ enabled: true, version: 0 });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    await waitFor(() =>
      expect(card.getByRole('switch', { name: 'Webshop aan' })).toHaveAttribute('aria-checked', 'true'),
    );
    fireEvent.click(card.getByRole('button', { name: 'Kopieer link' }));
    await screen.findByText('De link is gekopieerd.');
    expect(writeText).toHaveBeenCalledWith('https://book.example.test/shop/noord-utrecht-pub');
    vi.unstubAllGlobals();
  });

  it('adds the location’s own terms after the generated ones, with a live preview, saved with the version (DR-174 e)', async () => {
    const api = setup({
      [`GET ${SHOP}`]: () => ok(settings({ enabled: true, version: 3 })),
      [`PUT ${SHOP}`]: (body) => ok(settings({ ...(body as object), version: 4 })),
    });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    const card = within(await screen.findByTestId('gc-webshop'));
    const preview = within(await card.findByTestId('gc-terms'));
    // Generated from the products on sale: the gift card and the package, both 12 months.
    expect(await preview.findByText('Te gebruiken bij Noord Utrecht.')).toBeVisible();
    expect(preview.getByText('Geldig tot 12 maanden na aankoop.')).toBeVisible();
    expect(preview.getByText(/Chef’s menu: voor 2 personen\. Reserveer vooraf een tafel/)).toBeVisible();
    expect(preview.getByText(/het resterende saldo blijft op de bon staan/)).toBeVisible();
    expect(preview.getByText(/binnen 14 dagen na de aankoop kosteloos laten terugbetalen/)).toBeVisible();
    expect(preview.queryByTestId('gc-terms-extra')).toBeNull();
    const save = card.getByRole('button', { name: 'Voorwaarden opslaan' });
    expect(save).toBeDisabled();

    const text = card.getByLabelText('Aanvullende voorwaarden');
    expect(text).toHaveAttribute('maxLength', '2000');
    fireEvent.change(text, { target: { value: '  Niet inwisselbaar voor contant geld.  ' } });
    expect(preview.getByTestId('gc-terms-extra')).toHaveTextContent('Niet inwisselbaar voor contant geld.');
    fireEvent.click(save);
    await screen.findByText('De voorwaarden zijn opgeslagen.');
    const call = api.calls.find((c) => c.key === `PUT ${SHOP}`)!;
    expect(call.body).toEqual({ enabled: true, version: 3, termsExtra: 'Niet inwisselbaar voor contant geld.' });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
  });

  it('shows the saved own text in the field and after the generated terms', async () => {
    setup({ [`GET ${SHOP}`]: () => ok(settings({ termsExtra: 'Eigen tekst' })) });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    const card = within(await screen.findByTestId('gc-webshop'));
    expect(await card.findByTestId('gc-terms-extra')).toHaveTextContent('Eigen tekst');
    expect(card.getByLabelText('Aanvullende voorwaarden')).toHaveValue('Eigen tekst');
  });

  it('explains why the shop cannot open without a payment provider', async () => {
    setup({
      [`GET ${SHOP}`]: () => ok(settings({ available: false, provider: null, simulated: false, shopUrl: null })),
    });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    const card = within(await screen.findByTestId('gc-webshop'));
    expect(await card.findByText(/er is geen betaalprovider ingesteld\. Neem contact op met Guestit/)).toBeVisible();
    expect(card.getByText('De link verschijnt zodra het publieke adres is ingesteld.')).toBeVisible();
  });

  it('PAY.: shows the location’s sales location read-only and the test-mode note (DR-171 j)', async () => {
    setup({
      [`GET ${SHOP}`]: () =>
        ok(settings({ provider: 'paynl', simulated: false, paynlServiceId: 'SL-2750-4193', testMode: true })),
    });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    const card = within(await screen.findByTestId('gc-webshop'));
    expect(await card.findByTestId('gc-webshop-sales-location')).toHaveTextContent(
      'PAY.-verkooplocatie: SL-2750-4193 (ingesteld door Guestit)',
    );
    expect(card.getByTestId('gc-webshop-test-mode')).toHaveTextContent('Testmodus van PAY.');
    // Read-only: no field to change it.
    expect(card.queryByLabelText(/SL-code/)).toBeNull();
    expect(card.queryByRole('textbox', { name: /verkooplocatie/i })).toBeNull();
  });

  it('PAY. without an own or default sales location explains why the shop cannot open', async () => {
    setup({
      [`GET ${SHOP}`]: () =>
        ok(settings({ available: false, provider: 'paynl', simulated: false, paynlServiceId: null })),
    });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    const card = within(await screen.findByTestId('gc-webshop'));
    expect(await card.findByTestId('gc-webshop-sales-location')).toHaveTextContent(
      'Nog geen PAY.-verkooplocatie ingesteld.',
    );
    expect(card.getByText(/er is nog geen PAY\.-verkooplocatie voor deze vestiging ingesteld/)).toBeVisible();
    expect(card.queryByTestId('gc-webshop-test-mode')).toBeNull();
  });

  it('PAY. on the default sales location says so', async () => {
    setup({
      [`GET ${SHOP}`]: () => ok(settings({ provider: 'paynl', simulated: false, paynlUsesDefault: true })),
    });
    renderApp(`/l/${LOC_A}/settings/gcards`);
    const card = within(await screen.findByTestId('gc-webshop'));
    expect(await card.findByTestId('gc-webshop-sales-location')).toHaveTextContent(
      'PAY.-verkooplocatie: de standaardlocatie van Guestit',
    );
  });

  it('a card bought online reads "Online betaald" and is refunded with a reason, the version and a key', async () => {
    const api = setup({
      [`GET ${BASE}/gift-cards/${CARD_ID}`]: () => ok(online),
      [REFUND]: () => ok(detail({ ...online, status: 'cancelled', version: 3 })),
    });
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Cadeaubon' }));
    const panel = await screen.findByRole('dialog', { name: 'Bon' });
    expect(await within(panel).findByText(/Online betaald/)).toBeVisible();
    const form = within(within(panel).getByTestId('gc-refund'));
    fireEvent.change(form.getByLabelText('Reden van de terugbetaling'), { target: { value: 'Herroeping' } });
    fireEvent.click(form.getByRole('button', { name: 'Terugbetalen' }));
    await screen.findByText('De bon is terugbetaald en geannuleerd.');
    const call = api.calls.find((c) => c.key === REFUND)!;
    expect(call.body).toEqual({ reason: 'Herroeping', version: 2 });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
  });

  it('explains GIFT_CARD_REFUND_UNAVAILABLE: refund in the PAY. admin, then cancel; no generic conflict message', async () => {
    setup({
      [`GET ${BASE}/gift-cards/${CARD_ID}`]: () => ok(online),
      [REFUND]: () => error(409, 'GIFT_CARD_REFUND_UNAVAILABLE'),
    });
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Cadeaubon' }));
    const panel = await screen.findByRole('dialog', { name: 'Bon' });
    const form = within(await within(panel).findByTestId('gc-refund'));
    fireEvent.change(form.getByLabelText('Reden van de terugbetaling'), { target: { value: 'Herroeping' } });
    fireEvent.click(form.getByRole('button', { name: 'Terugbetalen' }));
    expect(await form.findByRole('alert')).toHaveTextContent(
      'Betaal het bedrag terug in de beheeromgeving van PAY. en annuleer daarna de bon hieronder.',
    );
    expect(screen.queryByText(/Iemand anders heeft dit intussen gewijzigd/)).toBeNull();
  });

  it.each([
    ['GIFT_CARD_REFUND_PERIOD_OVER', 409, 'De bedenktijd na de aankoop is voorbij.'],
    ['GIFT_CARD_REFUND_USED', 409, 'Deze bon is al gebruikt of gereserveerd voor een boeking.'],
    ['GIFT_CARD_NOT_ONLINE', 409, 'Deze bon is niet online gekocht'],
    [
      'GIFT_CARD_REFUND_FAILED',
      502,
      'De betaalprovider weigerde de terugbetaling of was niet bereikbaar. Er is hier niets veranderd; kijk in de beheeromgeving van PAY.',
    ],
    ['GIFT_CARD_REFUND_RETRY_LATER', 409, 'PAY. vraagt om even te wachten met deze terugbetaling.'],
    ['PAYMENTS_UNAVAILABLE', 503, 'Er is geen betaalprovider ingesteld'],
  ])('explains %s in words', async (code, status, text) => {
    setup({
      [`GET ${BASE}/gift-cards/${CARD_ID}`]: () => ok(online),
      [REFUND]: () => error(status, code),
    });
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Cadeaubon' }));
    const panel = await screen.findByRole('dialog', { name: 'Bon' });
    const form = within(await within(panel).findByTestId('gc-refund'));
    fireEvent.change(form.getByLabelText('Reden van de terugbetaling'), { target: { value: 'Herroeping' } });
    fireEvent.click(form.getByRole('button', { name: 'Terugbetalen' }));
    expect(await form.findByRole('alert')).toHaveTextContent(text);
  });

  it('a card sold at the counter has no refund action', async () => {
    setup();
    renderApp(`/l/${LOC_A}/gift-cards`);
    fireEvent.click(await screen.findByRole('button', { name: 'Cadeaubon' }));
    const panel = await screen.findByRole('dialog', { name: 'Bon' });
    await within(panel).findByTestId('gc-balance');
    expect(within(panel).queryByTestId('gc-refund')).toBeNull();
  });
});
