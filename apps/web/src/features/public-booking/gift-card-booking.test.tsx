import { GIFT_CARD_CODE_HEADER } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, ok } from '../../test/harness';
import { booked, day, hold, month, publicLocation, renderPublic, SLUG, slot, TODAY } from '../../test/public-kit';

// FEAT-025 P1 slice 3c (DR-170): the gift card or package code on the booking
// page (§ 3.4) and the public voucher page /bon/<token> (§ 4), against a fake
// API shaped like the contracts. The server decides; these tests check what
// the page sends and shows.

const BOOK = `/public/book/${SLUG}`;
const CHECK = `POST ${BOOK}/gift-card-check`;
const HOLDS = `POST ${BOOK}/holds`;
const RESERVE = `POST ${BOOK}/reservations`;
const CODE = 'abcd-efgh-jklm-npqr';
const PACKAGE_TYPE = '0192f0a0-0000-7000-8000-00000000c021';
const LUNCH = '0192f0a0-0000-7000-8000-00000000c022';

const packageCheck = {
  kind: 'package',
  productName: 'Kerstarrangement',
  packageGuests: 4,
  packageIncludes: 'Viergangenmenu',
  reservationTypeId: PACKAGE_TYPE,
  currency: 'EUR',
  balanceCents: 0,
  expiresOn: '2026-11-24',
};
const giftCardCheck = {
  kind: 'gift_card',
  productName: 'Cadeaubon',
  packageGuests: null,
  packageIncludes: null,
  reservationTypeId: null,
  currency: 'EUR',
  balanceCents: 5000,
  expiresOn: '2027-11-20',
};

function api(overrides: Record<string, Parameters<typeof fakeApi>[0][string]> = {}) {
  return fakeApi({
    [`GET ${BOOK}`]: () =>
      ok(publicLocation({ reservationTypes: [{ id: LUNCH, name: 'Lunch', translations: {}, weekdays: [] }] })),
    [`GET ${BOOK}/availability/month`]: () => ok(month(4)),
    [`GET ${BOOK}/availability`]: () => ok(day(TODAY, 4, [slot('19:00')])),
    [HOLDS]: () => ({ status: 201, body: hold('19:00', 4) }),
    [RESERVE]: () => ({ status: 201, body: booked('19:00', 4) }),
    [CHECK]: () => ok(packageCheck),
    ...overrides,
  });
}

/** Every URL the page fetched: the code must never be one of them. */
const urls = () => vi.mocked(globalThis.fetch).mock.calls.map((c) => String(c[0]));

async function enterCode(code = CODE) {
  fireEvent.click(await screen.findByRole('button', { name: 'Ik heb een cadeaubon of arrangement' }));
  fireEvent.change(screen.getByLabelText('Code van je cadeaubon of arrangement'), { target: { value: code } });
  const apply = screen.getByRole('button', { name: 'Toepassen' });
  await waitFor(() => expect(apply).toBeEnabled());
  fireEvent.click(apply);
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('the code on the booking page (FEAT-025 § 3.4)', () => {
  it('a package books with its own type, its guests and only until its last day; the code goes in bodies only', async () => {
    const calls = api();
    renderPublic(`/book/${SLUG}`);
    await screen.findByRole('radiogroup', { name: /Waar kom je voor/ });
    await enterCode();
    expect(await screen.findByText(/Arrangement: Kerstarrangement voor 4 personen\./)).toBeVisible();
    expect(screen.getByText(/Te boeken tot en met/)).toBeVisible();
    expect(calls.calls.find((c) => c.key === CHECK)!.body).toEqual({ code: CODE });
    // The package's type replaces the question; its guests are suggested.
    expect(screen.queryByRole('radiogroup', { name: /Waar kom je voor/ })).toBeNull();
    expect(screen.getByText('4 personen')).toBeVisible();
    // The week row stops at the package's last day.
    const dates = within(await screen.findByRole('group', { name: 'Datum' }))
      .getAllByRole('button')
      .map((b) => b.getAttribute('data-date'));
    expect(dates.at(-1)).toBe('2026-11-24');
    fireEvent.click(await screen.findByRole('button', { name: '19:00' }));
    expect(screen.getByRole('button', { name: 'Verder · 19:00' })).toBeInTheDocument();
    const next = screen.getByRole('button', { name: /^(Verder|Kies een tijd)/ });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    expect(calls.calls.find((c) => c.key === HOLDS)!.body).toMatchObject({ reservationTypeId: PACKAGE_TYPE });
    expect(urls().some((u) => u.includes(`type=${PACKAGE_TYPE}`))).toBe(true);
    // DR-191 (K), review round 4: the code goes with the times and the hold in a header (it may open a staff type).
    for (const key of [`GET ${BOOK}/availability/month`, `GET ${BOOK}/availability`, HOLDS]) {
      expect(calls.calls.filter((c) => c.key === key).at(-1)!.headers[GIFT_CARD_CODE_HEADER], key).toBe(CODE);
    }
    fireEvent.change(screen.getByLabelText('Naam'), { target: { value: 'Sanne de Vries' } });
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'sanne@example.nl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 });
    const body = calls.calls.find((c) => c.key === RESERVE)!.body as Record<string, unknown>;
    expect(body.giftCardCode).toBe(CODE);
    // The server sets the package's type; the page sends no choice of its own.
    expect(body).not.toHaveProperty('reservationTypeId');
    expect(screen.getByText('Waarvoor').nextSibling).toHaveTextContent('Kerstarrangement');
    expect(urls().some((u) => u.toLowerCase().includes('abcd'))).toBe(false);
  });

  it('a gift card is only noted: the type question stays and the code goes with the booking', async () => {
    const calls = api({ [CHECK]: () => ok(giftCardCheck) });
    renderPublic(`/book/${SLUG}`);
    await enterCode();
    expect(await screen.findByText(/Cadeaubon met € 50,00 saldo\./)).toBeVisible();
    expect(screen.getByRole('radiogroup', { name: /Waar kom je voor/ })).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: 'Lunch' }));
    fireEvent.click(await screen.findByRole('button', { name: '19:00' }));
    const next = screen.getByRole('button', { name: /^(Verder|Kies een tijd)/ });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    fireEvent.change(screen.getByLabelText('Naam'), { target: { value: 'Sanne de Vries' } });
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'sanne@example.nl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 });
    expect(calls.calls.find((c) => c.key === RESERVE)!.body).toMatchObject({
      giftCardCode: CODE,
      reservationTypeId: LUNCH,
    });
    // A gift card opens no type: its code goes with the booking only.
    expect(calls.calls.find((c) => c.key === HOLDS)!.headers[GIFT_CARD_CODE_HEADER]).toBeUndefined();
  });

  it('an unknown code says so and changes nothing; too many tries ask to wait; an incomplete code cannot be sent', async () => {
    let answer = error(404, 'GIFT_CARD_NOT_FOUND');
    const calls = api({ [CHECK]: () => answer });
    renderPublic(`/book/${SLUG}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Ik heb een cadeaubon of arrangement' }));
    fireEvent.change(screen.getByLabelText('Code van je cadeaubon of arrangement'), { target: { value: 'ABCD-EF' } });
    expect(screen.getByRole('button', { name: 'Toepassen' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Code van je cadeaubon of arrangement'), { target: { value: CODE } });
    fireEvent.click(screen.getByRole('button', { name: 'Toepassen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Deze code kennen we niet');
    expect(screen.getByLabelText('Code van je cadeaubon of arrangement')).toHaveValue(CODE);
    answer = error(429, 'RATE_LIMITED');
    fireEvent.click(screen.getByRole('button', { name: 'Toepassen' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Te veel pogingen'));
    expect(calls.count(CHECK)).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Terug' }));
    expect(screen.getByRole('radiogroup', { name: /Waar kom je voor/ })).toBeVisible();
  });

  it('a code that can no longer be used at booking time books nothing and says why', async () => {
    api({ [RESERVE]: () => error(404, 'GIFT_CARD_NOT_FOUND') });
    renderPublic(`/book/${SLUG}`);
    await enterCode();
    fireEvent.click(await screen.findByRole('button', { name: '19:00' }));
    const next = screen.getByRole('button', { name: /^(Verder|Kies een tijd)/ });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    fireEvent.change(screen.getByLabelText('Naam'), { target: { value: 'Sanne de Vries' } });
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'sanne@example.nl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByText(/Deze code kan niet \(meer\) worden gebruikt/)).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Je tafel staat klaar.' })).toBeNull();
  });

  it('removing the code brings the question back and leaves the field open for another', async () => {
    api();
    renderPublic(`/book/${SLUG}`);
    await enterCode();
    fireEvent.click(await screen.findByRole('button', { name: 'Weghalen' }));
    expect(await screen.findByRole('radiogroup', { name: /Waar kom je voor/ })).toBeVisible();
    // B37 redesign: the row comes back; it opens an empty field for another code.
    fireEvent.click(screen.getByRole('button', { name: 'Ik heb een cadeaubon of arrangement' }));
    expect(screen.getByLabelText('Code van je cadeaubon of arrangement')).toHaveValue('');
  });
});

describe('the public voucher page /bon/<token> (FEAT-025 § 4)', () => {
  const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';
  const VOUCHER = `GET /public/vouchers/${TOKEN}`;
  const voucher = (overrides: Record<string, unknown> = {}) => ({
    restaurant: 'De Gouden Lepel',
    kind: 'gift_card',
    productName: 'Cadeaubon',
    packageGuests: null,
    packageIncludes: null,
    currency: 'EUR',
    initialCents: 5000,
    balanceCents: 3250,
    status: 'active',
    expiresOn: '2027-11-20',
    recipientName: 'Sanne',
    message: 'Fijne verjaardag!',
    language: 'nl',
    bookingUrl: 'https://reserve.example.test/book/de-gouden-lepel',
    designColour: null,
    hasImage: false,
    validityMonths: 12,
    shared: false,
    paidOnline: false,
    termsExtra: null,
    ...overrides,
  });

  it('shows the terms generated for the card’s product, and the seller’s own text (DR-174 e)', async () => {
    fakeApi({ [VOUCHER]: () => ok(voucher()) });
    const { unmount } = renderPublic(`/bon/${TOKEN}`);
    const terms = within(await screen.findByTestId('gc-terms'));
    expect(terms.getByRole('heading', { name: 'Voorwaarden' })).toBeVisible();
    expect(terms.getByText('Geldig tot 12 maanden na aankoop.')).toBeVisible();
    expect(terms.getByText('Te gebruiken bij De Gouden Lepel.')).toBeVisible();
    expect(terms.getByText(/het resterende saldo blijft op de bon staan/)).toBeVisible();
    // Sold at the counter: no e-mail and no withdrawal line.
    expect(terms.queryByText(/per e-mail verstuurd/)).toBeNull();
    expect(terms.queryByText(/kosteloos laten terugbetalen/)).toBeNull();
    unmount();

    fakeApi({
      [VOUCHER]: () =>
        ok(
          voucher({
            kind: 'package',
            productName: 'Chef’s menu',
            packageGuests: 2,
            shared: true,
            paidOnline: true,
            termsExtra: 'Niet inwisselbaar voor contant geld.',
          }),
        ),
    });
    renderPublic(`/bon/${TOKEN}`);
    const online = within(await screen.findByTestId('gc-terms'));
    expect(online.getByText('Te gebruiken in al onze vestigingen.')).toBeVisible();
    expect(online.getByText(/Chef’s menu: voor 2 personen\. Reserveer vooraf een tafel/)).toBeVisible();
    expect(online.queryByText(/resterende saldo/)).toBeNull();
    expect(online.getByText('De bon wordt na de betaling per e-mail verstuurd.')).toBeVisible();
    expect(online.getByText(/binnen 14 dagen na de aankoop kosteloos laten terugbetalen/)).toBeVisible();
    expect(online.getByTestId('gc-terms-extra')).toHaveTextContent('Niet inwisselbaar voor contant geld.');
  });

  it('shows the product’s image on top of the card and its colour with readable text (DR-171 e)', async () => {
    fakeApi({ [VOUCHER]: () => ok(voucher({ designColour: '#F5E6A1', hasImage: true })) });
    renderPublic(`/bon/${TOKEN}`);
    const image = await screen.findByRole('img', { name: 'Afbeelding bij de bon van De Gouden Lepel' });
    expect(image).toHaveAttribute('src', expect.stringContaining(`/public/vouchers/${TOKEN}/image`));
    const card = image.closest('.pub-voucher-card') as HTMLElement;
    expect(card.firstElementChild).toBe(image);
    // A light colour gets dark text; a dark one white text.
    expect(card.style.background).toMatch(/245, 230, 161|#f5e6a1/i);
    expect(card.style.color).toMatch(/0, 0, 0|#000000/i);
  });

  it('a dark design colour gets white text; without a design there is no image and the page accent stays', async () => {
    fakeApi({ [VOUCHER]: () => ok(voucher({ designColour: '#1A2B3C' })) });
    const { unmount } = renderPublic(`/bon/${TOKEN}`);
    await screen.findByRole('heading', { name: 'Je cadeaubon van De Gouden Lepel', level: 1 });
    const card = document.querySelector('.pub-voucher-card') as HTMLElement;
    expect(card.style.color).toMatch(/255, 255, 255|#ffffff/i);
    expect(screen.queryByRole('img', { name: /Afbeelding bij de bon/ })).toBeNull();
    unmount();
    fakeApi({ [VOUCHER]: () => ok(voucher()) });
    renderPublic(`/bon/${TOKEN}`);
    await screen.findByRole('heading', { name: 'Je cadeaubon van De Gouden Lepel', level: 1 });
    expect((document.querySelector('.pub-voucher-card') as HTMLElement).getAttribute('style')).toBeNull();
  });

  it('shows the balance, the last day, the QR and the booking button; never the code', async () => {
    fakeApi({ [VOUCHER]: () => ok(voucher()) });
    renderPublic(`/bon/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Je cadeaubon van De Gouden Lepel', level: 1 })).toBeVisible();
    expect(screen.getByText('€ 32,50')).toBeVisible();
    expect(screen.getByText('Nog over van € 50,00')).toBeVisible();
    expect(screen.getByText('Voor Sanne')).toBeVisible();
    expect(screen.getByText('Fijne verjaardag!')).toBeVisible();
    expect(screen.getByText('Geldig tot en met').nextSibling).toHaveTextContent('2027');
    expect(screen.getByRole('img', { name: 'QR-code van je bon' })).toHaveAttribute(
      'src',
      expect.stringContaining(`/public/vouchers/${TOKEN}/qr.png`),
    );
    expect(screen.getByRole('link', { name: 'Reserveer' })).toHaveAttribute(
      'href',
      'https://reserve.example.test/book/de-gouden-lepel',
    );
  });

  it('a package shows its name, guests and contents, in the voucher language', async () => {
    fakeApi({
      [VOUCHER]: () =>
        ok(
          voucher({
            kind: 'package',
            productName: 'Christmas package',
            packageGuests: 2,
            packageIncludes: 'Four courses',
            language: 'en',
            recipientName: null,
            message: null,
          }),
        ),
    });
    renderPublic(`/bon/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Your gift card from De Gouden Lepel' })).toBeVisible();
    expect(screen.getByText('Christmas package')).toBeVisible();
    expect(screen.getByText('For 2 guests · Four courses')).toBeVisible();
    expect(screen.getByText("Enter your package's code when you book.")).toBeVisible();
  });

  it('a used card shows that it cannot be used: no QR, no booking button', async () => {
    fakeApi({ [VOUCHER]: () => ok(voucher({ status: 'used', balanceCents: 0 })) });
    renderPublic(`/bon/${TOKEN}`);
    expect(await screen.findByText('Deze bon is helemaal gebruikt.')).toBeVisible();
    expect(screen.queryByRole('img', { name: 'QR-code van je bon' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Reserveer' })).toBeNull();
  });

  it('an unknown or cancelled card reads as not found', async () => {
    fakeApi({ [VOUCHER]: () => error(404, 'NOT_FOUND') });
    renderPublic(`/bon/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Deze bon kennen we niet' })).toBeVisible();
  });
});
