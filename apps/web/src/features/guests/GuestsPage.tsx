import { type Guest, type GuestSummary, type Locale, SUPPORTED_LOCALES } from '@guestit/contracts';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { PhoneField } from '../../ui/PhoneField';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { describeProblem } from '../reservations/labels';

const guestsKey = (organisationId: string) => ['guests', organisationId] as const;

/**
 * Guests (FEAT-014 item 6; register DR-145): the organisation's live guest
 * profiles that this user reaches, searchable by name, e-mail or phone, and
 * "New guest", which creates a profile without a reservation. The rules stay
 * on the server (`POST /orgs/{orgId}/guests`, guest.modify; audited).
 */
export function GuestsPage() {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const filter = search.length >= 2 ? search : undefined;
  const list = useInfiniteQuery({
    queryKey: [...guestsKey(location.organisationId), filter ?? ''],
    queryFn: ({ pageParam }) => api.guests(location.organisationId, { q: filter, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const creating = params.get('g') === 'new' && can('guest.modify');
  const close = () => setParams({}, { replace: true });

  return (
    <div className="resscreen guestspage">
      <div className="screenhead">
        <div>
          <h1>{t('guests.title')}</h1>
          <p className="sub">{t('guests.sub')}</p>
        </div>
        {can('guest.modify') ? (
          <button type="button" className="btn-primary" onClick={() => setParams({ g: 'new' })}>
            {t('guests.new')} <Icon name="plus" />
          </button>
        ) : null}
      </div>
      <DockedLayout id="guests" empty={{ title: t('guests.dock.title'), body: t('guests.dock.body') }}>
        <div className="srch guestsearch">
          <Icon name="search" />
          <input
            type="search"
            aria-label={t('guests.search.label')}
            placeholder={t('guests.search.placeholder')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {list.isPending ? (
          <LoadingState />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t(filter ? 'guests.empty.searchTitle' : 'guests.empty.title')}
            icon={<Icon name="users" />}
          >
            {t(filter ? 'guests.empty.searchBody' : 'guests.empty.body')}
          </EmptyState>
        ) : (
          <>
            <ul className="guestlist" aria-label={t('guests.title')}>
              {items.map((guest) => (
                <GuestRow key={guest.id} guest={guest} />
              ))}
            </ul>
            {list.hasNextPage ? (
              <button
                type="button"
                className="btn-secondary guestmore"
                disabled={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {t('guests.more')}
              </button>
            ) : null}
          </>
        )}
        {creating ? (
          <SlideOver label={t('guests.new')} onClose={close}>
            <NewGuest onClose={close} onCreated={(guest) => setQ(guest.name ?? '')} />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </div>
  );
}

function GuestRow({ guest }: { guest: GuestSummary }) {
  const { t } = useTranslation();
  const contact = [guest.phone, guest.email].filter(Boolean).join(' · ');
  return (
    <li className="guestrow" data-guest={guest.id}>
      <span className="guestavatar" aria-hidden="true">
        {(guest.name ?? '?').trim().charAt(0).toUpperCase()}
      </span>
      <span className="guestmain">
        <b>{guest.name ?? t('res.noName')}</b>
        <span className="t-sm ink2">{contact || t('guests.noContact')}</span>
      </span>
      <span className="guesttags">
        {guest.blocked ? <span className="pill neg">{t('guests.blocked')}</span> : null}
        {guest.tags.map((tag) => (
          <span key={tag} className="pill neu">
            {tag}
          </span>
        ))}
      </span>
    </li>
  );
}

interface NewGuestForm {
  name: string;
  phone: string;
  email: string;
  language: Locale | null;
  notes: string;
}

function NewGuest({ onClose, onCreated }: { onClose: () => void; onCreated: (guest: Guest) => void }) {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const toast = useToast();
  const queryClient = useQueryClient();
  const submitKey = useSubmitKey();
  const id = useId();
  const [form, setForm] = useState<NewGuestForm>({ name: '', phone: '', email: '', language: null, notes: '' });
  const [messages, setMessages] = useState<string[]>([]);
  const set = <K extends keyof NewGuestForm>(key: K, value: NewGuestForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setMessages([]);
  };
  const save = useMutation({
    mutationFn: () =>
      api.createGuest(
        location.organisationId,
        {
          name: form.name.trim(),
          ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
          ...(form.email.trim() ? { email: form.email.trim() } : {}),
          ...(form.language ? { language: form.language } : {}),
          ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        },
        { idempotencyKey: submitKey.current() },
      ),
    onSuccess: async (guest) => {
      submitKey.renew();
      await queryClient.invalidateQueries({ queryKey: guestsKey(location.organisationId) });
      toast.show(t('guests.created', { name: guest.name ?? '' }));
      onCreated(guest);
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError) submitKey.renew();
      setMessages(describeProblem(error, t).messages);
    },
  });
  const busy = save.isPending;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) {
      setMessages([t('guests.field.nameRequired')]);
      return;
    }
    submitKey.once(() => save.mutateAsync());
  };

  return (
    <form className="edcard" aria-labelledby={`${id}-title`} onSubmit={submit} noValidate>
      <div className="edbar">
        <span className="saved">{busy ? t('res.editor.saving') : t('res.editor.unsaved')}</span>
        <button
          type="button"
          className="icbtn"
          aria-label={t('res.editor.close')}
          title={t('res.editor.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="ophead">
        <div className="op-id">
          <h2 id={`${id}-title`}>{form.name.trim() || t('guests.new')}</h2>
          <p className="op-meta">{t('guests.newHint')}</p>
        </div>
      </div>
      <div className="pbody">
        {messages.length ? (
          <div className="vwrap" role="alert">
            {messages.map((message) => (
              <div key={message} className="vmsg fout">
                <Icon name="x" />
                <span>{message}</span>
              </div>
            ))}
          </div>
        ) : null}
        <div className="edsec">
          <div className="field">
            <label htmlFor={`${id}-name`}>{t('res.field.name')}</label>
            <input
              id={`${id}-name`}
              value={form.name}
              maxLength={200}
              autoComplete="off"
              required
              aria-required="true"
              onChange={(ev) => set('name', ev.target.value)}
            />
          </div>
          <PhoneField
            label={t('res.field.phone')}
            value={form.phone}
            defaultCountry={location.address.country}
            onChange={(v) => set('phone', v)}
          />
          <div className="field">
            <label htmlFor={`${id}-email`}>{t('res.field.email')}</label>
            <input
              id={`${id}-email`}
              type="email"
              value={form.email}
              maxLength={254}
              autoComplete="off"
              onChange={(ev) => set('email', ev.target.value)}
            />
          </div>
          <div className="field">
            <span id={`${id}-language`} style={{ fontWeight: 600, fontSize: 'var(--fs-ui)' }}>
              {t('res.field.language')}
            </span>
            <div className="statusrow" role="group" aria-labelledby={`${id}-language`}>
              {SUPPORTED_LOCALES.map((l) => (
                <button
                  key={l}
                  type="button"
                  className={`chip${form.language === l ? ' on' : ''}`}
                  aria-pressed={form.language === l}
                  onClick={() => set('language', form.language === l ? null : l)}
                >
                  {t(`language.${l}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor={`${id}-notes`}>{t('guests.field.notes')}</label>
            <textarea
              id={`${id}-notes`}
              value={form.notes}
              maxLength={4000}
              onChange={(ev) => set('notes', ev.target.value)}
            />
          </div>
        </div>
      </div>
      <div className="pfoot">
        <button type="button" className="btn-quiet" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn-primary" disabled={busy}>
          {t('guests.save')}
        </button>
      </div>
    </form>
  );
}
