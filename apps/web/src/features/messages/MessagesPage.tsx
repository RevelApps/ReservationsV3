import type { Conversation, ConversationThread, GuestMessage, Locale } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { formatBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { DockedLayout } from '../../ui/Docked';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { messagesKey, useConversations } from './queries';

const time = (iso: string, locale: Locale, timeZone: string) => {
  const at = new Date(iso);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone }).format(at);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  return new Intl.DateTimeFormat(
    locale,
    day === today
      ? { timeZone, hour: '2-digit', minute: '2-digit' }
      : { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  ).format(at);
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('') || '?';

/** The prototype's three quick replies (`msgEditor`); each fills the answer. */
const QUICK_REPLIES = ['q1', 'q2', 'q3'] as const;

/**
 * Messages (FEAT-014 item 7, FEAT-017; register DR-145, DR-155) as in the
 * prototype v48 (FEAT-024 P12; DR-161 aj): a table of conversations on the
 * left — guest, last message, when — and the conversation in the docked pane
 * on the right, with an empty state while none is open (an overlay on a
 * narrow screen). A conversation is marked read when it opens.
 */
export function MessagesPage() {
  const { t } = useTranslation();
  const list = useConversations();
  const [params, setParams] = useSearchParams();
  const open = params.get('guest');
  const choose = (guestId: string | null) => setParams(guestId ? { guest: guestId } : {}, { replace: !guestId });

  return (
    <div className="resscreen messagesscreen">
      <div className="screenhead">
        <div>
          <h1>{t('messages.title')}</h1>
          <p className="sub">{t('messages.sub')}</p>
        </div>
      </div>
      <DockedLayout id="messages" empty={{ title: t('messages.dock.title'), body: t('messages.dock.body') }}>
        {list.isPending ? (
          <LoadingState />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState title={t('messages.empty.title')} icon={<Icon name="chat" />}>
            {t('messages.empty.body')}
          </EmptyState>
        ) : (
          <div className="card flush listscroll">
            <table className="tbl msgtbl">
              <caption className="sr-only">{t('messages.title')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('messages.col.guest')}</th>
                  <th scope="col">{t('messages.col.last')}</th>
                  <th scope="col">{t('messages.col.when')}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((c) => (
                  <ConversationRow key={c.guestId} conversation={c} active={c.guestId === open} onOpen={choose} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {open ? (
          <SlideOver label={t('messages.title')} onClose={() => choose(null)}>
            <Thread key={open} guestId={open} onClose={() => choose(null)} />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </div>
  );
}

function ConversationRow({
  conversation: c,
  active,
  onOpen,
}: {
  conversation: Conversation;
  active: boolean;
  onOpen: (guestId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const name = c.name || c.address;
  return (
    <tr className={active ? 'on' : undefined} onClick={() => onOpen(c.guestId)}>
      <td>
        <div className="rowflex">
          <span className="av msgav" aria-hidden="true">
            {initials(name)}
          </span>
          <button
            type="button"
            className="msgname"
            aria-current={active ? 'true' : undefined}
            onClick={(event) => {
              event.stopPropagation();
              onOpen(c.guestId);
            }}
          >
            {name}
          </button>
          {c.unread ? (
            <span className="dot msgdot" role="img" aria-label={t('messages.unread', { count: c.unread })} />
          ) : null}
        </div>
      </td>
      <td className="ink2 t-sm msglast">
        {c.last.direction === 'out' ? `${t('messages.you')}: ` : ''}
        {c.last.body}
      </td>
      <td className="ink3 t-sm msgwhen">{time(c.last.occurredAt, locale, location.timezone)}</td>
    </tr>
  );
}

function Thread({ guestId, onClose }: { guestId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const scope = useScope();
  const can = useCan();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const key = [...messagesKey(scope.locationId), guestId];
  const thread = useQuery({ queryKey: key, queryFn: () => api.conversation(scope, guestId) });
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const store = (data: ConversationThread) => {
    queryClient.setQueryData(key, data);
    void queryClient.invalidateQueries({ queryKey: messagesKey(scope.locationId), exact: true });
  };
  const read = useMutation({ mutationFn: () => api.markConversationRead(scope, guestId), onSuccess: store });
  const reply = useMutation({
    mutationFn: (body: string) => api.replyToGuest(scope, guestId, body),
    onSuccess: (data) => {
      store(data);
      setDraft('');
      toast.show(t('messages.sent'));
    },
    onError: (error) => toast.show(t(errorKey(error))),
  });
  const archive = useMutation({
    mutationFn: () => api.archiveConversation(scope, guestId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: messagesKey(scope.locationId), exact: true });
      toast.show(t('messages.archived'));
      onClose();
    },
    onError: (error) => toast.show(t(errorKey(error))),
  });
  const unread = thread.data?.messages.some((m) => m.direction === 'in' && !m.readAt) ?? false;
  const markRead = read.mutate;
  useEffect(() => {
    if (unread) markRead();
  }, [unread, markRead]);
  const count = thread.data?.messages.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [count]);

  if (thread.isPending) return <LoadingState />;
  if (thread.isError) return <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />;
  const data = thread.data;
  const name = data.name || data.address;
  const mayReply = can('guest.modify') && data.canReply;
  const text = draft.trim();
  const out = data.messages.filter((m) => m.direction === 'out');
  const delivery = out.some((m) => m.status === 'failed')
    ? 'failed'
    : out.some((m) => m.status === 'queued')
      ? 'queued'
      : 'delivered';
  const last = data.messages[data.messages.length - 1];
  const send = () => {
    if (text && mayReply) reply.mutate(text);
  };

  return (
    <section className="edcard" aria-label={t('messages.with', { name })}>
      <div className="edbar">
        <span className="saved" aria-live="polite">
          {reply.isPending ? t('messages.sending') : t(`messages.delivery.${delivery}`)}
        </span>
        {can('guest.modify') ? (
          <button
            type="button"
            className="icbtn"
            aria-label={t('messages.archive')}
            title={t('messages.archive')}
            disabled={archive.isPending}
            onClick={() => archive.mutate()}
          >
            <Icon name="archive" />
          </button>
        ) : null}
        {mayReply ? (
          <button type="button" className="btn-primary" disabled={!text || reply.isPending} onClick={send}>
            {t('messages.send')}
          </button>
        ) : null}
        <button
          type="button"
          className="icbtn"
          aria-label={t('messages.back')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2>{name}</h2>
            <p className="meta">
              {data.profile.visits > 0
                ? data.profile.lastVisit
                  ? t('messages.visitsLast', {
                      count: data.profile.visits,
                      date: formatBusinessDate(data.profile.lastVisit, locale),
                    })
                  : t('messages.visits', { count: data.profile.visits })
                : t('messages.noVisits')}
              {' · '}
              {data.address} · {t(`messages.channel.${data.channel}`)}
            </p>
          </div>
          {data.profile.tags.includes('VIP') ? <span className="pill sig">VIP</span> : null}
        </div>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('messages.s1')}</h3>
          <p className="sub">{t('messages.s1sub')}</p>
          <div className="thread-messages">
            {data.messages.map((m) => (
              <Bubble key={m.id} message={m} when={time(m.occurredAt, locale, location.timezone)} />
            ))}
            <div ref={end} />
          </div>
        </div>
        <div className="edsec">
          <h3>
            {t('messages.reply')} <span className="pill sig">{t('messages.toGuest')}</span>
          </h3>
          <p className="sub">{t('messages.s2sub')}</p>
          {!can('guest.modify') ? (
            <p className="thread-blocked">{t('messages.noPermission')}</p>
          ) : !data.canReply ? (
            <p className="thread-blocked">{t(`messages.blocked.${data.replyBlocked ?? 'sms_off'}`)}</p>
          ) : (
            <>
              <div className="field" style={{ margin: 0 }}>
                <label className="sr-only" htmlFor="reply">
                  {t('messages.reply')}
                </label>
                <textarea
                  id="reply"
                  value={draft}
                  maxLength={1000}
                  placeholder={t('messages.placeholder')}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) send();
                  }}
                />
              </div>
              <div className="rowflex msgquick">
                {QUICK_REPLIES.map((q) => {
                  const full = t(`messages.quick.${q}`);
                  return (
                    <button key={q} type="button" className="chip" title={full} onClick={() => setDraft(full)}>
                      {full.length > 28 ? `${full.slice(0, 28)}…` : full}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
        <div className="edsec">
          <h3>{t('messages.s3')}</h3>
          <p className="sub">{t('messages.s3sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('messages.openReservation')}</b>
              <span>
                {data.reservation
                  ? t('messages.reservationOn', { date: formatBusinessDate(data.reservation.date, locale) })
                  : t('messages.noReservation')}
              </span>
            </span>
            <button
              type="button"
              className="btn-secondary"
              disabled={!data.reservation || !can('reservation.read')}
              onClick={() =>
                data.reservation &&
                void navigate(`/l/${location.id}/reservations?date=${data.reservation.date}&r=${data.reservation.id}`)
              }
            >
              {t('messages.open')}
            </button>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('messages.profile')}</b>
              <span>{t('messages.profileSub')}</span>
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void navigate(`/l/${location.id}/guests?g=${data.guestId}`)}
            >
              {t('messages.open')}
            </button>
          </div>
        </div>
      </div>
      {last ? (
        <div className="pfoot">
          <span className="mtd">
            {t('messages.lastAt', { time: time(last.occurredAt, locale, location.timezone) })}
          </span>
        </div>
      ) : null}
    </section>
  );
}

function Bubble({ message: m, when }: { message: GuestMessage; when: string }) {
  const { t } = useTranslation();
  return (
    <div className={`bubble ${m.direction === 'in' ? 'in' : 'out'}`}>
      <p>{m.body}</p>
      <span className="bubble-meta">
        {when}
        {m.direction === 'out' ? ` · ${m.sentBy ? `${m.sentBy} · ` : ''}${t(`messages.status.${m.status}`)}` : ''}
      </span>
    </div>
  );
}
