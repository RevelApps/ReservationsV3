import { focusManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { error, fakeApi, ok } from '../../test/harness';
import { manageView, renderPublic } from '../../test/public-kit';

// Block B37: the guest's manage page /manage/<token> (RES-013; register DR-67 b).
// The server decides whether a free cancellation is still possible.

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const VIEW = `GET /manage/${TOKEN}`;
const CANCEL = `POST /manage/${TOKEN}/cancel`;

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  focusManager.setFocused(undefined);
});

describe('the manage page', () => {
  it('shows the reservation and cancels it before the deadline; a double click is one cancellation (acceptance 6)', async () => {
    let release: () => void = () => undefined;
    const calls = fakeApi({
      [VIEW]: () => ok(manageView()),
      [CANCEL]: () =>
        new Promise((resolve) => {
          release = () => resolve(ok(manageView({ canCancel: false }, { bookingStatus: 'cancelled' })));
        }),
    });
    renderPublic(`/manage/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Je reservering', level: 1 })).toBeVisible();
    expect(screen.getByText('Sanne de Vries')).toBeVisible();
    expect(screen.getByText('woensdag 25 november 2026 · 19:00')).toBeVisible();
    // cancelUntil on the location's wall clock: 18:00 UTC = 19:00 in Amsterdam.
    expect(screen.getByText(/Gratis annuleren kan tot 24 nov 2026, 19:00/)).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Reservering annuleren' }));
    const yes = await screen.findByRole('button', { name: 'Ja, annuleren' });
    expect(yes).toHaveFocus();
    fireEvent.click(yes);
    fireEvent.click(yes);
    release();
    expect(
      await screen.findByText('Je reservering is geannuleerd. De tafel is weer vrij voor andere gasten.'),
    ).toBeVisible();
    expect(screen.getByText('Geannuleerd')).toBeVisible();
    expect(calls.count(CANCEL)).toBe(1);
  });

  it('keeping the reservation changes nothing', async () => {
    const calls = fakeApi({ [VIEW]: () => ok(manageView()) });
    renderPublic(`/manage/${TOKEN}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Reservering annuleren' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nee, behouden' }));
    expect(screen.getByRole('button', { name: 'Reservering annuleren' })).toBeVisible();
    expect(calls.count(CANCEL)).toBe(0);
  });

  it('after the deadline it shows the restaurant’s contact details instead of a cancel button', async () => {
    fakeApi({ [VIEW]: () => ok(manageView({ canCancel: false })) });
    renderPublic(`/manage/${TOKEN}`);
    expect(
      await screen.findByText(
        'Gratis online annuleren kon tot 24 nov 2026, 19:00. Neem contact op met het restaurant: 030 123 4567.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reservering annuleren' })).toBeNull();
  });

  it('late cancellation (ZC item 1): after the deadline the guest is warned it counts as late, and can still cancel', async () => {
    const calls = fakeApi({
      [VIEW]: () => ok(manageView({ canCancel: true, lateCancel: true })),
      [CANCEL]: () => ok(manageView({ canCancel: false, lateCancel: false }, { bookingStatus: 'cancelled' })),
    });
    renderPublic(`/manage/${TOKEN}`);
    expect(await screen.findByText(/De gratis annuleringstermijn is voorbij \(24 nov 2026, 19:00\)/)).toBeVisible();
    expect(screen.queryByText(/Gratis annuleren kan tot/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reservering annuleren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, annuleren' }));
    expect(
      await screen.findByText('Je reservering is geannuleerd. De tafel is weer vrij voor andere gasten.'),
    ).toBeVisible();
    expect(calls.count(CANCEL)).toBe(1);
    expect(calls.calls.find((c) => c.key === CANCEL)?.body).toEqual({ acceptLate: true });
  });

  it('late cancellation (ZC item 1, Codex): the deadline passing while the page is open asks the guest again, with the warning', async () => {
    let late = false;
    const calls = fakeApi({
      [VIEW]: () => ok(manageView(late ? { canCancel: true, lateCancel: true } : {})),
      [CANCEL]: (body) => {
        if (!(body as { acceptLate?: boolean }).acceptLate) {
          late = true;
          return error(409, 'LATE_CANCEL_NOT_CONFIRMED');
        }
        return ok(manageView({ canCancel: false, lateCancel: false }, { bookingStatus: 'cancelled' }));
      },
    });
    renderPublic(`/manage/${TOKEN}`);
    expect(await screen.findByText(/Gratis annuleren kan tot/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reservering annuleren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, annuleren' }));
    // Refused without the late confirmation: the fresh page warns, and nothing is cancelled yet.
    expect(await screen.findByText(/De gratis annuleringstermijn is voorbij \(24 nov 2026, 19:00\)/)).toBeVisible();
    expect(screen.queryByText('Je reservering is geannuleerd. De tafel is weer vrij voor andere gasten.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reservering annuleren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, annuleren' }));
    expect(
      await screen.findByText('Je reservering is geannuleerd. De tafel is weer vrij voor andere gasten.'),
    ).toBeVisible();
    expect(calls.calls.filter((c) => c.key === CANCEL).map((c) => c.body)).toEqual([{}, { acceptLate: true }]);
  });

  it('late cancellation (ZC item 1, Codex): a background refresh that makes it late closes the open confirmation', async () => {
    let late = false;
    const calls = fakeApi({
      [VIEW]: () => ok(manageView(late ? { canCancel: true, lateCancel: true } : {})),
      [CANCEL]: () => ok(manageView({ canCancel: false, lateCancel: false }, { bookingStatus: 'cancelled' })),
    });
    renderPublic(`/manage/${TOKEN}`);
    expect(await screen.findByText(/Gratis annuleren kan tot/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reservering annuleren' }));
    expect(await screen.findByRole('button', { name: 'Ja, annuleren' })).toBeVisible();
    // The guest leaves the tab and comes back after the deadline: the page refreshes in the background.
    late = true;
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(await screen.findByText(/De gratis annuleringstermijn is voorbij \(24 nov 2026, 19:00\)/)).toBeVisible();
    // The free-cancellation confirmation is gone; nothing was sent.
    expect(screen.queryByRole('button', { name: 'Ja, annuleren' })).toBeNull();
    expect(calls.count(CANCEL)).toBe(0);
    // Asked again, now with the warning in view, the guest confirms the late cancellation.
    fireEvent.click(screen.getByRole('button', { name: 'Reservering annuleren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, annuleren' }));
    expect(
      await screen.findByText('Je reservering is geannuleerd. De tafel is weer vrij voor andere gasten.'),
    ).toBeVisible();
    expect(calls.calls.filter((c) => c.key === CANCEL).map((c) => c.body)).toEqual([{ acceptLate: true }]);
  });

  it('the deadline passing while the page is open: the fresh state replaces the button', async () => {
    let cancelled = false;
    fakeApi({
      [VIEW]: () => ok(manageView(cancelled ? { canCancel: false } : {})),
      [CANCEL]: () => {
        cancelled = true;
        return error(409, 'CANCEL_WINDOW_CLOSED');
      },
    });
    renderPublic(`/manage/${TOKEN}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Reservering annuleren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, annuleren' }));
    expect(await screen.findByText(/Gratis online annuleren kon tot/)).toBeVisible();
  });

  it('a no-show or a guest who arrived cannot cancel online', async () => {
    fakeApi({ [VIEW]: () => ok(manageView({ canCancel: false }, { bookingStatus: 'no_show' })) });
    renderPublic(`/manage/${TOKEN}`);
    expect(await screen.findByText(/Deze reservering kan niet meer online worden geannuleerd/)).toBeVisible();
    expect(screen.getByText('Niet verschenen')).toBeVisible();
  });

  it('an unknown link and an expired link are explained', async () => {
    fakeApi({ [VIEW]: () => error(404, 'NOT_FOUND') });
    const first = renderPublic(`/manage/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Deze link werkt niet' })).toBeVisible();
    first.unmount();
    fakeApi({
      [VIEW]: () => ({
        status: 410,
        body: { error: { type: 'not_found', code: 'MANAGE_LINK_EXPIRED', message: 'x' } },
      }),
    });
    renderPublic(`/manage/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Deze link is verlopen' })).toBeVisible();
  });

  it('opens in the language of the booking unless this browser chose one', async () => {
    fakeApi({ [VIEW]: () => ok(manageView({}, { language: 'en' })) });
    renderPublic(`/manage/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Your reservation', level: 1 })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cancel reservation' })).toBeVisible();
  });
});

describe('a time proposed by the restaurant on the manage page (ZC item 6)', () => {
  const ACCEPT = `POST /manage/${TOKEN}/proposal/accept`;
  const proposed = () => manageView({ proposal: { date: '2026-11-26', time: '20:00' } }, { bookingStatus: 'request' });

  // The zone with room filled up before the guest accepted (409), or none has room (422): the request stays
  // open and the page says so in the guest's language, with the restaurant's phone.
  it.each([
    ['409 CAPACITY_CHANGED', () => error(409, 'CAPACITY_CHANGED', [{ field: 'zoneId', code: 'zone-cap' }])],
    ['422 no-zone', () => error(422, 'VALIDATION_FAILED', [{ field: 'zoneId', code: 'no-zone' }])],
  ])('no zone has room any more (%s): a clear message, no confirmation', async (_name, answer) => {
    const calls = fakeApi({ [VIEW]: () => ok(proposed()), [ACCEPT]: answer });
    renderPublic(`/manage/${TOKEN}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, dit tijdstip bevestigen' }));
    expect(
      await screen.findByText(
        'Dit voorstel kan niet meer bevestigd worden. Neem contact op met het restaurant: 030 123 4567.',
      ),
    ).toBeVisible();
    expect(calls.count(ACCEPT)).toBe(1);
    expect(screen.queryByText('Bevestigd')).toBeNull();
  });

  // Codex (ZC item 6): staff locked the table meanwhile. The guest gets a generic 409 and the fresh state no
  // longer shows the proposal; the page still says it cannot be confirmed, with the restaurant's phone.
  it('the proposal is gone after a generic 409: the message stays, the request stays open', async () => {
    let views = 0;
    const calls = fakeApi({
      [VIEW]: () => ok((views += 1) === 1 ? proposed() : manageView({ proposal: null }, { bookingStatus: 'request' })),
      [ACCEPT]: () => error(409, 'NO_PROPOSAL'),
    });
    renderPublic(`/manage/${TOKEN}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, dit tijdstip bevestigen' }));
    // The fresh state, fetched after the 409, no longer holds the proposal.
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Voorstel van het restaurant' })).toBeNull());
    expect(screen.queryByText('Ja, dit tijdstip bevestigen')).toBeNull();
    expect(views).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText(
        'Dit voorstel kan niet meer bevestigd worden. Neem contact op met het restaurant: 030 123 4567.',
      ),
    ).toBeVisible();
    expect(calls.count(ACCEPT)).toBe(1);
    expect(screen.queryByText(/lock|vergrendel/i)).toBeNull();
  });

  // Codex (ZC item 6): a failed acceptance's note does not outlive a cancellation.
  it('a failed acceptance, then a cancellation: only the cancellation is shown', async () => {
    fakeApi({
      [VIEW]: () => ok(proposed()),
      [ACCEPT]: () => error(409, 'NO_PROPOSAL'),
      [CANCEL]: () => ok(manageView({ canCancel: false, proposal: null }, { bookingStatus: 'cancelled' })),
    });
    renderPublic(`/manage/${TOKEN}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, dit tijdstip bevestigen' }));
    const failed = 'Dit voorstel kan niet meer bevestigd worden. Neem contact op met het restaurant: 030 123 4567.';
    expect(await screen.findByText(failed)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reservering annuleren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, annuleren' }));
    expect(
      await screen.findByText('Je reservering is geannuleerd. De tafel is weer vrij voor andere gasten.'),
    ).toBeVisible();
    expect(screen.queryByText(failed)).toBeNull();
  });
});

describe('the reservation type on the manage page (block B29; decision B13)', () => {
  it('names the type when the reservation has one, and shows no row otherwise', async () => {
    fakeApi({ [VIEW]: () => ok(manageView({}, { reservationType: 'High Wine' })) });
    const { unmount } = renderPublic(`/manage/${TOKEN}`);
    expect(await screen.findByText('High Wine')).toBeVisible();
    expect(screen.getByText('Waarvoor')).toBeVisible();
    unmount();
    fakeApi({ [VIEW]: () => ok(manageView({}, { reservationType: 'High Wine', language: 'en' })) });
    const english = renderPublic(`/manage/${TOKEN}`, 'en');
    expect(await screen.findByText('Booked for')).toBeVisible();
    expect(screen.getByText('High Wine')).toBeVisible();
    english.unmount();
    fakeApi({ [VIEW]: () => ok(manageView()) });
    renderPublic(`/manage/${TOKEN}`);
    await screen.findByRole('heading', { name: 'Je reservering', level: 1 });
    expect(screen.queryByText('Waarvoor')).toBeNull();
  });
});
