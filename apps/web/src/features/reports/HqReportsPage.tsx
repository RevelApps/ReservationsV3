import type { Locale, ReportFigures } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate } from '../../lib/i18n';
import { ErrorState, LoadingState } from '../../ui/States';
import { FigureTiles } from './FigureTiles';
import { GiftCardReportCard } from './GiftCardReportCard';
import { number, PERIODS, type Period, percent } from './format';

/**
 * Cross-location reporting (block B21a; REP-004; register DR-88): every
 * location of the organisation side by side and the organisation as a whole.
 * The server answers only with report.read at organisation scope.
 */
export function HqReportsPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const [params, setParams] = useSearchParams();
  const days = (PERIODS as readonly number[]).includes(Number(params.get('days')))
    ? (Number(params.get('days')) as Period)
    : 7;
  const to = businessDate(new Date(), location.timezone);
  const from = addDays(to, -(days - 1));
  const report = useQuery({
    queryKey: ['reports', 'organisation', location.organisationId, from, to],
    queryFn: () => api.organisationReport(location.organisationId, from, to),
  });
  const rate = (value: number | null, digits = 0) => (value === null ? '—' : percent(value, locale, digits));
  const row = (name: string, figures: ReportFigures, total = false) => (
    <tr key={name} className={total ? 'total' : undefined}>
      <td>{total ? <b>{name}</b> : name}</td>
      <td className="mono">{figures.booked}</td>
      <td className="mono">{number(figures.guests, locale)}</td>
      <td className="mono">{rate(figures.occupancy.rate)}</td>
      <td className="mono">{rate(figures.noShows.rate, 1)}</td>
      <td className="mono">{rate(figures.cancellations.rate, 1)}</td>
      <td className="mono">{figures.turns.value === null ? '—' : number(figures.turns.value, locale, 2)}</td>
      <td className="mono">{rate(figures.repeat.rate)}</td>
    </tr>
  );
  return (
    <div className="resscreen">
      <div className="screenhead">
        <div>
          <h1>{t('reports.hqTitle')}</h1>
          <p className="sub">
            {t('reports.hqSub', {
              count: days,
              from: formatBusinessDate(from, locale),
              to: formatBusinessDate(to, locale),
            })}
          </p>
        </div>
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
      {report.isPending ? (
        <LoadingState />
      ) : report.isError ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <div className="reportstack listscroll">
          <FigureTiles figures={report.data.total} locale={locale} />
          <section className="card reportcard" aria-labelledby="rep-locations">
            <h2 id="rep-locations">{t('reports.locationsTitle')}</h2>
            <p className="t-sm ink3">{t('reports.locationsSub')}</p>
            <div className="reporttable">
              <table className="tbl" aria-labelledby="rep-locations">
                <thead>
                  <tr>
                    <th scope="col">{t('reports.col.location')}</th>
                    <th scope="col">{t('reports.col.booked')}</th>
                    <th scope="col">{t('reports.col.guests')}</th>
                    <th scope="col">{t('reports.col.occupancy')}</th>
                    <th scope="col">{t('reports.col.noShows')}</th>
                    <th scope="col">{t('reports.col.cancelled')}</th>
                    <th scope="col">{t('reports.col.turns')}</th>
                    <th scope="col">{t('reports.col.repeat')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.data.locations.map((l) => row(l.name, l.figures))}
                  {row(t('reports.total'), report.data.total, true)}
                </tbody>
              </table>
            </div>
          </section>
          {/* FEAT-025 item 12: the organisation's gift cards, each location and the total (giftcard.read). */}
          <GiftCardReportCard from={from} to={to} locale={locale} organisation />
          <div className="secguide" role="note">
            {t('reports.revenue')}
          </div>
        </div>
      )}
    </div>
  );
}
