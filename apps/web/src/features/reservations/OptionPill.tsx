import type { Reservation } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { optionExpired } from './labels';
import { useNow } from './useNow';

/**
 * ZC item 2: "Optie tot 24 dec" while it runs, "Optie verlopen" once it ran out.
 * Only on a live reservation whose guest is still expected: once they arrived
 * the option no longer matters (Codex finding 2). An expired option never
 * cancels by itself.
 */
export function OptionPill({
  r,
}: {
  r: Pick<Reservation, 'optionUntil' | 'bookingStatus' | 'visitStatus' | 'timeZone'>;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const live = r.bookingStatus === 'confirmed' || r.bookingStatus === 'request';
  if (!live || r.visitStatus !== 'expected' || !r.optionUntil) return null;
  if (optionExpired(r, now)) {
    return (
      <span className="pill neg" data-testid="option-pill">
        {t('res.option.expired')}
      </span>
    );
  }
  const when = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? 'nl', {
    day: 'numeric',
    month: 'short',
    timeZone: r.timeZone,
  }).format(new Date(r.optionUntil));
  return (
    <span className="pill cau" data-testid="option-pill">
      {t('res.option.until', { when })}
    </span>
  );
}
