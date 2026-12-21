import type { OpeningHoursBlock } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';

/** A Monday in UTC, so weekday names come from the browser's own calendar (1 = Monday … 7 = Sunday). */
const MONDAY = Date.UTC(2024, 0, 1);

/** The weekday's name in the guest's language. */
export function weekdayName(weekday: number, language: string): string {
  return new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(MONDAY + (weekday - 1) * 86_400_000),
  );
}

/**
 * DR-191: what a guest may want to know about the restaurant besides booking —
 * the opening hours (information only: the times to book come from the
 * availability, never from these). Shown on the booking page and on the
 * guest's own reservation page; nothing is shown while nothing is entered.
 */
export function LocationInfo({ openingHours }: { openingHours: readonly OpeningHoursBlock[] }) {
  const { t, i18n } = useTranslation();
  if (openingHours.length === 0) return null;
  const language = i18n.resolvedLanguage ?? 'nl';
  return (
    <details className="pub-info" data-testid="opening-hours">
      <summary>{t('pub.info.openingHours')}</summary>
      <dl className="pub-hours">
        {[1, 2, 3, 4, 5, 6, 7].map((weekday) => {
          const blocks = openingHours.filter((block) => block.weekday === weekday);
          return (
            <div key={weekday} className="pub-hours-day">
              <dt>{weekdayName(weekday, language)}</dt>
              <dd>
                {blocks.length === 0
                  ? t('pub.info.closed')
                  : blocks
                      .map((block) =>
                        // Closing at midnight needs no "next day".
                        block.closesNextDay && block.closes !== '00:00'
                          ? t('pub.info.blockNextDay', { opens: block.opens, closes: block.closes })
                          : t('pub.info.block', { opens: block.opens, closes: block.closes }),
                      )
                      .join(', ')}
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="pub-hours-note">{t('pub.info.hoursNote')}</p>
    </details>
  );
}
