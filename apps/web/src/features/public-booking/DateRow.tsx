import type { DayStatus, Locale } from '@guestit/contracts';
import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBusinessDate } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { selectable } from './Calendar';

/** The days in full view at once. */
const DAYS = 7;
/** The row has come to rest when it stands still this long (not every browser has `scrollend`). */
const REST_MS = 140;

/** Where the row stands: its first day in view, and whether the guest went there to look around. */
export interface RowPlace {
  first: number;
  browsing: boolean;
}

interface Props {
  /** Every date on offer, today first. */
  dates: readonly string[];
  statuses: Record<string, DayStatus> | undefined;
  /** The chosen date; null while there is none. */
  value: string | null;
  /** Kept by the page, because the row leaves the screen with the calendar and every step; null follows `value`. */
  placeRef: RefObject<RowPlace | null>;
  onPick: (date: string) => void;
  /** Opens the month calendar at this month; null leaves it at the chosen date. */
  onCalendar: (month: string | null) => void;
  /** The guest looked at other dates: a swipe, or an arrow. */
  onBrowse: () => void;
}

function formatDay(date: string, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`))
    .replace(/\./g, '');
}

/** "december 2026", or both months (and years) when the week crosses a boundary. */
export function weekLabel(first: string, last: string, locale: string): string {
  if (first.slice(0, 7) === last.slice(0, 7)) return formatDay(first, locale, { month: 'long', year: 'numeric' });
  const end = formatDay(last, locale, { month: 'short', year: 'numeric' });
  return first.slice(0, 4) === last.slice(0, 4)
    ? `${formatDay(first, locale, { month: 'short' })} – ${end}`
    : `${formatDay(first, locale, { month: 'short', year: 'numeric' })} – ${end}`;
}

/**
 * The first day to show so this one is in view: nothing moves when it already is, a day at the edge comes in
 * whole, and one further away comes to the middle.
 */
function firstFor(day: number, first: number | null): number {
  if (first !== null) {
    if (day < 0 || (day >= first && day < first + DAYS)) return first;
    if (day === first - 1) return day;
    if (day === first + DAYS) return first + 1;
  }
  return day < DAYS ? 0 : day - 3;
}

/** Where a day starts, in layout pixels (the widget editor draws the page scaled); null without a layout. */
function leftOf(row: HTMLElement | null, index: number): number | null {
  const start = row?.firstElementChild as HTMLElement | null | undefined;
  const day = row?.children[index] as HTMLElement | undefined;
  return row?.clientWidth && start && day ? day.offsetLeft - start.offsetLeft : null;
}

const still = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The dates of the first step in one row, seven in view. On a touch screen the guest swipes it, with the edge of
 * the next day showing that there is more; the arrows are for a mouse (styles/public.css). A tap chooses, a swipe
 * never does, and only the row itself moves, never the page. The month above follows the days in view.
 */
export function DateRow({ dates, statuses, value, placeRef, onPick, onCalendar, onBrowse }: Props) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const row = useRef<HTMLDivElement>(null);
  const chosen = value ? dates.indexOf(value) : -1;
  const within = (index: number) => Math.min(Math.max(0, index), Math.max(0, dates.length - DAYS));

  // The first day in view while the row moves (the month, the arrows), and where it came to rest (the tab stop).
  const [first, setFirst] = useState(0);
  const [rest, setRest] = useState(0);
  const [focused, setFocused] = useState(-1);
  const at = useRef(0);
  const rested = useRef(0);
  // Where the page itself sends the row, so that movement is not taken for the guest's.
  const goal = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const placed = useRef(false);

  const settle = () => {
    const sent = goal.current;
    goal.current = null;
    setRest(at.current);
    if (at.current === rested.current) return;
    rested.current = at.current;
    if (at.current === sent) return;
    placeRef.current = { first: at.current, browsing: true };
    onBrowse();
  };

  const move = (to: number, smooth: boolean) => {
    const box = row.current;
    const left = leftOf(box, to);
    if (box && left !== null && smooth && !still() && typeof box.scrollTo === 'function') {
      // Already there: no scrolling follows, so there is nothing to wait for.
      goal.current = Math.abs(box.scrollLeft - left) < 1 ? null : to;
      box.scrollTo({ left, behavior: 'smooth' });
      return;
    }
    goal.current = null;
    if (box && left !== null) box.scrollLeft = left;
    at.current = to;
    rested.current = to;
    setFirst(to);
    setRest(to);
  };

  // The chosen date is in view, also when the row comes back; where the guest is looking around stays as it is.
  useLayoutEffect(() => {
    const kept = placeRef.current;
    const from = kept?.first ?? (placed.current ? at.current : null);
    const to = within(kept?.browsing ? kept.first : firstFor(chosen, from));
    if (from === null || to !== (goal.current ?? at.current)) move(to, placed.current);
    placeRef.current = { first: to, browsing: kept?.browsing ?? false };
    if (chosen >= 0) placed.current = true;
  }, [chosen, dates.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // The row takes its place once it has a width: the panel can load while it is shut, and a phone can be turned.
  useEffect(() => {
    const box = row.current;
    if (!box || typeof ResizeObserver !== 'function') return;
    let width = box.clientWidth;
    const observer = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      const left = leftOf(box, goal.current ?? at.current);
      if (left !== null) box.scrollLeft = left;
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const onScroll = () => {
    const box = row.current;
    const all = leftOf(box, dates.length - 1);
    if (!box || !all) return;
    at.current = within(Math.round(box.scrollLeft / (all / (dates.length - 1))));
    setFirst(at.current);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(settle, REST_MS);
  };

  const browse = (days: number) => {
    const to = within((goal.current ?? at.current) + days);
    placeRef.current = { first: to, browsing: true };
    move(to, true);
    onBrowse();
  };

  // Tappable while the month loads; only a known closed, past or outside day is shut.
  const pickable = (index: number) => {
    const status = statuses?.[dates[index]!];
    return status === undefined || selectable(status);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step || !row.current || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    let index = Array.from(row.current.children).indexOf(event.target as Element) + step;
    while (index >= 0 && index < dates.length && !pickable(index)) index += step;
    if (index < 0 || index >= dates.length) return;
    (row.current.children[index] as HTMLElement).focus({ preventScroll: true });
    const to = within(firstFor(index, goal.current ?? at.current));
    placeRef.current = { first: to, browsing: true };
    if (to !== (goal.current ?? at.current)) move(to, true);
  };

  // One tab stop for the whole row, always on a day in view that can be chosen; the arrow keys do the rest.
  const canStop = (index: number) => index >= rest && index < rest + DAYS && pickable(index);
  const next = dates.findIndex((_, index) => index >= rest && pickable(index));
  const stop = canStop(focused)
    ? focused
    : canStop(chosen)
      ? chosen
      : next >= 0
        ? next
        : dates.findIndex((_, index) => pickable(index));

  // Not drawn again while the row moves: only the month and the arrows follow a swipe.
  const days = useMemo(
    () =>
      dates.map((date, index) => {
        const status = statuses?.[date];
        return (
          <button
            key={date}
            type="button"
            className="pub-wday"
            data-date={date}
            data-status={status ?? 'loading'}
            aria-pressed={date === value}
            disabled={status !== undefined && !selectable(status)}
            tabIndex={index === stop ? 0 : -1}
            aria-label={`${formatBusinessDate(date, locale)}${
              status && status !== 'bookable' ? `, ${t(`pub.calendar.day.${status}`)}` : ''
            }`}
            onFocus={() => setFocused(index)}
            onClick={() => onPick(date)}
          >
            <small>{formatDay(date, locale, { weekday: 'short' })}</small>
            <b>{Number(date.slice(8))}</b>
            {status === 'full' ? <i>{t('pub.week.full')}</i> : null}
          </button>
        );
      }),
    [dates, statuses, value, stop, locale, t, onPick],
  );

  const from = within(first);
  const month = dates.length ? weekLabel(dates[from]!, dates[Math.min(from + DAYS, dates.length) - 1]!, locale) : '';
  return (
    <>
      <div className="pub-dayhead">
        <button
          type="button"
          className="pub-monthbtn"
          aria-label={t('pub.week.open', { month })}
          onClick={() => {
            // The calendar opens at the month the guest is looking at.
            const seen = chosen >= at.current && chosen < at.current + DAYS;
            onCalendar(seen ? null : (dates[Math.min(at.current + 3, dates.length - 1)]?.slice(0, 7) ?? null));
          }}
        >
          <Icon name="cal" />
          <span>{month}</span>
          <Icon name="chev" />
        </button>
        <span className="pub-weeknav">
          <button type="button" aria-label={t('pub.week.previous')} disabled={from === 0} onClick={() => browse(-DAYS)}>
            <Icon name="left" />
          </button>
          <button
            type="button"
            aria-label={t('pub.week.next')}
            disabled={from + DAYS >= dates.length}
            onClick={() => browse(DAYS)}
          >
            <Icon name="right" />
          </button>
        </span>
      </div>
      <div
        ref={row}
        className="pub-week"
        role="group"
        aria-label={t('pub.date.label')}
        onScroll={onScroll}
        onKeyDown={onKey}
      >
        {days}
      </div>
    </>
  );
}
