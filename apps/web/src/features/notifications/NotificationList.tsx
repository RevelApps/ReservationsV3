import type { Locale, NotificationLogEntry } from '@guestit/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { formatDateTime } from '../../lib/i18n';
import { useScope } from '../reservations/queries';
import { stackTable } from '../../ui/stackTable';

/**
 * The notification log (block B22b; DR-74 f): newest first, 50 per page, the
 * recipient masked by the server. For the whole location (the message log
 * screen) or one reservation (its Messages tab). Readable with
 * reservation.read; the server checks it. Block B36: the provider's
 * delivery report (delivered / undelivered, when) and the SMS opt-out.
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
  undelivered: 'neg',
  failed: 'neg',
  skipped: 'neu',
};

/** Block B36: an SMS provider's error in SMS words; a delivery report's own class falls back to its code. */
const errorPrefix = (n: NotificationLogEntry) => `notify.${n.channel === 'sms' ? 'errorSms' : 'error'}`;

function errorText(t: TFunction, n: NotificationLogEntry): string {
  const code = n.errorCode!;
  const text = t(`${errorPrefix(n)}.${code}`, { defaultValue: t(`notify.error.${code}`, { defaultValue: code }) });
  // A delivery report is about one send: no attempt count.
  if (n.status === 'undelivered') return text;
  return `${text} · ${t('notify.attempts', { count: n.attempts })}${n.status === 'queued' ? ` · ${t('notify.retrying')}` : ''}`;
}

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
      <table className="tbl msglog rowcards" ref={stackTable}>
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
                    {n.deliveredAt ? t('notify.reported', { at: at(n.deliveredAt) }) : null}
                    {n.deliveredAt && n.errorCode ? ' · ' : null}
                    {n.errorCode ? errorText(t, n) : null}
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
