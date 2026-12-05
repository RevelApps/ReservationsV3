import type { Conversation, ConversationThread, GuestMessage, Locale } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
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

/**
 * Messages (FEAT-014 item 7, FEAT-017; register DR-145, DR-155): the texts
 * guests sent, one conversation per guest, and staff's reply over the same
 * channel. A conversation opens on the right (full screen on a phone) and is
 * marked read when it opens.
 */
export function MessagesPage() {
  const { t } = useTranslation();
  const list = useConversations();
  const [params, setParams] = useSearchParams();
  const open = params.get('guest');
  const choose = (guestId: string | null) => setParams(guestId ? { guest: guestId } : {}, { replace: !guestId });

  return (
    <div className={`messagespage${open ? ' has-open' : ''}`}>
      <div className="messages-list">
        <h1>{t('messages.title')}</h1>
        <p className="sub">{t('messages.sub')}</p>
        {list.isPending ? (
          <LoadingState />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState title={t('messages.empty.title')} icon={<Icon name="chat" />}>
            {t('messages.empty.body')}
          </EmptyState>
        ) : (
          <ul className="conversations" aria-label={t('messages.title')}>
            {list.data.items.map((c) => (
              <ConversationRow key={c.guestId} conversation={c} active={c.guestId === open} onOpen={choose} />
            ))}
          </ul>
        )}
      </div>
      {open ? <Thread key={open} guestId={open} onClose={() => choose(null)} /> : null}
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
  return (
    <li>
      <button
        type="button"
        className={`conversation${c.unread ? ' unread' : ''}`}
        aria-current={active ? 'true' : undefined}
        onClick={() => onOpen(c.guestId)}
      >
        <span className="conversation-top">
          <b>{c.name || c.address}</b>
          <span className="conversation-time">{time(c.last.occurredAt, locale, location.timezone)}</span>
        </span>
        <span className="conversation-last">
          {c.last.direction === 'out' ? `${t('messages.you')}: ` : ''}
          {c.last.body}
        </span>
        {c.unread ? (
          <span className="conversation-unread" aria-label={t('messages.unread', { count: c.unread })}>
            {c.unread}
          </span>
        ) : null}
      </button>
    </li>
  );
}

function Thread({ guestId, onClose }: { guestId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const scope = useScope();
  const can = useCan();
  const toast = useToast();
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
  const unread = thread.data?.messages.some((m) => m.direction === 'in' && !m.readAt) ?? false;
  const markRead = read.mutate;
  useEffect(() => {
    if (unread) markRead();
  }, [unread, markRead]);
  const count = thread.data?.messages.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [count]);

  return (
    <section className="thread" aria-label={thread.data ? t('messages.with', { name: thread.data.name }) : undefined}>
      <header className="thread-head">
        <button type="button" className="iconbtn" aria-label={t('messages.back')} onClick={onClose}>
          <Icon name="left" />
        </button>
        {thread.data ? (
          <div>
            <h2>{thread.data.name || thread.data.address}</h2>
            <p className="sub">
              {thread.data.address} · {t(`messages.channel.${thread.data.channel}`)}
            </p>
          </div>
        ) : null}
      </header>
      {thread.isPending ? (
        <LoadingState />
      ) : thread.isError ? (
        <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />
      ) : (
        <>
          <div className="thread-messages">
            {thread.data.messages.map((m) => (
              <Bubble key={m.id} message={m} when={time(m.occurredAt, locale, location.timezone)} />
            ))}
            <div ref={end} />
          </div>
          {!can('guest.modify') ? (
            <p className="thread-blocked">{t('messages.noPermission')}</p>
          ) : !thread.data.canReply ? (
            <p className="thread-blocked">{t(`messages.blocked.${thread.data.replyBlocked ?? 'sms_off'}`)}</p>
          ) : (
            <form
              className="thread-reply"
              onSubmit={(event) => {
                event.preventDefault();
                if (draft.trim()) reply.mutate(draft.trim());
              }}
            >
              <label className="sr-only" htmlFor="reply">
                {t('messages.reply')}
              </label>
              <textarea
                id="reply"
                value={draft}
                maxLength={1000}
                rows={2}
                placeholder={t('messages.placeholder')}
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="submit" className="btn primary" disabled={!draft.trim() || reply.isPending}>
                {t('messages.send')}
              </button>
            </form>
          )}
        </>
      )}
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
