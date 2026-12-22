import { CAPTCHA_HEADER, ExperienceOffer, IDEMPOTENCY_KEY_HEADER } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TurnstileApi } from '../../lib/captcha/Turnstile';
import { error, fakeApi, ok } from '../../test/harness';
import {
  booked,
  day,
  hold,
  manageView,
  month,
  publicLocation,
  renderPublic,
  SLUG,
  slot,
  TODAY,
} from '../../test/public-kit';
import { localOffer } from './ExperienceCard';

// Block B32 — the Booking Experience card on the booking page (FEAT-007 P3,
// P4, P5, P13; acceptance 2, 4, 6, 7, 19) against a fake API shaped like the
// contract. With the feature off, or without an offer, the flow is the
// block B37 flow unchanged.

const BOOK = `/public/book/${SLUG}`;
const OFFERS = `GET ${BOOK}/experiences`;
const EVENTS = `POST ${BOOK}/experience-events`;
const HOLDS = `POST ${BOOK}/holds`;
const RESERVE = `POST ${BOOK}/reservations`;
const EXPERIENCE_ID = '0192f0a0-0000-7000-8000-0000000000c1';

const offer = (time = '17:30', extra: Record<string, unknown> = {}) => ({
  experienceId: EXPERIENCE_ID,
  alternativeTime: time,
  occurrence: null,
  durationMinutes: 90,
  title: 'Kom iets eerder',
  text: 'Kies {alternative} in plaats van {chosen} en krijg {reward}.',
  reward: { label: 'een gratis welkomstdrankje', basis: 'per_person', quantity: 1 },
  conditions: 'Bij aankomst vóór 18:00.',
  translations: {},
  ...extra,
});

const agreed = {
  title: 'Kom iets eerder',
  rewardLabel: 'een gratis welkomstdrankje',
  rewardBasis: 'per_person',
  rewardQuantity: 1,
  total: 2,
  conditions: 'Bij aankomst vóór 18:00.',
  originalTime: '19:00',
  active: true,
};

function api(overrides: Record<string, Parameters<typeof fakeApi>[0][string]> = {}) {
  return fakeApi({
    [`GET ${BOOK}`]: () => ok(publicLocation({ bookingExperiences: true })),
    [`GET ${BOOK}/availability/month`]: () => ok(month(2)),
    [`GET ${BOOK}/availability`]: () => ok(day(TODAY, 2, [slot('17:30'), slot('19:00')])),
    [OFFERS]: () => ok({ chosenTime: '19:00', offers: [offer()] }),
    [EVENTS]: () => ({ status: 202, body: undefined }),
    [HOLDS]: (body) => ({
      status: 201,
      body: {
        ...hold((body as { time: string }).time, 2),
        durationMinutes: (body as { experienceId?: string }).experienceId ? 90 : 120,
      },
    }),
    [RESERVE]: (body) => {
      const b = booked((body as { time: string }).time, 2);
      return {
        status: 201,
        body: (body as { experience?: unknown }).experience
          ? { reservation: { ...b.reservation, experience: agreed } }
          : b,
      };
    },
    ...overrides,
  });
}

/** FEAT-024: tapping 19:00 selects it; Continue asks for offers (or holds when there are none). */
async function chooseSeven() {
  fireEvent.click(await screen.findByRole('button', { name: '19:00' }));
  const next = screen.getByRole('button', { name: /^(Verder|Kies een tijd)/ });
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
}

function fillGuest() {
  fireEvent.change(screen.getByLabelText('Naam'), { target: { value: 'Sanne de Vries' } });
  fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'sanne@example.nl' } });
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('the Booking Experience card', () => {
  it('with Turnstile, a token spent on a gone alternative is never sent again (DR-77 a)', async () => {
    // The fake server consumes each token once, like Cloudflare; the alternative is gone (409).
    const spent = new Set<string>();
    let first = true;
    const calls = api({
      [`GET ${BOOK}`]: () =>
        ok(publicLocation({ bookingExperiences: true, captcha: { provider: 'turnstile', siteKey: 'test-site-key' } })),
      [HOLDS]: (body) => {
        const token = calls.calls.at(-1)!.headers[CAPTCHA_HEADER];
        if (first || !token || spent.has(token)) {
          first = false;
          return error(403, 'CAPTCHA_REQUIRED');
        }
        spent.add(token);
        if ((body as { experienceId?: string }).experienceId) return error(409, 'CAPACITY_CHANGED');
        return { status: 201, body: hold('19:00', 2) };
      },
    });
    let solved = 0;
    const render = vi.fn<TurnstileApi['render']>((_box, options) => {
      solved += 1;
      options.callback(`turnstile-token-${solved}`);
      return `widget-${solved}`;
    });
    window.turnstile = { render, remove: vi.fn() };
    try {
      renderPublic(`/book/${SLUG}`);
      await chooseSeven();
      const card = await screen.findByRole('group', { name: 'Kom iets eerder' });
      fireEvent.click(within(card).getByRole('button', { name: /17:30 – Inclusief/ }));
      fireEvent.click(within(card).getByRole('button', { name: /^(Verder|Kies een tijd)/ }));
      expect(await screen.findByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
      // One solve for the challenge, one more after the alternative spent it; never a loop.
      expect(render).toHaveBeenCalledTimes(2);
      const sent = calls.calls.filter((c) => c.key === HOLDS).map((c) => c.headers[CAPTCHA_HEADER]);
      const tokens = sent.filter((token) => token !== undefined);
      expect(new Set(tokens).size).toBe(tokens.length);
      expect(calls.calls.filter((c) => c.key === HOLDS).at(-1)!.body).toEqual({
        date: TODAY,
        time: '19:00',
        occurrence: null,
        partySize: 2,
      });
    } finally {
      delete window.turnstile;
    }
  });

  it('appears below the times with the guest’s own time pre-selected, a labelled group (P4; acceptance 2, 19)', async () => {
    const calls = api();
    renderPublic(`/book/${SLUG}`);
    await chooseSeven();
    const card = await screen.findByRole('group', { name: 'Kom iets eerder' });
    expect(within(card).getByText('Booking Experience')).toBeVisible();
    expect(
      within(card).getByText('Kies 17:30 in plaats van 19:00 en krijg een gratis welkomstdrankje per persoon.'),
    ).toBeVisible();
    const alternative = within(card).getByRole('button', {
      name: /17:30 – Inclusief een gratis welkomstdrankje per persoon/,
    });
    const regular = within(card).getByRole('button', { name: /19:00 – Gewone reservering/ });
    expect(alternative).toHaveAttribute('aria-pressed', 'false');
    expect(regular).toHaveAttribute('aria-pressed', 'true');
    expect(within(card).getByText('Bij aankomst vóór 18:00.')).toBeVisible();
    // Nothing is held until the guest continues; the chosen time is marked in the list.
    expect(calls.count(HOLDS)).toBe(0);
    expect(screen.getByRole('button', { name: '19:00' })).toHaveAttribute('aria-pressed', 'true');
    expect(calls.calls.find((c) => c.key === OFFERS)).toBeDefined();
    // "Shown" once for the offer (P13).
    await waitFor(() => expect(calls.count(EVENTS)).toBe(1));
    expect(calls.calls.find((c) => c.key === EVENTS)!.body).toMatchObject({
      experienceId: EXPERIENCE_ID,
      chosenTime: '19:00',
      alternativeTime: '17:30',
      partySize: 2,
      kind: 'shown',
    });
  });

  it('taking the offer holds the alternative with its duration and books it with the guest’s own time (acceptance 4, 6)', async () => {
    const calls = api();
    renderPublic(`/book/${SLUG}`);
    await chooseSeven();
    const card = await screen.findByRole('group', { name: 'Kom iets eerder' });
    fireEvent.click(within(card).getByRole('button', { name: /17:30 – Inclusief/ }));
    expect(within(card).getByRole('button', { name: /17:30 – Inclusief/ })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() =>
      expect(calls.calls.some((c) => c.key === EVENTS && (c.body as { kind: string }).kind === 'selected')).toBe(true),
    );
    fireEvent.click(within(card).getByRole('button', { name: /^(Verder|Kies een tijd)/ }));

    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    expect(calls.calls.find((c) => c.key === HOLDS)!.body).toEqual({
      date: TODAY,
      time: '17:30',
      occurrence: null,
      partySize: 2,
      experienceId: EXPERIENCE_ID,
    });
    expect(screen.getByText('Inclusief een gratis welkomstdrankje per persoon.')).toBeVisible();
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.' })).toBeVisible();
    expect(calls.calls.find((c) => c.key === RESERVE)!.body).toMatchObject({
      time: '17:30',
      experience: { id: EXPERIENCE_ID, originalTime: '19:00' },
    });
    // The confirmation: "Booking Experience — 2× gratis welkomstdrankje" and the conditions (P4).
    expect(screen.getByText('2× gratis welkomstdrankje')).toBeVisible();
    expect(screen.getByText('Voorwaarden: Bij aankomst vóór 18:00.')).toBeVisible();
  });

  it('keeping the own time books as always, without an experience', async () => {
    const calls = api();
    renderPublic(`/book/${SLUG}`);
    await chooseSeven();
    fireEvent.click(
      within(await screen.findByRole('group', { name: 'Kom iets eerder' })).getByRole('button', {
        name: /^(Verder|Kies een tijd)/,
      }),
    );
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    expect(calls.calls.find((c) => c.key === HOLDS)!.body).toEqual({
      date: TODAY,
      time: '19:00',
      occurrence: null,
      partySize: 2,
    });
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await screen.findByRole('heading', { name: 'Je tafel staat klaar.' });
    expect(Object.keys(calls.calls.find((c) => c.key === RESERVE)!.body as object)).not.toContain('experience');
    expect(screen.queryByText(/gratis welkomstdrankje/)).toBeNull();
  });

  it('a refused offer returns the guest to their own time with the details kept, and says so (P5; acceptance 7)', async () => {
    let attempts = 0;
    const calls = api({
      [RESERVE]: (body) => {
        attempts += 1;
        if ((body as { experience?: unknown }).experience) {
          return error(409, 'EXPERIENCE_UNAVAILABLE', [{ field: 'experience', code: 'cap_reached' }]);
        }
        return { status: 201, body: booked('19:00', 2) };
      },
    });
    renderPublic(`/book/${SLUG}`);
    await chooseSeven();
    const card = await screen.findByRole('group', { name: 'Kom iets eerder' });
    fireEvent.click(within(card).getByRole('button', { name: /17:30 – Inclusief/ }));
    fireEvent.click(within(card).getByRole('button', { name: /^(Verder|Kies een tijd)/ }));
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Het aanbod om 17:30 is net niet meer beschikbaar. Je eigen tijd 19:00 is weer gekozen; je gegevens staan er nog.',
    );
    await waitFor(() => expect(calls.count(HOLDS)).toBe(2));
    expect(calls.calls.filter((c) => c.key === HOLDS)[1]!.body).toEqual({
      date: TODAY,
      time: '19:00',
      occurrence: null,
      partySize: 2,
    });
    expect(screen.getByLabelText('Naam')).toHaveValue('Sanne de Vries');
    expect(screen.queryByText('Inclusief een gratis welkomstdrankje per persoon.')).toBeNull();
    // Booking the alternative silently without the reward is never done: the guest confirms again.
    expect(attempts).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.' })).toBeVisible();
    expect(calls.calls.filter((c) => c.key === RESERVE)[1]!.body).toMatchObject({ time: '19:00' });
  });

  it('a challenge on holding the own time again shows the captcha and keeps the details (DR-77, review round 2)', async () => {
    let holds = 0;
    const calls = api({
      [HOLDS]: (body) => {
        holds += 1;
        // The second hold is the own time after the offer went: the server asks for a captcha first.
        if (holds === 2) return error(403, 'CAPTCHA_REQUIRED');
        return { status: 201, body: hold((body as { time: string }).time, 2) };
      },
      [RESERVE]: (body) =>
        (body as { experience?: unknown }).experience
          ? error(409, 'EXPERIENCE_UNAVAILABLE', [{ field: 'experience', code: 'cap_reached' }])
          : { status: 201, body: booked('19:00', 2) },
    });
    renderPublic(`/book/${SLUG}`);
    await chooseSeven();
    const card = await screen.findByRole('group', { name: 'Kom iets eerder' });
    fireEvent.click(within(card).getByRole('button', { name: /17:30 – Inclusief/ }));
    fireEvent.click(within(card).getByRole('button', { name: /^(Verder|Kies een tijd)/ }));
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Ik ben geen robot' }));
    await waitFor(() => expect(calls.count(HOLDS)).toBe(3));
    const retried = calls.calls.filter((c) => c.key === HOLDS)[2]!;
    expect(retried.body).toEqual({ date: TODAY, time: '19:00', occurrence: null, partySize: 2 });
    expect(retried.headers[CAPTCHA_HEADER]).toBe('captcha-test-pass');
    // Still the details step, with what the guest typed; never back to the times.
    expect(await screen.findByLabelText('Naam')).toHaveValue('Sanne de Vries');
    expect(screen.getByRole('heading', { name: 'Je gegevens', level: 1 })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.' })).toBeVisible();
    expect(calls.calls.filter((c) => c.key === RESERVE).at(-1)!.body).toMatchObject({ time: '19:00' });
  });

  it('no confirm until the own time is held again; the challenge keeps its key (DR-77, review round 3)', async () => {
    let holds = 0;
    const gate: { open?: () => void } = {};
    const calls = api({
      [HOLDS]: (body) => {
        holds += 1;
        if (holds === 2) return error(403, 'CAPTCHA_REQUIRED');
        const answer = { status: 201, body: hold((body as { time: string }).time, 2) };
        // The third hold (the challenge's answer) waits until the test lets it through.
        return holds === 3 ? new Promise<typeof answer>((done) => (gate.open = () => done(answer))) : answer;
      },
      [RESERVE]: (body) =>
        (body as { experience?: unknown }).experience
          ? error(409, 'EXPERIENCE_UNAVAILABLE', [{ field: 'experience', code: 'cap_reached' }])
          : { status: 201, body: booked('19:00', 2) },
    });
    renderPublic(`/book/${SLUG}`);
    await chooseSeven();
    const card = await screen.findByRole('group', { name: 'Kom iets eerder' });
    fireEvent.click(within(card).getByRole('button', { name: /17:30 – Inclusief/ }));
    fireEvent.click(within(card).getByRole('button', { name: /^(Verder|Kies een tijd)/ }));
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ik ben geen robot' }));
    await waitFor(() => expect(calls.count(HOLDS)).toBe(3));
    // While the own time is being held, there is nothing to confirm.
    expect(screen.queryByRole('button', { name: 'Reserveren' })).toBeNull();
    const [, refused, retried] = calls.calls.filter((c) => c.key === HOLDS);
    expect(retried!.headers[IDEMPOTENCY_KEY_HEADER]).toBe(refused!.headers[IDEMPOTENCY_KEY_HEADER]);
    gate.open!();
    fireEvent.click(await screen.findByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.' })).toBeVisible();
    // The own time's hold, never the alternative's spent one (each time has its own hold id, review round 4).
    expect(calls.calls.filter((c) => c.key === RESERVE).at(-1)!.body).toMatchObject({
      holdId: hold('19:00', 2).id,
      time: '19:00',
    });
  });

  it('leaving the own time’s challenge goes back to the times, never to a form without a hold (DR-77, review round 4)', async () => {
    let holds = 0;
    const calls = api({
      [HOLDS]: (body) => {
        holds += 1;
        return holds === 2
          ? error(403, 'CAPTCHA_REQUIRED')
          : { status: 201, body: hold((body as { time: string }).time, 2) };
      },
      [RESERVE]: (body) =>
        (body as { experience?: unknown }).experience
          ? error(409, 'EXPERIENCE_UNAVAILABLE', [{ field: 'experience', code: 'cap_reached' }])
          : { status: 201, body: booked('19:00', 2) },
    });
    renderPublic(`/book/${SLUG}`);
    await chooseSeven();
    const card = await screen.findByRole('group', { name: 'Kom iets eerder' });
    fireEvent.click(within(card).getByRole('button', { name: /17:30 – Inclusief/ }));
    fireEvent.click(within(card).getByRole('button', { name: /^(Verder|Kies een tijd)/ }));
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    await screen.findByRole('button', { name: 'Ik ben geen robot' });
    // Behind the challenge there is nothing to confirm either.
    expect(screen.queryByRole('button', { name: 'Reserveren' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Terug' }));
    // Back at the times: nothing is held, so there is no form to send.
    expect(await screen.findByRole('button', { name: '19:00' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Je gegevens', level: 1 })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reserveren' })).toBeNull();
    expect(calls.count(RESERVE)).toBe(1);
    // A new choice takes a new hold and books with it.
    await chooseSeven();
    const again = await screen.findByRole('group', { name: 'Kom iets eerder' });
    fireEvent.click(within(again).getByRole('button', { name: /19:00 – Gewone reservering/ }));
    fireEvent.click(within(again).getByRole('button', { name: /^(Verder|Kies een tijd)/ }));
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    await waitFor(() => expect(calls.count(HOLDS)).toBe(3));
    fillGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Reserveren' }));
    expect(await screen.findByRole('heading', { name: 'Je tafel staat klaar.' })).toBeVisible();
    const reserved = calls.calls.filter((c) => c.key === RESERVE);
    expect(reserved).toHaveLength(2);
    expect(reserved.at(-1)!.body).toMatchObject({ holdId: hold('19:00', 2).id, time: '19:00' });
  });

  it('without an offer the guest goes straight on, as before', async () => {
    const calls = api({ [OFFERS]: () => ok({ chosenTime: '19:00', offers: [] }) });
    renderPublic(`/book/${SLUG}`);
    await chooseSeven();
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    expect(calls.count(HOLDS)).toBe(1);
    expect(screen.queryByRole('group', { name: 'Kom iets eerder' })).toBeNull();
  });

  it('with the feature off the page never asks for offers (P18; regression)', async () => {
    const calls = api({ [`GET ${BOOK}`]: () => ok(publicLocation({ bookingExperiences: false })) });
    renderPublic(`/book/${SLUG}`);
    await chooseSeven();
    await screen.findByRole('heading', { name: 'Je gegevens', level: 1 });
    expect(calls.count(OFFERS)).toBe(0);
    expect(calls.count(EVENTS)).toBe(0);
  });

  it('FEAT-019: the texts follow the guest language where the restaurant wrote them, else stay as stored', () => {
    const local = localOffer(
      ExperienceOffer.parse(
        offer('17:30', {
          translations: { en: { guestTitle: 'Come a little earlier', rewardLabel: 'a free welcome drink' } },
        }),
      ),
      'en',
    );
    expect(local.title).toBe('Come a little earlier');
    expect(local.reward.label).toBe('a free welcome drink');
    expect(local.text).toBe('Kies {alternative} in plaats van {chosen} en krijg {reward}.');
    expect(local.conditions).toBe('Bij aankomst vóór 18:00.');
    expect(localOffer(ExperienceOffer.parse(offer()), 'de').title).toBe('Kom iets eerder');
  });

  it('the guest’s manage page shows the agreed reward', async () => {
    fakeApi({ ['GET /manage/AbCdEfGhIjKlMnOpQrStUv']: () => ok(manageView({}, { experience: agreed })) });
    renderPublic('/manage/AbCdEfGhIjKlMnOpQrStUv');
    expect(await screen.findByText('2× gratis welkomstdrankje')).toBeVisible();
    expect(screen.getByText('Booking Experience')).toBeVisible();
  });
});
