import type { Locale, NotificationLogEntry } from '@guestit/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { formatDateTime } from '../../lib/i18n';
import { useScope } from '../reservations/queries';

/**
 * The notification log (block B22b; DR-74 f): newest first, 50 per page, the
 * recipient masked by the server. For the whole location (the message log
 * screen) or one reservation (its Messages tab). Readable with
 * reservation.read; the server checks it.
 */
export function useNotificationLog(reservationId?: string) {
  const scope = useScope();
  return useInfiniteQuery({
    queryKey: ['notifications', scope.locationId, reservationId ?? 'all'],
    queryFn: ({ pageParam }) =>
      api.notifications(scope, {
        ...(reservationId ? { reservationId } : {}),
        ...(pageParam ? { before: pageParam } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
}

const STATUS_PILL: Record<NotificationLogEntry['status'], string> = {
  queued: 'info',
  sent: 'pos',
  delivered: 'pos',
  failed: 'neg',
  skipped: 'neu',
};

export function NotificationList({ reservationId }: { reservationId?: string }) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const query = useNotificationLog(reservationId);
  if (query.isPending) return <p className="t-sm ink3">{t('common.loading')}</p>;
  if (query.isError) return <p className="t-sm ink3">{t('notify.failed')}</p>;
  const items = query.data.pages.flatMap((page) => page.items);
  if (items.length === 0) return <p className="empty-note">{t('notify.empty')}</p>;
  const at = (instant: string) => formatDateTime(instant, locale, location.timezone);
  return (
    <>
      <table className="tbl msglog">
        <thead>
          <tr>
            <th>{t('notify.col.time')}</th>
            {reservationId ? null : <th>{t('notify.col.guest')}</th>}
            <th>{t('notify.col.message')}</th>
            <th>{t('notify.col.to')}</th>
            <th>{t('notify.col.status')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((n) => {
            const planned = n.status === 'queued' && n.attempts === 0 && n.dueAt > n.createdAt;
            return (
              <tr key={n.id}>
                <td className="mono t-sm">{at(n.sentAt ?? n.createdAt)}</td>
                {reservationId ? null : <td>{n.guestName ?? '—'}</td>}
                <td>
                  {t(`settings.templates.key.${n.template}`)}{' '}
                  <span className="ink3 t-sm">
                    · {t(`notify.channel.${n.channel}`)} · {n.language.toUpperCase()}
                  </span>
                </td>
                <td className="mono t-sm">{n.toMasked ?? '—'}</td>
                <td>
                  <span className={`pill ${STATUS_PILL[n.status]}`}>{t(`notify.status.${n.status}`)}</span>
                  <span className="ink3 t-sm msglog-why">
                    {n.skipReason ? t(`notify.skip.${n.skipReason}`) : null}
                    {planned ? t('notify.due', { at: at(n.dueAt) }) : null}
                    {n.errorCode
                      ? `${t(`notify.error.${n.errorCode}`, { defaultValue: n.errorCode })} · ${t('notify.attempts', { count: n.attempts })}${n.status === 'queued' ? ` · ${t('notify.retrying')}` : ''}`
                      : null}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {query.hasNextPage ? (
        <button
          type="button"
          className="btn-secondary"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t('notify.more')}
        </button>
      ) : null}
    </>
  );
}
