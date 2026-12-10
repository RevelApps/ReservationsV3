import type { DaySummary, Locale } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { addDays, formatBusinessDate, localeTag } from '../../lib/i18n';
import { ErrorState, LoadingState } from '../../ui/States';
import { useDaySummary } from './queries';

/**
 * FEAT-024 P3: the Week and Month views of Bookings (prototype v48
 * `weekOverzicht` / `maandOverzicht`). Each day is a button that opens the
 * day; the figures come from the server (`GET day-summary`).
 */
export type Period = 'day' | 'week' | 'month';

const parse = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
};
/** Monday of the week of the date (ISO week). */
export const mondayOf = (date: string) => addDays(date, -((parse(date).getUTCDay() + 6) % 7));
export const firstOfMonth = (date: string) => `${date.slice(0, 7)}-01`;
/** The same day one month on or back, on the first of the month (prototype `schuifPeriode`). */
export function shiftMonth(date: string, n: number): string {
  const d = parse(date);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  return target.toISOString().slice(0, 10);
}

/** The visible days: seven from Monday, or the whole weeks around the month. */
export function periodRange(period: 'week' | 'month', date: string): { from: string; to: string; days: string[] } {
  const from = mondayOf(period === 'week' ? date : firstOfMonth(date));
  let count = 7;
  if (period === 'month') {
    const first = parse(firstOfMonth(date));
    const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    count = Math.ceil((((first.getUTCDay() + 6) % 7) + length) / 7) * 7;
  }
  const days = Array.from({ length: count }, (_, i) => addDays(from, i));
  return { from, to: days[days.length - 1]!, days };
}

/** The label between the arrows: "5 Oct – 11 Oct" or "October 2026". */
export function periodLabel(period: 'week' | 'month', date: string, locale: Locale): string {
  const tag = localeTag(locale);
  if (period === 'month')
    return new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(parse(date));
  const fmt = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const monday = mondayOf(date);
  return `${fmt.format(parse(monday))} – ${fmt.format(parse(addDays(monday, 6)))}`;
}

export function PeriodOverview({
  period,
  date,
  onOpenDay,
}: {
  period: 'week' | 'month';
  date: string;
  onOpenDay: (date: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const range = periodRange(period, date);
  const summary = useDaySummary(range.from, range.to, true);
  if (summary.isPending) return <LoadingState label={t('common.loading')} />;
  if (summary.isError) return <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />;
  const byDate = new Map(summary.data.items.map((d) => [d.businessDate, d]));
  const today = summary.data.today;
  const tag = localeTag(locale);
  const weekday = new Intl.DateTimeFormat(tag, { weekday: 'long', timeZone: 'UTC' });
  const short = new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' });
  const dayMonth = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const serviceName = (name: string | null) => name ?? t('res.period.other');
  const aria = (d: DaySummary) =>
    `${formatBusinessDate(d.businessDate, locale)}: ${
      d.open
        ? t('res.period.aria', {
            reservations: t('res.period.reservations', { count: d.reservations }),
            guests: t('res.period.guests', { count: d.guests }),
          })
        : t('res.period.closed')
    }. ${t('res.period.openDay')}`;

  if (period === 'week')
    return (
      <div className="pw" data-testid="period-week">
        <div className="pw-week">
          {range.days.map((iso) => {
            const d = byDate.get(iso);
            if (!d) return null;
            return (
              <button
                key={iso}
                type="button"
                className={`pw-dag${iso === today ? ' vandaag' : ''}${d.open ? '' : ' dicht'}`}
                aria-label={aria(d)}
                onClick={() => onOpenDay(iso)}
              >
                <span className="k">
                  <b>{weekday.format(parse(iso))}</b>
                  <span>{dayMonth.format(parse(iso))}</span>
                </span>
                {d.notice ? <span className="mel">{t('res.period.closedFor', { reason: d.notice })}</span> : null}
                {d.open ? (
                  <>
                    <span className="g">
                      {d.guests} <small>{t('res.period.guestsWord', { count: d.guests })}</small>
                    </span>
                    <span className="r">{t('res.period.reservations', { count: d.reservations })}</span>
                    <span className="pw-bar" title={t('res.period.peak', { pct: d.peakPct })}>
                      <i className={d.peakPct >= 90 ? 'vol' : undefined} style={{ width: `${d.peakPct}%` }} />
                    </span>
                    {d.services.map((s) => (
                      <span key={s.name ?? ''} className="d">
                        <span>{serviceName(s.name)}</span>
                        <span>
                          {s.reservations} · {t('res.period.guestsShort', { count: s.guests })}
                        </span>
                      </span>
                    ))}
                  </>
                ) : (
                  <span className="r">{t('res.period.closed')}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );

  const month = firstOfMonth(date).slice(0, 7);
  return (
    <div className="pw" data-testid="period-month">
      <div className="pw-maand">
        {range.days.slice(0, 7).map((iso) => (
          <span key={`h${iso}`} className="kop" aria-hidden="true">
            {short.format(parse(iso)).replace('.', '')}
          </span>
        ))}
        {range.days.map((iso) => {
          const d = byDate.get(iso);
          if (!d) return null;
          const outside = iso.slice(0, 7) !== month;
          return (
            <button
              key={iso}
              type="button"
              className={`pw-cel${outside ? ' buiten' : ''}${d.open ? '' : ' dicht'}${iso === today ? ' vandaag' : ''}`}
              aria-label={aria(d)}
              title={d.notice ?? undefined}
              onClick={() => onOpenDay(iso)}
            >
              <span className="n">{Number(iso.slice(8))}</span>
              {d.open ? (
                <>
                  <span className="g">
                    {d.guests} <small>{t('res.period.guestsWord', { count: d.guests })}</small>
                  </span>
                  <span className="r">
                    {t('res.period.resShort', { count: d.reservations })}
                    {d.notice ? ` · ${d.notice}` : ''}
                  </span>
                  <span className="pw-bar">
                    <i className={d.peakPct >= 90 ? 'vol' : undefined} style={{ width: `${d.peakPct}%` }} />
                  </span>
                </>
              ) : (
                <span className="r">{d.notice ?? t('res.period.closed')}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
