import type { DayStatus } from '@guestit/contracts';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../lib/i18n';
import { fakeApi, ok } from '../../test/harness';
import { day, month as monthAnswer, publicLocation, renderPublic, SLUG, slot, TODAY } from '../../test/public-kit';
import { DateRow, type RowPlace } from './DateRow';

// Block B37: the dates of the first step in one row that the guest swipes. jsdom lays nothing out, so a day is
// 50 px here and a swipe is the scrolling the browser reports; e2e/public-booking.e2e.ts swipes with a finger.

const WIDTH = 50;
const dates = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10));

beforeEach(() => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return this.className === 'pub-week' ? 7 * WIDTH : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return this.className === 'pub-wday' ? Array.from(this.parentElement!.children).indexOf(this) * WIDTH : 0;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const row = () => screen.getByRole('group', { name: 'Datum' });
const dayOf = (date: string) => row().querySelector<HTMLButtonElement>(`[data-date="${date}"]`)!;
const month = () => screen.getByRole('button', { name: /^Kalender openen, / }).textContent;
const next = () => screen.getByRole('button', { name: 'Volgende week' });
const previous = () => screen.getByRole('button', { name: 'Vorige week' });

/** The row under a finger: it passes some days on the way and stands still at `first`. */
function swipeTo(first: number, passing: number[] = []) {
  for (const at of [...passing, first]) {
    row().scrollLeft = at * WIDTH;
    fireEvent.scroll(row());
  }
}
const comesToRest = () => act(() => vi.advanceTimersByTime(300));

function show(closed: string[] = []) {
  const spies = { onPick: vi.fn(), onCalendar: vi.fn(), onBrowse: vi.fn() };
  const placeRef: { current: RowPlace | null } = { current: null };
  const statuses = Object.fromEntries(
    dates.map((date): [string, DayStatus] => [date, closed.includes(date) ? 'closed' : 'bookable']),
  );
  const i18n = createI18n('nl');
  const ui = (value: string | null, offered: string[] = dates) => (
    <I18nextProvider i18n={i18n}>
      <DateRow dates={offered} statuses={statuses} value={value} placeRef={placeRef} {...spies} />
    </I18nextProvider>
  );
  vi.useFakeTimers();
  const view = render(ui(dates[0]!));
  return {
    ...spies,
    placeRef,
    update: (value: string | null, offered?: string[]) => view.rerender(ui(value, offered)),
    /** The guest went to the calendar or a next step, and comes back. */
    comeBack: (value: string | null) => {
      view.unmount();
      render(ui(value));
    },
  };
}

describe('the dates in one row', () => {
  it('a swipe moves the row and the month above it; it chooses nothing and is reported once', () => {
    const { onPick, onBrowse } = show();
    expect(month()).toBe('november 2026');
    swipeTo(14, [3, 9]);
    expect(month()).toBe('december 2026');
    // Not while the row still moves.
    expect(onBrowse).not.toHaveBeenCalled();
    comesToRest();
    expect(onBrowse).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
    expect(dayOf(dates[0]!)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(dayOf(dates[16]!));
    expect(onPick).toHaveBeenCalledExactlyOnceWith(dates[16]);
  });

  it('an arrow right after a swipe goes on from where the row is, also the first time', () => {
    show();
    swipeTo(10);
    fireEvent.click(next());
    expect(row().scrollLeft).toBe(17 * WIDTH);
  });

  it('the arrows page a week, two quick clicks two, and stop at both ends', () => {
    const { onBrowse } = show();
    expect(previous()).toBeDisabled();
    fireEvent.click(next());
    fireEvent.click(next());
    expect(row().scrollLeft).toBe(14 * WIDTH);
    // The scrolling an arrow causes is not taken for a swipe of the guest.
    fireEvent.scroll(row());
    comesToRest();
    expect(onBrowse).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 3; i++) fireEvent.click(next());
    expect(row().scrollLeft).toBe((dates.length - 7) * WIDTH);
    expect(next()).toBeDisabled();
    expect(month()).toBe('december 2026');
  });

  it('an arrow glides there: the month follows on the way, and its own gliding is not reported as a swipe', () => {
    const scrollTo = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollTo', { configurable: true, value: scrollTo });
    try {
      const { onBrowse } = show();
      fireEvent.click(next());
      expect(scrollTo).toHaveBeenLastCalledWith({ left: 7 * WIDTH, behavior: 'smooth' });
      // A second click on the way goes on from the week the row is heading for.
      swipeTo(2);
      fireEvent.click(next());
      expect(scrollTo).toHaveBeenLastCalledWith({ left: 14 * WIDTH, behavior: 'smooth' });
      swipeTo(14, [6, 11]);
      expect(month()).toBe('december 2026');
      comesToRest();
      expect(onBrowse).toHaveBeenCalledTimes(2);
      // The next movement is the guest's own again; an arrow right after it goes on from where the row is.
      swipeTo(9);
      comesToRest();
      expect(onBrowse).toHaveBeenCalledTimes(3);
      swipeTo(4);
      fireEvent.click(next());
      expect(scrollTo).toHaveBeenLastCalledWith({ left: 11 * WIDTH, behavior: 'smooth' });
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollTo');
    }
  });

  it('the calendar opens at the month in view, once the chosen day is out of sight', () => {
    const { onCalendar } = show();
    const open = () => fireEvent.click(screen.getByRole('button', { name: /^Kalender openen, / }));
    open();
    expect(onCalendar).toHaveBeenLastCalledWith(null);
    swipeTo(14);
    open();
    expect(onCalendar).toHaveBeenLastCalledWith('2026-12');
  });

  it('stands where the guest left it after the calendar or a next step', () => {
    const { comeBack } = show();
    swipeTo(14);
    comesToRest();
    comeBack(dates[0]!);
    expect(row().scrollLeft).toBe(14 * WIDTH);
    expect(month()).toBe('december 2026');
  });

  it('brings a date from the calendar into view, and does not move for one that already is', () => {
    const { placeRef, update } = show();
    // As the page does when a date is chosen.
    const choose = (index: number) => {
      placeRef.current = null;
      update(dates[index]!);
    };
    choose(4);
    expect(row().scrollLeft).toBe(0);
    choose(7);
    expect(row().scrollLeft).toBe(WIDTH);
    choose(24);
    expect(row().scrollLeft).toBe(21 * WIDTH);
  });

  it('is one tab stop on a day in view; the arrow keys pass a closed day', () => {
    const { onPick } = show([dates[1]!, dates[14]!]);
    const stops = () => Array.from(row().children).filter((element) => (element as HTMLElement).tabIndex === 0);
    expect(stops()).toEqual([dayOf(dates[0]!)]);
    act(() => dayOf(dates[0]!).focus());
    fireEvent.keyDown(dayOf(dates[0]!), { key: 'ArrowRight' });
    expect(dayOf(dates[2]!)).toHaveFocus();
    expect(stops()).toEqual([dayOf(dates[2]!)]);
    // At the edge the next day comes in.
    act(() => dayOf(dates[6]!).focus());
    fireEvent.keyDown(dayOf(dates[6]!), { key: 'ArrowRight' });
    expect(dayOf(dates[7]!)).toHaveFocus();
    expect(row().scrollLeft).toBe(WIDTH);
    // After a swipe the stop is the first day in view that can be chosen.
    swipeTo(14);
    comesToRest();
    expect(stops()).toEqual([dayOf(dates[15]!)]);
    expect(onPick).not.toHaveBeenCalled();
  });

  it('keeps a full week in view when fewer dates are on offer (a package that ends)', () => {
    const { update } = show();
    swipeTo(20);
    comesToRest();
    update(dates[0]!, dates.slice(0, 10));
    expect(row().scrollLeft).toBe(3 * WIDTH);
    expect(month()).toBe('november 2026');
    expect(next()).toBeDisabled();
  });
});

describe('the dates row on the booking page', () => {
  it('FEAT-039: a swipe as the first action starts the attempt, and the chosen date stays', async () => {
    const book = `/public/book/${SLUG}`;
    const events = `POST ${book}/attempt-events`;
    window.sessionStorage.clear();
    const { calls, count } = fakeApi({
      [`GET ${book}`]: () => ok(publicLocation({ measureAttempts: true })),
      [`GET ${book}/availability/month`]: () => ok(monthAnswer(2)),
      [`GET ${book}/availability`]: () => ok(day(TODAY, 2, [slot('18:30')])),
      [events]: () => ({ status: 204 }),
    });
    renderPublic(`/book/${SLUG}`);
    await waitFor(() => expect(dayOf(TODAY)).toHaveAttribute('aria-pressed', 'true'));
    await screen.findByRole('button', { name: '18:30' });
    // Looking at the widget is not an attempt.
    expect(count(events)).toBe(0);
    swipeTo(7);
    const kinds = () => calls.filter((call) => call.key === events).map((call) => (call.body as { kind: string }).kind);
    await waitFor(() => expect(kinds()).toContain('week_browsed'));
    expect(kinds()[0]).toBe('widget_opened');
    expect(kinds().filter((kind) => kind === 'week_browsed')).toHaveLength(1);
    expect(dayOf(TODAY)).toHaveAttribute('aria-pressed', 'true');
    window.sessionStorage.clear();
  });
});
