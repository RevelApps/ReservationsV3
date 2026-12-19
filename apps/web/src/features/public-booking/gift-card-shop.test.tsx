import { CAPTCHA_HEADER, IDEMPOTENCY_KEY_HEADER, TEST_CAPTCHA_TOKEN } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TurnstileApi } from '../../lib/captcha/Turnstile';
import { error, fakeApi, type Handler, ok } from '../../test/harness';
import { publicLocation, renderPublic, SLUG } from '../../test/public-kit';
import { ORDER_POLL } from './ShopOrderPage';
import { checkout } from './ShopPage';

// FEAT-025 P2 (ADR 0020, Proposed): the online shop /shop/<slug>, the
// simulated provider's test checkout and the return page
// /shop/<slug>/order/<token>, against a fake API shaped like the contracts.
// The server computes every price; these tests check what the page sends and
// shows.

const SHOP = `/public/shop/${SLUG}`;
const ORDERS = `POST ${SHOP}/orders`;
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';
const ORDER = `GET ${SHOP}/orders/${TOKEN}`;
const SIMULATE = `POST ${SHOP}/orders/${TOKEN}/simulate`;
const GIFT_ID = '0192f0a0-0000-7000-8000-00000000d101';
const PACKAGE_ID = '0192f0a0-0000-7000-8000-00000000d102';
const REDIRECT = `https://pay.example.test/checkout/${TOKEN}`;

const giftCard = {
  id: GIFT_ID,
  kind: 'gift_card',
  name: 'Cadeaubon',
  description: 'Voor een avond uit',
  currency: 'EUR',
  amountsCents: [2500, 5000],
  customMinCents: 1000,
  customMaxCents: 20000,
  priceCents: null,
  guests: null,
  includes: null,
  validityMonths: 12,
  messageEnabled: true,
  designColour: null,
  shared: false,
};
const pkg = {
  ...giftCard,
  id: PACKAGE_ID,
  kind: 'package',
  name: 'Chef’s menu',
  description: null,
  amountsCents: [],
  customMinCents: null,
  customMaxCents: null,
  priceCents: 8950,
  guests: 2,
  includes: 'Drie gangen en koffie',
  validityMonths: 6,
  messageEnabled: false,
};
const shop = (overrides: Record<string, unknown> = {}) => ({
  restaurant: 'De Gouden Lepel',
  open: true,
  simulated: false,
  currency: 'EUR',
  language: 'nl',
  withdrawalDays: 14,
  products: [giftCard, pkg],
  termsExtra: null,
  ...overrides,
});
const order = (overrides: Record<string, unknown> = {}) => ({
  status: 'open',
  kind: 'gift_card',
  productName: 'Cadeaubon',
  currency: 'EUR',
  amountCents: 5000,
  recipientName: 'Sanne',
  emailMasked: 'a***@example.test',
  simulated: false,
  ...overrides,
});

function api(overrides: Record<string, Handler> = {}) {
  return fakeApi({
    [`GET /public/book/${SLUG}`]: () => ok(publicLocation()),
    [`GET ${SHOP}`]: () => ok(shop()),
    [ORDERS]: () => ({ status: 201, body: { orderToken: TOKEN, redirectUrl: REDIRECT, status: 'open' } }),
    [ORDER]: () => ok(order()),
    ...overrides,
  });
}

async function fillBuyer() {
  fireEvent.change(screen.getByLabelText('Je naam'), { target: { value: 'Anna de Boer' } });
  fireEvent.change(screen.getByLabelText('Je e-mailadres'), { target: { value: 'anna@example.test' } });
}
const accept = () => fireEvent.click(screen.getByRole('checkbox', { name: /Ik ga akkoord met de voorwaarden/ }));
const pay = () => fireEvent.click(screen.getByRole('button', { name: 'Betalen' }));

let go: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  window.localStorage.clear();
  go = vi.spyOn(checkout, 'go').mockImplementation(() => undefined);
});
afterEach(() => {
  go.mockRestore();
});

describe('the shop page (FEAT-025 P2)', () => {
  it('a gift card: sends the chosen amount, never a price, with an Idempotency-Key, then goes to the checkout', async () => {
    const calls = api();
    renderPublic(`/shop/${SLUG}`);
    expect(await screen.findByRole('heading', { name: 'Cadeaubonnen van De Gouden Lepel', level: 1 })).toBeVisible();
    const products = screen.getByRole('radiogroup', { name: 'Wat wil je geven?' });
    expect(within(products).getByRole('radio', { name: /Cadeaubon/ })).toHaveTextContent(/Vanaf € 10,00/);
    expect(within(products).getByRole('radio', { name: /Chef’s menu/ })).toHaveTextContent(/€ 89,50 voor 2 personen/);
    expect(screen.queryByText('Testomgeving — er wordt niet echt betaald.')).toBeNull();
    fireEvent.click(within(products).getByRole('radio', { name: /Cadeaubon/ }));
    fireEvent.click(screen.getByRole('button', { name: /€\s50,00/ }));
    expect(screen.getByRole('button', { name: /€\s50,00/ })).toHaveAttribute('aria-pressed', 'true');
    await fillBuyer();
    fireEvent.change(screen.getByLabelText('Voor wie (optioneel)'), { target: { value: 'Sanne' } });
    fireEvent.change(screen.getByLabelText('Persoonlijke boodschap (optioneel)'), {
      target: { value: 'Fijne avond!' },
    });
    fireEvent.change(screen.getByLabelText('Taal van de bon'), { target: { value: 'en' } });
    expect(screen.getByText(/binnen 14 dagen na de aankoop/)).toBeVisible();
    expect(screen.getByText('Na de betaling sturen we de bon per e-mail.')).toBeVisible();
    accept();
    pay();
    await waitFor(() => expect(go).toHaveBeenCalledWith(REDIRECT));
    const call = calls.calls.find((c) => c.key === ORDERS)!;
    expect(call.body).toEqual({
      productId: GIFT_ID,
      amountCents: 5000,
      buyerName: 'Anna de Boer',
      buyerEmail: 'anna@example.test',
      recipientName: 'Sanne',
      message: 'Fijne avond!',
      language: 'en',
      termsAccepted: true,
    });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(call.headers[CAPTCHA_HEADER]).toBeUndefined();
  });

  it('a package sends no amount; its message field is hidden when the product has it off', async () => {
    const calls = api();
    renderPublic(`/shop/${SLUG}`);
    fireEvent.click(await screen.findByRole('radio', { name: /Chef’s menu/ }));
    expect(screen.queryByLabelText('Persoonlijke boodschap (optioneel)')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Bedrag' })).toBeNull();
    expect(screen.getByText('Te betalen').nextSibling).toHaveTextContent('€ 89,50');
    await fillBuyer();
    accept();
    pay();
    await waitFor(() => expect(go).toHaveBeenCalledWith(REDIRECT));
    const body = calls.calls.find((c) => c.key === ORDERS)!.body as Record<string, unknown>;
    expect(body).not.toHaveProperty('amountCents');
    expect(body).not.toHaveProperty('priceCents');
    expect(body).toMatchObject({ productId: PACKAGE_ID, message: null, recipientName: null, language: 'nl' });
  });

  it('a free amount must be within the product’s range; nothing is sent until it is', async () => {
    const calls = api();
    renderPublic(`/shop/${SLUG}`);
    fireEvent.click(await screen.findByRole('radio', { name: /Cadeaubon/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Ander bedrag' }));
    const field = screen.getByLabelText('Jouw bedrag');
    expect(screen.getByText('Tussen € 10,00 en € 200,00.')).toBeVisible();
    fireEvent.change(field, { target: { value: '250' } });
    await fillBuyer();
    accept();
    pay();
    expect(await screen.findByText('Kies een bedrag tussen € 10,00 en € 200,00.')).toBeVisible();
    expect(calls.count(ORDERS)).toBe(0);
    fireEvent.change(field, { target: { value: '37,50' } });
    pay();
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(calls.calls.find((c) => c.key === ORDERS)!.body).toMatchObject({ productId: GIFT_ID, amountCents: 3750 });
  });

  it('asks for a product, an amount, the buyer and the terms before it sends anything', async () => {
    const calls = api();
    renderPublic(`/shop/${SLUG}`);
    await screen.findByRole('radiogroup', { name: 'Wat wil je geven?' });
    pay();
    expect(await screen.findByText('Kies een cadeaubon of arrangement.')).toBeVisible();
    expect(screen.getByText('Ga akkoord met de voorwaarden om te betalen.')).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: /Cadeaubon/ }));
    pay();
    expect(await screen.findByText('Kies een bedrag.')).toBeVisible();
    expect(calls.count(ORDERS)).toBe(0);
  });

  it('a closed shop says so neutrally and links to the booking page; no form', async () => {
    api({ [`GET ${SHOP}`]: () => ok(shop({ open: false, products: [] })) });
    renderPublic(`/shop/${SLUG}`);
    expect(await screen.findByRole('heading', { name: 'De webshop is nu niet beschikbaar', level: 1 })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Naar de reserveringspagina' })).toHaveAttribute('href', `/book/${SLUG}`);
    expect(screen.queryByRole('button', { name: 'Betalen' })).toBeNull();
  });

  it('shows the generated terms and the location’s own text above the terms box (DR-174 e)', async () => {
    api({
      [`GET ${SHOP}`]: () =>
        ok(shop({ termsExtra: 'Niet inwisselbaar voor contant geld.\nGeen restitutie na gebruik.' })),
    });
    renderPublic(`/shop/${SLUG}`);
    const terms = within(await screen.findByTestId('gc-terms'));
    expect(terms.getByRole('heading', { name: 'Voorwaarden', level: 2 })).toBeVisible();
    // Before a product is chosen: every product (different validity, so one line each; both kinds).
    expect(terms.getByText('Cadeaubon: geldig tot 12 maanden na aankoop.')).toBeVisible();
    expect(terms.getByText('Chef’s menu: geldig tot 6 maanden na aankoop.')).toBeVisible();
    expect(terms.getByText('Te gebruiken bij De Gouden Lepel.')).toBeVisible();
    expect(terms.getByText(/het resterende saldo blijft op de bon staan/)).toBeVisible();
    expect(terms.getByText(/Chef’s menu: voor 2 personen\. Reserveer vooraf een tafel/)).toBeVisible();
    expect(terms.getByText('De bon wordt na de betaling per e-mail verstuurd.')).toBeVisible();
    expect(terms.getByText(/binnen 14 dagen na de aankoop kosteloos laten terugbetalen/)).toBeVisible();
    expect(terms.getByTestId('gc-terms-extra')).toHaveTextContent(
      'Niet inwisselbaar voor contant geld. Geen restitutie na gebruik.',
    );
    // The terms come before the box that accepts them.
    const box = screen.getByRole('checkbox', { name: 'Ik ga akkoord met de voorwaarden hierboven.' });
    expect(screen.getByTestId('gc-terms').compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // A chosen gift card: its own validity in one line, no package line.
    fireEvent.click(screen.getByRole('radio', { name: /Cadeaubon/ }));
    expect(terms.getByText('Geldig tot 12 maanden na aankoop.')).toBeVisible();
    expect(terms.queryByText(/Chef’s menu/)).toBeNull();
  });

  it('a shop of shared products says they are valid in every location; no own text, no extra paragraph', async () => {
    api({ [`GET ${SHOP}`]: () => ok(shop({ products: [{ ...giftCard, shared: true }] })) });
    renderPublic(`/shop/${SLUG}`);
    const terms = within(await screen.findByTestId('gc-terms'));
    expect(terms.getByText('Te gebruiken in al onze vestigingen.')).toBeVisible();
    expect(terms.queryByTestId('gc-terms-extra')).toBeNull();
  });

  it('an unknown slug is the neutral not-found page', async () => {
    api({ [`GET ${SHOP}`]: () => error(404, 'NOT_FOUND') });
    renderPublic(`/shop/${SLUG}`);
    expect(await screen.findByRole('heading', { name: 'Deze reserveringspagina bestaat niet' })).toBeVisible();
  });

  it('a test shop says no real payment is taken', async () => {
    api({ [`GET ${SHOP}`]: () => ok(shop({ simulated: true })) });
    renderPublic(`/shop/${SLUG}`);
    expect(await screen.findByRole('note')).toHaveTextContent('Testomgeving — er wordt niet echt betaald.');
  });

  it('after 403 CAPTCHA_REQUIRED shows the challenge and repeats the order with its answer', async () => {
    let first = true;
    const calls = api({
      [ORDERS]: () => {
        if (first) {
          first = false;
          return error(403, 'CAPTCHA_REQUIRED');
        }
        return { status: 201, body: { orderToken: TOKEN, redirectUrl: REDIRECT, status: 'open' } };
      },
    });
    renderPublic(`/shop/${SLUG}`);
    fireEvent.click(await screen.findByRole('radio', { name: /Chef’s menu/ }));
    await fillBuyer();
    accept();
    pay();
    fireEvent.click(await screen.findByRole('button', { name: 'Ik ben geen robot' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(REDIRECT));
    const orders = calls.calls.filter((c) => c.key === ORDERS);
    expect(orders).toHaveLength(2);
    expect(orders[0]!.headers[CAPTCHA_HEADER]).toBeUndefined();
    expect(orders[1]!.headers[CAPTCHA_HEADER]).toBe(TEST_CAPTCHA_TOKEN);
    expect(orders[1]!.body).toEqual(orders[0]!.body);
  });

  it('the answer to a challenge repeats the order with the same key: never a second order (DR-77, review round 3)', async () => {
    let first = true;
    const calls = api({
      [ORDERS]: () => {
        if (first) {
          first = false;
          return error(403, 'CAPTCHA_REQUIRED');
        }
        return { status: 201, body: { orderToken: TOKEN, redirectUrl: REDIRECT, status: 'open' } };
      },
    });
    renderPublic(`/shop/${SLUG}`);
    fireEvent.click(await screen.findByRole('radio', { name: /Chef’s menu/ }));
    await fillBuyer();
    accept();
    pay();
    fireEvent.click(await screen.findByRole('button', { name: 'Ik ben geen robot' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(REDIRECT));
    const orders = calls.calls.filter((c) => c.key === ORDERS);
    expect(orders).toHaveLength(2);
    expect(orders[0]!.headers[IDEMPOTENCY_KEY_HEADER]).toMatch(/^[0-9a-f-]{36}$/);
    expect(orders[1]!.headers[IDEMPOTENCY_KEY_HEADER]).toBe(orders[0]!.headers[IDEMPOTENCY_KEY_HEADER]);
  });

  it('locks the form while the challenge is open, so the answer repeats the order the guest saw', async () => {
    let n = 0;
    const calls = api({
      // Challenged twice (before and after the guest went back), then accepted.
      [ORDERS]: () =>
        (n += 1) < 3
          ? error(403, 'CAPTCHA_REQUIRED')
          : { status: 201, body: { orderToken: TOKEN, redirectUrl: REDIRECT, status: 'open' } },
    });
    renderPublic(`/shop/${SLUG}`);
    fireEvent.click(await screen.findByRole('radio', { name: /Chef’s menu/ }));
    await fillBuyer();
    accept();
    pay();
    await screen.findByRole('button', { name: 'Ik ben geen robot' });
    const fields = [
      screen.getByRole('radio', { name: /Chef’s menu/ }),
      screen.getByRole('radio', { name: /Cadeaubon/ }),
      screen.getByLabelText('Je naam'),
      screen.getByLabelText('Je e-mailadres'),
      screen.getByRole('checkbox', { name: /Ik ga akkoord met de voorwaarden/ }),
      screen.getByRole('combobox'),
    ];
    for (const field of fields) expect(field).toBeDisabled();
    // Back: the form is editable again and the challenge is gone.
    fireEvent.click(screen.getByRole('button', { name: 'Terug' }));
    for (const field of fields) expect(field).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Je naam'), { target: { value: 'Bram de Boer' } });
    pay();
    fireEvent.click(await screen.findByRole('button', { name: 'Ik ben geen robot' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(REDIRECT));
    const orders = calls.calls.filter((c) => c.key === ORDERS);
    expect(orders.at(-1)!.body).toMatchObject({ buyerName: 'Bram de Boer' });
  });

  it('a Turnstile widget that solves itself is retried once automatically; then the guest starts it', async () => {
    let n = 0;
    const render = vi.fn<TurnstileApi['render']>((_box, options) => {
      n += 1;
      options.callback(`turnstile-token-${n}`);
      return `widget-${n}`;
    });
    window.turnstile = { render, remove: vi.fn() };
    try {
      const calls = api({
        [`GET /public/book/${SLUG}`]: () =>
          ok(publicLocation({ captcha: { provider: 'turnstile', siteKey: 'test-site-key' } })),
        [ORDERS]: () => error(403, 'CAPTCHA_REQUIRED'),
      });
      renderPublic(`/shop/${SLUG}`);
      fireEvent.click(await screen.findByRole('radio', { name: /Chef’s menu/ }));
      await fillBuyer();
      accept();
      pay();
      const retry = await screen.findByRole('button', { name: 'Opnieuw bevestigen' });
      expect(render).toHaveBeenCalledTimes(2);
      const sent = () => calls.calls.filter((c) => c.key === ORDERS).map((c) => c.headers[CAPTCHA_HEADER]);
      expect(sent()).toEqual([undefined, 'turnstile-token-1', 'turnstile-token-2']);
      fireEvent.click(retry);
      await waitFor(() => expect(render).toHaveBeenCalledTimes(3));
      expect(await screen.findByRole('button', { name: 'Opnieuw bevestigen' })).toBeVisible();
      expect(sent()).toHaveLength(4);
      expect(go).not.toHaveBeenCalled();
    } finally {
      delete window.turnstile;
    }
  });

  it('explains the server’s refusals in words and stays on the page', async () => {
    let answer = error(409, 'GIFT_CARD_SHOP_CLOSED');
    api({ [ORDERS]: () => answer });
    renderPublic(`/shop/${SLUG}`);
    fireEvent.click(await screen.findByRole('radio', { name: /Chef’s menu/ }));
    await fillBuyer();
    accept();
    pay();
    expect(await screen.findByRole('alert')).toHaveTextContent('De webshop is net gesloten. Er is niets betaald.');
    answer = error(502, 'PAYMENT_PROVIDER_UNAVAILABLE');
    pay();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('De betaalpagina kon niet worden geopend.'),
    );
    expect(go).not.toHaveBeenCalled();
  });
});

describe('the return page and the test checkout (FEAT-025 P2)', () => {
  const every = ORDER_POLL.everyMs;
  beforeEach(() => {
    ORDER_POLL.everyMs = 20;
  });
  afterEach(() => {
    ORDER_POLL.everyMs = every;
  });

  it('asks again while the payment and the voucher are on their way, and stops once it is sent', async () => {
    const answers = ['open', 'paid', 'issued'];
    const calls = api({ [ORDER]: () => ok(order({ status: answers.shift() ?? 'issued' })) });
    renderPublic(`/shop/${SLUG}/order/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'We wachten op je betaling' })).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Je bon is verstuurd' })).toBeVisible();
    expect(screen.getByText(/We hebben de bon gemaild naar a\*\*\*@example\.test/)).toBeVisible();
    expect(screen.getByText('Cadeaubon')).toBeVisible();
    expect(screen.getByText('€ 50,00')).toBeVisible();
    const asked = calls.count(ORDER);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(calls.count(ORDER)).toBe(asked);
    expect(screen.queryByRole('link', { name: 'Probeer opnieuw' })).toBeNull();
  });

  it.each([
    ['cancelled', 'Bestelling geannuleerd'],
    ['expired', 'Bestelling verlopen'],
    ['failed', 'Betaling mislukt'],
  ])('a %s order says so and offers to try again in the shop', async (status, title) => {
    api({ [ORDER]: () => ok(order({ status })) });
    renderPublic(`/shop/${SLUG}/order/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Probeer opnieuw' })).toHaveAttribute('href', `/shop/${SLUG}`);
  });

  it('stops asking after the waiting time and offers to check again', async () => {
    const forMs = ORDER_POLL.forMs;
    ORDER_POLL.forMs = 150;
    try {
      const calls = api({ [ORDER]: () => ok(order({ status: 'paid' })) });
      renderPublic(`/shop/${SLUG}/order/${TOKEN}`);
      expect(await screen.findByRole('heading', { name: 'Betaling ontvangen' })).toBeVisible();
      expect(screen.getByText('We sturen je bon naar a***@example.test.')).toBeVisible();
      const check = await screen.findByRole('button', { name: 'Opnieuw controleren' });
      expect(screen.getByText(/Dit duurt langer dan verwacht/)).toBeVisible();
      const asked = calls.count(ORDER);
      expect(asked).toBeGreaterThan(1);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(calls.count(ORDER)).toBe(asked);
      fireEvent.click(check);
      await waitFor(() => expect(calls.count(ORDER)).toBeGreaterThan(asked));
    } finally {
      ORDER_POLL.forMs = forMs;
    }
  });

  it('an unknown order token is a plain not-found', async () => {
    api({ [ORDER]: () => error(404, 'NOT_FOUND') });
    renderPublic(`/shop/${SLUG}/order/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Deze bestelling kennen we niet' })).toBeVisible();
  });

  it('the test checkout calls simulate with a key, then shows the return page until the voucher is sent', async () => {
    let settled = false;
    const after = ['paid', 'issued'];
    const calls = api({
      [ORDER]: () => ok(order({ simulated: true, status: settled ? (after.shift() ?? 'issued') : 'open' })),
      [SIMULATE]: () => {
        settled = true;
        return ok(order({ simulated: true, status: 'paid' }));
      },
    });
    const { router } = renderPublic(`/shop/${SLUG}/order/${TOKEN}?simulated=1`);
    expect(await screen.findByRole('heading', { name: 'Testbetaling' })).toBeVisible();
    expect(screen.getByRole('note')).toHaveTextContent('Testomgeving — er wordt niet echt betaald.');
    // On the test checkout nothing is asked until the guest chooses.
    const before = calls.count(ORDER);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(calls.count(ORDER)).toBe(before);
    fireEvent.click(screen.getByRole('button', { name: 'Betaling gelukt' }));
    expect(await screen.findByRole('heading', { name: 'Je bon is verstuurd' })).toBeVisible();
    const call = calls.calls.find((c) => c.key === SIMULATE)!;
    expect(call.body).toEqual({ outcome: 'paid' });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/shop/${SLUG}/order/${TOKEN}`);
    expect(router.state.location.search).toBe('');
  });

  it('cancelling on the test checkout ends on the cancelled page', async () => {
    const calls = api({
      [ORDER]: () => ok(order({ simulated: true })),
      [SIMULATE]: () => ok(order({ simulated: true, status: 'cancelled' })),
    });
    renderPublic(`/shop/${SLUG}/order/${TOKEN}?simulated=1`);
    fireEvent.click(await screen.findByRole('button', { name: 'Betaling annuleren' }));
    expect(await screen.findByRole('heading', { name: 'Bestelling geannuleerd' })).toBeVisible();
    expect(calls.calls.find((c) => c.key === SIMULATE)!.body).toEqual({ outcome: 'cancelled' });
  });

  it('?simulated=1 on an order of a real provider shows the ordinary return page', async () => {
    api({ [ORDER]: () => ok(order({ status: 'issued' })) });
    renderPublic(`/shop/${SLUG}/order/${TOKEN}?simulated=1`);
    expect(await screen.findByRole('heading', { name: 'Je bon is verstuurd' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Betaling gelukt' })).toBeNull();
  });
});
