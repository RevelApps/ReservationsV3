import type { AnalysisPeriod, AttemptDevice, BookingAnalysis, Locale } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate } from '../../lib/i18n';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { number, PERIODS, type Period, percent } from './format';

/**
 * Reports → Booking analysis (FEAT-039, register DR-199): phase 1 of the revenue manager brief.
 * Read-only. Every share shows its numerator and denominator; a share without a denominator is "—".
 * Without data the page says "ready for the baseline", never a made-up figure.
 */

const NONE = '—';
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const PERIOD_KEYS: AnalysisPeriod[] = ['lunch', 'afternoon', 'dinner', 'late'];
const DEVICES: AttemptDevice[] = ['mobile', 'tablet', 'desktop'];

type Ratio = BookingAnalysis['funnel']['fromOpened'];

function useRatio() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  return (ratio: Ratio) =>
    ratio.share === null
      ? t('reports.analysis.ratioNone', { numerator: ratio.numerator, denominator: ratio.denominator })
      : t('reports.analysis.ratio', {
          share: percent(ratio.share, locale),
          numerator: ratio.numerator,
          denominator: ratio.denominator,
        });
}

function weekdayName(weekday: number, locale: Locale): string {
  // 4 January 2027 is a Monday.
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2027, 0, 3 + weekday, 12)),
  );
}

export function BookingAnalysisPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const scope = useScope();
  const [params, setParams] = useSearchParams();
  const days = (PERIODS as readonly number[]).includes(Number(params.get('days')))
    ? (Number(params.get('days')) as Period)
    : 30;
  const to = businessDate(new Date(), location.timezone);
  const from = addDays(to, -(days - 1));
  const filter = {
    partySize: params.get('pax') ?? undefined,
    weekday: params.get('weekday') ?? undefined,
    period: params.get('period') ?? undefined,
    device: params.get('device') ?? undefined,
  };
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const analysis = useQuery({
    queryKey: ['booking-analysis', scope, from, to, filter],
    queryFn: () => api.locationBookingAnalysis(scope, { from, to, ...filter }),
  });

  return (
    <>
      <div className="rowflex reporthead ba-filters" role="group" aria-label={t('reports.analysis.filters')}>
        <div className="seg reportperiods" role="group" aria-label={t('reports.periodLabel')}>
          {PERIODS.map((p) => (
            <button key={p} type="button" aria-pressed={days === p} onClick={() => set('days', String(p))}>
              {t('reports.period', { count: p })}
            </button>
          ))}
        </div>
        <select
          aria-label={t('reports.analysis.f.pax')}
          value={filter.partySize ?? ''}
          onChange={(e) => set('pax', e.target.value)}
        >
          <option value="">{t('reports.analysis.f.paxAll')}</option>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
            <option key={n} value={n}>
              {t('reports.analysis.f.paxN', { count: n })}
            </option>
          ))}
        </select>
        <select
          aria-label={t('reports.analysis.f.weekday')}
          value={filter.weekday ?? ''}
          onChange={(e) => set('weekday', e.target.value)}
        >
          <option value="">{t('reports.analysis.f.weekdayAll')}</option>
          {WEEKDAYS.map((d) => (
            <option key={d} value={d}>
              {weekdayName(d, locale)}
            </option>
          ))}
        </select>
        <select
          aria-label={t('reports.analysis.f.period')}
          value={filter.period ?? ''}
          onChange={(e) => set('period', e.target.value)}
        >
          <option value="">{t('reports.analysis.f.periodAll')}</option>
          {PERIOD_KEYS.map((p) => (
            <option key={p} value={p}>
              {t(`reports.analysis.period.${p}`)}
            </option>
          ))}
        </select>
        <select
          aria-label={t('reports.analysis.f.device')}
          value={filter.device ?? ''}
          onChange={(e) => set('device', e.target.value)}
        >
          <option value="">{t('reports.analysis.f.deviceAll')}</option>
          {DEVICES.map((d) => (
            <option key={d} value={d}>
              {t(`reports.analysis.device.${d}`)}
            </option>
          ))}
        </select>
      </div>
      {analysis.isPending ? (
        <LoadingState />
      ) : analysis.isError ? (
        <ErrorState error={analysis.error} onRetry={() => void analysis.refetch()} />
      ) : (
        <AnalysisBody data={analysis.data} />
      )}
    </>
  );
}

function AnalysisBody({ data }: { data: BookingAnalysis }) {
  const { t } = useTranslation();
  if (data.status !== 'measuring') {
    return (
      <section className="card reportcard ba-empty" data-analysis-status={data.status}>
        <h2>{t(`reports.analysis.empty.${data.status}.title`)}</h2>
        <p className="t-sm ink3">{t(`reports.analysis.empty.${data.status}.body`)}</p>
        <p className="t-sm ink3">{t('reports.analysis.version', { version: data.measureVersion })}</p>
      </section>
    );
  }
  return (
    <div className="reportstack ba-stack" data-analysis-status={data.status}>
      <Headline data={data} />
      <Missed data={data} />
      <Funnel data={data} />
      <Availability data={data} />
      <Quality data={data} />
    </div>
  );
}

function Headline({ data }: { data: BookingAnalysis }) {
  const { t } = useTranslation();
  const ratio = useRatio();
  const { headline, funnel } = data;
  return (
    <section className="card reportcard ba-headline" aria-labelledby="ba-headline">
      <h2 id="ba-headline">{t('reports.analysis.headline.title')}</h2>
      {headline.preferenceMeasurable ? (
        <p className="ba-sentence">
          {t('reports.analysis.headline.measured', {
            partySize: headline.partySize,
            refused: headline.refused,
            noConfirmation: headline.noConfirmation,
            share: ratio(headline.noConfirmationShare),
            comparison: ratio(headline.comparisonNoConfirmationShare),
          })}
        </p>
      ) : (
        <p className="ba-sentence">
          {t('reports.analysis.headline.unmeasured', {
            searched: funnel.searched,
            confirmed: funnel.confirmed,
            share: ratio(funnel.fromSearched),
          })}
        </p>
      )}
      {data.excludedUnknown > 0 ? (
        <p className="t-sm ink3">{t('reports.analysis.excluded', { count: data.excludedUnknown })}</p>
      ) : null}
    </section>
  );
}

function Missed({ data }: { data: BookingAnalysis }) {
  const { t } = useTranslation();
  const m = data.missed;
  const reasons = m.byReason.filter((row) => row.attempts > 0);
  const withheld = m.withheld.filter((row) => row.times > 0);
  return (
    <section className="card reportcard" aria-labelledby="ba-missed" data-ba="missed">
      <h2 id="ba-missed">{t('reports.analysis.missed.title')}</h2>
      <p className="t-sm ink3">{t('reports.analysis.missed.sub')}</p>
      {reasons.length === 0 ? (
        <p className="t-sm">{t('reports.analysis.missed.none')}</p>
      ) : (
        <table className="tbl ba-table" data-ba="missed-reasons">
          <thead>
            <tr>
              <th scope="col">{t('reports.analysis.missed.reason')}</th>
              <th scope="col">{t('reports.analysis.missed.attempts')}</th>
              <th scope="col">{t('reports.analysis.missed.guests')}</th>
            </tr>
          </thead>
          <tbody>
            {reasons.map((row) => (
              <tr key={row.reason} data-reason={row.reason}>
                <th scope="row">{t(`reports.analysis.missed.reasons.${row.reason}`)}</th>
                <td>{row.attempts}</td>
                <td>{row.guests}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ul className="t-sm ink3 ba-notes">
        <li>{t('reports.analysis.missed.noTime', { count: m.noTime.attempts, guests: m.noTime.guests })}</li>
        <li>
          {t('reports.analysis.missed.leftWithOffer', {
            count: m.leftWithOffer.attempts,
            guests: m.leftWithOffer.guests,
          })}
        </li>
      </ul>
      <h3 className="t-sm">{t('reports.analysis.missed.withheldTitle')}</h3>
      <p className="t-sm ink3">{t('reports.analysis.missed.withheldSub')}</p>
      {withheld.length === 0 ? (
        <p className="t-sm">{t('reports.analysis.missed.withheldNone')}</p>
      ) : (
        <table className="tbl ba-table" data-ba="missed-withheld">
          <thead>
            <tr>
              <th scope="col">{t('reports.analysis.missed.reason')}</th>
              <th scope="col">{t('reports.analysis.missed.searches')}</th>
              <th scope="col">{t('reports.analysis.missed.times')}</th>
            </tr>
          </thead>
          <tbody>
            {withheld.map((row) => (
              <tr key={row.reason} data-reason={row.reason}>
                <th scope="row">{t(`reports.analysis.missed.reasons.${row.reason}`)}</th>
                <td>{row.searches}</td>
                <td>{row.times}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Funnel({ data }: { data: BookingAnalysis }) {
  const { t } = useTranslation();
  const ratio = useRatio();
  const f = data.funnel;
  const of = (count: number): Ratio => ({
    numerator: count,
    denominator: f.opened,
    share: f.opened ? count / f.opened : null,
  });
  const rows: [string, number][] = [
    ['opened', f.opened],
    ['searched', f.searched],
    ['answered', f.answered],
    ['offerViewed', f.offerViewed],
    ['slotSelected', f.slotSelected],
    ['formStarted', f.formStarted],
    ['submitted', f.submitted],
    ['confirmed', f.confirmed],
  ];
  return (
    <section className="card reportcard" aria-labelledby="ba-funnel">
      <h2 id="ba-funnel">{t('reports.analysis.funnel.title')}</h2>
      <p className="t-sm ink3">{t('reports.analysis.funnel.sub')}</p>
      <table className="tbl ba-table" data-ba="funnel">
        <thead>
          <tr>
            <th scope="col">{t('reports.analysis.funnel.step')}</th>
            <th scope="col">{t('reports.analysis.funnel.attempts')}</th>
            <th scope="col">{t('reports.analysis.funnel.ofOpened')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([key, count]) => (
            <tr key={key} data-step={key}>
              <th scope="row">{t(`reports.analysis.funnel.${key}`)}</th>
              <td>{f.notMeasured.includes(key) ? NONE : count}</td>
              <td>{f.notMeasured.includes(key) ? t('reports.analysis.notMeasured') : ratio(of(count))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="t-sm ink3 ba-notes">
        <li>{t('reports.analysis.funnel.guests', { count: f.guests })}</li>
        <li>{t('reports.analysis.funnel.fromSearched', { value: ratio(f.fromSearched) })}</li>
        <li>{t('reports.analysis.funnel.technical', { count: f.technicalErrors })}</li>
        <li>{t('reports.analysis.funnel.open', { count: f.open })}</li>
        <li>{t('reports.analysis.funnel.pending', { count: f.pendingRequests })}</li>
        <li>{t('reports.analysis.funnel.cancelled', { count: f.cancelled })}</li>
        <li>{t('reports.analysis.funnel.calendar', { count: f.signals.calendar })}</li>
        <li>{t('reports.analysis.funnel.weeks', { count: f.signals.weeks })}</li>
        <li>{t('reports.analysis.funnel.allTimes', { count: f.signals.allTimes })}</li>
      </ul>
    </section>
  );
}

function Availability({ data }: { data: BookingAnalysis }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const ratio = useRatio();
  const { outcomes, bookedAs, comparison, pattern } = data.availability;
  const valid = outcomes.reduce((sum, o) => sum + o.attempts, 0);
  const halfHours = [...new Set(pattern.map((cell) => cell.halfHour ?? ''))].sort();
  return (
    <section className="card reportcard" aria-labelledby="ba-availability">
      <h2 id="ba-availability">{t('reports.analysis.availability.title')}</h2>
      <p className="t-sm ink3">{t('reports.analysis.availability.sub')}</p>
      <table className="tbl ba-table" data-ba="outcomes">
        <thead>
          <tr>
            <th scope="col">{t('reports.analysis.availability.outcome')}</th>
            <th scope="col">{t('reports.analysis.funnel.attempts')}</th>
            <th scope="col">{t('reports.analysis.availability.booked')}</th>
          </tr>
        </thead>
        <tbody>
          {outcomes.map((o) => (
            <tr key={o.outcome} data-outcome={o.outcome}>
              <th scope="row">{t(`reports.analysis.outcome.${o.outcome}`)}</th>
              <td>{ratio({ numerator: o.attempts, denominator: valid, share: valid ? o.attempts / valid : null })}</td>
              <td>
                {ratio({
                  numerator: o.booked,
                  denominator: o.attempts,
                  share: o.attempts ? o.booked / o.attempts : null,
                })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>{t('reports.analysis.availability.bookedAsTitle')}</h3>
      <ul className="t-sm ba-notes" data-ba="booked-as">
        {bookedAs.map((b) => (
          <li key={b.as}>{t(`reports.analysis.bookedAs.${b.as}`, { count: b.attempts })}</li>
        ))}
      </ul>
      <h3>{t('reports.analysis.availability.comparisonTitle')}</h3>
      {comparison.length === 0 ? (
        <p className="t-sm ink3">{t('reports.analysis.availability.comparisonNone')}</p>
      ) : (
        <table className="tbl ba-table" data-ba="comparison">
          <thead>
            <tr>
              <th scope="col">{t('reports.analysis.f.weekday')}</th>
              <th scope="col">{t('reports.analysis.f.period')}</th>
              <th scope="col">{t('reports.analysis.availability.horizon')}</th>
              <th scope="col">{t('reports.analysis.availability.refused')}</th>
              <th scope="col">{t('reports.analysis.availability.offered')}</th>
              <th scope="col">{t('reports.analysis.availability.difference')}</th>
            </tr>
          </thead>
          <tbody>
            {comparison.map((row) => (
              <tr key={`${row.weekday}-${row.period}-${row.horizon}`}>
                <td>{weekdayName(row.weekday, locale)}</td>
                <td>{row.period ? t(`reports.analysis.period.${row.period}`) : NONE}</td>
                <td>{t(`reports.analysis.horizon.${row.horizon}`)}</td>
                <td>{ratio(row.refused)}</td>
                <td>{ratio(row.offered)}</td>
                <td>
                  {row.differencePoints === null
                    ? NONE
                    : t('reports.analysis.points', { value: number(row.differencePoints, locale, 1) })}
                  {row.small ? <span className="ink3"> · {t('reports.analysis.small')}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>{t('reports.analysis.availability.patternTitle')}</h3>
      {pattern.length === 0 ? (
        <p className="t-sm ink3">{t('reports.analysis.availability.patternNone')}</p>
      ) : (
        <div className="ba-scroll">
          <table className="tbl ba-table ba-pattern" data-ba="pattern">
            <thead>
              <tr>
                <th scope="col">{t('reports.analysis.availability.desiredTime')}</th>
                {WEEKDAYS.map((d) => (
                  <th key={d} scope="col">
                    {weekdayName(d, locale)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {halfHours.map((half) => (
                <tr key={half || 'none'}>
                  <th scope="row">{half || t('reports.analysis.availability.noTime')}</th>
                  {WEEKDAYS.map((d) => {
                    const cell = pattern.find((c) => c.weekday === d && (c.halfHour ?? '') === half);
                    return (
                      <td key={d}>
                        {cell
                          ? t('reports.analysis.availability.cell', {
                              attempts: cell.attempts,
                              refused: cell.refused,
                              booked: cell.booked,
                            })
                          : NONE}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Quality({ data }: { data: BookingAnalysis }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const ratio = useRatio();
  const q = data.quality;
  const when = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: data.timeZone }).format(
          new Date(value),
        )
      : NONE;
  return (
    <section className="card reportcard" aria-labelledby="ba-quality">
      <h2 id="ba-quality">{t('reports.analysis.quality.title')}</h2>
      <ul className="t-sm ba-notes" data-ba="quality">
        <li>{t('reports.analysis.quality.attempts', { count: q.attempts })}</li>
        <li>{t('reports.analysis.quality.linked', { value: ratio(q.linkedBookings) })}</li>
        <li>{t('reports.analysis.quality.withPreference', { value: ratio(q.withExplicitPreference) })}</li>
        <li>{t('reports.analysis.quality.withoutReservation', { count: q.linkedWithoutReservation })}</li>
        <li>{t('reports.analysis.quality.missingPax', { count: q.missingPartySize })}</li>
        <li>{t('reports.analysis.quality.missingDevice', { count: q.missingDevice })}</li>
        <li>{t('reports.analysis.quality.span', { first: when(q.firstEventAt), last: when(q.lastEventAt) })}</li>
        <li>{t('reports.analysis.version', { version: data.measureVersion })}</li>
      </ul>
      <h3>{t('reports.analysis.quality.reviewTitle')}</h3>
      <table className="tbl ba-table" data-ba="review">
        <tbody>
          {q.review.map((r) => (
            <tr key={r.check}>
              <th scope="row">{t(`reports.analysis.review.${r.check}`)}</th>
              <td>
                {r.value === null ? NONE : number(r.value, locale, r.value % 1 ? 2 : 0)} /{' '}
                {number(r.target, locale, r.target % 1 ? 2 : 0)}
              </td>
              <td>{r.met ? t('reports.analysis.review.met') : t('reports.analysis.review.notMet')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
