import type { AdviceItem, Locale } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { addDays, formatBusinessDate } from '../../lib/i18n';
import type { Scope } from '../../lib/api/endpoints';

/** The watcher looks this many days ahead, today included. */
export const ADVICE_DAYS = 31;
/** At most this many dates are named in one piece of advice; the rest is a count. */
const NAMED_DATES = 4;

/**
 * The watcher (FEAT-037; register DR-197): advice on the tables and their
 * rules, computed by the booking engine for the coming weeks. Read only:
 * nothing changes until staff change it themselves.
 */
export function AdviceCard({ scope, today, locale }: { scope: Scope; today: string; locale: Locale }) {
  const { t } = useTranslation();
  const to = addDays(today, ADVICE_DAYS - 1);
  const advice = useQuery({
    queryKey: ['reports', scope.locationId, 'advice', today, to],
    queryFn: () => api.locationAdvice(scope, today, to),
  });
  if (!advice.data) return null;
  const { items, datesChecked } = advice.data;
  return (
    <section className="card reportcard advicecard" aria-labelledby="rep-advice">
      <h2 id="rep-advice">{t('reports.advice.title')}</h2>
      <p className="t-sm ink3">{t('reports.advice.sub', { count: ADVICE_DAYS })}</p>
      {items.length === 0 ? (
        <p className="t-sm ink3">{t('reports.advice.none', { count: datesChecked })}</p>
      ) : (
        <ul className="advicelist">
          {items.map((item) => (
            <li key={`${item.kind}-${item.partySize ?? item.subjects.join(',')}`} className="adviceitem">
              <AdviceText item={item} locale={locale} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AdviceText({ item, locale }: { item: AdviceItem; locale: Locale }) {
  const { t } = useTranslation();
  const list = (values: string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(values);
  if (item.kind === 'combination-seats') {
    return (
      <>
        <strong>{t('reports.advice.combinationTitle', { name: item.subjects[0] })}</strong>
        <p>{t('reports.advice.combinationBody', { name: item.subjects[0], max: item.maxParty, seats: item.seats })}</p>
        <p className="advicedo">{t('reports.advice.combinationDo', { seats: item.seats })}</p>
      </>
    );
  }
  if (item.kind === 'large-table-online') {
    return (
      <>
        <strong>{t('reports.advice.largeTitle', { tables: list(item.subjects) })}</strong>
        <p>{t('reports.advice.largeBody', { tables: list(item.subjects) })}</p>
        <p className="advicedo">{t('reports.advice.largeDo')}</p>
      </>
    );
  }
  const party = item.partySize ?? 0;
  const named = item.days.slice(0, NAMED_DATES).map((day) => {
    const times = day.times.length === 1 ? day.times[0]! : `${day.times[0]}–${day.times.at(-1)}`;
    return `${formatBusinessDate(day.date, locale)} (${times})`;
  });
  const more = item.days.length - named.length;
  return (
    <>
      <strong>{t('reports.advice.minimumTitle', { count: party, days: item.days.length })}</strong>
      <p>
        {t('reports.advice.minimumBody', { count: party, dates: list(named) })}
        {more > 0 ? ` ${t('reports.advice.moreDates', { count: more })}` : ''}
      </p>
      {item.subjects.length > 0 ? (
        <p>{t('reports.advice.minimumTables', { count: item.subjects.length, tables: list(item.subjects) })}</p>
      ) : null}
      {item.demand && item.demand.requests > 0 ? (
        <p className="t-sm ink3">
          {t('reports.advice.demand', { count: item.demand.requests, rejected: item.demand.rejected, party })}
        </p>
      ) : null}
      <p className="advicedo">{t('reports.advice.minimumDo', { count: party })}</p>
    </>
  );
}
