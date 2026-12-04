import type { ActivityEntry, ActivityKind, Locale } from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { addDays, businessDate, formatBusinessDate, formatTime } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { ErrorState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import {
  type ActivityFilter,
  actorText,
  changeText,
  entryTitle,
  KIND_FILTERS,
  reservationText,
  useActivity,
  useActivityPeople,
} from './activity';

const PERIODS = ['today', 'yesterday', '7', '30'] as const;
type PeriodKey = (typeof PERIODS)[number];

/** The dates of a period, both included, as the location counts them. */
function periodDates(period: PeriodKey, today: string): { from: string; to: string } {
  if (period === 'today') return { from: today, to: today };
  if (period === 'yesterday') return { from: addDays(today, -1), to: addDays(today, -1) };
  return { from: addDays(today, -(Number(period) - 1)), to: today };
}

/**
 * Reports → Log (FEAT-016; the reference's Logboek): who did what to a
 * reservation, and when. Every change is recorded and cannot be altered.
 * Period, kind, who and a text search combine in the server, newest first and
 * paged; the CSV holds exactly the filtered rows. A row opens its reservation.
 */
export function ActivityLog() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const scope = useScope();
  const toast = useToast();
  const navigate = useNavigate();
  const today = businessDate(new Date(), location.timezone);

  const [period, setPeriod] = useState<PeriodKey>('today');
  const [kind, setKind] = useState<'all' | ActivityKind>('all');
  const [actor, setActor] = useState('');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(text.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [text]);

  const { from, to } = periodDates(period, today);
  const filter: ActivityFilter = {
    from,
    to,
    ...(kind === 'all' ? {} : { kind }),
    ...(actor ? { actor } : {}),
    ...(q ? { q } : {}),
  };
  const log = useActivity(filter);
  const people = useActivityPeople(from, to);
  const entries = useMemo(() => log.data?.pages.flatMap((page) => page.items) ?? [], [log.data]);
  const narrowed = kind !== 'all' || actor !== '' || q !== '';

  const download = useMutation({
    mutationFn: () => api.activityCsv(scope, filter),
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    },
    onError: (error) => toast.show(t(errorKey(error))),
  });

  const open = (entry: ActivityEntry) => {
    const r = entry.reservation;
    if (r) void navigate(`/l/${location.id}/reservations?date=${r.date}&r=${r.id}`);
  };

  const dayOf = (entry: ActivityEntry) => businessDate(new Date(entry.occurredAt), location.timezone);
  const dayHeading = (date: string) =>
    date === today
      ? t('activity.today')
      : date === addDays(today, -1)
        ? t('activity.yesterday')
        : formatBusinessDate(date, locale);

  return (
    <div className="logb">
      <p className="sub logintro">{t('activity.intro')}</p>
      <div className="lg-filters">
        <span className="seg lg-per" role="group" aria-label={t('activity.periodLabel')}>
          {PERIODS.map((p) => (
            <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>
              {p === 'today'
                ? t('activity.today')
                : p === 'yesterday'
                  ? t('activity.yesterday')
                  : t('reports.period', { count: Number(p) })}
            </button>
          ))}
        </span>
        <div className="srch lg-search">
          <Icon name="search" />
          <input
            type="search"
            aria-label={t('activity.searchLabel')}
            placeholder={t('activity.search')}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <select
          className="lg-who"
          aria-label={t('activity.who.label')}
          value={actor}
          onChange={(e) => setActor(e.target.value)}
        >
          <option value="">{t('activity.who.everyone')}</option>
          <option value="guest">{t('activity.who.guests')}</option>
          <option value="system">{t('activity.who.system')}</option>
          {(people.data?.items ?? []).map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
      </div>
      <div className="lg-kinds" role="group" aria-label={t('activity.kindLabel')}>
        {KIND_FILTERS.map((k) => (
          <button
            key={k}
            type="button"
            className={`chip${kind === k ? ' on' : ''}`}
            aria-pressed={kind === k}
            onClick={() => setKind(k)}
          >
            {t(`activity.kind.${k}`)}
          </button>
        ))}
      </div>
      <div className="lg-count">
        <span role="status">
          {log.isPending
            ? t('common.loading')
            : log.hasNextPage
              ? t('activity.countMore', { count: entries.length })
              : t('activity.count', { count: entries.length })}
        </span>
        {entries.length ? (
          <button
            type="button"
            className="btn-secondary"
            disabled={download.isPending}
            onClick={() => download.mutate()}
          >
            <Icon name="file" /> {t('activity.export')}
          </button>
        ) : null}
      </div>
      {log.isError ? (
        <ErrorState error={log.error} onRetry={() => void log.refetch()} />
      ) : (
        <div className="card flush lg-list" aria-busy={log.isPending}>
          {!log.isPending && entries.length === 0 ? (
            <div className="empty">
              <b>{t('activity.empty')}</b>
              {narrowed ? t('activity.emptyFiltered') : t('activity.emptySub')}
            </div>
          ) : (
            entries.map((entry, index) => {
              const day = dayOf(entry);
              const heading = index === 0 || dayOf(entries[index - 1]!) !== day;
              const change = changeText(t, entry, locale);
              return [
                heading ? (
                  <h3 key={`d-${day}`} className="lg-day">
                    {dayHeading(day)}
                  </h3>
                ) : null,
                <button
                  key={entry.id}
                  type="button"
                  className={`lg-row k-${entry.kinds[0]}`}
                  disabled={!entry.reservation}
                  onClick={() => open(entry)}
                >
                  <span className="lg-tm mono">{formatTime(entry.occurredAt, locale, location.timezone)}</span>
                  <span className="lg-what">
                    <b>{entryTitle(t, entry)}</b>
                    {change ? <span className="lg-change">{change}</span> : null}
                  </span>
                  <span className="lg-res">{reservationText(t, entry, locale, day)}</span>
                  <span className="lg-who-cell">{actorText(t, entry)}</span>
                </button>,
              ];
            })
          )}
          {log.hasNextPage ? (
            <div className="lg-more">
              <button
                type="button"
                className="btn-secondary"
                disabled={log.isFetchingNextPage}
                onClick={() => void log.fetchNextPage()}
              >
                {t('activity.more')}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
