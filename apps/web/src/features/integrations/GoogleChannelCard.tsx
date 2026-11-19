import { type ChannelReport, type Locale, MAX_CHANNEL_REPORT_DAYS } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { percent } from '../reports/format';
import { useScope } from '../reservations/queries';

const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/**
 * Google as a channel in the reports (block B33; FEAT-009 P11): per origin
 * (the reservation link, or "channel unknown" for bookings staff marked as
 * Google) the reservations, guests, cancellations and no-shows, the share of
 * all reservations, and guests per weekday and arrival hour. Revenue shows
 * "—": there is no till data yet (O12). No commission or conversion
 * estimates. Hidden when the period has no Google booking at all.
 */
export function GoogleChannelCard({
  from,
  to,
  days,
  locale,
}: {
  from: string;
  to: string;
  days: number;
  locale: Locale;
}) {
  const scope = useScope();
  const fits = days <= MAX_CHANNEL_REPORT_DAYS;
  const query = useQuery({
    queryKey: ['reports', scope.locationId, 'channels', 'google', from, to],
    queryFn: () => api.googleChannelReport(scope, from, to),
    enabled: fits,
  });
  if (!fits || !query.data) return null;
  const report = query.data;
  const any = report.origins.some((o) => o.reservations + o.cancellations > 0);
  if (!any) return null;
  return <GoogleChannelView report={report} locale={locale} />;
}

function GoogleChannelView({ report, locale }: { report: ChannelReport; locale: Locale }) {
  const { t } = useTranslation();
  const google = report.origins.reduce((a, o) => a + o.reservations, 0);
  const share = report.allReservations ? google / report.allReservations : 0;
  const busiestHour = report.hours.reduce((best, v, h) => (v > report.hours[best]! ? h : best), 0);
  return (
    <section className="card reportcard" aria-labelledby="rep-google">
      <h2 id="rep-google">{t('reports.google.title')}</h2>
      <p className="t-sm ink3">{t('reports.google.sub', { share: percent(share, locale, 0) })}</p>
      <div className="reporttable">
        <table className="tbl" aria-labelledby="rep-google">
          <thead>
            <tr>
              <th scope="col">{t('reports.google.col.origin')}</th>
              <th scope="col">{t('reports.google.col.reservations')}</th>
              <th scope="col">{t('reports.google.col.guests')}</th>
              <th scope="col">{t('reports.google.col.cancellations')}</th>
              <th scope="col">{t('reports.google.col.noShows')}</th>
              <th scope="col">{t('reports.google.col.revenue')}</th>
            </tr>
          </thead>
          <tbody>
            {report.origins.map((o) => (
              <tr key={o.origin}>
                <td>{t(`reports.google.origin.${o.origin}`)}</td>
                <td className="mono">{o.reservations}</td>
                <td className="mono">{o.guests}</td>
                <td className="mono">{o.cancellations}</td>
                <td className="mono">{o.noShows}</td>
                <td className="mono">—</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>{t('reports.google.weekdays')}</h3>
      <div className="reporttable">
        <table className="tbl" aria-label={t('reports.google.weekdays')}>
          <thead>
            <tr>
              {WEEKDAY_KEYS.map((k) => (
                <th key={k} scope="col">
                  {t(`reports.google.day.${k}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {report.weekdays.map((v, i) => (
                <td key={WEEKDAY_KEYS[i]} className="mono">
                  {v}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {report.hours.some((v) => v > 0) ? (
        <p className="t-sm ink2">
          {t('reports.google.peakHour', { hour: `${String(busiestHour).padStart(2, '0')}:00` })}
        </p>
      ) : null}
      <p className="t-sm ink3">{t('reports.google.note')}</p>
    </section>
  );
}
