import type { Locale, ReportFigures } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { number, percent } from './format';

/**
 * The headline figures (REP-001, REP-003; register DR-88 b), each with what it
 * counts: the denominator is always shown, an estimate is called one, and a
 * figure without data says so rather than showing zero.
 */
export function FigureTiles({ figures, locale }: { figures: ReportFigures; locale: Locale }) {
  const { t } = useTranslation();
  const none = '—';
  const tiles: { key: string; value: string; detail: string; tone: string }[] = [
    {
      key: 'guests',
      value: number(figures.guests, locale),
      detail: t('reports.tile.guestsDetail', { arrived: figures.arrived, booked: figures.booked }),
      tone: 'neu',
    },
    {
      key: 'occupancy',
      value: figures.occupancy.rate === null ? none : percent(figures.occupancy.rate, locale, 0),
      detail: t('reports.tile.occupancyDetail'),
      tone: 'neu',
    },
    {
      key: 'noShows',
      value: figures.noShows.rate === null ? none : percent(figures.noShows.rate, locale),
      detail: t('reports.tile.noShowsDetail', { count: figures.noShows.count, of: figures.noShows.of }),
      tone: (figures.noShows.rate ?? 0) > 0.05 ? 'cau' : 'pos',
    },
    {
      key: 'cancelled',
      value: figures.cancellations.rate === null ? none : percent(figures.cancellations.rate, locale),
      detail: t('reports.tile.cancelledDetail', { count: figures.cancellations.count, of: figures.cancellations.of }),
      tone: (figures.cancellations.rate ?? 0) > 0.08 ? 'cau' : 'neu',
    },
    {
      key: 'party',
      value: figures.averagePartySize === null ? none : number(figures.averagePartySize, locale, 1),
      detail: t('reports.tile.partyDetail'),
      tone: 'neu',
    },
    {
      key: 'stay',
      value: figures.stay.minutes === null ? none : t('reports.minutes', { count: figures.stay.minutes }),
      detail:
        figures.stay.source === 'measured'
          ? t('reports.tile.stayMeasured', { count: figures.stay.measuredVisits })
          : t('reports.tile.stayPlanned'),
      tone: 'neu',
    },
    {
      key: 'turns',
      value: figures.turns.value === null ? none : number(figures.turns.value, locale, 2),
      detail: figures.turns.services
        ? t('reports.tile.turnsDetail', { count: figures.turns.services })
        : t('reports.tile.turnsNone'),
      tone: 'neu',
    },
    {
      key: 'repeat',
      value: figures.repeat.rate === null ? none : percent(figures.repeat.rate, locale, 0),
      detail: figures.repeat.of
        ? t('reports.tile.repeatDetail', { count: figures.repeat.of })
        : t('reports.tile.repeatNone'),
      tone: 'neu',
    },
  ];
  return (
    <div className="reportgrid" role="list" aria-label={t('reports.figures')}>
      {tiles.map((tile) => (
        <div key={tile.key} className={`card tile${tile.value === none ? ' nofig' : ''}`} role="listitem">
          <span className="tl">{t(`reports.tile.${tile.key}`)}</span>
          <div className="tv">{tile.value}</div>
          <span className={`pill ${tile.tone}`}>{tile.detail}</span>
        </div>
      ))}
    </div>
  );
}
