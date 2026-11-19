import { type ExperienceReport, type Locale, MAX_EXPERIENCE_REPORT_DAYS } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { formatBusinessDate } from '../../lib/i18n';
import { number } from '../reports/format';
import { useScope } from '../reservations/queries';

/**
 * Booking Experiences in the reports (block B32; FEAT-007 P12, § 2 item 14):
 * per experience what was shown, chosen, booked and given, with the estimated
 * cost of what was given; per evening the first round and the table rounds.
 * No revenue is claimed. Shown counts are indicative (P13; register DR-19).
 * Nothing is shown for a location that never had an experience, or for a
 * period longer than the report covers.
 */
export function ExperienceReportCard({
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
  const fits = days <= MAX_EXPERIENCE_REPORT_DAYS;
  const query = useQuery({
    queryKey: ['reports', scope.locationId, 'experiences', from, to],
    queryFn: () => api.bookingExperienceReport(scope, from, to),
    enabled: fits,
  });
  if (!fits || !query.data || query.data.items.length === 0) return null;
  return <ExperienceReportView report={query.data} locale={locale} />;
}

function ExperienceReportView({ report, locale }: { report: ExperienceReport; locale: Locale }) {
  const { t } = useTranslation();
  const money = (amount: string) =>
    new Intl.NumberFormat(locale === 'en' ? 'en-GB' : 'nl-NL', { style: 'currency', currency: 'EUR' }).format(
      Number(amount),
    );
  return (
    <section className="card reportcard" aria-labelledby="rep-bx">
      <h2 id="rep-bx">{t('bx.report.title')}</h2>
      <p className="t-sm ink3">{t('bx.report.sub')}</p>
      <div className="reporttable">
        <table className="tbl" aria-labelledby="rep-bx">
          <thead>
            <tr>
              <th scope="col">{t('bx.report.col.name')}</th>
              <th scope="col">{t('bx.report.col.shown')}</th>
              <th scope="col">{t('bx.report.col.selected')}</th>
              <th scope="col">{t('bx.report.col.booked')}</th>
              <th scope="col">{t('bx.report.col.otherTime')}</th>
              <th scope="col">{t('bx.report.col.issued')}</th>
              <th scope="col">{t('bx.report.col.cost')}</th>
            </tr>
          </thead>
          <tbody>
            {report.items.map((item) => (
              <tr key={item.experienceId}>
                <td>
                  <b>{item.name}</b>
                  {item.status === 'paused' ? <span className="ink3"> · {t('settings.bx.status.paused')}</span> : null}
                </td>
                <td className="mono">{item.shown}</td>
                <td className="mono">{item.selected}</td>
                <td className="mono">{item.booked}</td>
                <td className="mono">{item.bookedOtherTime}</td>
                <td className="mono">{item.issued}</td>
                <td className="mono">{money(item.estimatedCost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {report.evenings.length ? (
        <>
          <h3>{t('bx.report.eveningsTitle')}</h3>
          <div className="reporttable">
            <table className="tbl" aria-label={t('bx.report.eveningsTitle')}>
              <thead>
                <tr>
                  <th scope="col">{t('reports.col.day')}</th>
                  <th scope="col">{t('bx.report.col.window')}</th>
                  <th scope="col">{t('bx.report.col.firstRound')}</th>
                  <th scope="col">{t('bx.report.col.withExperience')}</th>
                  <th scope="col">{t('reports.col.turns')}</th>
                </tr>
              </thead>
              <tbody>
                {[...report.evenings].reverse().map((evening) => (
                  <tr key={`${evening.date}-${evening.windowStart}`}>
                    <td>{formatBusinessDate(evening.date, locale)}</td>
                    <td className="mono">
                      {evening.windowStart}–{evening.windowEnd}
                    </td>
                    <td className="mono">{evening.firstRound}</td>
                    <td className="mono">{evening.withExperience}</td>
                    <td className="mono">{evening.turns === null ? '—' : number(evening.turns, locale, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
      <p className="t-sm ink3">{t('bx.report.note')}</p>
    </section>
  );
}
