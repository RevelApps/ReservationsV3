import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { error, fakeApi, ok } from '../../test/harness';
import { day, manageView, month, renderPublic, slot } from '../../test/public-kit';

// FEAT-022 item 4 (register DR-147, DR-159): the guest changes date, time and
// party size on the manage page; the server checks the change. The e-mail's
// Change button opens this section (#change), its Cancel button brings the
// guest to the cancel button (#cancel), which still asks first.

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const BASE = `/manage/${TOKEN}`;

beforeEach(() => window.localStorage.clear());
afterEach(() => window.history.replaceState(null, '', '/'));

const handlers = (overrides = {}) => ({
  [`GET ${BASE}`]: () => ok(manageView({ canChange: true })),
  [`GET ${BASE}/availability/month`]: () => ok(month(2)),
  [`GET ${BASE}/availability`]: () => ok(day('2026-11-25', 2, [slot('18:30'), slot('19:00'), slot('20:00')])),
  ...overrides,
});

describe('the guest changes their booking (FEAT-022)', () => {
  it('chooses a new time and confirms; the page shows the new booking and says an e-mail follows', async () => {
    const calls = fakeApi(
      handlers({
        [`POST ${BASE}/change`]: () => ok(manageView({ canChange: true }, { time: '20:00' })),
      }),
    );
    renderPublic(BASE);
    const section = await screen.findByRole('region', { name: 'Reservering wijzigen' });
    fireEvent.click(within(section).getByRole('button', { name: 'Datum, tijd of aantal wijzigen' }));
    const times = await within(section).findByRole('group', { name: /Nieuwe tijd op woensdag 25 november 2026/ });
    const confirm = within(section).getByRole('button', { name: 'Wijziging bevestigen' });
    expect(confirm).toBeDisabled();
    // The current time is no change.
    fireEvent.click(within(times).getByRole('button', { name: '19:00' }));
    expect(confirm).toBeDisabled();
    fireEvent.click(within(times).getByRole('button', { name: '20:00' }));
    expect(within(section).getByText('Nieuw: woensdag 25 november 2026 · 20:00, 2 gasten.')).toBeVisible();
    fireEvent.click(confirm);
    expect(await screen.findByText(/Je reservering is gewijzigd/)).toBeVisible();
    expect(screen.getByText('woensdag 25 november 2026 · 20:00')).toBeVisible();
    const sent = calls.calls.filter((c) => c.key === `POST ${BASE}/change`);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({ date: '2026-11-25', time: '20:00', partySize: 2 });
    expect(sent[0]!.headers?.['Idempotency-Key']).toBeTruthy();
  });

  it('a time taken in the meantime says so and offers the fresh times', async () => {
    const calls = fakeApi(handlers({ [`POST ${BASE}/change`]: () => error(409, 'CAPACITY_CHANGED') }));
    renderPublic(BASE);
    const section = await screen.findByRole('region', { name: 'Reservering wijzigen' });
    fireEvent.click(within(section).getByRole('button', { name: 'Datum, tijd of aantal wijzigen' }));
    fireEvent.click(await within(section).findByRole('button', { name: '18:30' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Wijziging bevestigen' }));
    expect(await within(section).findByRole('alert')).toHaveTextContent('Deze tijd is net niet meer beschikbaar');
    await waitFor(() => expect(calls.count(`GET ${BASE}/availability`)).toBeGreaterThan(1));
  });

  it('the party size is limited to the online maximum', async () => {
    fakeApi(handlers({ [`GET ${BASE}`]: () => ok(manageView({ canChange: true, maxPartySize: 3 })) }));
    renderPublic(BASE);
    const section = await screen.findByRole('region', { name: 'Reservering wijzigen' });
    fireEvent.click(within(section).getByRole('button', { name: 'Datum, tijd of aantal wijzigen' }));
    const more = within(section).getByRole('button', { name: 'Eén gast meer' });
    fireEvent.click(more);
    expect(more).toBeDisabled();
  });

  it('without canChange there is no change section; the cancel part is unchanged', async () => {
    fakeApi({ [`GET ${BASE}`]: () => ok(manageView()) });
    renderPublic(BASE);
    expect(await screen.findByRole('button', { name: 'Reservering annuleren' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Reservering wijzigen' })).toBeNull();
  });

  it('#change from the e-mail opens the section with the focus on it; #cancel focuses the cancel button', async () => {
    fakeApi(handlers());
    window.history.replaceState(null, '', `${BASE}#change`);
    const first = renderPublic(BASE);
    const section = await screen.findByRole('region', { name: 'Reservering wijzigen' });
    expect(section).toHaveFocus();
    expect(within(section).getByRole('button', { name: 'Wijziging bevestigen' })).toBeInTheDocument();
    first.unmount();

    window.history.replaceState(null, '', `${BASE}#cancel`);
    renderPublic(BASE);
    const cancel = await screen.findByRole('button', { name: 'Reservering annuleren' });
    await waitFor(() => expect(cancel).toHaveFocus());
    // It still asks first.
    expect(screen.queryByRole('button', { name: 'Ja, annuleren' })).toBeNull();
  });
});
