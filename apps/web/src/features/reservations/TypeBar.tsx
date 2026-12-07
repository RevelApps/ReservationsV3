import { useTranslation } from 'react-i18next';
import { FilterRow } from './FiltersMenu';
import { NO_TYPE } from './model';
import type { TypeInfo } from './ReservationList';

interface Props {
  types: Map<string, TypeInfo>;
  /** Bookings per type id and NO_TYPE on the day or service shown (model.typeCounts). */
  counts: Map<string, number>;
  /** The chosen type id, NO_TYPE, or null for all. */
  value: string | null;
  onChange: (value: string | null) => void;
}

/**
 * Bookings per reservation type (block B29; FEAT-003 C10, C11): one chip per
 * active type, plus a switched-off type that bookings of this day still
 * carry, plus "No type". A chip filters the list; the counts are those of the
 * period report (register DR-78). Shown only when there is a type to show.
 * FEAT-014 item 2: only inside the Filters menu — the separate row of type
 * chips above the grid is gone.
 */
export function TypeBar({ types, counts, value, onChange }: Props) {
  const { t } = useTranslation();
  const shown = [...types.entries()].filter(([id, x]) => x.active || (counts.get(id) ?? 0) > 0);
  if (shown.length === 0) return null;
  const chip = (key: string, content: React.ReactNode, title: string) => (
    <button
      key={key}
      type="button"
      className={`chip${value === key ? ' on' : ''}`}
      aria-pressed={value === key}
      title={title}
      onClick={() => onChange(value === key ? null : key)}
    >
      {content} <span className="mono">{counts.get(key) ?? 0}</span>
    </button>
  );
  return (
    <FilterRow label={t('res.type.label')}>
      {shown.map(([id, x]) =>
        chip(
          id,
          <>
            <i className="typedot" style={{ background: x.colour }} />
            {x.name}
          </>,
          t('res.type.only', { name: x.name }),
        ),
      )}
      {chip(NO_TYPE, t('res.type.none'), t('res.type.onlyNone'))}
    </FilterRow>
  );
}
