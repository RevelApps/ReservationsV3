import { type OpeningHoursBlock, overlappingOpeningHours } from '@guestit/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../ui/Icon';
import { WEEKDAYS } from './controls';

const QUARTERS = Array.from(
  { length: 96 },
  (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`,
);

/** A block runs past midnight exactly when it closes at or before it opens. */
const block = (weekday: number, opens: string, closes: string): OpeningHoursBlock => ({
  weekday,
  opens,
  closes,
  closesNextDay: closes <= opens,
});

const sorted = (blocks: readonly OpeningHoursBlock[]) =>
  [...blocks].sort((a, b) => a.weekday - b.weekday || a.opens.localeCompare(b.opens));

const same = (a: readonly OpeningHoursBlock[], b: readonly OpeningHoursBlock[]) =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/**
 * DR-191 (2): the opening hours guests see on the booking page and on their
 * reservation page — several blocks a day, a block may run past midnight. They
 * are information only: when guests can book is set by the services (Opening
 * hours → services), never here. The week is saved at once, after a check
 * that no block overlaps another (the server checks the same).
 */
export function OpeningHoursEditor({
  value,
  readOnly,
  onSave,
}: {
  value: readonly OpeningHoursBlock[];
  readOnly: boolean;
  onSave: (blocks: OpeningHoursBlock[]) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<OpeningHoursBlock[]>(() => sorted(value));
  const [seen, setSeen] = useState(value);
  if (!same(seen, value)) {
    // A saved (or reloaded) week that differs replaces the draft; a refetch of the same week keeps the edits.
    setSeen(value);
    setDraft(sorted(value));
  }
  const overlapping = new Set(overlappingOpeningHours(draft));
  const changed = !same(draft, value);
  const change = (index: number, next: OpeningHoursBlock) =>
    setDraft((now) => now.map((item, i) => (i === index ? next : item)));
  const remove = (index: number) => setDraft((now) => now.filter((_, i) => i !== index));
  const add = (weekday: number) => {
    const day = draft.filter((item) => item.weekday === weekday);
    // A new block starts where the day's last one closes (or at noon), for two hours.
    const last = day.length > 0 ? day[day.length - 1]! : null;
    const opens = last && !last.closesNextDay ? last.closes : '12:00';
    const index = QUARTERS.indexOf(opens);
    const closes = QUARTERS[(index + 8) % QUARTERS.length]!;
    setDraft((now) => sorted([...now, block(weekday, opens, closes)]));
  };

  return (
    <div className="edsec" data-testid="opening-hours-editor">
      <p className="sub">{t('settings.openingHours.hint')}</p>
      {WEEKDAYS.map((weekday) => {
        const blocks = draft.map((item, index) => ({ item, index })).filter(({ item }) => item.weekday === weekday);
        const day = t(`settings.days.long.${weekday}`);
        return (
          <div className="linkrow" key={weekday} style={weekday === 1 ? { borderTop: 'none' } : undefined}>
            <span className="tx" style={{ minWidth: '10ch' }}>
              <b>{day}</b>
            </span>
            <span style={{ display: 'grid', gap: 6, flex: 1 }}>
              {blocks.length === 0 ? <span className="ink3">{t('settings.openingHours.closed')}</span> : null}
              {blocks.map(({ item, index }) => (
                <span key={index} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    className="selin"
                    aria-label={t('settings.openingHours.opens', { day })}
                    value={item.opens}
                    disabled={readOnly}
                    onChange={(e) => change(index, block(weekday, e.target.value, item.closes))}
                  >
                    {QUARTERS.map((q) => (
                      <option key={q}>{q}</option>
                    ))}
                  </select>
                  <span aria-hidden="true">–</span>
                  <select
                    className="selin"
                    aria-label={t('settings.openingHours.closes', { day })}
                    value={item.closes}
                    disabled={readOnly}
                    onChange={(e) => change(index, block(weekday, item.opens, e.target.value))}
                  >
                    {QUARTERS.map((q) => (
                      <option key={q}>{q}</option>
                    ))}
                  </select>
                  {item.closesNextDay && item.closes !== '00:00' ? (
                    <span className="pill neu">{t('settings.openingHours.nextDay')}</span>
                  ) : null}
                  {overlapping.has(index) ? (
                    <span className="pill cau" role="alert">
                      {t('settings.openingHours.overlap')}
                    </span>
                  ) : null}
                  {readOnly ? null : (
                    <button
                      type="button"
                      className="btn-text"
                      aria-label={t('settings.openingHours.remove', { day, opens: item.opens })}
                      onClick={() => remove(index)}
                    >
                      <Icon name="x" />
                    </button>
                  )}
                </span>
              ))}
            </span>
            {readOnly ? null : (
              <button
                type="button"
                className="btn-text"
                aria-label={t('settings.openingHours.add', { day })}
                disabled={blocks.length >= 5}
                onClick={() => add(weekday)}
              >
                <Icon name="plus" /> {t('settings.openingHours.addShort')}
              </button>
            )}
          </div>
        );
      })}
      {readOnly ? null : (
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button
            type="button"
            className="btn-primary"
            disabled={!changed || overlapping.size > 0}
            onClick={() => onSave(sorted(draft))}
          >
            {t('settings.openingHours.save')}
          </button>
          <button type="button" className="btn-secondary" disabled={!changed} onClick={() => setDraft(sorted(value))}>
            {t('settings.openingHours.discard')}
          </button>
        </div>
      )}
    </div>
  );
}
