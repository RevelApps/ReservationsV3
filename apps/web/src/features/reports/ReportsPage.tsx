import type { Locale, LocationReport, ReservationTypeCounts } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { usePredictions } from '../predictions/queries';
import { ExperienceReportCard } from '../experiences/ExperienceReportCard';
import { GoogleChannelCard } from '../integrations/GoogleChannelCard';
import { ActivityLog } from './ActivityLog';
import { FigureTiles } from './FigureTiles';
import { DemandCard, OptimizerCard } from './OptimizerCard';
import { number, PERIODS, type Period, percent } from './format';

/** The reservation-type counts of block B29 cover at most 90 days. */
const TYPE_REPORT_DAYS = 90;
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/**
 * Reports (block B21a; REP-001..003; the prototype's Rapportage; register
 * DR-88): the last 7, 30, 90 or 365 business dates up to today, computed by
 * the server from the location's own reservations. Every figure shows what
 * it counts; revenue figures are never shown or estimated (no till data).
 */
export function ReportsPage({ tab = 'overview' }: { tab?: 'overview' | 'log' }) {
  return tab === 'log' ? <LogPage /> : <OverviewPage />;
}

/** Overview and Log (FEAT-016), each shown to whoever may read it; links, so the address names the tab. */
function ReportTabs({ current }: { current: 'overview' | 'log' }) {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const can = useCan();
  const tabs = [
    ...(can('report.read') ? [['overview', 'reports'] as const] : []),
    ...(can('audit.activity_read') ? [['log', 'reports/log'] as const] : []),
  ];
  if (tabs.length < 2) return null;
  return (
    <nav className="seg rep-tab" aria-label={t('activity.tabsLabel')}>
      {tabs.map(([key, path]) => (
        <Link key={key} to={`/l/${location.id}/${path}`} aria-current={current === key ? 'page' : undefined}>
          {t(`activity.tab.${key}`)}
        </Link>
      ))}
    </nav>
  );
}

/** Reports → Log (FEAT-016; register DR-141, DR-150). */
function LogPage() {
  const { t } = useTranslation();
  const { location } = useCurrent();
  return (
    <div className="resscreen logscreen">
      <div className="screenhead">
        <div>
          <h1>{t('reports.title')}</h1>
          <p className="sub">{t('activity.sub', { location: location.name })}</p>
        </div>
        <ReportTabs current="log" />
      </div>
      <ActivityLog />
    </div>
  );
}

function OverviewPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const scope = useScope();
  const [params, setParams] = useSearchParams();
  const days = (PERIODS as readonly number[]).includes(Number(params.get('days')))
    ? (Number(params.get('days')) as Period)
    : 7;
  const to = businessDate(new Date(), location.timezone);
  const from = addDays(to, -(days - 1));
  const report = useQuery({
    queryKey: ['reports', scope.locationId, from, to],
    queryFn: () => api.locationReport(scope, from, to),
  });
  const types = useQuery({
    queryKey: ['reports', scope.locationId, 'types', from, to],
    queryFn: () => api.reservationTypeCounts(scope, from, to),
    enabled: days <= TYPE_REPORT_DAYS,
  });
  // Block B21b: the table planner's figures (OPT-010) and today's expected demand (PRED-002, advisory).
  const optimizer = useQuery({
    queryKey: ['reports', scope.locationId, 'optimizer', from, to],
    queryFn: () => api.optimizerKpis(scope, from, to),
  });
  const predictions = usePredictions(to);

  return (
    <div className="resscreen">
      <div className="screenhead">
        <div>
          <h1>{t('reports.title')}</h1>
          <p className="sub">
            {t('reports.sub', {
              count: days,
              from: formatBusinessDate(from, locale),
              to: formatBusinessDate(to, locale),
            })}
          </p>
        </div>
        <div className="rowflex reporthead">
          <ReportTabs current="overview" />
          <div className="rowflex reportperiods" role="group" aria-label={t('reports.periodLabel')}>
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                className={`chip${days === p ? ' on' : ''}`}
                aria-pressed={days === p}
                onClick={() => setParams(p === 7 ? {} : { days: String(p) })}
              >
                {t('reports.period', { count: p })}
              </button>
            ))}
          </div>
        </div>
      </div>
      {report.isPending ? (
        <LoadingState />
      ) : report.isError ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <div className="reportstack listscroll">
          <FigureTiles figures={report.data.figures} locale={locale} />
          <div className="reportpair">
            <WeekdayCard report={report.data} />
            <ArrivalsCard report={report.data} />
          </div>
          <div className="reportpair">
            <SourcesCard report={report.data} locale={locale} />
            <TypesCard days={days} counts={types.data} pending={types.isPending && days <= TYPE_REPORT_DAYS} />
          </div>
          <DaysCard report={report.data} locale={locale} />
          {optimizer.data ? <OptimizerCard kpis={optimizer.data} locale={locale} /> : null}
          {predictions.data ? <DemandCard predictions={predictions.data} locale={locale} /> : null}
          <ExperienceReportCard from={from} to={to} days={days} locale={locale} />
          <GoogleChannelCard from={from} to={to} days={days} locale={locale} />
          <div className="secguide" role="note">
            {t('reports.revenue')}
          </div>
        </div>
      )}
    </div>
  );
}

function Bars({ items, empty, label }: { items: [string, number][]; empty: string; label: string }) {
  const max = Math.max(1, ...items.map(([, v]) => v));
  if (items.every(([, v]) => v === 0)) return <p className="t-sm ink3">{empty}</p>;
  return (
    <div className="bars" role="list" aria-label={label}>
      {items.map(([name, value]) => (
        <div key={name} role="listitem" className={`b${value === max ? ' hi' : ''}`} aria-label={`${name}: ${value}`}>
          <b>{value || '—'}</b>
          <i style={{ height: `${(value / max) * 100}%` }} />
          <span>{name}</span>
        </div>
      ))}
    </div>
  );
}

function WeekdayCard({ report }: { report: LocationReport }) {
  const { t } = useTranslation();
  const items = WEEKDAYS.map(
    (d, i) => [t(`reports.weekday.${d}`), report.guestsPerWeekday[i] ?? 0] as [string, number],
  );
  const total = items.reduce((a, [, v]) => a + v, 0);
  const [busiest, value] = items.reduce((best, x) => (x[1] > best[1] ? x : best), ['', 0] as [string, number]);
  return (
    <section className="card reportcard" aria-labelledby="rep-weekday">
      <h2 id="rep-weekday">{t('reports.weekdayTitle')}</h2>
      {/* FEAT-024 P1: the empty sentence once (Bars says it), not twice. */}
      {total ? (
        <p className="t-sm ink3">{t('reports.busiest', { day: busiest, share: Math.round((value / total) * 100) })}</p>
      ) : null}
      <Bars items={items} empty={t('reports.noGuests')} label={t('reports.weekdayTitle')} />
    </section>
  );
}

function ArrivalsCard({ report }: { report: LocationReport }) {
  const { t } = useTranslation();
  const items = report.arrivals.map((slot) => [slot.time, slot.guests] as [string, number]);
  const total = items.reduce((a, [, v]) => a + v, 0);
  const [peak, value] = items.reduce((best, x) => (x[1] > best[1] ? x : best), ['', 0] as [string, number]);
  return (
    <section className="card reportcard" aria-labelledby="rep-arrivals">
      <h2 id="rep-arrivals">{t('reports.arrivalsTitle')}</h2>
      {total ? (
        <p className="t-sm ink3">{t('reports.peak', { time: peak, share: Math.round((value / total) * 100) })}</p>
      ) : null}
      <Bars items={items} empty={t('reports.noArrivals')} label={t('reports.arrivalsTitle')} />
    </section>
  );
}

function SourcesCard({ report, locale }: { report: LocationReport; locale: Locale }) {
  const { t } = useTranslation();
  const total = report.sources.reduce((a, s) => a + s.reservations, 0);
  return (
    <section className="card reportcard" aria-labelledby="rep-sources">
      <h2 id="rep-sources">{t('reports.sourcesTitle')}</h2>
      <p className="t-sm ink3">{t('reports.sourcesSub')}</p>
      {total === 0 ? (
        <p className="t-sm ink3">{t('reports.noArrivals')}</p>
      ) : (
        report.sources.map((s) => {
          const share = s.reservations / total;
          return (
            <div key={s.source} className="srcrow">
              <span className="sl">{t(`res.source.${s.source}`)}</span>
              <span className="srcbar" aria-hidden="true">
                <i style={{ width: `${share * 100}%` }} />
              </span>
              <span className="mono ink2">{percent(share, locale, 0)}</span>
            </div>
          );
        })
      )}
    </section>
  );
}

function TypesCard({ days, counts, pending }: { days: number; counts?: ReservationTypeCounts; pending: boolean }) {
  const { t } = useTranslation();
  return (
    <section className="card reportcard" aria-labelledby="rep-types">
      <h2 id="rep-types">{t('reports.typesTitle')}</h2>
      {days > TYPE_REPORT_DAYS ? (
        <p className="t-sm ink3">{t('reports.typesLimit', { count: TYPE_REPORT_DAYS })}</p>
      ) : pending || !counts ? (
        <p className="t-sm ink3">{t('common.loading')}</p>
      ) : (
        <>
          <p className="t-sm ink3">{t('reports.typesSub', { count: counts.total })}</p>
          {counts.items
            .filter((item) => item.count > 0 || item.reservationTypeId !== null)
            .map((item) => (
              <div key={item.reservationTypeId ?? 'none'} className="srcrow">
                <span className="sl">{item.name ?? t('reports.noType')}</span>
                <span className="srcbar" aria-hidden="true">
                  <i style={{ width: `${counts.total ? (item.count / counts.total) * 100 : 0}%` }} />
                </span>
                <span className="mono ink2">{item.count}</span>
              </div>
            ))}
        </>
      )}
    </section>
  );
}

function DaysCard({ report, locale }: { report: LocationReport; locale: Locale }) {
  const { t } = useTranslation();
  const days = [...report.days].reverse().filter((day) => day.booked > 0 || day.services.length > 0);
  const rate = (r: { rate: number | null }) => (r.rate === null ? '—' : percent(r.rate, locale, 0));
  return (
    <section className="card reportcard" aria-labelledby="rep-days">
      <h2 id="rep-days">{t('reports.daysTitle')}</h2>
      <p className="t-sm ink3">{t('reports.daysSub')}</p>
      <div className="reporttable">
        <table className="tbl" aria-labelledby="rep-days">
          <thead>
            <tr>
              <th scope="col">{t('reports.col.day')}</th>
              <th scope="col">{t('reports.col.booked')}</th>
              <th scope="col">{t('reports.col.guests')}</th>
              <th scope="col">{t('reports.col.noShows')}</th>
              <th scope="col">{t('reports.col.cancelled')}</th>
              <th scope="col">{t('reports.col.occupancy')}</th>
              <th scope="col">{t('reports.col.turns')}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((day) => [
              <tr key={day.date}>
                <td>
                  <b>{formatBusinessDate(day.date, locale)}</b>
                </td>
                <td className="mono">{day.booked}</td>
                <td className="mono">
                  {day.guests} / {day.expectedGuests}
                </td>
                <td className="mono">{day.noShows}</td>
                <td className="mono">{day.cancellations}</td>
                <td className="mono">{rate(day.occupancy)}</td>
                <td />
              </tr>,
              ...day.services.map((service) => (
                <tr key={`${day.date}-${service.serviceId}`} className="svc">
                  <td>{service.name}</td>
                  <td className="mono">{service.reservations}</td>
                  <td className="mono">{service.guests}</td>
                  <td />
                  <td />
                  <td className="mono">{rate(service.occupancy)}</td>
                  <td className="mono">{service.turns === null ? '—' : number(service.turns, locale, 2)}</td>
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </div>
    </section>
  );
}
