import { SUPPORTED_LOCALES } from '@guestit/contracts';
import type { Locale, WaitlistEntry, WaitlistResult } from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate, formatTime, isBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { PhoneField } from '../../ui/PhoneField';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { sampleDates, useStableWidth } from '../../ui/useStableWidth';
import { describeProblem } from '../reservations/labels';
import { seatIndex } from '../reservations/model';
import { useFloor, useRefreshReservations, useScope, useSubmitKey } from '../reservations/queries';
import { stackTable } from '../../ui/stackTable';

/**
 * The waitlist (RES-009; the prototype's SCR.wait; register DR-68): guests
 * waiting for a table on one business date, priority first, then who waits
 * longest. An offer is recorded and, when the guest gave an e-mail address,
 * e-mailed with the answer time (block B22b; DR-74 i); otherwise the screen
 * shows the phone number and staff call the guest (SMS: block B36).
 */
export function WaitlistPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const scope = useScope();
  const [params, setParams] = useSearchParams();
  const today = businessDate(new Date(), location.timezone);
  const requested = params.get('date');
  const date = isBusinessDate(requested) ? requested : today;
  const selected = params.get('w');
  // FEAT-024 P5: "To waiting list" in the reservation editor hands the guest over in the router state,
  // never in the address (personal data).
  const prefill = (useLocation().state as { waitlistPrefill?: Partial<Form> } | null)?.waitlistPrefill;
  const list = useQuery({
    queryKey: ['waitlist', scope.locationId, date],
    queryFn: () => api.waitlist(scope, date),
  });
  const floor = useFloor(date);
  const seats = useMemo(() => seatIndex(floor.data), [floor.data]);
  const items = list.data?.items ?? [];
  const entry = selected && selected !== 'new' ? (items.find((e) => e.id === selected) ?? null) : null;
  const go = (patch: Record<string, string | null>) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      return next;
    });
  const label = formatBusinessDate(date, locale);
  const dateBox = useStableWidth({ time: sampleDates(today).map((d) => formatBusinessDate(d, locale)) });

  return (
    <div className="resscreen">
      <div className="screenhead">
        <div>
          <h1>{t('wait.title')}</h1>
          <p className="sub">{t('wait.sub')}</p>
        </div>
        <div className="datenav" role="group" aria-label={t('day.dateLabel')}>
          <button
            type="button"
            className="iconbtn"
            aria-label={t('day.previous')}
            onClick={() => go({ date: addDays(date, -1), w: null })}
          >
            <Icon name="left" />
          </button>
          <span className="datebox" aria-live="polite" ref={dateBox}>
            <time dateTime={date}>{label}</time>
          </span>
          <button
            type="button"
            className="iconbtn"
            aria-label={t('day.next')}
            onClick={() => go({ date: addDays(date, 1), w: null })}
          >
            <Icon name="right" />
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={date === today}
            onClick={() => go({ date: null, w: null })}
          >
            {t('day.today')}
          </button>
          {can('reservation.create') ? (
            <button type="button" className="btn-primary" onClick={() => go({ w: 'new' })}>
              {t('wait.add')} <Icon name="plus" />
            </button>
          ) : null}
        </div>
      </div>
      <DockedLayout
        id="wait"
        empty={{
          title: t('wait.dock.title'),
          body: t('wait.dock.body'),
          action: can('reservation.create') ? (
            <button type="button" className="btn-secondary" onClick={() => go({ w: 'new' })}>
              {t('wait.dock.add')} <Icon name="plus" />
            </button>
          ) : undefined,
        }}
      >
        <div className="secguide" style={{ marginBottom: 14 }}>
          {t('wait.guide')}
        </div>
        <div className="modegrid">
          <div className="planbody desk">
            {list.isPending ? (
              <LoadingState />
            ) : list.isError ? (
              <ErrorState error={list.error} onRetry={() => void list.refetch()} />
            ) : (
              <div className="card flush listscroll">
                <table className="tbl rowcards" ref={stackTable} aria-label={t('wait.title')}>
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      <th scope="col">{t('wait.col.guest')}</th>
                      <th scope="col">{t('wait.col.party')}</th>
                      <th scope="col">{t('wait.col.wanted')}</th>
                      <th scope="col">{t('wait.col.since')}</th>
                      <th scope="col">{t('wait.col.phone')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 ? (
                      <tr>
                        <td colSpan={6}>
                          <div className="empty">
                            <b>{t('wait.emptyTitle')}</b>
                            {t('wait.emptyBody')}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      items.map((e, index) => (
                        <tr key={e.id} className={e.id === selected ? 'on' : undefined} onClick={() => go({ w: e.id })}>
                          <td className="mono ink3">{index + 1}</td>
                          <td>
                            <button
                              type="button"
                              className="rowlink"
                              onClick={(event) => {
                                event.stopPropagation();
                                go({ w: e.id });
                              }}
                            >
                              {e.name}
                            </button>
                            {e.status === 'waiting' ? (
                              <>
                                {' '}
                                <span className="pill cau">{t('wait.waiting')}</span>
                              </>
                            ) : null}
                            {e.priority === 'high' ? (
                              <>
                                {' '}
                                <span className="pill cau">{t('wait.priority.high')}</span>
                              </>
                            ) : null}
                            {e.status === 'offered' ? (
                              <>
                                {' '}
                                <span className={`pill ${e.offer?.expired ? 'neg' : 'info'}`}>
                                  {e.offer?.expired ? t('wait.offerExpired') : t('wait.offered')}
                                </span>
                              </>
                            ) : null}
                          </td>
                          <td className="mono">{e.partySize}</td>
                          <td className="mono">{e.wantedTime ?? '—'}</td>
                          <td className="ink2">{formatTime(e.createdAt, locale, location.timezone)}</td>
                          <td className="ink2">{e.phone ?? '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
        {selected === 'new' && can('reservation.create') ? (
          <SlideOver label={t('wait.new')} onClose={() => go({ w: null })}>
            <WaitlistEditor
              entry={null}
              prefill={prefill}
              date={date}
              position={0}
              seatLabel={() => ''}
              onClose={() => go({ w: null })}
              onCreated={(e) => go({ w: e.id })}
            />
          </SlideOver>
        ) : entry ? (
          <SlideOver label={entry.name} onClose={() => go({ w: null })} light>
            <WaitlistEditor
              entry={entry}
              date={date}
              position={items.indexOf(entry) + 1}
              seatLabel={(id) => seats.get(id)?.label ?? ''}
              onClose={() => go({ w: null })}
              onCreated={() => undefined}
            />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </div>
  );
}

interface EditorProps {
  entry: WaitlistEntry | null;
  /** FEAT-024 P5: a new entry filled from a reservation ("To waiting list"). */
  prefill?: Partial<Form>;
  date: string;
  position: number;
  seatLabel: (seatId: string) => string;
  onClose: () => void;
  onCreated: (entry: WaitlistEntry) => void;
}

interface Form {
  name: string;
  phone: string;
  /** Block B22b (DR-74 i): the "table free" e-mail goes here, in this language. */
  email: string;
  language: Locale;
  partySize: number;
  wantedTime: string;
  priority: 'normal' | 'high';
  note: string;
}

const formOf = (e: WaitlistEntry | null, prefill: Partial<Form> = {}): Form => ({
  ...{
    name: e?.name ?? '',
    phone: e?.phone ?? '',
    email: e?.email ?? '',
    language: e?.language ?? 'nl',
    partySize: e?.partySize ?? 2,
    wantedTime: e?.wantedTime ?? '',
    priority: e?.priority ?? 'normal',
    note: e?.note ?? '',
  },
  ...(e ? {} : prefill),
});

function WaitlistEditor({ entry, prefill, date, position, seatLabel, onClose, onCreated }: EditorProps) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const toast = useToast();
  const scope = useScope();
  const refresh = useRefreshReservations();
  const submitKey = useSubmitKey();
  const id = useId();
  const isNew = entry === null;
  const editable = can('reservation.create');
  const [form, setForm] = useState<Form>(() => formOf(entry, prefill));
  const [baseline, setBaseline] = useState<Form>(form);
  const [messages, setMessages] = useState<string[]>([]);
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);

  // A different entry, or a new version of it: show what the server has (adjusting state while rendering).
  const freshness = `${entry?.id ?? 'new'}|${entry?.version ?? 0}`;
  const [seen, setSeen] = useState(freshness);
  if (seen !== freshness) {
    setSeen(freshness);
    const next = formOf(entry);
    setForm(next);
    setBaseline(next);
    setMessages([]);
  }

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setMessages([]);
  };
  const fail = (error: unknown) => {
    if (error instanceof ApiError) submitKey.renew();
    setMessages(describeProblem(error, t).messages);
  };

  const save = useMutation({
    mutationFn: () => {
      const key = { idempotencyKey: submitKey.current() };
      if (!entry) {
        return api.addToWaitlist(
          scope,
          {
            businessDate: date,
            name: form.name.trim(),
            partySize: form.partySize,
            priority: form.priority,
            ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
            ...(form.email.trim() ? { email: form.email.trim() } : {}),
            language: form.language,
            ...(form.wantedTime ? { wantedTime: form.wantedTime } : {}),
            ...(form.note.trim() ? { note: form.note.trim() } : {}),
          },
          key,
        );
      }
      const patch: Record<string, unknown> = {};
      if (form.name !== baseline.name) patch.name = form.name.trim();
      if (form.phone !== baseline.phone) patch.phone = form.phone.trim() || null;
      if (form.email !== baseline.email) patch.email = form.email.trim() || null;
      if (form.language !== baseline.language) patch.language = form.language;
      if (form.partySize !== baseline.partySize) patch.partySize = form.partySize;
      if (form.wantedTime !== baseline.wantedTime) patch.wantedTime = form.wantedTime || null;
      if (form.priority !== baseline.priority) patch.priority = form.priority;
      if (form.note !== baseline.note) patch.note = form.note.trim() || null;
      return api.updateWaitlistEntry(scope, entry.id, { version: entry.version, patch }, key);
    },
    onSuccess: async (saved) => {
      submitKey.renew();
      await refresh();
      if (isNew) {
        toast.show(t('wait.done.added'));
        onCreated(saved);
      } else toast.show(t('wait.done.saved'));
    },
    onError: fail,
  });

  const action = useMutation({
    mutationFn: (run: () => Promise<WaitlistEntry | WaitlistResult>) => run(),
    onSuccess: (result) => {
      if ('outcome' in result) {
        const seat = result.reservation?.seatId ? seatLabel(result.reservation.seatId) : '';
        toast.show(t(`wait.outcome.${result.outcome}`, { table: seat, time: result.reservation?.time ?? '' }));
        if (result.entry.closedAt) onClose();
      } else if (result.status === 'removed') {
        toast.show(t('wait.done.removed'));
        onClose();
      } else if (result.status === 'offered') {
        toast.show(t('wait.done.offered', { table: result.offer ? seatLabel(result.offer.seatId) : '' }));
      }
    },
    onError: fail,
    onSettled: refresh,
  });

  const e = entry;
  const offer = e?.offer ?? null;
  const busy = save.isPending || action.isPending;

  return (
    <div className="edcard" role="region" aria-labelledby={`${id}-title`}>
      <div className="edbar">
        <span className="saved">
          {busy ? t('res.editor.saving') : dirty || isNew ? t('res.editor.unsaved') : t('res.editor.allSaved')}
        </span>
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
          <h2 id={`${id}-title`}>{isNew ? form.name.trim() || t('wait.new') : e!.name}</h2>
          {e ? (
            <p className="op-meta">
              {t('wait.meta', {
                position,
                party: t('res.guests', { count: e.partySize }),
                since: formatTime(e.createdAt, locale, location.timezone),
              })}
            </p>
          ) : null}
        </div>
        {e ? (
          <span className={`pill ${e.priority === 'high' ? 'cau' : 'neu'}`}>{t(`wait.priority.${e.priority}`)}</span>
        ) : null}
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
        {e && offer ? (
          <div className="edsec">
            <h3>{t('wait.offer.title')}</h3>
            <div className="offerbox">
              <p>
                {t('wait.offer.summary', {
                  table: seatLabel(offer.seatId),
                  until: formatTime(offer.expiresAt, locale, location.timezone),
                })}{' '}
                {offer.expired ? <span className="pill neg">{t('wait.offerExpired')}</span> : null}
              </p>
              {e.phone ? (
                <p>
                  {t('wait.offer.call')}{' '}
                  <a href={`tel:${e.phone}`} className="btn-text" style={{ padding: 0 }}>
                    <Icon name="phone" /> {e.phone}
                  </a>
                </p>
              ) : null}
              {editable ? (
                <div className="statusrow">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busy}
                    onClick={() =>
                      action.mutate(() => api.answerWaitlist(scope, e.id, { answer: 'accepted', version: e.version }))
                    }
                  >
                    <Icon name="check" /> {t('wait.answer.accepted')}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    onClick={() =>
                      action.mutate(() => api.answerWaitlist(scope, e.id, { answer: 'declined', version: e.version }))
                    }
                  >
                    {t('wait.answer.declined')}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    onClick={() =>
                      action.mutate(() => api.answerWaitlist(scope, e.id, { answer: 'expired', version: e.version }))
                    }
                  >
                    {t('wait.answer.expired')}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="edsec">
          <h3>
            {t('wait.section.guest')} <span className="pill sig">{t('res.editor.required')}</span>
          </h3>
          <p className="sub">{t('wait.section.guestSub')}</p>
          {editable ? (
            <div className="fgrid2">
              <div className="field">
                <label htmlFor={`${id}-name`}>
                  {t('res.field.name')}
                  <span className="req">*</span>
                </label>
                <input
                  id={`${id}-name`}
                  value={form.name}
                  maxLength={200}
                  autoComplete="off"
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
                <span className="hint">{t('wait.field.emailHint')}</span>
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
                      onClick={() => set('language', l)}
                    >
                      {t(`language.${l}`)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label htmlFor={`${id}-party`}>{t('res.field.party')}</label>
                <input
                  id={`${id}-party`}
                  type="number"
                  min={1}
                  max={1000}
                  value={form.partySize}
                  onChange={(ev) => set('partySize', Math.min(1000, Math.max(1, Number(ev.target.value) || 1)))}
                />
              </div>
              <div className="field">
                <label htmlFor={`${id}-wanted`}>{t('wait.field.wanted')}</label>
                <input
                  id={`${id}-wanted`}
                  type="time"
                  step={900}
                  value={form.wantedTime}
                  onChange={(ev) => set('wantedTime', ev.target.value)}
                />
                {isNew ? <span className="hint">{t('wait.field.wantedHint')}</span> : null}
              </div>
            </div>
          ) : e ? (
            <dl className="readonly">
              <dt>{t('res.field.name')}</dt>
              <dd>{e.name}</dd>
              <dt>{t('res.field.phone')}</dt>
              <dd>{e.phone ?? '—'}</dd>
              <dt>{t('res.field.email')}</dt>
              <dd>{e.email ?? '—'}</dd>
              <dt>{t('res.field.party')}</dt>
              <dd>{e.partySize}</dd>
              <dt>{t('wait.field.wanted')}</dt>
              <dd>{e.wantedTime ?? '—'}</dd>
            </dl>
          ) : null}
        </div>
        {editable ? (
          <div className="edsec">
            <h3>{t('wait.section.priority')}</h3>
            <p className="sub">{t('wait.section.prioritySub')}</p>
            <div className="statusrow" role="group" aria-label={t('wait.section.priority')}>
              {(['normal', 'high'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`chip${form.priority === p ? ' on' : ''}`}
                  aria-pressed={form.priority === p}
                  onClick={() => set('priority', p)}
                >
                  {t(`wait.priority.${p}`)}
                </button>
              ))}
            </div>
            <div className="field" style={{ marginTop: 14 }}>
              <label htmlFor={`${id}-note`}>{t('res.field.note')}</label>
              <textarea
                id={`${id}-note`}
                value={form.note}
                maxLength={1000}
                onChange={(ev) => set('note', ev.target.value)}
              />
            </div>
          </div>
        ) : null}
        {e && editable && e.status === 'waiting' ? (
          <div className="edsec">
            <h3>{t('wait.section.place')}</h3>
            <p className="sub">{t('wait.section.placeSub')}</p>
            <div className="statusrow">
              {can('table.assign') ? (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy || dirty}
                  onClick={() => action.mutate(() => api.offerWaitlist(scope, e.id, { version: e.version }))}
                >
                  <Icon name="seat" /> {t('wait.action.offer')}
                </button>
              ) : null}
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || dirty}
                onClick={() => action.mutate(() => api.convertWaitlist(scope, e.id, { version: e.version }))}
              >
                <Icon name="plus" /> {t('wait.action.convert')}
              </button>
            </div>
            {dirty ? (
              <p className="t-sm ink3" style={{ marginTop: 8 }}>
                {t('wait.saveFirst')}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="pfoot">
        {editable && e ? (
          <button
            type="button"
            className="btn-danger"
            disabled={busy}
            onClick={() => action.mutate(() => api.removeFromWaitlist(scope, e.id))}
          >
            {t('wait.action.remove')}
          </button>
        ) : null}
        {isNew ? (
          <button type="button" className="btn-quiet" onClick={onClose}>
            {t('common.cancel')}
          </button>
        ) : null}
        {editable ? (
          <button
            type="button"
            className="btn-primary"
            disabled={busy || (!isNew && !dirty)}
            aria-busy={busy}
            onClick={() => {
              if (!form.name.trim()) {
                setMessages([t('res.editor.nameRequired')]);
                return;
              }
              submitKey.once(() => save.mutateAsync());
            }}
          >
            {isNew ? t('wait.add') : t('res.editor.save')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
