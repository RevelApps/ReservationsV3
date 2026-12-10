import type { Review, ReviewList } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// FEAT-024 P10 (prototype v48 `SCR.reviews`; register DR-161 af):
// Settings → Reviews shows the figures and the list, and staff with
// guest.modify reply; the reply is stored, never sent to a portal.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MANAGER = [...ALL_PERMISSIONS, 'settings.modify', 'guest.read', 'guest.modify'];

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function review(overrides: Partial<Review> = {}): Review {
  return {
    id: '00000000-0000-7000-8000-0000000000a1',
    reservationId: '00000000-0000-7000-8000-0000000000b1',
    guestId: '00000000-0000-7000-8000-0000000000c1',
    guestName: 'Anna Jansen',
    visitDate: '2026-12-01',
    score: 2,
    liked: ['food'],
    disliked: ['waiting'],
    body: 'Lekker gegeten, maar lang gewacht.',
    reply: null,
    repliedAt: null,
    redacted: false,
    createdAt: '2026-12-01T22:00:00.000Z',
    version: 1,
    ...overrides,
  };
}

function list(items: Review[]): ReviewList {
  return {
    items,
    summary: {
      count: items.length,
      average: items.length ? Math.round((items.reduce((a, v) => a + v.score, 0) / items.length) * 10) / 10 : null,
      distribution: [1, 2, 3, 4, 5].map((n) => items.filter((v) => v.score === n).length),
      topics: [
        { topic: 'service', liked: 0, disliked: 0 },
        { topic: 'food', liked: 1, disliked: 0 },
        { topic: 'waiting', liked: 0, disliked: 1 },
        { topic: 'atmosphere', liked: 0, disliked: 0 },
      ],
    },
  };
}

function setup(handlers: Record<string, Handler> = {}, permissions = MANAGER) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reviews`]: () =>
      ok(
        list([
          review(),
          review({
            id: '00000000-0000-7000-8000-0000000000a2',
            guestName: 'Bram',
            score: 5,
            liked: [],
            disliked: [],
            body: null,
            reply: 'Dank je!',
            repliedAt: '2026-12-02T10:00:00.000Z',
          }),
        ]),
      ),
    ...handlers,
  });
}

describe('Settings → Reviews (FEAT-024 P10, DR-161 af)', () => {
  it('shows the average, the distribution, the topics and the list', async () => {
    setup();
    renderApp(`/l/${LOC_A}/settings/reviews`);
    expect(await screen.findByRole('heading', { name: 'Reviews', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('3,5')).toBeInTheDocument();
    expect(screen.getByText('2 reviews')).toBeInTheDocument();
    expect(screen.getByText('Wachttijd bij binnenkomst')).toBeInTheDocument();
    expect(screen.getByText('Nog geen reactie')).toBeInTheDocument();
    expect(screen.getByText('Beantwoord')).toBeInTheDocument();
    expect(screen.getByText('Dank je!')).toBeInTheDocument();
  });

  it('opens a review with a draft for a low score and posts the reply with the version', async () => {
    const calls = setup({
      [`PUT ${BASE}/reviews/00000000-0000-7000-8000-0000000000a1/reply`]: (body) =>
        ok(review({ reply: (body as { reply: string }).reply, repliedAt: '2026-12-03T10:00:00.000Z', version: 2 })),
    });
    renderApp(`/l/${LOC_A}/settings/reviews`);
    fireEvent.click(await screen.findByRole('button', { name: 'Review van Anna Jansen openen' }));
    const editor = await screen.findByRole('heading', { name: 'Anna Jansen', level: 2 });
    const card = editor.closest('.edcard') as HTMLElement;
    expect(within(card).getByText('Kan beter: Wachttijd bij binnenkomst')).toBeInTheDocument();
    expect(within(card).getByText('Nog niet beschikbaar')).toBeInTheDocument();
    const box = within(card).getByRole('textbox', { name: '2. Jouw reactie' });
    expect((box as HTMLTextAreaElement).value).toMatch(/^Dank je voor je eerlijke feedback/);
    fireEvent.change(box, { target: { value: 'Sorry voor het wachten.' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Reactie plaatsen' }));
    await waitFor(() =>
      expect(calls.calls.find((c) => c.key.startsWith('PUT'))?.body).toEqual({
        reply: 'Sorry voor het wachten.',
        version: 1,
      }),
    );
    expect(await screen.findByText('Reactie geplaatst.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Reactie bijwerken' })).toBeDisabled();
  });

  it('without guest.modify the reply cannot be written', async () => {
    setup({}, [...ALL_PERMISSIONS, 'settings.modify', 'guest.read']);
    renderApp(`/l/${LOC_A}/settings/reviews`);
    fireEvent.click(await screen.findByRole('button', { name: 'Review van Anna Jansen openen' }));
    const card = (await screen.findByRole('heading', { name: 'Anna Jansen', level: 2 })).closest(
      '.edcard',
    ) as HTMLElement;
    expect(within(card).getByRole('textbox', { name: '2. Jouw reactie' })).toBeDisabled();
    expect(within(card).queryByRole('button', { name: 'Reactie plaatsen' })).toBeNull();
  });
});
