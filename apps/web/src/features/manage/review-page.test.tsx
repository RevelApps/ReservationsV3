import type { ManageReview } from '@guestit/contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { error, fakeApi, ok } from '../../test/harness';
import { renderPublic } from '../../test/public-kit';

// FEAT-024 P10 (register DR-161 af): the guest's review page behind the
// review request's link. The server decides whether a review is open.

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const VIEW = `GET /manage/${TOKEN}/review`;
const SEND = `POST /manage/${TOKEN}/review`;

const page = (overrides: Partial<ManageReview> = {}): ManageReview => ({
  restaurant: 'Restaurant Noord',
  visitDate: '2026-11-25',
  allowed: true,
  review: null,
  reviewLink: 'https://g.page/r/noord/review',
  ...overrides,
});

beforeEach(() => window.localStorage.clear());

describe('the review page', () => {
  it('takes a score, topics on one side only and a text, then thanks and offers the restaurant’s page', async () => {
    const calls = fakeApi({
      [VIEW]: () => ok(page()),
      [SEND]: (body) =>
        ok(page({ allowed: false, review: { ...(body as ManageReview['review'] & object), reply: null } })),
    });
    renderPublic(`/manage/${TOKEN}/review`);
    expect(await screen.findByRole('heading', { name: 'Hoe was je bezoek?', level: 1 })).toBeVisible();
    const send = screen.getByRole('button', { name: 'Review versturen' });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '4 van de 5 sterren' }));
    const [goodFood, badFood] = screen.getAllByRole('button', { name: 'Eten' });
    fireEvent.click(goodFood!);
    fireEvent.click(badFood!);
    // Choosing Food as "could be better" clears it from "good".
    expect(goodFood).toHaveAttribute('aria-pressed', 'false');
    expect(badFood).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Fijne avond.  ' } });
    fireEvent.click(send);
    expect(await screen.findByRole('heading', { name: 'Bedankt voor je review!', level: 1 })).toBeVisible();
    expect(calls.calls.find((c) => c.key === SEND)?.body).toEqual({
      score: 4,
      liked: [],
      disliked: ['food'],
      body: 'Fijne avond.',
    });
    expect(screen.getByRole('link', { name: 'Schrijf een review op de pagina van het restaurant' })).toHaveAttribute(
      'href',
      'https://g.page/r/noord/review',
    );
  });

  it('shows an earlier review with the restaurant’s reply', async () => {
    fakeApi({
      [VIEW]: () =>
        ok(
          page({
            allowed: false,
            review: { score: 5, liked: ['service'], disliked: [], body: 'Top!', reply: 'Tot snel!' },
          }),
        ),
    });
    renderPublic(`/manage/${TOKEN}/review`);
    expect(await screen.findByRole('heading', { name: 'Jouw review', level: 1 })).toBeVisible();
    expect(screen.getByText('Reactie van Restaurant Noord')).toBeVisible();
    expect(screen.getByText('Tot snel!')).toBeVisible();
  });

  it('before the visit is over it says so and offers no form', async () => {
    fakeApi({ [VIEW]: () => ok(page({ allowed: false })) });
    renderPublic(`/manage/${TOKEN}/review`);
    expect(await screen.findByText('Je kunt een review achterlaten zodra je bezoek voorbij is.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Review versturen' })).toBeNull();
  });

  it('an unknown link says it does not work', async () => {
    fakeApi({ [VIEW]: () => error(404, 'NOT_FOUND') });
    renderPublic(`/manage/${TOKEN}/review`);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Deze link werkt niet' })).toBeVisible());
  });
});
