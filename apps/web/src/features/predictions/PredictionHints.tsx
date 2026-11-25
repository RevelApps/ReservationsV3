import type { Locale, Reservation } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { number } from '../reports/format';
import { usePredictions } from './queries';

/**
 * Expected no-shows and cancellations of the day (block B21b; PRED-003,
 * PRED-004; register DR-89): advisory, only with prediction.read and only
 * once the location has history to estimate from.
 */
export function DayForecast({ date }: { date: string }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const predictions = usePredictions(date);
  const expected = predictions.data?.expected;
  if (!expected || expected.reservations === 0 || (expected.noShows === null && expected.cancellations === null))
    return null;
  const parts = [
    expected.noShows === null ? null : t('predict.noShows', { value: number(expected.noShows, locale, 1) }),
    expected.cancellations === null
      ? null
      : t('predict.cancellations', { value: number(expected.cancellations, locale, 1) }),
  ].filter(Boolean);
  return (
    <span className="pill neu dayforecast" title={t('predict.dayHint')} data-testid="day-forecast">
      {t('predict.expected', { parts: parts.join(' · ') })}
    </span>
  );
}

/**
 * The predicted stay of a saved reservation (block B21b; PRED-001; register
 * DR-89 a): advisory only — the booking keeps the stay rule's length.
 */
export function PredictedStay({ reservation }: { reservation: Pick<Reservation, 'id' | 'businessDate'> }) {
  const { t } = useTranslation();
  const predictions = usePredictions(reservation.businessDate);
  const prediction = predictions.data?.reservations.find((item) => item.reservationId === reservation.id);
  if (!prediction) return null;
  const { minutes, source, samples, plannedMinutes } = prediction.duration;
  return (
    <p className="t-sm ink3" data-testid="predicted-stay">
      {source === 'default'
        ? t('predict.stayDefault', { minutes })
        : t('predict.stay', { minutes, count: samples, planned: plannedMinutes })}
    </p>
  );
}
