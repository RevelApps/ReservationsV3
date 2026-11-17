import type { DayStatus, Locale } from '@guestit/contracts';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDays, formatBusinessDate, localeTag } from '../../lib/i18n';

interface Props {
  /** YYYY-MM of the month shown. */
  month: string;
  /** The status of every date of the month (from the server); missing while loading. */
  statuses: Record<string, DayStatus> | undefined;
  selected: string | null;
  onSelect: (date: string) => void;
  /** Moves the calendar by whole months; the page keeps it within today's month and the horizon. */
  onMonth: (step: -1 | 1) => void;
  canPrevious: boolean;
  canNext: boolean;
}

/** A guest can pick a bookable date, or a full one to see the alternatives (HQ-007); not a closed or past one. */
export const selectable = (status: DayStatus | undefined) => status === 'bookable' || status === 'full';

const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/**
 * The month calendar of the booking page (block B37; the prototype's
 * gKalender): one button per date with its status in the accessible name,
 * arrow keys move between dates (one roving tab stop) and page across the
 * month boundary. Statuses come only from the server (MonthAvailability).
 */
export function Calendar({ month, statuses, selected, onSelect, onMonth, canPrevious, canNext }: Props) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const grid = useRef<HTMLDivElement>(null);
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const [y, m] = month.split('-').map(Number) as [number, number];
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dates = Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  // Monday first: the weekday of the 1st, 0 = Monday.
  const offset = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const tabStop =
    (focusDate && dates.includes(focusDate) ? focusDate : null) ??
    (selected && dates.includes(selected) ? selected : null) ??
    dates.find((d) => statuses?.[d] === 'bookable') ??
    dates[0]!;

  // After paging with the keyboard, the focus follows to the new month's date.
  useEffect(() => {
    if (!focusDate || !dates.includes(focusDate)) return;
    grid.current?.querySelector<HTMLButtonElement>(`[data-date="${focusDate}"]`)?.focus();
  }, [focusDate, month]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const step = ARROWS[event.key];
    if (!step) return;
    event.preventDefault();
    const target = addDays(date, step);
    if (target.slice(0, 7) < month && !canPrevious) return;
    if (target.slice(0, 7) > month && !canNext) return;
    if (target.slice(0, 7) !== month) onMonth(target.slice(0, 7) < month ? -1 : 1);
    setFocusDate(target);
  };

  const title = new Intl.DateTimeFormat(localeTag(locale), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
  // 2024-01-01 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(localeTag(locale), { weekday: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2024, 0, 1 + i)),
    ),
  );

  return (
    <div className="pub-cal" role="group" aria-label={t('pub.calendar.label')}>
      <div className="pub-cal-nav">
        <button
          type="button"
          className="pub-cal-arrow"
          aria-label={t('pub.calendar.previous')}
          disabled={!canPrevious}
          onClick={() => onMonth(-1)}
        >
          ‹
        </button>
        <b aria-live="polite">{title}</b>
        <button
          type="button"
          className="pub-cal-arrow"
          aria-label={t('pub.calendar.next')}
          disabled={!canNext}
          onClick={() => onMonth(1)}
        >
          ›
        </button>
      </div>
      <div className="pub-cal-grid" ref={grid}>
        {weekdays.map((day) => (
          <span key={day} className="pub-cal-wd" aria-hidden="true">
            {day}
          </span>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <span key={`pad-${i}`} aria-hidden="true" />
        ))}
        {dates.map((date) => {
          const status = statuses?.[date];
          const canPick = selectable(status);
          return (
            <button
              key={date}
              type="button"
              data-date={date}
              data-status={status ?? 'loading'}
              className={`pub-day${selected === date ? ' on' : ''}`}
              aria-pressed={selected === date}
              aria-disabled={!canPick}
              tabIndex={date === tabStop ? 0 : -1}
              aria-label={`${formatBusinessDate(date, locale)}${status ? `, ${t(`pub.calendar.day.${status}`)}` : ''}`}
              onKeyDown={(event) => onKey(event, date)}
              onFocus={() => setFocusDate(date)}
              onClick={() => canPick && onSelect(date)}
            >
              {Number(date.slice(8))}
            </button>
          );
        })}
      </div>
      <p className="pub-cal-legend" aria-hidden="true">
        <span>
          <s>{t('pub.calendar.legendFull')}</s>
        </span>
        <span className="pub-dim">{t('pub.calendar.legendOff')}</span>
      </p>
    </div>
  );
}
