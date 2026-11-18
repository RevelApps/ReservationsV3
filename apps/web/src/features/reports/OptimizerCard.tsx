import type { Locale, OptimizerKpis, Predictions } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { number, percent } from './format';

const NONE = '—';

/**
 * The table planner's figures (block B21b; OPT-010; register DR-88 c): each
 * tile names what it counts, a figure without data shows a dash instead of
 * zero, and nothing is shown in money (no till data).
 */
export function OptimizerCard({ kpis, locale }: { kpis: OptimizerKpis; locale: Locale }) {
  const { t } = useTranslation();
  const share = (rate: number | null, digits = 0) => (rate === null ? NONE : percent(rate, locale, digits));
  const tiles: { key: string; value: string; detail: string }[] = [
    {
      key: 'seatUtilization',
      value: share(kpis.seatUtilization.rate),
      detail: t('reports.opt.seatUtilizationDetail', {
        guests: kpis.seatUtilization.guests,
        seats: kpis.seatUtilization.seats,
      }),
    },
    {
      key: 'capacity',
      value: share(kpis.capacityUtilization.rate),
      detail: t('reports.opt.capacityDetail'),
    },
    {
      key: 'fragmentation',
      value:
        kpis.fragmentation.perService === null
          ? NONE
          : t('reports.opt.hours', { value: number(kpis.fragmentation.perService, locale, 1) }),
      detail: t('reports.opt.fragmentationDetail', { count: kpis.fragmentation.services }),
    },
    {
      key: 'turnEfficiency',
      value: kpis.turnEfficiency.ratio === null ? NONE : number(kpis.turnEfficiency.ratio, locale, 2),
      detail: t('reports.opt.turnEfficiencyDetail', { count: kpis.turnEfficiency.stays }),
    },
    {
      key: 'rejected',
      value: share(kpis.rejectedDemand.rate),
      detail: t('reports.opt.rejectedDetail', { count: kpis.rejectedDemand.count, of: kpis.rejectedDemand.of }),
    },
    {
      key: 'acceptance',
      value: share(kpis.acceptance.rate),
      detail: t('reports.opt.acceptanceDetail', { count: kpis.acceptance.count, of: kpis.acceptance.of }),
    },
    {
      key: 'overrides',
      value: share(kpis.overrides.rate),
      detail: t('reports.opt.overridesDetail', { count: kpis.overrides.count, of: kpis.overrides.of }),
    },
    {
      key: 'unlocked',
      value: number(kpis.capacityUnlocked.seats, locale),
      detail: t('reports.opt.unlockedDetail', { count: kpis.capacityUnlocked.moves }),
    },
    {
      key: 'durationError',
      value:
        kpis.durationError.meanAbsoluteMinutes === null
          ? NONE
          : t('reports.minutes', { count: Math.round(kpis.durationError.meanAbsoluteMinutes) }),
      detail: t('reports.opt.durationErrorDetail', { count: kpis.durationError.stays }),
    },
  ];
  const buckets = kpis.noShowCalibration.buckets.filter((bucket) => bucket.predictions > 0);
  return (
    <section className="card reportcard" aria-labelledby="rep-optimizer">
      <h2 id="rep-optimizer">{t('reports.opt.title')}</h2>
      <p className="t-sm ink3">{t('reports.opt.sub')}</p>
      <div className="reportgrid" role="list" aria-label={t('reports.opt.title')}>
        {tiles.map((tile) => (
          <div key={tile.key} className="card tile" role="listitem">
            <span className="tl">{t(`reports.opt.${tile.key}`)}</span>
            <div className="tv">{tile.value}</div>
            <span className="pill neu">{tile.detail}</span>
          </div>
        ))}
      </div>
      <h3>{t('reports.opt.calibrationTitle')}</h3>
      <p className="t-sm ink3">{t('reports.opt.calibrationSub', { count: kpis.noShowCalibration.predictions })}</p>
      {buckets.length === 0 ? (
        <p className="t-sm ink3">{t('reports.opt.calibrationNone')}</p>
      ) : (
        <div className="reporttable">
          <table className="tbl" aria-label={t('reports.opt.calibrationTitle')}>
            <thead>
              <tr>
                <th scope="col">{t('reports.opt.col.bucket')}</th>
                <th scope="col">{t('reports.opt.col.predictions')}</th>
                <th scope="col">{t('reports.opt.col.predicted')}</th>
                <th scope="col">{t('reports.opt.col.actual')}</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((bucket) => (
                <tr key={bucket.from}>
                  <td className="mono">
                    {percent(bucket.from, locale, 0)}–{percent(bucket.to, locale, 0)}
                  </td>
                  <td className="mono">{bucket.predictions}</td>
                  <td className="mono">{share(bucket.predicted, 1)}</td>
                  <td className="mono">{share(bucket.actual, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {kpis.modelVersions.length > 0 ? (
        <p className="t-sm ink3">{t('reports.opt.models', { versions: kpis.modelVersions.join(', ') })}</p>
      ) : null}
    </section>
  );
}

/**
 * Today's expected guests per half hour (block B21b; PRED-002; register DR-89
 * b): an estimate from the same weekday over the last eight weeks, shown
 * only — it never changes availability.
 */
export function DemandCard({ predictions, locale }: { predictions: Predictions; locale: Locale }) {
  const { t } = useTranslation();
  const slots = predictions.demand.filter((slot) => slot.guests > 0);
  const max = Math.max(1, ...slots.map((slot) => slot.guests));
  return (
    <section className="card reportcard" aria-labelledby="rep-demand">
      <h2 id="rep-demand">{t('reports.demand.title')}</h2>
      <p className="t-sm ink3">{t('reports.demand.sub')}</p>
      {slots.length === 0 ? (
        <p className="t-sm ink3">{t('reports.demand.none')}</p>
      ) : (
        <div className="bars" role="list" aria-label={t('reports.demand.title')}>
          {slots.map((slot) => (
            <div
              key={slot.time}
              role="listitem"
              className={`b${slot.guests === max ? ' hi' : ''}`}
              aria-label={t('reports.demand.slot', { time: slot.time, value: number(slot.guests, locale, 1) })}
            >
              <b>{number(slot.guests, locale, 1)}</b>
              <i style={{ height: `${(slot.guests / max) * 100}%` }} />
              <span>{slot.time}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
