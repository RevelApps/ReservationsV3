import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeApi, ok } from '../../test/harness';
import { day, manageView, month, publicLocation, renderPublic, SLUG, slot, TODAY } from '../../test/public-kit';

// DR-191 (2): the opening hours a restaurant shows its guests, on the booking
// page and on the guest's reservation page. Information only: the times to
// book still come from the availability.

const BOOK = `/public/book/${SLUG}`;
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const HOURS = [
  { weekday: 2, opens: '12:00', closes: '15:00', closesNextDay: false },
  { weekday: 5, opens: '18:00', closes: '23:00', closesNextDay: false },
  { weekday: 5, opens: '23:00', closes: '03:00', closesNextDay: true },
  { weekday: 6, opens: '17:00', closes: '00:00', closesNextDay: true },
];

beforeEach(() => {
  window.localStorage.clear();
});

describe('opening hours for guests (DR-191 (2))', () => {
  it('the booking page lists the week: closed days, several blocks a day, a block past midnight', async () => {
    fakeApi({
      [`GET ${BOOK}`]: () => ok(publicLocation({ openingHours: HOURS })),
      [`GET ${BOOK}/availability/month`]: () => ok(month(2)),
      [`GET ${BOOK}/availability`]: () => ok(day(TODAY, 2, [slot('19:00')])),
    });
    renderPublic(`/book/${SLUG}`);
    const hours = await screen.findByTestId('opening-hours');
    expect(within(hours).getByText('Openingstijden')).toBeInTheDocument();
    const row = (name: string) => within(hours).getByText(name).closest('div')!;
    expect(row('maandag')).toHaveTextContent('Gesloten');
    expect(row('dinsdag')).toHaveTextContent('12:00–15:00');
    expect(row('vrijdag')).toHaveTextContent('18:00–23:00, 23:00–03:00 (volgende dag)');
    // Closing at midnight is not "the next day".
    expect(row('zaterdag')).toHaveTextContent('17:00–00:00');
    expect(row('zaterdag')).not.toHaveTextContent('volgende dag');
    expect(hours).toHaveTextContent('De tijden om te reserveren kunnen afwijken van de openingstijden.');
    // The times to book still come from the availability.
    expect(await screen.findByRole('button', { name: '19:00' })).toBeInTheDocument();
  });

  it('shows nothing while no opening hours are entered', async () => {
    fakeApi({
      [`GET ${BOOK}`]: () => ok(publicLocation()),
      [`GET ${BOOK}/availability/month`]: () => ok(month(2)),
      [`GET ${BOOK}/availability`]: () => ok(day(TODAY, 2, [slot('19:00')])),
    });
    renderPublic(`/book/${SLUG}`);
    await screen.findByRole('button', { name: '19:00' });
    expect(screen.queryByTestId('opening-hours')).not.toBeInTheDocument();
  });

  it('the guest’s reservation page shows them too', async () => {
    const view = manageView();
    fakeApi({
      [`GET /manage/${TOKEN}`]: () => ok({ ...view, location: { ...view.location, openingHours: HOURS } }),
    });
    renderPublic(`/manage/${TOKEN}`);
    const hours = await screen.findByTestId('opening-hours');
    expect(within(hours).getByText('dinsdag').closest('div')!).toHaveTextContent('12:00–15:00');
  });
});
