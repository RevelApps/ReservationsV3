import type { Reservation } from '@guestit/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../ui/Icon';
import { isLive } from '../reservations/model';
import type { Moment } from '../reservations/phone-tables';

/**
 * The bar above the drawn floor plan (FEAT-041; register DR-208): now, a
 * quarter earlier or later, and every quarter of the services in one tap; on
 * the right the bookings that have no table yet.
 */
export function PlanBar({
  moments,
  chosen,
  isToday,
  shown,
  rows,
  onTime,
  loose,
  looseOpen,
  onLoose,
}: {
  moments: readonly Moment[];
  /** The chosen quarter; null is now, or the start of another day. */
  chosen: Moment | null;
  isToday: boolean;
  /** The time the plan shows, as text. */
  shown: string;
  rows: readonly Reservation[];
  /** null = now. */
  onTime: (time: string | null) => void;
  loose: number;
  looseOpen: boolean;
  onLoose: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);

  // Now and another day's first view stand before the first quarter.
  const at = chosen ? moments.indexOf(chosen) : -1;
  const earlier = at > 0 ? moments[at - 1]!.time : null;
  const later = moments[at + 1]?.time;
  const arrivals = new Set(rows.filter(isLive).map((r) => Date.parse(r.startAt)));
  const pick = (time: string | null) => {
    setOpen(false);
    onTime(time);
  };
  return (
    <div className="fp-bar">
      <div className="fp-time" role="group" aria-label={t('phone.tiles.time')}>
        {isToday ? (
          <button type="button" className="fp-now" aria-pressed={!chosen} onClick={() => pick(null)}>
            {t('phone.tiles.now')}
          </button>
        ) : null}
        <button
          type="button"
          className="fp-step"
          aria-label={t('floorPlan.earlier')}
          disabled={at < 0 || (at === 0 && !isToday)}
          onClick={() => pick(earlier)}
        >
          <Icon name="left" />
        </button>
        <button
          type="button"
          className="fp-clock"
          aria-expanded={open}
          aria-label={t('floorPlan.chooseTime', { time: shown })}
          onClick={() => setOpen(!open)}
        >
          {shown}
        </button>
        <button
          type="button"
          className="fp-step"
          aria-label={t('floorPlan.later')}
          disabled={!later}
          onClick={() => pick(later!)}
        >
          <Icon name="right" />
        </button>
        {open ? (
          <div className="fp-times" role="dialog" aria-label={t('phone.tiles.time')}>
            <div className="fp-quarters">
              {moments.map((m) => (
                <button key={m.instant} type="button" aria-pressed={m === chosen} onClick={() => pick(m.time)}>
                  {m.time}
                  {arrivals.has(m.instant) ? <i aria-hidden="true" /> : null}
                </button>
              ))}
            </div>
            <p>
              <i aria-hidden="true" />
              {t('floorPlan.arrivals')}
            </p>
          </div>
        ) : null}
      </div>
      <p className="fp-hint">{t('floorPlan.hint')}</p>
      <button type="button" className="fp-loosebtn" aria-expanded={looseOpen} onClick={onLoose}>
        {t('floorPlan.withoutTable')} <b>{loose}</b>
      </button>
    </div>
  );
}
