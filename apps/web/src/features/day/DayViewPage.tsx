import type { Locale } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { addDays, businessDate, formatBusinessDate, isBusinessDate } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';

/**
 * The day view frame (A-01): the business date in the location's own time
 * zone (ADR 0016) — never the browser's — with previous, next and today.
 * Reservations arrive in later blocks; until then the day is empty.
 */
export function DayViewPage() {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const [params, setParams] = useSearchParams();
  const today = businessDate(new Date(), location.timezone);
  const requested = params.get('date');
  const date = isBusinessDate(requested) ? requested : today;
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const label = formatBusinessDate(date, locale);
  const go = (next: string) => setParams(next === today ? {} : { date: next });

  return (
    <div className="work" style={{ padding: 0 }}>
      <section className="work-main" aria-labelledby="day-title">
        <div className="planhead">
          <h1 id="day-title">{t('day.title')}</h1>
          <div className="datenav" role="group" aria-label={t('day.dateLabel')}>
            <button
              type="button"
              className="iconbtn"
              aria-label={t('day.previous')}
              onClick={() => go(addDays(date, -1))}
            >
              <Icon name="left" />
            </button>
            <span className="datebox" aria-live="polite">
              <time dateTime={date}>{label}</time>
            </span>
            <button type="button" className="iconbtn" aria-label={t('day.next')} onClick={() => go(addDays(date, 1))}>
              <Icon name="right" />
            </button>
            <button type="button" className="btn" disabled={date === today} onClick={() => go(today)}>
              {t('day.today')}
            </button>
          </div>
          <span className="field-hint">{t('day.reservations', { count: 0 })}</span>
        </div>
        <div className="card state">
          <Icon name="inbox" className="state-icon" />
          <h2>{t('day.emptyTitle')}</h2>
          <p>{t('day.emptyBody', { date: label })}</p>
        </div>
      </section>
      <aside className="work-panel" aria-label={t('shell.emptyPanel.title')}>
        <div className="card state">
          <h2>{t('shell.emptyPanel.title')}</h2>
          <p>{t('shell.emptyPanel.body')}</p>
        </div>
      </aside>
    </div>
  );
}
