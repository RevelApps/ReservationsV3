import type { Locale, LocationReport, ReservationTypeCounts } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { usePredictions } from '../predictions/queries';
import { ExperienceReportCard } from '../experiences/ExperienceReportCard';
import { GoogleChannelCard } from '../integrations/GoogleChannelCard';
import { ActivityLog } from './ActivityLog';
import { BookingAnalysisPage } from './BookingAnalysisPage';
import { AdviceCard } from './AdviceCard';
import { FigureTiles } from './FigureTiles';
import { GiftCardReportCard } from './GiftCardReportCard';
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
type Tab = 'overview' | 'analysis' | 'log';

export function ReportsPage({ tab = 'overview' }: { tab?: Tab }) {
  if (tab === 'analysis') return <AnalysisPage />;
  return tab === 'log' ? <LogPage /> : <OverviewPage />;
}

/** Overview and Log (FEAT-016), each shown to whoever may read it; links, so the address names the tab. */
function ReportTabs({ current }: { current: Tab }) {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const can = useCan();
  const tabs = [
    ...(can('report.read') ? [['overview', 'reports'] as const] : []),
    // FEAT-039: the booking analysis (read-only).
    ...(can('report.read') ? [['analysis', 'reports/analysis'] as const] : []),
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

/** Reports → Booking analysis (FEAT-039; register DR-199). */
function AnalysisPage() {
  const { t } = useTranslation();
  const { location } = useCurrent();
  return (
    <div className="resscreen bascreen">
      <div className="screenhead">
        <div>
          <h1>{t('reports.title')}</h1>
          <p className="sub">{t('reports.analysis.sub', { location: location.name })}</p>
        </div>
        <ReportTabs current="analysis" />
      </div>
      <BookingAnalysisPage />
    </div>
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
  const choose = (p: Period) => setParams(p === 7 ? {} : { days: String(p) });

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
          <PeriodSwitch days={days} onChange={choose} className="seg reportperiods" />
          {report.data ? (
            <button
              type="button"
              className="btn-secondary repexport"
              onClick={() => exportReport(report.data, locale, t)}
            >
              <Icon name="upload" /> {t('reports.export')}
            </button>
          ) : null}
        </div>
      </div>
      {report.isPending ? (
        <LoadingState />
      ) : report.isError ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <div className="modegrid repgrid">
          <div className="reportstack">
            <FigureTiles figures={report.data.figures} locale={locale} />
            {/* FEAT-037: the watcher's advice for the coming weeks, first because it asks for action. */}
            <AdviceCard scope={scope} today={to} locale={locale} />
            <div className="reportpair">
              <WeekdayCard report={report.data} />
              <ArrivalsCard report={report.data} />
            </div>
            {/* The prototype's order: offers, types, Google, then where the bookings come from. */}
            <ExperienceReportCard from={from} to={to} days={days} locale={locale} />
            <TypesCard
              days={days}
              counts={types.data}
              pending={types.isPending && days <= TYPE_REPORT_DAYS}
              locale={locale}
            />
            <GoogleChannelCard from={from} to={to} days={days} locale={locale} />
            <SourcesCard report={report.data} locale={locale} />
            {/* FEAT-025 item 12: gift cards and the outstanding liability (giftcard.read). */}
            <GiftCardReportCard from={from} to={to} locale={locale} />
            {/* Ours, beyond the prototype (DR-161 f): each day and service, the table planner and demand. */}
            <DaysCard report={report.data} locale={locale} />
            {optimizer.data ? <OptimizerCard kpis={optimizer.data} locale={locale} /> : null}
            {predictions.data ? <DemandCard predictions={predictions.data} locale={locale} /> : null}
          </div>
          <div className="edwrap">
            <YieldPane report={report.data} days={days} locale={locale} onPeriod={choose} />
          </div>
        </div>
      )}
    </div>
  );
}

/** 7, 30 and 90 days as in the prototype, and our 365 (DR-161 f), as one segmented control. */
function PeriodSwitch({
  days,
  onChange,
  className,
}: {
  days: Period;
  onChange: (p: Period) => void;
  className: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={className} role="group" aria-label={t('reports.periodLabel')}>
      {PERIODS.map((p) => (
        <button key={p} type="button" aria-pressed={days === p} onClick={() => onChange(p)}>
          {t('reports.period', { count: p })}
        </button>
      ))}
    </div>
  );
}

/** Sources that cost commission (the prototype's portals); the widget, phone, Google and the rest are your own. */
const PORTALS = new Set(['thefork']);

/**
 * The prototype's right pane "What this gives you" (FEAT-024 P12; DR-161 ai):
 * guests via your own channels and via portals, no-show guests and bookings
 * still without a table, the revenue note, two actions and the period. The
 * prototype's "Compared with April 2025" footer is static there and not shown.
 */
function YieldPane({
  report,
  days,
  locale,
  onPeriod,
}: {
  report: LocationReport;
  days: Period;
  locale: Locale;
  onPeriod: (p: Period) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const own = report.sources.filter((s) => !PORTALS.has(s.source)).reduce((a, s) => a + s.guests, 0);
  const portals = report.sources.filter((s) => PORTALS.has(s.source)).reduce((a, s) => a + s.guests, 0);
  const arrived = report.sources.reduce((a, s) => a + s.reservations, 0);
  const google = report.sources.find((s) => s.source === 'google')?.reservations ?? 0;
  const noShow = report.figures.noShows.rate;
  const row = (label: string, value: string, tone = '', first = false) => (
    <div className="spread repyield" style={first ? { borderTop: 'none' } : undefined}>
      <span className="t-sm">{label}</span>
      <b className={`mono ${tone}`}>{value}</b>
    </div>
  );
  return (
    <div className="edcard" role="region" aria-label={t('reports.pane.title')}>
      <div className="edbar">
        <span className="saved">{t('reports.period', { count: days })}</span>
        <button type="button" className="btn-primary" onClick={() => exportReport(report, locale, t)}>
          {t('reports.export')}
        </button>
      </div>
      <div className="edtitle">
        <h2>{t('reports.pane.title')}</h2>
        <p className="meta">{t('reports.pane.meta', { count: days })}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('reports.pane.s1')}</h3>
          <p className="sub">{t('reports.pane.s1sub')}</p>
          {row(t('reports.pane.own'), number(own, locale), '', true)}
          {row(t('reports.pane.portals'), number(portals, locale))}
          {row(
            t('reports.pane.noShow'),
            t('reports.pane.guests', { count: report.noShowGuests }),
            report.noShowGuests ? 'neg' : '',
          )}
          {row(
            t('reports.pane.noTable'),
            number(report.figures.withoutTable, locale),
            report.figures.withoutTable ? 'cau' : '',
          )}
          <div className="secguide" role="note" style={{ margin: '12px 0 0' }}>
            {t('reports.revenue')}
          </div>
        </div>
        <div className="edsec">
          <h3>{t('reports.pane.s2')}</h3>
          <p className="sub">{t('reports.pane.s2sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('reports.pane.deposit')}</b>
              <span>
                {noShow === null
                  ? t('reports.pane.noShowNone')
                  : t('reports.pane.noShowNow', { pct: percent(noShow, locale) })}
              </span>
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void navigate(`/l/${location.id}/settings/rules`)}
            >
              {t('reports.pane.set')}
            </button>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('reports.pane.google')}</b>
              <span>{t('reports.pane.googleNow', { pct: percent(arrived ? google / arrived : 0, locale, 0) })}</span>
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void navigate(`/l/${location.id}/settings/google`)}
            >
              {t('reports.pane.view')}
            </button>
          </div>
        </div>
        <div className="edsec">
          <h3>{t('reports.pane.s3')}</h3>
          <p className="sub">{t('reports.pane.s3sub')}</p>
          <div className="statusrow">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                className={`chip${days === p ? ' on' : ''}`}
                aria-pressed={days === p}
                onClick={() => onPeriod(p)}
              >
                {t('reports.period', { count: p })}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Export (the prototype's simulated PDF): the figures and each day as a CSV file of what the screen shows. */
function exportReport(report: LocationReport, locale: Locale, t: TFunction) {
  const cell = (value: string | number) => {
    const text = String(value);
    return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rate = (r: { rate: number | null }) => (r.rate === null ? '' : percent(r.rate, locale, 1));
  const f = report.figures;
  const lines = [
    [t('reports.csv.period'), `${report.from} – ${report.to}`],
    [t('reports.tile.guests'), f.guests],
    [t('reports.tile.occupancy'), rate(f.occupancy)],
    [t('reports.tile.noShows'), rate(f.noShows)],
    [t('reports.tile.cancelled'), rate(f.cancellations)],
    [t('reports.tile.party'), f.averagePartySize === null ? '' : number(f.averagePartySize, locale, 1)],
    [t('reports.tile.stay'), f.stay.minutes ?? ''],
    [t('reports.tile.turns'), f.turns.value === null ? '' : number(f.turns.value, locale, 2)],
    [t('reports.tile.repeat'), rate(f.repeat)],
    [],
    [
      t('reports.col.day'),
      t('reports.col.booked'),
      t('reports.csv.arrivedGuests'),
      t('reports.csv.expectedGuests'),
      t('reports.col.noShows'),
      t('reports.col.cancelled'),
      t('reports.col.occupancy'),
    ],
    ...report.days.map((d) => [
      d.date,
      d.booked,
      d.guests,
      d.expectedGuests,
      d.noShows,
      d.cancellations,
      rate(d.occupancy),
    ]),
  ];
  const csv = '\uFEFF' + lines.map((line) => line.map(cell).join(';')).join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${t('reports.csv.file')}-${report.from}-${report.to}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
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
        [...report.sources]
          .sort((a, b) => b.reservations - a.reservations)
          .map((s) => {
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

function TypesCard({
  days,
  counts,
  pending,
  locale,
}: {
  days: number;
  counts?: ReservationTypeCounts;
  pending: boolean;
  locale: Locale;
}) {
  const { t } = useTranslation();
  // FEAT-024 P12: the type's colour and "(off)" as in the prototype (`typeRapport`).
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
          {(() => {
            const items = counts.items.filter((item) => item.count > 0 || item.reservationTypeId !== null);
            const max = Math.max(1, ...items.map((item) => item.count));
            return items.map((item) => {
              const colour = item.colour;
              const name = item.name ?? t('reports.noType');
              return (
                <div key={item.reservationTypeId ?? 'none'} className="srcrow">
                  <span className="sl">
                    {colour ? <i className="typedot" style={{ background: colour }} aria-hidden="true" /> : null}
                    {item.active ? name : t('reports.typeOff', { name })}
                  </span>
                  <span className="srcbar" aria-hidden="true">
                    <i style={{ width: `${(item.count / max) * 100}%`, ...(colour ? { background: colour } : {}) }} />
                  </span>
                  <span className="mono ink2">
                    {item.count} · {percent(counts.total ? item.count / counts.total : 0, locale, 0)}
                  </span>
                </div>
              );
            });
          })()}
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
                <tr key={`${day.date}-${service.serviceId}`} className="svcrow">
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
