import { CAPTCHA_HEADER, defaultWidgetDesign, IDEMPOTENCY_KEY_HEADER } from '@guestit/contracts';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURNSTILE_SCRIPT_URL, type TurnstileApi } from '../../lib/captcha/Turnstile';
import { guestLanguage } from '../../public/language';
import { error, fakeApi, ok } from '../../test/harness';
import { booked, day, hold, month, publicLocation, renderPublic, SLUG, slot, TODAY } from '../../test/public-kit';

// Block B37: the public booking page /book/<slug> against a fake API shaped
// like the block B15 contract (RES-002, RES-014, HQ-007, CAP-009; decisions
// B7, B10, B17, T11). The end-to-end suite runs the same flows on the real api.

const BOOK = `/public/book/${SLUG}`;
const MONTH = `GET ${BOOK}/availability/month`;
const DAY = `GET ${BOOK}/availability`;
const HOLDS = `POST ${BOOK}/holds`;
const RESERVE = `POST ${BOOK}/reservations`;

function api(overrides: Record<string, Parameters<typeof fakeApi>[0][string]> = {}) {
  return fakeApi({
    [`GET ${BOOK}`]: () => ok(publicLocation()),
    [MONTH]: () => ok(month(2)),
    [DAY]: () => ok(day(TODAY, 2, [slot('18:30'), slot('19:00')])),
    [HOLDS]: () => ({ status: 201, body: hold('19:00', 2) }),
    [RESERVE]: () => ({ status: 201, body: booked('19:00', 2) }),
    ...overrides,
  });
}

/** A button once it can be used: "Verder" waits for a chosen time. */
async function cta(name: RegExp | string) {
  // B37 redesign: the main button names the chosen time ("Verder · 19:00"), so a text matches its start.
  const button = await screen.findByRole('button', { name: typeof name === 'string' ? new RegExp(`^${name}`) : name });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

/** The first screen (FEAT-024): tapping a time selects it; Continue takes it (the hold, or the request). */
async function chooseTime(time: RegExp | string = '19:00', next = 'Verder') {
  fireEvent.click(await screen.findByRole('button', { name: time }));
  fireEvent.click(await cta(next));
}

async function toDetails() {
  await chooseTime();
  await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
}

/** B37 redesign: the date chosen in the week row of the first screen. */
function chosenDate() {
  return within(screen.getByRole('group', { name: 'Datum' }))
    .queryAllByRole('button', { pressed: true })
    .map((b) => b.getAttribute('data-date'))[0];
}

/** The week row, once the months' availability has chosen a date. */
async function dateSelect(value = TODAY) {
  await screen.findByRole('group', { name: 'Datum' });
  await waitFor(() => expect(chosenDate()).toBe(value));
}

/** Picks a date in the week row, paging on with "Volgende week" until it shows. */
function pickDate(value: string) {
  const week = screen.getByRole('group', { name: 'Datum' });
  for (let i = 0; i < 20 && !week.querySelector(`[data-date="${value}"]`); i++)
    fireEvent.click(screen.getByRole('button', { name: 'Volgende week' }));
  fireEvent.click(week.querySelector(`[data-date="${value}"]`)!);
}

function fillGuest(name = 'Sanne de Vries', email = 'sanne@example.nl') {
  fireEvent.change(screen.getByLabelText('Naam'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: email } });
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('the booking page', () => {
  // FEAT-024 P8 (register DR-161 s): the restaurant's coming closures, as in the prototype.
  it('shows a coming closure with its own text; a part-day closure names its hours', async () => {
    api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            notices: [
              {
                dateFrom: '2026-12-24',
                dateTo: '2026-12-24',
                closedFrom: null,
                closedTo: null,
                text: 'Fijne feestdagen!',
              },
              { dateFrom: '2026-11-28', dateTo: '2026-11-28', closedFrom: '14:00', closedTo: '17:00', text: null },
            ],
          }),
        ),
    });
    renderPublic(`/book/${SLUG}`);
    expect(await screen.findByText('We zijn op donderdag 24 december 2026 gesloten.')).toBeVisible();
    expect(screen.getByText('Fijne feestdagen!')).toBeVisible();
    expect(screen.getByText('We zijn op zaterdag 28 november 2026 gesloten van 14:00 tot 17:00 uur.')).toBeVisible();
  });

  it('renders Dutch by default and English after switching; the page language follows', async () => {
    api();
    renderPublic(`/book/${SLUG}`);
    expect(await screen.findByRole('heading', { name: 'Reserveer je tafel', level: 1 })).toBeVisible();
    expect(screen.getByText('De Gouden Lepel')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Nederlands' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByRole('heading', { name: 'Reserve your table', level: 1 })).toBeVisible();
    expect(document.documentElement.lang).toBe('en');
  });

  it('FEAT-019: shows the four languages as codes and starts in the location language when nothing else names one', async () => {
    guestLanguage.set('location');
    api({ [`GET ${BOOK}`]: () => ok(publicLocation({ defaultLanguage: 'de' })) });
    renderPublic(`/book/${SLUG}`);
    expect(await screen.findByRole('heading', { name: 'Tisch reservieren', level: 1 })).toBeVisible();
    for (const name of ['Nederlands', 'English', 'Deutsch', 'Français'])
      expect(screen.getByRole('button', { name })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Deutsch' })).toHaveTextContent('DE');
    fireEvent.click(screen.getByRole('button', { name: 'Français' }));
    expect(await screen.findByRole('heading', { name: /réservez votre table/i, level: 1 })).toBeVisible();
    expect(document.documentElement.lang).toBe('fr');
  });

  it('books end to end: Continue on a time takes a hold, confirming consumes it, the manage link is shown once', async () => {
    const calls = api();
    renderPublic(`/book/${SLUG}`);
    // The first date with room is preselected in the date list.
    await dateSelect(TODAY);
    // Tapping a time only selects it; Continue takes the hold.
    fireEvent.click(await screen.findByRole('button', { name: '19:00' }));
    expect(screen.getByRole('button', { name: '19:00' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Verder · 19:00' })).toBeEnabled();
    expect(calls.count(HOLDS)).toBe(0);
    fireEvent.click(await cta('Verder'));
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    const holdCall = calls.calls.find((c) => c.key === HOLDS)!;
    expect(holdCall.body).toEqual({ date: TODAY, time: '19:00', occurrence: null, partySize: 2 });
    expect(holdCall.headers[IDEMPOTENCY_KEY_HEADER]).toMatch(/^[0-9a-f-]{36}$/);
    // The hold's expiry on the location's wall clock (09:10 UTC = 10:10 in Amsterdam).
    expect(screen.getByText(/We houden deze tijd tot 10:10 voor je vast/)).toBeVisible();

    fillGuest();
    fireEvent.click(screen.getByLabelText('Houd me op de hoogte van nieuws en aanbiedingen'));
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));

    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    const reserve = calls.calls.find((c) => c.key === RESERVE)!;
    expect(reserve.body).toEqual({
      holdId: hold('19:00', 2).id,
      date: TODAY,
      time: '19:00',
      occurrence: null,
      partySize: 2,
      language: 'nl',
      guest: { name: 'Sanne de Vries', email: 'sanne@example.nl', marketingConsent: true },
    });
    expect(screen.getByRole('link', { name: 'Reservering beheren' })).toHaveAttribute(
      'href',
      'https://reserve.example.test/manage/AbCdEfGhIjKlMnOpQrStUv',
    );
    // An ordinary booking never meets a captcha (decision B10).
    expect(screen.queryByRole('heading', { name: 'Bevestig dat je geen robot bent' })).toBeNull();
  });

  it('a booking in English sends the language the guest used', async () => {
    const calls = api();
    renderPublic(`/book/${SLUG}`, 'en');
    await chooseTime('19:00', 'Continue');
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Sam Smith' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'sam@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
    expect(await screen.findByRole('heading', { name: 'Your table is ready.' })).toBeVisible();
    expect((calls.calls.find((c) => c.key === RESERVE)!.body as { language: string }).language).toBe('en');
  });

  it('a double click on confirm sends one booking (acceptance 2)', async () => {
    let release: () => void = () => undefined;
    const calls = api({
      [RESERVE]: () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 201, body: booked('19:00', 2) });
        }),
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fillGuest();
    const confirm = screen.getByRole('button', { name: 'Reserveren' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.submit(confirm.closest('form')!);
    release();
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.' })).toBeVisible();
    expect(calls.count(RESERVE)).toBe(1);
  });

  it('an expired hold tells the guest, books nothing and brings fresh times (acceptance 3)', async () => {
    const calls = api({ [RESERVE]: () => error(409, 'HOLD_EXPIRED') });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'De gekozen tijd wordt niet meer voor je vastgehouden en er is niets geboekt.',
    );
    // Back on the first screen, on the same date.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Reserveer je tafel');
    expect(chosenDate()).toBe(TODAY);
    await waitFor(() => expect(calls.count(DAY)).toBe(2));
    expect(screen.getByRole('button', { name: '18:30' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Je tafel staat klaar.' })).toBeNull();
  });

  it('a time taken meanwhile asks for another time', async () => {
    api({ [HOLDS]: () => error(409, 'CAPACITY_CHANGED') });
    renderPublic(`/book/${SLUG}`);
    await chooseTime();
    expect(await screen.findByRole('alert')).toHaveTextContent('Die tijd is net bezet. Kies een andere tijd.');
  });

  it('a party above the online maximum sends a request without a hold (acceptance 4)', async () => {
    const calls = api({
      [MONTH]: () => ok(month(10, { route: 'request' })),
      [DAY]: () => ok(day(TODAY, 10, [slot('19:00', { route: 'request' })], 'request')),
      [RESERVE]: () => ({ status: 201, body: booked('19:00', 10, 'request') }),
    });
    renderPublic(`/book/${SLUG}?pax=10`);
    expect(await screen.findByText(/Groepen van meer dan 8 gasten doen een aanvraag/)).toBeVisible();
    await chooseTime(/19:00/);
    expect(await screen.findByText(/Je boeking gaat als aanvraag naar het restaurant/)).toBeVisible();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Aanvraag versturen' }));
    expect(await screen.findByRole('heading', { name: 'Je aanvraag is binnen' })).toBeVisible();
    expect(calls.count(HOLDS)).toBe(0);
    expect((calls.calls.find((c) => c.key === RESERVE)!.body as { holdId: unknown }).holdId).toBeNull();
  });

  it('a party too large for online booking, with requests off, is referred to the restaurant', async () => {
    api({
      [`GET ${BOOK}`]: () => ok(publicLocation({ groupRequestsEnabled: false })),
      [MONTH]: () => ok(month(8, { route: 'too-large' })),
    });
    renderPublic(`/book/${SLUG}`);
    expect(
      await screen.findByText('Voor groepen van meer dan 8 gasten bel je het restaurant: 030 123 4567.'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeNull();
  });

  it('on a full date the group’s other locations and the next free date appear; no unified search (acceptance 5)', async () => {
    api({ [MONTH]: () => ok(month(2, { full: ['2026-11-21'] })) });
    renderPublic(`/book/${SLUG}?date=2026-11-21`);
    const note = await screen.findByText(/Op zaterdag 21 november 2026 is er online niets vrij voor 2 gasten/);
    const box = note.closest('.pub-note') as HTMLElement;
    expect(within(box).getByRole('link', { name: /De Gouden Lepel Amersfoort/ })).toHaveAttribute(
      'href',
      '/book/de-gouden-lepel-amersfoort?date=2026-11-21&pax=2',
    );
    expect(screen.getByText('Op deze dag is voor dit gezelschap niets vrij. Kies een andere datum.')).toBeVisible();
    expect(screen.getByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeDisabled();
    fireEvent.click(within(box).getByRole('button', { name: 'zondag 22 november 2026' }));
    await dateSelect('2026-11-22');
    fireEvent.click(await screen.findByRole('button', { name: '19:00' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeEnabled());
  });

  it('a closed or past date cannot be chosen; another open date can', async () => {
    api({ [MONTH]: () => ok(month(2, { closed: ['2026-11-23'] })) });
    renderPublic(`/book/${SLUG}`);
    await dateSelect(TODAY);
    const days = within(screen.getByRole('group', { name: 'Datum' })).getAllByRole('button');
    // Past dates are not offered: the week row starts today.
    expect(days[0]).toHaveAttribute('data-date', TODAY);
    expect(days.some((d) => d.getAttribute('data-date')! < TODAY)).toBe(false);
    const closed = days.find((d) => d.getAttribute('data-date') === '2026-11-23')!;
    expect(closed).toBeDisabled();
    expect(closed).toHaveAccessibleName(/gesloten$/);
    fireEvent.click(closed);
    expect(chosenDate()).toBe(TODAY);
    pickDate('2026-11-21');
    expect(chosenDate()).toBe('2026-11-21');
  });

  it('an ordinary booking that the server challenges completes after the captcha is solved (acceptance 7)', async () => {
    let first = true;
    const calls = api({
      [RESERVE]: () => {
        if (first) {
          first = false;
          return error(403, 'CAPTCHA_REQUIRED');
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('heading', { name: 'Bevestig dat je geen robot bent' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Ik ben geen robot' }));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.' })).toBeVisible();
    const tries = calls.calls.filter((c) => c.key === RESERVE);
    expect(tries).toHaveLength(2);
    expect(tries[0]!.headers[CAPTCHA_HEADER]).toBeUndefined();
    expect(tries[1]!.headers[CAPTCHA_HEADER]).toBe('captcha-test-pass');
  });

  it('a challenge on taking a hold works the same way', async () => {
    let first = true;
    const calls = api({
      [HOLDS]: () => {
        if (first) {
          first = false;
          return error(403, 'CAPTCHA_REQUIRED');
        }
        return { status: 201, body: hold('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await chooseTime();
    fireEvent.click(await screen.findByRole('button', { name: 'Ik ben geen robot' }));
    expect(await screen.findByRole('heading', { name: 'Je gegevens' })).toBeVisible();
    expect(calls.calls.filter((c) => c.key === HOLDS)[1]!.headers[CAPTCHA_HEADER]).toBe('captcha-test-pass');
  });

  it('the choices are locked while the challenge is open, so its answer holds what the guest sees (review round 2)', async () => {
    let first = true;
    const calls = api({
      [HOLDS]: () => {
        if (first) {
          first = false;
          return error(403, 'CAPTCHA_REQUIRED');
        }
        return { status: 201, body: hold('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await chooseTime();
    await screen.findByRole('button', { name: 'Ik ben geen robot' });
    expect(screen.getByRole('button', { name: 'Eén gast meer' })).toBeDisabled();
    for (const day of within(screen.getByRole('group', { name: 'Datum' })).getAllByRole('button'))
      expect(day).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Ik ben geen robot' }));
    expect(await screen.findByRole('heading', { name: 'Je gegevens' })).toBeVisible();
    expect(calls.calls.filter((c) => c.key === HOLDS)[1]!.body).toMatchObject({ partySize: 2 });
  });

  it('the answer to a challenge repeats the booking and the hold with the same key (DR-77, review round 3)', async () => {
    // A booking whose answer got lost is then replayed by the server, never made twice.
    const challenged = new Set<string>();
    const once = (key: string, answer: () => { status: number; body?: unknown }) => () => {
      if (challenged.has(key)) return answer();
      challenged.add(key);
      return error(403, 'CAPTCHA_REQUIRED');
    };
    const calls = api({
      [HOLDS]: once(HOLDS, () => ({ status: 201, body: hold('19:00', 2) })),
      [RESERVE]: once(RESERVE, () => ({ status: 201, body: booked('19:00', 2) })),
    });
    renderPublic(`/book/${SLUG}`);
    await chooseTime();
    fireEvent.click(await screen.findByRole('button', { name: 'Ik ben geen robot' }));
    await screen.findByRole('heading', { name: 'Je gegevens' });
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ik ben geen robot' }));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.' })).toBeVisible();
    for (const key of [HOLDS, RESERVE]) {
      const tries = calls.calls.filter((c) => c.key === key);
      expect(tries, key).toHaveLength(2);
      expect(tries[0]!.headers[IDEMPOTENCY_KEY_HEADER]).toMatch(/^[0-9a-f-]{36}$/);
      expect(tries[1]!.headers[IDEMPOTENCY_KEY_HEADER], key).toBe(tries[0]!.headers[IDEMPOTENCY_KEY_HEADER]);
    }
  });

  it('without a configured captcha provider a challenge refers the guest to the restaurant', async () => {
    api({
      [`GET ${BOOK}`]: () => ok(publicLocation({ captcha: { provider: 'unconfigured' } })),
      [RESERVE]: () => error(403, 'CAPTCHA_REQUIRED'),
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(
      await screen.findByText('We kunnen dit nu niet online bevestigen. Bel het restaurant: 030 123 4567.'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Ik ben geen robot' })).toBeNull();
  });

  describe('with Cloudflare Turnstile (DR-77 a)', () => {
    const turnstile = { provider: 'turnstile' as const, siteKey: 'test-site-key' };
    const scripts = () => [...document.querySelectorAll('script')].filter((s) => s.src === TURNSTILE_SCRIPT_URL);
    const cleanUp = () => {
      for (const script of scripts()) script.remove();
      delete window.turnstile;
    };
    beforeEach(cleanUp);
    afterEach(cleanUp);

    it('an ordinary booking never loads the widget', async () => {
      const calls = api({ [`GET ${BOOK}`]: () => ok(publicLocation({ captcha: turnstile })) });
      renderPublic(`/book/${SLUG}`);
      await toDetails();
      fillGuest();
      fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
      expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.' })).toBeVisible();
      expect(scripts()).toHaveLength(0);
      expect(screen.queryByTestId('turnstile-widget')).toBeNull();
      expect(calls.calls.find((c) => c.key === RESERVE)!.headers[CAPTCHA_HEADER]).toBeUndefined();
    });

    it('a challenge loads the widget with the site key; its token goes in the captcha header', async () => {
      let first = true;
      const calls = api({
        [`GET ${BOOK}`]: () => ok(publicLocation({ captcha: turnstile })),
        [HOLDS]: () => {
          if (first) {
            first = false;
            return error(403, 'CAPTCHA_REQUIRED');
          }
          return { status: 201, body: hold('19:00', 2) };
        },
      });
      renderPublic(`/book/${SLUG}`);
      await chooseTime();
      expect(await screen.findByRole('heading', { name: 'Bevestig dat je geen robot bent' })).toBeVisible();
      expect(screen.getByTestId('turnstile-widget')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Ik ben geen robot' })).toBeNull();
      // The script is added only now, once; Cloudflare is never reached: the test plays its part.
      await waitFor(() => expect(scripts()).toHaveLength(1));
      const render = vi.fn<TurnstileApi['render']>((_box, options) => {
        options.callback('turnstile-token-1');
        return 'widget-1';
      });
      window.turnstile = { render, remove: vi.fn() };
      act(() => {
        scripts()[0]!.dispatchEvent(new Event('load'));
      });
      expect(await screen.findByRole('heading', { name: 'Je gegevens' })).toBeVisible();
      expect(render).toHaveBeenCalledTimes(1);
      expect(render.mock.calls[0]![1]).toMatchObject({ sitekey: 'test-site-key', language: 'nl' });
      const tries = calls.calls.filter((c) => c.key === HOLDS);
      expect(tries[0]!.headers[CAPTCHA_HEADER]).toBeUndefined();
      expect(tries[1]!.headers[CAPTCHA_HEADER]).toBe('turnstile-token-1');
    });

    it('a widget that solves itself is retried once automatically; then the guest starts it (no loop)', async () => {
      let n = 0;
      const render = vi.fn<TurnstileApi['render']>((_box, options) => {
        n += 1;
        options.callback(`turnstile-token-${n}`);
        return `widget-${n}`;
      });
      window.turnstile = { render, remove: vi.fn() };
      const calls = api({
        [`GET ${BOOK}`]: () => ok(publicLocation({ captcha: turnstile })),
        [HOLDS]: () => error(403, 'CAPTCHA_REQUIRED'),
      });
      renderPublic(`/book/${SLUG}`);
      await chooseTime();
      const retry = await screen.findByRole('button', { name: 'Opnieuw bevestigen' });
      expect(screen.getByRole('status')).toHaveTextContent('Je bevestiging werd niet aanvaard.');
      expect(render).toHaveBeenCalledTimes(2);
      const sent = () => calls.calls.filter((c) => c.key === HOLDS).map((c) => c.headers[CAPTCHA_HEADER]);
      expect(sent()).toEqual([undefined, 'turnstile-token-1', 'turnstile-token-2']);
      // Each further widget waits for the guest.
      fireEvent.click(retry);
      await waitFor(() => expect(render).toHaveBeenCalledTimes(3));
      expect(await screen.findByRole('button', { name: 'Opnieuw bevestigen' })).toBeVisible();
      expect(sent()).toEqual([undefined, 'turnstile-token-1', 'turnstile-token-2', 'turnstile-token-3']);
    });

    it('a widget that throws while rendering shows the fallback text, and nothing is sent', async () => {
      const render = vi.fn<TurnstileApi['render']>(() => {
        throw new Error('Invalid sitekey');
      });
      window.turnstile = { render, remove: vi.fn() };
      const calls = api({
        [`GET ${BOOK}`]: () => ok(publicLocation({ captcha: turnstile })),
        [HOLDS]: () => error(403, 'CAPTCHA_REQUIRED'),
      });
      renderPublic(`/book/${SLUG}`);
      await chooseTime();
      expect(
        await screen.findByText('We kunnen dit nu niet online bevestigen. Bel het restaurant: 030 123 4567.'),
      ).toBeVisible();
      expect(render).toHaveBeenCalledTimes(1);
      expect(calls.count(HOLDS)).toBe(1);
      expect(screen.getByRole('button', { name: 'Terug' })).toBeVisible();
    });

    it('Turnstile without a site key refers the guest to the restaurant', async () => {
      api({
        [`GET ${BOOK}`]: () => ok(publicLocation({ captcha: { provider: 'turnstile' } })),
        [RESERVE]: () => error(403, 'CAPTCHA_REQUIRED'),
      });
      renderPublic(`/book/${SLUG}`);
      await toDetails();
      fillGuest();
      fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
      expect(
        await screen.findByText('We kunnen dit nu niet online bevestigen. Bel het restaurant: 030 123 4567.'),
      ).toBeVisible();
      expect(scripts()).toHaveLength(0);
    });
  });

  it('checks the guest details before booking; the widget decides the requested fields', async () => {
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(publicLocation({ widget: { ...publicLocation().widget, askPhone: true, askOccasion: false } })),
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    expect(screen.queryByLabelText('Gelegenheid (optioneel)')).toBeNull();
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'geen-adres' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByText('Vul een geldig e-mailadres in.')).toBeVisible();
    expect(screen.getAllByText('Vul dit in.')).toHaveLength(2); // name and the required phone
    expect(screen.getByLabelText('Naam')).toHaveAttribute('aria-invalid', 'true');
    expect(calls.count(RESERVE)).toBe(0);
  });

  it('ZC item 11: a required occasion and note lose "(optional)" and must be filled in before booking', async () => {
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(publicLocation({ widget: { ...publicLocation().widget, requireOccasion: true, requireNote: true } })),
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    expect(screen.queryByLabelText('Gelegenheid (optioneel)')).toBeNull();
    expect(screen.queryByLabelText('Allergie of voorkeur (optioneel)')).toBeNull();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findAllByText('Vul dit in.')).toHaveLength(2);
    expect(screen.getByLabelText('Gelegenheid')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Opmerking voor het restaurant')).toHaveAttribute('aria-invalid', 'true');
    expect(calls.count(RESERVE)).toBe(0);
    fireEvent.change(screen.getByLabelText('Gelegenheid'), { target: { value: 'Verjaardag' } });
    fireEvent.change(screen.getByLabelText('Opmerking voor het restaurant'), { target: { value: 'Bij het raam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await waitFor(() => expect(calls.count(RESERVE)).toBe(1));
    expect(calls.calls.find((c) => c.key === RESERVE)!.body).toMatchObject({
      occasion: 'Verjaardag',
      note: 'Bij het raam',
    });
  });

  // ZC item 11 (Codex finding 1): the restaurant switches a question on and makes it required while the guest is
  // on the form. The server's 422 names a field the form does not show; the guest must not get stuck.
  it('ZC item 11: a field the server requires but the form hid is shown after the 422, with what the guest typed kept', async () => {
    let changed = false;
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            widget: { ...publicLocation().widget, askNote: changed, requireNote: changed },
          }),
        ),
      [RESERVE]: () => {
        if (!changed) {
          changed = true;
          return error(422, 'VALIDATION_FAILED', [{ field: 'note', code: 'required' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    expect(screen.queryByLabelText(/Allergie of voorkeur|Opmerking voor het restaurant/)).toBeNull();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    const note = await screen.findByLabelText('Opmerking voor het restaurant');
    expect(note).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
    expect(screen.getByLabelText('Naam')).toHaveValue('Sanne de Vries');
    expect(screen.getByLabelText('E-mailadres')).toHaveValue('sanne@example.nl');
    fireEvent.change(note, { target: { value: 'Bij het raam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    expect(calls.count(RESERVE)).toBe(2);
    expect(calls.calls.filter((c) => c.key === RESERVE)[1]!.body).toMatchObject({ note: 'Bij het raam' });
  });

  it('ZC item 11: when the settings cannot be reloaded, the field the server requires is still shown and books', async () => {
    let changed = false;
    const calls = api({
      [`GET ${BOOK}`]: () => (changed ? error(500, 'INTERNAL') : ok(publicLocation())),
      [RESERVE]: () => {
        if (!changed) {
          changed = true;
          return error(422, 'VALIDATION_FAILED', [
            { field: 'guest.phone', code: 'required' },
            { field: 'occasion', code: 'required' },
          ]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    expect(screen.queryByLabelText('Mobiel nummer')).toBeNull();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    // The phone was not asked: it is shown now. The occasion was asked but optional: its label loses "(optional)".
    const phone = await screen.findByLabelText('Mobiel nummer');
    const occasion = screen.getByLabelText('Gelegenheid');
    expect(occasion).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
    expect(screen.getByLabelText('Naam')).toHaveValue('Sanne de Vries');
    fireEvent.change(phone, { target: { value: '+31 6 1234 5678' } });
    fireEvent.change(occasion, { target: { value: 'Verjaardag' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    expect(calls.calls.filter((c) => c.key === RESERVE)[1]!.body).toMatchObject({
      guest: { phone: '+31612345678' },
      occasion: 'Verjaardag',
    });
  });

  // ZC item 11, round 2 (Codex finding 1): an offer the guest picked that is no longer available is left out of
  // the retry, so the booking goes through instead of failing on it every time.
  const chefsMenu = {
    id: '0192f0a0-0000-7000-8000-000000000a03',
    name: 'Chefsmenu',
    description: '',
    translations: {},
    weekdays: [],
    fromTime: null,
    toTime: null,
    minParty: 1,
    maxParty: null,
    validFrom: null,
    validTo: null,
  };

  it('ZC11R2: an offer the reloaded settings no longer show is left out of the retry, which books', async () => {
    let changed = false;
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            offers: [chefsMenu],
            widget: { ...publicLocation().widget, showOffers: !changed, askNote: changed, requireNote: changed },
          }),
        ),
      [RESERVE]: (body) => {
        if (!changed) {
          changed = true;
          return error(422, 'VALIDATION_FAILED', [{ field: 'note', code: 'required' }]);
        }
        // The server refuses an offer while the page shows none.
        if ((body as { offerId?: string }).offerId) {
          return error(422, 'VALIDATION_FAILED', [{ field: 'offerId', code: 'unknown' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fireEvent.click(screen.getByRole('radio', { name: 'Chefsmenu' }));
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    const note = await screen.findByLabelText('Opmerking voor het restaurant');
    await waitFor(() => expect(screen.queryByRole('radio', { name: 'Chefsmenu' })).toBeNull());
    fireEvent.change(note, { target: { value: 'Bij het raam' } });
    fireEvent.click(await cta('Reserveren'));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    const sent = calls.calls.filter((c) => c.key === RESERVE);
    expect(sent[0]!.body).toMatchObject({ offerId: chefsMenu.id });
    expect(sent[1]!.body).not.toHaveProperty('offerId');
  });

  it('ZC11R2: when the server refuses the offer, the choice is cleared and the settings reload; the retry books', async () => {
    let changed = false;
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(publicLocation({ offers: [chefsMenu], widget: { ...publicLocation().widget, showOffers: !changed } })),
      [RESERVE]: (body) => {
        if ((body as { offerId?: string }).offerId) {
          changed = true;
          return error(422, 'VALIDATION_FAILED', [{ field: 'offerId', code: 'unknown' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fireEvent.click(screen.getByRole('radio', { name: 'Chefsmenu' }));
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await waitFor(() => expect(calls.count(RESERVE)).toBe(1));
    await waitFor(() => expect(screen.queryByRole('radio', { name: 'Chefsmenu' })).toBeNull());
    fireEvent.click(await cta('Reserveren'));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    expect(calls.calls.filter((c) => c.key === RESERVE)[1]!.body).not.toHaveProperty('offerId');
  });

  // ZC item 11, round 2 (Codex finding 2): a settings reload that hangs must not keep the confirm button busy.
  it('ZC11R2: a settings reload that never answers does not block the retry', async () => {
    let changed = false;
    const calls = api({
      [`GET ${BOOK}`]: () => (changed ? new Promise<never>(() => undefined) : ok(publicLocation())),
      [RESERVE]: () => {
        if (!changed) {
          changed = true;
          return error(422, 'VALIDATION_FAILED', [{ field: 'guest.phone', code: 'required' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    const phone = await screen.findByLabelText('Mobiel nummer');
    await waitFor(() => expect(calls.count(`GET ${BOOK}`)).toBe(2));
    fireEvent.change(phone, { target: { value: '+31 6 1234 5678' } });
    fireEvent.click(await cta('Reserveren'));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    expect(calls.calls.filter((c) => c.key === RESERVE)[1]!.body).toMatchObject({ guest: { phone: '+31612345678' } });
  });

  it('ZC11R2: a hung settings reload times out, so a later change of the settings reloads them again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let phase = 0;
      let gets = 0;
      const calls = api({
        [`GET ${BOOK}`]: () => {
          gets += 1;
          // The page load answers; the first reload hangs; a later one answers with the new settings.
          if (gets === 2) return new Promise<never>(() => undefined);
          return ok(
            publicLocation({
              widget: { ...publicLocation().widget, askPhone: phase > 0, askNote: phase > 1, requireNote: phase > 1 },
            }),
          );
        },
        [RESERVE]: () => {
          phase += 1;
          if (phase === 1) return error(422, 'VALIDATION_FAILED', [{ field: 'guest.phone', code: 'required' }]);
          if (phase === 2) return error(422, 'VALIDATION_FAILED', [{ field: 'note', code: 'required' }]);
          return { status: 201, body: booked('19:00', 2) };
        },
      });
      renderPublic(`/book/${SLUG}`);
      await toDetails();
      fillGuest();
      fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
      const phone = await screen.findByLabelText('Mobiel nummer');
      await waitFor(() => expect(gets).toBe(2));
      await vi.advanceTimersByTimeAsync(15_000);
      fireEvent.change(phone, { target: { value: '+31 6 1234 5678' } });
      fireEvent.click(await cta('Reserveren'));
      const note = await screen.findByLabelText('Opmerking voor het restaurant');
      // The hung reload gave up, so this 422 reloads the settings again.
      await waitFor(() => expect(gets).toBe(3));
      fireEvent.change(note, { target: { value: 'Bij het raam' } });
      fireEvent.click(await cta('Reserveren'));
      expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
      expect(calls.count(RESERVE)).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  // ZC item 11, round 2 (Codex finding 3): a field the fallback required follows the reloaded settings once they
  // arrive. The restaurant first requires a phone, then drops it and requires a note instead.
  it('ZC11R2: after a successful reload a field the fallback required follows the new settings', async () => {
    let phase = 0;
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            widget: {
              ...publicLocation().widget,
              askPhone: phase === 1,
              askNote: phase === 2,
              requireNote: phase === 2,
            },
          }),
        ),
      [RESERVE]: () => {
        if (phase === 0) {
          phase = 1;
          return error(422, 'VALIDATION_FAILED', [{ field: 'guest.phone', code: 'required' }]);
        }
        if (phase === 1) {
          phase = 2;
          return error(422, 'VALIDATION_FAILED', [{ field: 'note', code: 'required' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    const phone = await screen.findByLabelText('Mobiel nummer');
    await waitFor(() => expect(calls.count(`GET ${BOOK}`)).toBe(2));
    fireEvent.change(phone, { target: { value: '+31 6 1234 5678' } });
    fireEvent.click(await cta('Reserveren'));
    const note = await screen.findByLabelText('Opmerking voor het restaurant');
    await waitFor(() => expect(calls.count(`GET ${BOOK}`)).toBe(3));
    // The reloaded settings no longer ask the phone: it is gone again, and not sent.
    await waitFor(() => expect(screen.queryByLabelText('Mobiel nummer')).toBeNull());
    fireEvent.change(note, { target: { value: 'Bij het raam' } });
    fireEvent.click(await cta('Reserveren'));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    const last = calls.calls.filter((c) => c.key === RESERVE)[2]!.body as { guest: Record<string, unknown> };
    expect(last).toMatchObject({ note: 'Bij het raam' });
    expect(last.guest).not.toHaveProperty('phone');
  });

  // ZC item 11, round 3 (Codex finding 1): a field the reloaded settings hide is not checked any more, so a phone
  // number the guest left half-typed can never block the booking once the phone is no longer asked.
  it('ZC11R3: a field the reloaded settings hide is no longer checked', async () => {
    let phase = 0;
    let release: () => void = () => undefined;
    const settings = (askPhone: boolean, note: boolean) =>
      ok(publicLocation({ widget: { ...publicLocation().widget, askPhone, askNote: note, requireNote: note } }));
    const calls = api({
      [`GET ${BOOK}`]: () =>
        phase === 0
          ? settings(true, false)
          : new Promise((resolve) => {
              release = () => resolve(settings(false, true));
            }),
      [RESERVE]: () => {
        if (phase === 0) {
          phase = 1;
          return error(422, 'VALIDATION_FAILED', [{ field: 'note', code: 'required' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fillGuest();
    fireEvent.change(screen.getByLabelText('Mobiel nummer'), { target: { value: '+31 6 1234 5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    const note = await screen.findByLabelText('Opmerking voor het restaurant');
    await waitFor(() => expect(calls.count(`GET ${BOOK}`)).toBe(2));
    // While the settings reload, the guest starts changing the phone number.
    fireEvent.change(screen.getByLabelText('Mobiel nummer'), { target: { value: '06' } });
    release();
    await waitFor(() => expect(screen.queryByLabelText('Mobiel nummer')).toBeNull());
    fireEvent.change(note, { target: { value: 'Bij het raam' } });
    fireEvent.click(await cta('Reserveren'));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    expect(calls.calls.filter((c) => c.key === RESERVE)[1]!.body).not.toHaveProperty('guest.phone');
  });

  // ZC item 11, round 3 (Codex finding 2): a reload that answers after it timed out must not overwrite the settings
  // a newer reload already brought.
  it('ZC11R3: a reload that answers after a newer one does not bring back older settings', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let phase = 0;
      let gets = 0;
      let releaseOld: () => void = () => undefined;
      const settings = (showOffers: boolean, askPhone: boolean, note: boolean) =>
        ok(
          publicLocation({
            offers: [chefsMenu],
            widget: { ...publicLocation().widget, showOffers, askPhone, askNote: note, requireNote: note },
          }),
        );
      const calls = api({
        [`GET ${BOOK}`]: () => {
          gets += 1;
          if (gets === 1) return settings(true, false, false);
          // The first reload hangs past the timeout and answers late with what was true back then.
          if (gets === 2)
            return new Promise((resolve) => {
              releaseOld = () => resolve(settings(true, true, false));
            });
          return settings(false, true, true);
        },
        [RESERVE]: () => {
          phase += 1;
          if (phase === 1) return error(422, 'VALIDATION_FAILED', [{ field: 'guest.phone', code: 'required' }]);
          if (phase === 2) return error(422, 'VALIDATION_FAILED', [{ field: 'note', code: 'required' }]);
          return { status: 201, body: booked('19:00', 2) };
        },
      });
      renderPublic(`/book/${SLUG}`);
      await toDetails();
      expect(screen.getByRole('radio', { name: 'Chefsmenu' })).toBeVisible();
      fillGuest();
      fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
      const phone = await screen.findByLabelText('Mobiel nummer');
      await waitFor(() => expect(gets).toBe(2));
      await vi.advanceTimersByTimeAsync(15_000);
      fireEvent.change(phone, { target: { value: '+31 6 1234 5678' } });
      fireEvent.click(await cta('Reserveren'));
      await waitFor(() => expect(gets).toBe(3));
      // The newer settings switched the offers off.
      await waitFor(() => expect(screen.queryByRole('radio', { name: 'Chefsmenu' })).toBeNull());
      releaseOld();
      await vi.advanceTimersByTimeAsync(100);
      expect(screen.queryByRole('radio', { name: 'Chefsmenu' })).toBeNull();
      fireEvent.change(screen.getByLabelText('Opmerking voor het restaurant'), { target: { value: 'Bij het raam' } });
      fireEvent.click(await cta('Reserveren'));
      expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
      expect(calls.count(RESERVE)).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  // ZC item 11, round 3 (Codex finding 3): the server checks the required fields before the offer, so a 422 about
  // the offer alone means nothing is missing any more; a field only an earlier 422 required then follows the
  // reloaded settings.
  it('ZC11R3: after a 422 about the offer alone, an earlier fallback field follows the reloaded settings', async () => {
    let phase = 0;
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            offers: [chefsMenu],
            widget: { ...publicLocation().widget, askPhone: phase === 1, showOffers: phase < 2 },
          }),
        ),
      [RESERVE]: (body) => {
        if (phase === 0) {
          phase = 1;
          return error(422, 'VALIDATION_FAILED', [{ field: 'guest.phone', code: 'required' }]);
        }
        if (phase === 1) {
          // The restaurant drops the phone question and switches the offers off.
          phase = 2;
          return error(422, 'VALIDATION_FAILED', [{ field: 'offerId', code: 'unknown' }]);
        }
        if ((body as { offerId?: string }).offerId) {
          return error(422, 'VALIDATION_FAILED', [{ field: 'offerId', code: 'unknown' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fireEvent.click(screen.getByRole('radio', { name: 'Chefsmenu' }));
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    const phone = await screen.findByLabelText('Mobiel nummer');
    await waitFor(() => expect(calls.count(`GET ${BOOK}`)).toBe(2));
    fireEvent.change(phone, { target: { value: '+31 6 1234 5678' } });
    fireEvent.click(await cta('Reserveren'));
    await waitFor(() => expect(calls.count(`GET ${BOOK}`)).toBe(3));
    await waitFor(() => expect(screen.queryByRole('radio', { name: 'Chefsmenu' })).toBeNull());
    // The phone only the first 422 required is gone with the reloaded settings, and not sent.
    await waitFor(() => expect(screen.queryByLabelText('Mobiel nummer')).toBeNull());
    fireEvent.click(await cta('Reserveren'));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    const last = calls.calls.filter((c) => c.key === RESERVE)[2]!.body as { guest: Record<string, unknown> };
    expect(last).not.toHaveProperty('offerId');
    expect(last.guest).not.toHaveProperty('phone');
  });

  // ZC item 11, round 4 (Codex): a second 422 while a reload is still running outdates that reload; what it brings
  // is not written, and exactly one new reload follows with the settings as they are now.
  it('ZC11R4: a 422 during a running reload outdates it and reloads once more', async () => {
    let phase = 0;
    let gets = 0;
    let releaseOld: () => void = () => undefined;
    const settings = (askPhone: boolean, showOffers: boolean) =>
      ok(publicLocation({ offers: [chefsMenu], widget: { ...publicLocation().widget, askPhone, showOffers } }));
    const calls = api({
      [`GET ${BOOK}`]: () => {
        gets += 1;
        if (gets === 1) return settings(false, true);
        // The first reload is slow and answers with the settings of its moment: phone asked, offers on.
        if (gets === 2)
          return new Promise((resolve) => {
            releaseOld = () => resolve(settings(true, true));
          });
        return settings(false, false);
      },
      [RESERVE]: (body) => {
        phase += 1;
        if (phase === 1) return error(422, 'VALIDATION_FAILED', [{ field: 'guest.phone', code: 'required' }]);
        // Meanwhile the restaurant dropped the phone question and switched the offers off.
        if (phase === 2 || (body as { offerId?: string }).offerId) {
          return error(422, 'VALIDATION_FAILED', [{ field: 'offerId', code: 'unknown' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fireEvent.click(screen.getByRole('radio', { name: 'Chefsmenu' }));
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    const phone = await screen.findByLabelText('Mobiel nummer');
    await waitFor(() => expect(gets).toBe(2));
    fireEvent.change(phone, { target: { value: '+31 6 1234 5678' } });
    fireEvent.click(await cta('Reserveren'));
    await waitFor(() => expect(calls.count(RESERVE)).toBe(2));
    releaseOld();
    // The outdated answer is dropped; one new reload brings the current settings.
    await waitFor(() => expect(gets).toBe(3));
    await waitFor(() => expect(screen.queryByRole('radio', { name: 'Chefsmenu' })).toBeNull());
    await waitFor(() => expect(screen.queryByLabelText('Mobiel nummer')).toBeNull());
    fireEvent.click(await cta('Reserveren'));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    const last = calls.calls.filter((c) => c.key === RESERVE)[2]!.body as { guest: Record<string, unknown> };
    expect(last).not.toHaveProperty('offerId');
    expect(last.guest).not.toHaveProperty('phone');
    expect(gets).toBe(3);
  });

  // ZC item 11, round 5 (Codex): a reload started by a form the guest left (back, then a time again) answers late;
  // it must not overwrite the settings the reopened form reloaded meanwhile.
  it('ZC11R5: a reload from a form the guest left writes nothing when it answers late', async () => {
    let phase = 0;
    let hangNext = false;
    let releaseOld: () => void = () => undefined;
    const settings = (askPhone: boolean, showOffers: boolean) =>
      ok(publicLocation({ offers: [chefsMenu], widget: { ...publicLocation().widget, askPhone, showOffers } }));
    let current = settings(false, true);
    const calls = api({
      [`GET ${BOOK}`]: () => {
        if (!hangNext) return current;
        hangNext = false;
        // The first form's reload is slow and answers with the settings of its moment: phone asked, offers on.
        return new Promise((resolve) => {
          releaseOld = () => resolve(settings(true, true));
        });
      },
      [RESERVE]: (body) => {
        phase += 1;
        if (phase === 1) {
          hangNext = true;
          return error(422, 'VALIDATION_FAILED', [{ field: 'guest.phone', code: 'required' }]);
        }
        // Later the restaurant dropped the phone question and switched the offers off.
        current = settings(false, false);
        if ((body as { offerId?: string }).offerId) {
          return error(422, 'VALIDATION_FAILED', [{ field: 'offerId', code: 'unknown' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await screen.findByLabelText('Mobiel nummer');
    // The guest goes back and opens the form again while the first reload still runs.
    fireEvent.click(screen.getByRole('button', { name: /Terug/ }));
    await toDetails();
    fireEvent.click(screen.getByRole('radio', { name: 'Chefsmenu' }));
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await waitFor(() => expect(screen.queryByRole('radio', { name: 'Chefsmenu' })).toBeNull());
    releaseOld();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole('radio', { name: 'Chefsmenu' })).toBeNull();
    expect(screen.queryByLabelText('Mobiel nummer')).toBeNull();
    fireEvent.click(await cta('Reserveren'));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 })).toBeVisible();
    const last = calls.calls.filter((c) => c.key === RESERVE).at(-1)!.body as { guest: Record<string, unknown> };
    expect(last).not.toHaveProperty('offerId');
    expect(last.guest).not.toHaveProperty('phone');
  });

  // ZC item 11, round 6 (Codex): a form the guest left starts no reload of its own any more, also not the one a
  // second 422 queued while its slow reload was running.
  it('ZC11R6: a reload queued by a form the guest left never starts', async () => {
    let phase = 0;
    let gets = 0;
    let releaseOld: () => void = () => undefined;
    const settings = (askPhone: boolean, showOffers: boolean) =>
      ok(publicLocation({ offers: [chefsMenu], widget: { ...publicLocation().widget, askPhone, showOffers } }));
    api({
      [`GET ${BOOK}`]: () => {
        gets += 1;
        if (gets !== 2) return settings(false, true);
        return new Promise((resolve) => {
          releaseOld = () => resolve(settings(true, true));
        });
      },
      [RESERVE]: () => {
        phase += 1;
        if (phase === 1) return error(422, 'VALIDATION_FAILED', [{ field: 'guest.phone', code: 'required' }]);
        return error(422, 'VALIDATION_FAILED', [{ field: 'offerId', code: 'unknown' }]);
      },
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fireEvent.click(screen.getByRole('radio', { name: 'Chefsmenu' }));
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    const phone = await screen.findByLabelText('Mobiel nummer');
    await waitFor(() => expect(gets).toBe(2));
    // A second rejection while the slow reload runs queues one more reload.
    fireEvent.change(phone, { target: { value: '+31 6 1234 5678' } });
    fireEvent.click(await cta('Reserveren'));
    await waitFor(() => expect(phase).toBe(2));
    // The guest goes back and opens the form again; then the slow reload answers.
    fireEvent.click(screen.getByRole('button', { name: /Terug/ }));
    await toDetails();
    releaseOld();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(gets).toBe(2);
  });

  it('FEAT-021 item 7: after the first attempt each field is checked again as the guest types', async () => {
    api();
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findAllByText('Vul dit in.')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Naam'), { target: { value: 'Sanne' } });
    // The name is fine now: its red border and message go; the e-mail stays marked, with its message.
    expect(screen.getByLabelText('Naam')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByLabelText('E-mailadres')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByText('Vul dit in.')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'sanne@' } });
    expect(screen.getByText('Vul een geldig e-mailadres in.')).toBeVisible();
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'sanne@example.nl' } });
    expect(screen.getByLabelText('E-mailadres')).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the note and marketing questions follow the widget: shown and sent when on, absent and not sent when off (block B26; SET-003)', async () => {
    const on = api();
    const view = renderPublic(`/book/${SLUG}`);
    await toDetails();
    fillGuest();
    fireEvent.change(screen.getByLabelText('Allergie of voorkeur (optioneel)'), { target: { value: 'Notenallergie' } });
    fireEvent.click(screen.getByLabelText('Houd me op de hoogte van nieuws en aanbiedingen'));
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await waitFor(() => expect(on.count(RESERVE)).toBe(1));
    const sent = on.calls.find((c) => c.key === RESERVE)!.body as {
      note?: string;
      guest: { marketingConsent?: boolean };
    };
    expect(sent.note).toBe('Notenallergie');
    expect(sent.guest.marketingConsent).toBe(true);
    view.unmount();

    const off = api({
      [`GET ${BOOK}`]: () =>
        ok(publicLocation({ widget: { ...publicLocation().widget, askNote: false, askMarketing: false } })),
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    expect(screen.queryByLabelText('Allergie of voorkeur (optioneel)')).toBeNull();
    expect(screen.queryByLabelText('Houd me op de hoogte van nieuws en aanbiedingen')).toBeNull();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await waitFor(() => expect(off.count(RESERVE)).toBe(1));
    const quiet = off.calls.find((c) => c.key === RESERVE)!.body as Record<string, unknown> & {
      guest: Record<string, unknown>;
    };
    expect(quiet).not.toHaveProperty('note');
    expect(quiet.guest).not.toHaveProperty('marketingConsent');
  });

  it('the look settings reach the page: accent colour, corners and heading font (block B26; SET-003)', async () => {
    // FEAT-021: until the first Publish the server sends the design derived from the look settings.
    const look = { accent: '#1F5F4A', corners: 16, headings: 'serif' } as const;
    api({
      [`GET ${BOOK}`]: () =>
        ok(publicLocation({ widget: { ...publicLocation().widget, ...look }, design: defaultWidgetDesign(look) })),
    });
    const { container } = renderPublic(`/book/${SLUG}`);
    await screen.findByRole('button', { name: '19:00' });
    const shell = container.querySelector<HTMLElement>('.pub')!;
    expect(shell.style.getPropertyValue('--pub-accent')).toBe('#1F5F4A');
    expect(shell.style.getPropertyValue('--pub-radius')).toBe('16px');
    expect(shell.dataset.font).toBe('classic_serif');
  });

  it('a duplicate booking is explained; the marketing source of the link is passed on', async () => {
    const calls = api({ [RESERVE]: () => error(409, 'DUPLICATE_RESERVATION') });
    renderPublic(`/book/${SLUG}?ref=google`);
    await toDetails();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Je hebt al een reservering op dit tijdstip.');
    expect((calls.calls.find((c) => c.key === RESERVE)!.body as { ref: string }).ref).toBe('google');
  });

  it('lists the offers of exactly the chosen date, time and party (SET-004) and shows a deposit, never charged', async () => {
    const offer = (id: string, name: string, extra: Record<string, unknown>) => ({
      id,
      name,
      description: '',
      translations: {},
      weekdays: [],
      fromTime: null,
      toTime: null,
      minParty: 1,
      maxParty: null,
      validFrom: null,
      validTo: null,
      ...extra,
    });
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            deposit: { fromParty: 2, perGuest: '12.5', currency: 'EUR' },
            offers: [
              offer('0192f0a0-0000-7000-8000-000000000a01', 'Vrijdagmenu', { weekdays: [5] }),
              offer('0192f0a0-0000-7000-8000-000000000a02', 'Lunch', { fromTime: '12:00', toTime: '15:00' }),
            ],
          }),
        ),
    });
    renderPublic(`/book/${SLUG}`);
    await toDetails();
    expect(screen.getByRole('radio', { name: 'Vrijdagmenu' })).toBeVisible();
    expect(screen.queryByRole('radio', { name: 'Lunch' })).toBeNull();
    expect(screen.getByText(/aanbetaling van € 12,50 per gast. Online betaal je niets./)).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: 'Vrijdagmenu' }));
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await screen.findByRole('heading', { name: 'Je tafel staat klaar.' });
    expect((calls.calls.find((c) => c.key === RESERVE)!.body as { offerId: string }).offerId).toBe(
      '0192f0a0-0000-7000-8000-000000000a01',
    );
  });

  it('a location closed for online booking shows a closed message and offers no booking (acceptance 9)', async () => {
    const calls = api({ [`GET ${BOOK}`]: () => ok(publicLocation({ publicBooking: 'closed' })) });
    renderPublic(`/book/${SLUG}`);
    expect(await screen.findByRole('heading', { name: 'Online reserveren is gesloten' })).toBeVisible();
    expect(screen.getByText('Je kunt het restaurant bellen: 030 123 4567.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeNull();
    expect(calls.count(MONTH)).toBe(0);
  });

  it('a restaurant whose trial ended shows the same closed page (block B28b; DR-83 a)', async () => {
    const calls = api({ [`GET ${BOOK}`]: () => ok(publicLocation({ bookingClosed: true })) });
    renderPublic(`/book/${SLUG}`);
    expect(await screen.findByRole('heading', { name: 'Online reserveren is gesloten' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeNull();
    expect(calls.count(MONTH)).toBe(0);
  });

  it('Google paused: a visitor from Google sees the phone number; the plain link books (block B33; FEAT-009 P4)', async () => {
    const calls = api({ [`GET ${BOOK}`]: () => ok(publicLocation({ google: 'paused' })) });
    const view = renderPublic(`/book/${SLUG}?ref=google`);
    expect(await screen.findByRole('heading', { name: 'Reserveren via Google kan nu niet' })).toBeVisible();
    expect(screen.getByText('Je kunt het restaurant bellen: 030 123 4567.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeNull();
    expect(calls.count(MONTH)).toBe(0);
    view.unmount();
    renderPublic(`/book/${SLUG}`);
    expect(await screen.findByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Reserveren via Google kan nu niet' })).toBeNull();
  });

  it('Google paused while booking: the refusal is explained and nothing is booked (409 GOOGLE_PAUSED)', async () => {
    api({ [RESERVE]: () => error(409, 'GOOGLE_PAUSED') });
    renderPublic(`/book/${SLUG}?ref=google`);
    await toDetails();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Reserveren via Google kan op dit moment niet.');
    expect(screen.queryByRole('heading', { name: 'Je tafel staat klaar.' })).toBeNull();
  });

  it('an unknown slug shows a neutral page, never another restaurant', async () => {
    api({ [`GET ${BOOK}`]: () => error(404, 'NOT_FOUND') });
    renderPublic(`/book/${SLUG}`);
    expect(await screen.findByRole('heading', { name: 'Deze reserveringspagina bestaat niet' })).toBeVisible();
    expect(screen.queryByText('De Gouden Lepel')).toBeNull();
  });

  it('any other path of the public entry is the same neutral page', async () => {
    api();
    renderPublic('/elders');
    expect(await screen.findByRole('heading', { name: 'Deze reserveringspagina bestaat niet' })).toBeVisible();
  });
});

describe('the reservation type question (block B29; FEAT-003 C1, C2, C6, C7)', () => {
  const HIGH_WINE = '0192f0a0-0000-7000-8000-00000000c011';
  const LUNCH = '0192f0a0-0000-7000-8000-00000000c012';
  const withTypes = () =>
    api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            reservationTypes: [
              { id: LUNCH, name: 'Lunch', translations: { de: { name: 'Mittagessen' } }, weekdays: [] },
              { id: HIGH_WINE, name: 'High Wine', translations: {}, weekdays: [] },
            ],
          }),
        ),
    });

  it('without the question the page asks nothing and sends no type', async () => {
    const calls = api();
    renderPublic(`/book/${SLUG}`);
    await screen.findByRole('heading', { name: 'Reserveer je tafel', level: 1 });
    expect(screen.queryByRole('radiogroup', { name: /Waar kom je voor/ })).toBeNull();
    await toDetails();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 });
    expect(calls.calls.find((c) => c.key === RESERVE)!.body).not.toHaveProperty('reservationTypeId');
  });

  it('with the question the guest must choose one name before continuing; the choice is sent and summarised', async () => {
    const calls = withTypes();
    renderPublic(`/book/${SLUG}`);
    const group = await screen.findByRole('radiogroup', { name: /Waar kom je voor/ });
    // Every type has its own times: none shows before the choice, and the button says what comes first.
    await screen.findByText('Kies eerst waarvoor je komt. Dan zie je de tijden.');
    await waitFor(() => expect(calls.calls.some((c) => c.key === DAY)).toBe(true));
    expect(screen.queryByRole('button', { name: '19:00' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Alle tijden/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Kies waarvoor je komt' })).toBeDisabled();
    // Names only: the guest never sees a colour (decision B13).
    expect(
      within(group)
        .getAllByRole('radio')
        .map((b) => b.textContent),
    ).toEqual(['Lunch', 'High Wine']);
    fireEvent.click(within(group).getByRole('radio', { name: 'High Wine' }));
    expect(within(group).getByRole('radio', { name: 'High Wine' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(await screen.findByRole('button', { name: '19:00' }));
    expect(screen.getByRole('button', { name: 'Verder · 19:00' })).toBeEnabled();
    fireEvent.click(await cta('Verder'));
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await screen.findByRole('heading', { name: 'Je tafel staat klaar.', level: 1 });
    expect(calls.calls.find((c) => c.key === RESERVE)!.body).toMatchObject({ reservationTypeId: HIGH_WINE });
    expect(screen.getByText('Waarvoor').nextSibling).toHaveTextContent('High Wine');
  });

  it('FEAT-021: the published design reaches the page — colours, button text, own texts and packages', async () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            reservationTypes: [
              { id: LUNCH, name: 'Lunch', translations: {}, weekdays: [] },
              { id: HIGH_WINE, name: 'High Wine', translations: {}, weekdays: [] },
            ],
            design: {
              ...design,
              layout: 'cards',
              font: 'geometric',
              palette: { ...design.palette, button: '#F2D16B', page: '#FAF7F2', heading: '#1E3A5F' },
              buttonText: 'auto',
              texts: { nl: { title: 'Kom bij ons eten', packageQuestion: 'Kies je arrangement' } },
              welcome: { nl: 'Welkom!\nGroepen vanaf 8 personen: bel ons.', en: 'Welcome!' },
              packages: {
                columns: 2,
                photo: 'none',
                items: {
                  [LUNCH]: { description: { nl: 'Drie gangen' }, priceCents: 3950, priceBasis: 'per_person' },
                  // ZC item 9: no basis stored (the key is absent).
                  [HIGH_WINE]: { description: {}, priceCents: 6500 },
                },
              },
            },
          }),
        ),
    });
    const { container } = renderPublic(`/book/${SLUG}`);
    await screen.findByRole('heading', { name: 'Kom bij ons eten', level: 1 });
    // ZC item 10: the welcome text in the guest's language, as plain text under the title.
    const welcome = container.querySelector<HTMLElement>('.pub-welcome')!;
    expect(welcome).toHaveTextContent('Welkom! Groepen vanaf 8 personen: bel ons.');
    expect(welcome.textContent).toBe('Welkom!\nGroepen vanaf 8 personen: bel ons.');
    const shell = container.querySelector<HTMLElement>('.pub')!;
    expect(shell.dataset.layout).toBe('cards');
    expect(shell.dataset.font).toBe('geometric');
    expect(shell.style.getPropertyValue('--pub-page')).toBe('#FAF7F2');
    expect(shell.style.getPropertyValue('--pub-heading')).toBe('#1E3A5F');
    // A light button gets black text (AC-5).
    expect(shell.style.getPropertyValue('--pub-btn-ink')).toBe('#000000');
    const group = screen.getByRole('radiogroup', { name: /Kies je arrangement/ });
    const lunch = within(group).getByRole('radio', { name: /Lunch/ });
    expect(lunch).toHaveTextContent('Drie gangen');
    expect(lunch).toHaveTextContent(/€\s?39,50/);
    // ZC item 9: the price says it is per person.
    expect(lunch).toHaveTextContent(/€\s?39,50 p\.p\./);
    // Without a basis the amount shows alone.
    const highWine = within(group).getByRole('radio', { name: /High Wine/ });
    expect(highWine.querySelector('.pub-pkg-price')?.textContent).toMatch(/^€\s?65,00$/);
    expect(group).toHaveClass('pub-pkgs');
    expect(group).toHaveAttribute('data-cols', '2');
    fireEvent.click(lunch);
    expect(lunch).toHaveAttribute('aria-checked', 'true');
    // A text left empty keeps the standard one.
    expect(screen.getByRole('button', { name: /^(Verder|Kies een tijd)/ })).toBeInTheDocument();
  });

  it('ZC item 10: the welcome text shows as literal text, and only in its own language (Codex 3)', async () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            design: {
              ...design,
              welcome: { nl: 'Welkom <b>vet</b> & <img src=x onerror=alert(1)>', de: 'Willkommen' },
            },
          }),
        ),
    });
    const { container } = renderPublic(`/book/${SLUG}`);
    await screen.findByRole('heading', { name: 'Reserveer je tafel', level: 1 });
    const welcome = () => container.querySelector<HTMLElement>('.pub-welcome');
    // HTML-like input is shown as typed, never as markup.
    expect(welcome()!.textContent).toBe('Welkom <b>vet</b> & <img src=x onerror=alert(1)>');
    expect(welcome()!.querySelector('b, img')).toBeNull();
    // No English text: nothing shows, no other language stands in (decision: no fallback).
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    await screen.findByRole('heading', { name: 'Reserve your table', level: 1 });
    expect(welcome()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Deutsch' }));
    await screen.findByRole('heading', { name: 'Tisch reservieren', level: 1 });
    expect(welcome()).toHaveTextContent('Willkommen');
  });

  it('ZC tolerant read: a design with fields of a later release, at any depth, still shows instead of an error', async () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    api({
      [`GET ${BOOK}`]: () =>
        ok({
          ...publicLocation({
            reservationTypes: [{ id: LUNCH, name: 'Lunch', translations: {}, weekdays: [] }],
          }),
          // As a newer api sends it: fields this page does not know, at several depths.
          design: {
            ...design,
            later: { anything: 1 },
            logo: { ...design.logo, shadow: true },
            texts: { nl: { title: 'Kom bij ons eten', subtitle: 'Welkom' } },
            packages: {
              columns: 1,
              photo: 'none',
              items: { [LUNCH]: { description: { nl: 'Drie gangen' }, priceCents: 3950, photo: null, deposit: 1000 } },
            },
            email: { ...design.email, promotion: { ...design.email.promotion, colour: '#000000' } },
          },
        }),
    });
    renderPublic(`/book/${SLUG}`);
    await screen.findByRole('heading', { name: 'Kom bij ons eten', level: 1 });
    const lunch = screen.getByRole('radio', { name: /Lunch/ });
    expect(lunch).toHaveTextContent('Drie gangen');
    expect(lunch).toHaveTextContent(/€\s?39,50/);
  });

  it('FEAT-021 part (b): the logo, the top photo and package photos come from the public image route', async () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    const LOGO = '0192f0a0-0000-7000-8000-0000000000a1';
    const PHOTO = '0192f0a0-0000-7000-8000-0000000000a2';
    const DISH = '0192f0a0-0000-7000-8000-0000000000a3';
    api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            reservationTypes: [{ id: LUNCH, name: 'Lunch', translations: {}, weekdays: [] }],
            design: {
              ...design,
              logo: { ...design.logo, image: LOGO },
              top: { variant: 'photo_above_logo', photo: PHOTO, height: 200, zoom: 150, x: 30, y: 70 },
              packages: {
                columns: 1,
                photo: 'top',
                items: { [LUNCH]: { description: {}, priceCents: null, photo: DISH } },
              },
            },
          }),
        ),
    });
    const { container } = renderPublic(`/book/${SLUG}`);
    await screen.findByRole('heading', { level: 1 });
    const image = (id: string) => `/api/public/book/${SLUG}/images/${id}`;
    const shell = container.querySelector<HTMLElement>('.pub')!;
    expect(shell.dataset.top).toBe('photo_above_logo');
    expect(shell.style.getPropertyValue('--pub-top-h')).toBe('200px');
    expect(container.querySelector('.pub-logo img')).toHaveAttribute('src', image(LOGO));
    // FEAT-024 (DR-161 ao): as in the prototype, the logo takes the place of the name, which becomes its text.
    expect(container.querySelector('.pub-logo img')).toHaveAttribute('alt', 'De Gouden Lepel');
    expect(container.querySelector('.pub-name')).toBeNull();
    const photo = container.querySelector<HTMLImageElement>('.pub-top img')!;
    expect(photo).toHaveAttribute('src', image(PHOTO));
    expect(photo.style.objectPosition).toBe('30% 70%');
    expect(photo.style.transform).toBe('scale(1.5)');
    // The photo comes before the header with the logo; nothing in the guest page is editable.
    expect(container.querySelector('.pub-top')!.compareDocumentPosition(container.querySelector('.pub-head')!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(container.querySelector('.pub-edit')).toBeNull();
    const lunch = await screen.findByRole('radio', { name: /Lunch/ });
    expect(lunch.querySelector('img')).toHaveAttribute('src', image(DISH));
  });

  it('FEAT-024 P9: the published menu cards are buttons under the name that open the PDF', async () => {
    const MENU = '0192f0a0-0000-7000-8000-00000000a0f1';
    api({
      [`GET ${BOOK}`]: () =>
        ok(publicLocation({ menus: [{ id: MENU, name: 'Dinerkaart 2026', description: 'Vanaf 17:00' }] })),
    });
    renderPublic(`/book/${SLUG}`);
    const menus = await screen.findByRole('navigation', { name: 'Menukaarten' });
    const link = within(menus).getByRole('link', { name: 'Dinerkaart 2026' });
    expect(link).toHaveAttribute('href', `/api/public/book/${SLUG}/menus/${MENU}`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('FEAT-021 part (b): /embed/<slug> is the same page, and tells the frame its height', async () => {
    api({});
    const parent = { postMessage: vi.fn() };
    vi.stubGlobal('parent', parent);
    const { container } = renderPublic(`/embed/${SLUG}`);
    await screen.findByRole('heading', { level: 1 });
    expect(container.querySelector('.pub')).toHaveClass('pub-embed');
    await waitFor(() =>
      expect(parent.postMessage).toHaveBeenCalledWith({ type: 'guestit:height', height: expect.any(Number) }, '*'),
    );
  });

  it('FEAT-020: only the types offered that day; the chosen type goes with availability and the hold', async () => {
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            reservationTypes: [
              { id: LUNCH, name: 'Lunch', translations: {}, weekdays: [6, 7] },
              { id: HIGH_WINE, name: 'High Wine', translations: {}, weekdays: [] },
            ],
          }),
        ),
    });
    renderPublic(`/book/${SLUG}`);
    const group = await screen.findByRole('radiogroup', { name: /Waar kom je voor/ });
    // TODAY (20 November 2026) is a Friday: the weekend lunch is not offered.
    await waitFor(() =>
      expect(
        within(group)
          .getAllByRole('radio')
          .map((b) => b.textContent),
      ).toEqual(['High Wine']),
    );
    fireEvent.click(within(group).getByRole('radio', { name: 'High Wine' }));
    const urls = (path: string) =>
      vi
        .mocked(fetch)
        .mock.calls.map(([input]) => new URL(String(input), 'http://localhost'))
        .filter((url) => url.pathname.endsWith(path));
    await waitFor(() => expect(urls('/availability/month').at(-1)!.searchParams.get('type')).toBe(HIGH_WINE));
    await toDetails();
    expect(urls('/availability').at(-1)!.searchParams.get('type')).toBe(HIGH_WINE);
    expect(calls.calls.find((c) => c.key === HOLDS)!.body).toMatchObject({ reservationTypeId: HIGH_WINE });
  });

  it('DR-191 (K): a type is offered only inside its period, both ends inclusive; none that day says so', async () => {
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            reservationTypes: [
              // TODAY is 20 November 2026.
              { id: LUNCH, name: 'Lunch', translations: {}, weekdays: [], validFrom: null, validUntil: '2026-11-19' },
              {
                id: HIGH_WINE,
                name: 'High Wine',
                translations: {},
                weekdays: [],
                validFrom: '2026-11-20',
                validUntil: '2026-11-20',
              },
            ],
          }),
        ),
    });
    renderPublic(`/book/${SLUG}`);
    const group = await screen.findByRole('radiogroup', { name: /Waar kom je voor/ });
    await waitFor(() =>
      expect(
        within(group)
          .getAllByRole('radio')
          .map((b) => b.textContent),
      ).toEqual(['High Wine']),
    );
    expect(calls.calls.length).toBeGreaterThan(0);
  });

  it('DR-191 (K): with every type outside its period the page says so and never shows an empty choice', async () => {
    api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            reservationTypes: [
              {
                id: LUNCH,
                name: 'Kerstdiner',
                translations: {},
                weekdays: [],
                validFrom: '2026-12-25',
                validUntil: '2026-12-26',
              },
            ],
          }),
        ),
    });
    renderPublic(`/book/${SLUG}`);
    expect(await screen.findByText('Op deze dag is online niets te reserveren. Kies een andere dag.')).toBeVisible();
    expect(screen.queryByRole('radiogroup', { name: /Waar kom je voor/ })).toBeNull();
  });

  it('DR-191 (K): after the only type ended, a later date books without a type, as the server allows', async () => {
    const LATER = '2026-11-27';
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(
          publicLocation({
            reservationTypes: [
              // TODAY is 20 November 2026; the type ends tomorrow.
              { id: LUNCH, name: 'Lunch', translations: {}, weekdays: [], validFrom: null, validUntil: '2026-11-21' },
            ],
          }),
        ),
      [DAY]: () => ok(day(LATER, 2, [slot('19:00')])),
      [HOLDS]: () => ({ status: 201, body: { ...hold('19:00', 2), date: LATER } }),
    });
    renderPublic(`/book/${SLUG}`);
    // Today the type is still asked for: the times and Continue wait for it.
    await screen.findByRole('radiogroup', { name: /Waar kom je voor/ });
    expect(await screen.findByRole('button', { name: 'Kies waarvoor je komt' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '19:00' })).toBeNull();
    // A week later the type has ended: no question, no "nothing to book", and Continue takes the time.
    await dateSelect(TODAY);
    pickDate(LATER);
    await dateSelect(LATER);
    await waitFor(() => expect(screen.queryByRole('radiogroup', { name: /Waar kom je voor/ })).toBeNull());
    expect(screen.queryByText('Op deze dag is online niets te reserveren. Kies een andere dag.')).toBeNull();
    await chooseTime();
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    const holdCall = calls.calls.find((c) => c.key === HOLDS)!;
    expect(holdCall.body).toEqual({ date: LATER, time: '19:00', occurrence: null, partySize: 2 });
  });

  it('FEAT-019: a type shows its name in the guest language, else the stored name', async () => {
    withTypes();
    renderPublic(`/book/${SLUG}`, 'de');
    await screen.findByRole('heading', { name: 'Tisch reservieren', level: 1 });
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Mittagessen' })).toBeVisible());
    expect(screen.getByRole('radio', { name: 'High Wine' })).toBeVisible();
    expect(screen.queryByRole('radio', { name: 'Lunch' })).toBeNull();
  });
});
