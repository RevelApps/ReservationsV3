import { type Guest, type GuestListItem, type Locale, SUPPORTED_LOCALES } from '@guestit/contracts';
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
import { DownloadData } from '../hq/DownloadData';
import { useTags } from '../settings/queries';
import { businessDate, formatBusinessDateShort } from '../../lib/i18n';
import { GuestEditor } from './GuestEditor';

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
    queryKey: [...guestsKey(location.organisationId), location.id, filter ?? ''],
    queryFn: ({ pageParam }) =>
      api.guests(location.organisationId, { q: filter, cursor: pageParam, locationId: location.id }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const total = list.data?.pages[0]?.total;
  const selected = params.get('g');
  const creating = selected === 'new' && can('guest.modify');
  const close = () => setParams({}, { replace: true });
  const open = (guestId: string) => setParams({ g: guestId });

  return (
    <div className="resscreen guestspage">
      <div className="screenhead">
        <div>
          <h1>{t('guests.title')}</h1>
          <p className="sub">{total === undefined ? t('guests.sub') : t('guests.count', { count: total })}</p>
        </div>
        <div className="rowflex">
          {/* The prototype's Export: the organisation's data download (guest.export, with the password). */}
          <span className="tel-weg">
            <DownloadData
              className="btn-secondary"
              label={
                <>
                  <Icon name="upload" /> {t('guests.export')}
                </>
              }
            />
          </span>
          {can('guest.modify') ? (
            <button type="button" className="btn-primary" onClick={() => setParams({ g: 'new' })}>
              {t('guests.add')} <Icon name="plus" />
            </button>
          ) : null}
        </div>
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
            <div className="card flush listscroll">
              <table className="tbl gasttbl">
                <caption className="sr-only">{t('guests.title')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('guests.col.guest')}</th>
                    <th scope="col">{t('guests.col.visits')}</th>
                    <th scope="col">{t('guests.col.spent')}</th>
                    <th scope="col">{t('guests.col.last')}</th>
                    <th scope="col">{t('guests.col.tags')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((guest) => (
                    <GuestRow key={guest.id} guest={guest} on={selected === guest.id} onOpen={() => open(guest.id)} />
                  ))}
                </tbody>
              </table>
            </div>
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
            <NewGuest onClose={close} onCreated={(guest) => setParams({ g: guest.id }, { replace: true })} />
          </SlideOver>
        ) : selected && selected !== 'new' ? (
          <SlideOver label={t('guests.title')} onClose={close}>
            <GuestEditor guestId={selected} onClose={close} />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </div>
  );
}

function GuestRow({ guest, on, onOpen }: { guest: GuestListItem; on: boolean; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const catalogue = useTags('guest').data?.items ?? [];
  const colourOf = (name: string) => catalogue.find((x) => x.name === name)?.colour ?? null;
  return (
    <tr
      className={on ? 'on' : undefined}
      data-guest={guest.id}
      // B18: the whole row opens the profile, also the contact line and the empty space in the first
      // column; another row switches the open profile. The name button handles its own click.
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest('button')) onOpen();
      }}
    >
      <td>
        {/* The name is the button for keyboard and screen readers. */}
        <button type="button" className="rowlink" aria-pressed={on} onClick={onOpen}>
          <b>{guest.name ?? t('res.noName')}</b>
        </button>
        <div className="t-sm ink3">{guest.phone ?? guest.email ?? t('guests.noContact')}</div>
      </td>
      <td className="mono">{guest.here?.visits ?? 0}</td>
      <td className="mono ink3" title={t('guests.spentUnknown')}>
        —
      </td>
      <td className="ink2">
        {guest.here?.lastVisit
          ? formatBusinessDateShort(guest.here.lastVisit, locale, businessDate(new Date(), 'UTC'))
          : '—'}
      </td>
      <td>
        {guest.blocked ? <span className="pill neg">{t('guests.blocked')}</span> : null}
        {guest.tags.map((tag) => {
          const colour = colourOf(tag);
          return (
            <span
              key={tag}
              className={`pill ${tag === 'VIP' ? 'sig' : tag.toLowerCase() === 'no-show' ? 'neg' : 'neu'}`}
              style={
                colour && tag !== 'VIP'
                  ? { color: colour, borderColor: `${colour}44`, background: `${colour}14` }
                  : undefined
              }
            >
              {tag}
            </span>
          );
        })}
      </td>
    </tr>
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
      // The new profile opens in the pane (FEAT-024 P6), which also ends the form.
      onCreated(guest);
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
