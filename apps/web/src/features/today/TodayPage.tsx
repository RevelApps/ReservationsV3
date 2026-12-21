import type { Locale, TodayFigures } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate, formatBusinessDateShort, isBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon, type IconName } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { sampleDates, useStableWidth } from '../../ui/useStableWidth';
import { number, percent } from '../reports/format';
import { useFloor, useScope } from '../reservations/queries';
import { useReservationTypes, useReviews } from '../settings/queries';
import { DayCharts, OccupancyDetails, OccupancyThroughDay } from './TodayCharts';

/**
 * Today (FEAT-014 items 4–5, FEAT-017; register DR-144, DR-154), after the
 * handover-003 reference: a greeting, the date row with the Reservation
 * button always to the right of the date (only the plus on a phone), the
 * day's figures compared with the same weekday last week, and guests at the
 * table through the day.
 */
export function TodayPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { me, location } = useCurrent();
  const scope = useScope();
  const can = useCan();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const today = businessDate(new Date(), location.timezone);
  const requested = params.get('date');
  const date = isBusinessDate(requested) ? requested : today;
  const overview = useQuery({
    queryKey: ['reservations', scope.locationId, 'today', date],
    queryFn: () => api.today(scope, date),
  });
  const go = (next: string) => setParams(next === today ? {} : { date: next }, { replace: true });
  // FEAT-024 P7: the details card behind the Occupancy tile and the chart cards.
  const [details, setDetails] = useState(false);
  const detailsId = useId();
  const readable = can('reservation.read');
  const reviewSummary = useReviews(can('guest.read')).data?.summary;
  const dayList = useQuery({
    queryKey: ['reservations', scope.locationId, date],
    queryFn: () => api.reservations(scope, date),
    enabled: readable,
  });
  const week = useQuery({
    queryKey: ['reservations', scope.locationId, 'day-summary', today, addDays(today, 6)],
    queryFn: () => api.daySummary(scope, today, addDays(today, 6)),
    enabled: readable,
  });
  const thisDay = useQuery({
    queryKey: ['reservations', scope.locationId, 'day-summary', date, date],
    queryFn: () => api.daySummary(scope, date, date),
    enabled: readable && details,
  });
  const floor = useFloor(date);
  const typeData = useReservationTypes().data;
  const types = useMemo(
    () => new Map((typeData?.items ?? []).map((x) => [x.id, { name: x.name, colour: x.colour }])),
    [typeData],
  );
  const nowMinute =
    date === today
      ? (() => {
          const [h, m] = new Intl.DateTimeFormat('en-GB', {
            timeZone: location.timezone,
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          })
            .format(new Date())
            .split(':')
            .map(Number) as [number, number];
          return h * 60 + m;
        })()
      : null;
  const longFormat = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  const longOf = (d: string) => longFormat.format(new Date(`${d}T12:00:00Z`));
  const longDate = longOf(date);
  const samples = sampleDates(today);
  const dateBox = useStableWidth<HTMLLabelElement>({
    '.date-full': samples.map(longOf),
    '.date-short': samples.map((d) => formatBusinessDateShort(d, locale, today)),
  });
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: location.timezone, hour: '2-digit', hourCycle: 'h23' }).format(
      new Date(),
    ),
  );
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
  const firstName = me.user.name.split(/\s+/)[0] ?? me.user.name;
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(`${date}T12:00:00Z`));

  return (
    <div className="todaypage">
      <div className="todayhead">
        <div>
          <h1>{t(`today.greeting.${part}`, { name: firstName })}</h1>
          <p className="sub">{t('today.sub', { date: formatBusinessDate(date, locale) })}</p>
        </div>
        <div className="todaydate" role="group" aria-label={t('day.dateLabel')}>
          <button
            type="button"
            className="iconbtn"
            aria-label={t('day.previous')}
            onClick={() => go(addDays(date, -1))}
          >
            <Icon name="left" />
          </button>
          {/* FEAT-024 P7: the date (without the year, as the prototype) opens the browser's date picker. */}
          <label className="datebox datepick" ref={dateBox}>
            <Icon name="calendar" />
            <time dateTime={date} aria-live="polite">
              <span className="date-full">{longDate}</span>
              <span className="date-short" aria-hidden="true">
                {formatBusinessDateShort(date, locale, today)}
              </span>
            </time>
            <input
              type="date"
              aria-label={t('day.pick')}
              value={date}
              onChange={(e) => {
                if (isBusinessDate(e.target.value)) go(e.target.value);
              }}
            />
          </label>
          <button type="button" className="iconbtn" aria-label={t('day.next')} onClick={() => go(addDays(date, 1))}>
            <Icon name="right" />
          </button>
          {can('reservation.create') ? (
            <button
              type="button"
              className="btn-primary todaynew"
              aria-label={t('today.newReservation')}
              onClick={() => void navigate(`/l/${location.id}/reservations?date=${date}&r=new`)}
            >
              <span className="todaynew-label">{t('today.reservation')}</span>
              <Icon name="plus" />
            </button>
          ) : null}
        </div>
      </div>
      {overview.isPending ? (
        <LoadingState />
      ) : overview.error || !overview.data ? (
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <>
          <div className="todaygrid">
            <Figure
              icon="calendar"
              label={t('today.figures.day')}
              value={number(overview.data.figures.reservations, locale)}
              unit={t('today.figures.reservations')}
              compare={compare('relative', overview.data.figures, overview.data.previous, 'reservations')}
              weekday={weekday}
            />
            <Figure
              icon="users"
              label={t('today.figures.day')}
              value={number(overview.data.figures.guests, locale)}
              unit={t('today.figures.guests')}
              compare={compare('relative', overview.data.figures, overview.data.previous, 'guests')}
              weekday={weekday}
            />
            <Figure
              icon="pct"
              label={t('today.figures.occupancyLabel')}
              value={
                overview.data.figures.occupancy === null ? '–' : percent(overview.data.figures.occupancy, locale, 0)
              }
              unit={t('today.figures.occupancy')}
              compare={compare('points', overview.data.figures, overview.data.previous, 'occupancy')}
              weekday={weekday}
              toggle={
                readable ? { open: details, controls: detailsId, onToggle: () => setDetails((v) => !v) } : undefined
              }
            />
            <Figure
              icon="user"
              label={t('today.figures.noShowsLabel')}
              value={number(overview.data.figures.noShows, locale)}
              unit={t('today.figures.noShows')}
              compare={compare('count', overview.data.figures, overview.data.previous, 'noShows')}
              weekday={weekday}
              upIsBad
            />
            {/* The prototype's Reviews tile: the reviews guests left through the review request (DR-161 af). */}
            <Figure
              icon="star"
              label={t('today.figures.reviewsLabel')}
              value={reviewSummary?.average == null ? '–' : number(reviewSummary.average, locale, 1)}
              unit={
                reviewSummary?.count
                  ? t('today.figures.reviewsCount', { count: reviewSummary.count })
                  : t('today.figures.reviewsNone')
              }
              compare={null}
              weekday={weekday}
            />
          </div>
          {details && readable ? (
            <OccupancyDetails
              id={detailsId}
              title={t('today.occ.title', { date: longDate })}
              reservations={dayList.data?.items ?? []}
              floor={floor.data}
              services={thisDay.data?.items[0]?.services ?? []}
              types={types}
              nowMinute={nowMinute}
              onClose={() => setDetails(false)}
            />
          ) : null}
          <div className="dgrid">
            <OccupancyThroughDay byTime={overview.data.byTime} seats={overview.data.seats} locale={locale} />
            {readable ? (
              <DayCharts
                reservations={dayList.data?.items ?? []}
                week={week.data?.items}
                today={today}
                types={types}
                locale={locale}
              />
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

type Comparison = { kind: 'relative' | 'points' | 'count'; delta: number } | null;

/** The change against the same weekday last week; null (no line) when that day had no data (AC-4). */
function compare(
  kind: 'relative' | 'points' | 'count',
  now: TodayFigures,
  before: TodayFigures | null,
  key: keyof TodayFigures,
): Comparison {
  if (!before) return null;
  const a = now[key];
  const b = before[key];
  if (a === null || b === null) return null;
  if (kind === 'relative') return b === 0 ? null : { kind, delta: (a - b) / b };
  if (kind === 'points') return { kind, delta: Math.round((a - b) * 100) };
  return { kind, delta: a - b };
}

function Figure({
  icon,
  label,
  value,
  unit,
  compare: comparison,
  weekday,
  upIsBad = false,
  toggle,
}: {
  icon: IconName;
  label: string;
  value: string;
  unit: string;
  compare: Comparison;
  weekday: string;
  upIsBad?: boolean;
  toggle?: { open: boolean; controls: string; onToggle: () => void };
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  let line: string | null = null;
  let tone = '';
  if (comparison) {
    const amount = Math.abs(comparison.delta);
    const shown =
      comparison.kind === 'relative'
        ? percent(amount, locale, 0)
        : comparison.kind === 'points'
          ? t('today.points', { count: amount })
          : number(amount, locale);
    const direction = comparison.delta > 0 ? 'up' : comparison.delta < 0 ? 'down' : 'same';
    line = t(`today.compare.${direction}`, { amount: shown, weekday });
    tone = direction === 'same' ? '' : (direction === 'up') !== upIsBad ? ' good' : ' bad';
  }
  const body = (
    <>
      <span className="todayicon" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <span className="todayfig">
        <span className="t-label">{label}</span>
        <b>{value}</b>
        <span className="todayunit">
          {toggle ? (toggle.open ? t('today.occ.closeDetails') : t('today.occ.openDetails')) : unit}
        </span>
        {line ? <span className={`todaycmp${tone}`}>{line}</span> : null}
      </span>
    </>
  );
  return toggle ? (
    <button
      type="button"
      className="card todaycard kpi-klik"
      aria-expanded={toggle.open}
      aria-controls={toggle.controls}
      onClick={toggle.onToggle}
    >
      {body}
    </button>
  ) : (
    <div className="card todaycard">{body}</div>
  );
}
