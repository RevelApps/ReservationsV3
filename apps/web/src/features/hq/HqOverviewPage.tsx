import type { HqLocationDay, Locale } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { Paperclip } from '../reservations/Paperclip';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate, formatDayShort, isBusinessDate } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { stackTable } from '../../ui/stackTable';
import { sampleDates, useStableWidth } from '../../ui/useStableWidth';

/**
 * HQ overview (block B22c; register DR-75 c): one business date for every
 * location of the organisation, with a week strip of covers. A reservation
 * opens in its location's workspace, where HQ acts with the normal screens
 * (and only with reservation.group_manage; the server decides).
 */
export function HqOverviewPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const organisationId = location.organisationId;
  const [params, setParams] = useSearchParams();
  const today = businessDate(new Date(), location.timezone);
  const requested = params.get('date');
  const date = isBusinessDate(requested) ? requested : today;
  const go = (next: string) => setParams({ date: next });
  const dateBox = useStableWidth({ time: sampleDates(today).map((d) => formatBusinessDate(d, locale)) });
  const day = useQuery({
    queryKey: ['hq', organisationId, 'day', date],
    queryFn: () => api.hqDay(organisationId, date),
  });
  const week = useQuery({
    queryKey: ['hq', organisationId, 'week', date],
    queryFn: () => api.hqWeek(organisationId, date),
  });

  return (
    <div className="resscreen">
      <div className="screenhead">
        <div>
          <h1>{t('hq.overview.title')}</h1>
          <p className="sub">{t('hq.overview.sub')}</p>
        </div>
        <div className="datenav" role="group" aria-label={t('day.dateLabel')}>
          <button
            type="button"
            className="iconbtn"
            aria-label={t('day.previous')}
            onClick={() => go(addDays(date, -1))}
          >
            <Icon name="left" />
          </button>
          <span className="datebox" aria-live="polite" ref={dateBox}>
            <time dateTime={date}>{formatBusinessDate(date, locale)}</time>
          </span>
          <button type="button" className="iconbtn" aria-label={t('day.next')} onClick={() => go(addDays(date, 1))}>
            <Icon name="right" />
          </button>
          {date !== today ? (
            <button type="button" className="btn-secondary" onClick={() => go(today)}>
              {t('day.today')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="hqscroll">
        {week.data ? (
          <div className="edcard hqweek">
            <table className="tbl" aria-label={t('hq.overview.week')}>
              <thead>
                <tr>
                  <th>{t('hq.overview.location')}</th>
                  {week.data.dates.map((d) => (
                    <th key={d} aria-current={d === date ? 'date' : undefined}>
                      <button type="button" className="hqweek-day" onClick={() => go(d)}>
                        {formatDayShort(d, locale)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {week.data.locations.map((l) => (
                  <tr key={l.locationId}>
                    <th scope="row">{l.name}</th>
                    {l.days.map((d, i) => (
                      <td
                        key={week.data.dates[i]}
                        className="mono"
                        aria-current={week.data.dates[i] === date ? 'date' : undefined}
                      >
                        {t('hq.overview.coversShort', { count: d.covers })}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {day.isPending ? (
          <LoadingState />
        ) : day.error || !day.data ? (
          <ErrorState error={day.error} onRetry={() => void day.refetch()} />
        ) : (
          <>
            <p className="hqtotals" role="status">
              {[
                t('hq.overview.reservations', { count: day.data.totals.reservations }),
                t('hq.overview.coversShort', { count: day.data.totals.covers }),
                t('hq.overview.locations', { count: day.data.locations.length }),
              ].join(' · ')}
            </p>
            <div className="hqgrid">
              {day.data.locations.map((l) => (
                <LocationCard key={l.locationId} day={l} date={date} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function LocationCard({ day, date }: { day: HqLocationDay; date: string }) {
  const { t } = useTranslation();
  const at = `/l/${day.locationId}/reservations?date=${date}`;
  return (
    <section className="edcard hqcard" aria-labelledby={`hq-${day.locationId}`}>
      <div className="edtitle spread">
        <div>
          <h2 id={`hq-${day.locationId}`}>{day.name}</h2>
          <p className="meta">
            {[
              t('hq.overview.reservations', { count: day.totals.reservations }),
              t('hq.overview.coversShort', { count: day.totals.covers }),
            ].join(' · ')}
            {day.totals.requests ? ` · ${t('hq.overview.requests', { count: day.totals.requests })}` : ''}
            {day.totals.unassigned ? ` · ${t('hq.overview.unassigned', { count: day.totals.unassigned })}` : ''}
          </p>
        </div>
        <Link className="btn-secondary" to={at}>
          {t('hq.overview.open')}
        </Link>
      </div>
      {day.items.length === 0 ? (
        <p className="empty-note">{t('hq.overview.empty')}</p>
      ) : (
        <table className="tbl hqlist rowcards" ref={stackTable}>
          <thead>
            <tr>
              <th>{t('res.list.time')}</th>
              <th>{t('res.list.guest')}</th>
              <th>{t('res.list.party')}</th>
              <th>{t('res.list.table')}</th>
              <th>{t('res.list.status')}</th>
            </tr>
          </thead>
          <tbody>
            {day.items.map((r) => {
              const gone = r.bookingStatus === 'cancelled' || r.bookingStatus === 'no_show';
              return (
                <tr key={r.id} className={gone ? 'dim' : undefined}>
                  <td className="mono">{r.time}</td>
                  <td>
                    <Link to={`${at}&r=${r.id}`}>{r.guestName ?? t('hq.overview.noName')}</Link>
                    <Paperclip facts={r} />
                  </td>
                  <td className="mono">{r.partySize}</td>
                  <td>{r.seat ?? <span className="ink3">{t('hq.overview.noTable')}</span>}</td>
                  <td>
                    {t(`res.booking.${r.bookingStatus}`)}
                    {r.bookingStatus === 'confirmed' && r.visitStatus !== 'expected' ? (
                      <span className="ink3"> · {t(`res.visit.${r.visitStatus}`)}</span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
