import type { Locale, TodayFigures } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate, formatBusinessDateShort, isBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon, type IconName } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { number, percent } from '../reports/format';
import { useScope } from '../reservations/queries';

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
          <span className="datebox" aria-live="polite">
            <Icon name="calendar" />
            <time dateTime={date}>
              <span className="date-full">{formatBusinessDate(date, locale)}</span>
              <span className="date-short" aria-hidden="true">
                {formatBusinessDateShort(date, locale, today)}
              </span>
            </time>
          </span>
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
              to={`/l/${location.id}/reservations?date=${date}`}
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
          </div>
          <OccupancyCard byTime={overview.data.byTime} seats={overview.data.seats} locale={locale} />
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
  to,
}: {
  icon: IconName;
  label: string;
  value: string;
  unit: string;
  compare: Comparison;
  weekday: string;
  upIsBad?: boolean;
  to?: string;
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
        <span className="todayunit">{unit}</span>
        {line ? <span className={`todaycmp${tone}`}>{line}</span> : null}
      </span>
    </>
  );
  return to ? (
    <Link className="card todaycard" to={to}>
      {body}
    </Link>
  ) : (
    <div className="card todaycard">{body}</div>
  );
}

function OccupancyCard({
  byTime,
  seats,
  locale,
}: {
  byTime: { time: string; guests: number }[];
  seats: number;
  locale: Locale;
}) {
  const { t } = useTranslation();
  const peak = byTime.reduce<{ time: string; guests: number } | null>(
    (best, slot) => (!best || slot.guests > best.guests ? slot : best),
    null,
  );
  const top = Math.max(seats, peak?.guests ?? 0, 1);
  return (
    <section className="card todaychart" aria-labelledby="today-chart">
      <h2 id="today-chart">{t('today.chart.title')}</h2>
      {peak && peak.guests > 0 ? (
        <p className="t-sm ink2">
          {seats > 0
            ? t('today.chart.peak', {
                time: peak.time,
                guests: peak.guests,
                share: percent(peak.guests / seats, locale, 0),
                seats,
              })
            : t('today.chart.peakNoSeats', { time: peak.time, guests: peak.guests })}
        </p>
      ) : (
        <p className="t-sm ink2">{t('today.chart.empty')}</p>
      )}
      {byTime.length > 0 ? (
        <ol className="todaybars" aria-label={t('today.chart.title')}>
          {byTime.map((slot) => (
            <li
              key={slot.time}
              className={peak && slot.guests === peak.guests && slot.guests > 0 ? 'peak' : undefined}
              aria-label={t('today.chart.slot', { time: slot.time, guests: slot.guests })}
            >
              <span className="todaybar-n" aria-hidden="true">
                {slot.guests}
              </span>
              <span className="todaybar" style={{ height: `${(slot.guests / top) * 100}%` }} aria-hidden="true" />
              <span className="todaybar-t" aria-hidden="true">
                {slot.time}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
