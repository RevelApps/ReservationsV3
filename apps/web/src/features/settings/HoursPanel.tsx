import type {
  ChannelPolicy,
  Locale,
  Service,
  ServiceCapacity,
  ServiceException,
  UpdateServiceExceptionRequest,
  UpdateServiceRequest,
} from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { addDays, businessDate, formatBusinessDate } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Switch, WEEKDAYS } from './controls';
import { useLocationSettings, useSettingsKey } from './queries';
import { draftOf } from './useLocationDraft';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const QUARTERS = Array.from(
  { length: 96 },
  (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`,
);
type Selection = { kind: 'service'; id: string } | { kind: 'closure'; id: string } | null;

/** The full PUT body of a service as it is now. */
export function serviceBody(s: Service): UpdateServiceRequest {
  return {
    weekday: s.weekday,
    name: s.name,
    startTime: s.startTime,
    endTime: s.endTime,
    channels: s.channels,
    capacity: s.capacity,
    sortOrder: s.sortOrder,
    active: s.active,
    archived: s.archived,
    version: s.version,
  };
}

/** The full PUT body of a date exception as it is now. */
export function exceptionBody(e: ServiceException): UpdateServiceExceptionRequest {
  return {
    kind: e.kind,
    dateFrom: e.dateFrom,
    dateTo: e.dateTo,
    online: e.online,
    counter: e.counter,
    reason: e.reason,
    shifts: e.kind === 'amend' ? e.shifts : [],
    name: e.name,
    closedFrom: e.closedFrom,
    closedTo: e.closedTo,
    widgetNotice: e.widgetNotice,
    guestText: e.guestText,
    note: e.note,
    archived: e.archived,
    version: e.version,
  };
}

/** "dinsdag 16 juni · hele dag" (prototype `closLabel`). */
function closureLabel(e: ServiceException, locale: Locale, t: TFunction) {
  const day = (date: string) => formatBusinessDate(date, locale).replace(/\s\d{4}$/, '');
  const dates = e.dateTo !== e.dateFrom ? `${day(e.dateFrom)} – ${day(e.dateTo)}` : day(e.dateFrom);
  return e.closedFrom && e.closedTo
    ? `${dates} · ${e.closedFrom}–${e.closedTo}`
    : `${dates} · ${t('settings.hours2.wholeDayShort')}`;
}

/**
 * Opening hours as in the prototype v48 (FEAT-024 P8; `SCR.hours`,
 * `svcEditor`, `closureEditor`): services per day with "(+1)" past midnight
 * and a Close/Open per day, the last seating, and the closing days; the
 * service or closing day opens in the docked pane and saves each change on
 * its own (DR-161 b). Services and closing days are archived, never deleted
 * (DR-73 d 2): "Delete" archives with Undo; existing reservations stay.
 * Changed hours for one day (amend) are on Bookability, as in the prototype.
 */
export function HoursPanel({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const scope = useScope();
  const { location } = useCurrent();
  const toast = useToast();
  const queryClient = useQueryClient();
  const services = useQuery({ queryKey: useSettingsKey('services'), queryFn: () => api.services(scope) });
  const exceptions = useQuery({ queryKey: useSettingsKey('exceptions'), queryFn: () => api.serviceExceptions(scope) });
  const [selected, setSelected] = useState<Selection>(null);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] }),
      queryClient.invalidateQueries({ queryKey: ['reservations', scope.locationId] }),
    ]);
  const onError = (error: unknown) => toast.show(t(errorKey(error)));
  const addService = useMutation({
    mutationFn: (weekday: number) =>
      api.createService(scope, {
        weekday,
        name: t('settings.hours2.newServiceName'),
        startTime: '12:00',
        endTime: '14:30',
      }),
    onSuccess: async (created) => {
      await refresh();
      setSelected({ kind: 'service', id: created.id });
    },
    onError,
  });
  const addClosure = useMutation({
    mutationFn: () => {
      const tomorrow = addDays(businessDate(new Date(), location.timezone), 1);
      return api.createServiceException(scope, {
        kind: 'close',
        dateFrom: tomorrow,
        dateTo: tomorrow,
        online: true,
        counter: true,
        name: t('settings.hours2.newClosureName'),
        widgetNotice: true,
      });
    },
    onSuccess: async (created) => {
      await refresh();
      setSelected({ kind: 'closure', id: created.id });
    },
    onError,
  });
  const toggleDay = useMutation({
    mutationFn: async ({ ofDay, open }: { ofDay: Service[]; open: boolean }) => {
      for (const s of ofDay) await api.updateService(scope, s.id, { ...serviceBody(s), active: open });
    },
    onSuccess: () => void refresh(),
    onError: async (error) => {
      await refresh();
      onError(error);
    },
  });
  if (services.isPending || exceptions.isPending) return <LoadingState />;
  if (services.error || exceptions.error || !services.data || !exceptions.data) {
    return (
      <ErrorState
        error={services.error ?? exceptions.error}
        onRetry={() => void Promise.all([services.refetch(), exceptions.refetch()])}
      />
    );
  }
  const list = services.data.items.filter((s) => !s.archived);
  const closures = exceptions.data.items.filter((e) => !e.archived && e.kind === 'close');
  const service = selected?.kind === 'service' ? list.find((s) => s.id === selected.id) : undefined;
  const closure = selected?.kind === 'closure' ? closures.find((e) => e.id === selected.id) : undefined;
  const close = () => setSelected(null);
  const newClosureButton = readOnly ? null : (
    <button type="button" className="btn-secondary" disabled={addClosure.isPending} onClick={() => addClosure.mutate()}>
      {t('settings.hours2.closureShort')} <Icon name="plus" />
    </button>
  );
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.hours.title')}</h1>
          <p className="sub">{t('settings.hours2.sub')}</p>
        </div>
      </div>
      <div className="secguide">{t('settings.hours2.guide')}</div>
      <DockedLayout
        id="set-hours"
        empty={{
          title: t('settings.hours2.emptyTitle'),
          body: t('settings.hours2.emptyBody'),
          action: newClosureButton ?? undefined,
        }}
      >
        <div className="modegrid">
          <div className="stack">
            <div className="card">
              <h3 className="t-h3">{t('settings.hours2.perDay')}</h3>
              <p className="t-sm ink3" style={{ margin: '3px 0 16px' }}>
                {t('settings.hours2.perDayHint')}
              </p>
              <div className="wk">
                {WEEKDAYS.map((day) => {
                  const ofDay = list
                    .filter((s) => s.weekday === day)
                    .sort((a, b) => a.startTime.localeCompare(b.startTime));
                  const open = ofDay.some((s) => s.active);
                  const dayName = t(`settings.days.long.${day}`);
                  return (
                    <div className="wkrow" key={day} role="group" aria-label={dayName}>
                      <span className="d">{dayName}</span>
                      <span className="rowflex" style={{ flexWrap: 'wrap', gap: 7 }}>
                        {open ? (
                          ofDay
                            .filter((s) => s.active)
                            .map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                className={`svc${service?.id === s.id ? ' on' : ''}`}
                                onClick={() => setSelected({ kind: 'service', id: s.id })}
                              >
                                {s.name} · {s.startTime}–{s.endTime}
                                {s.crossesMidnight ? ' (+1)' : ''}
                              </button>
                            ))
                        ) : (
                          <span className="svc closed">{t('settings.hours.closed')}</span>
                        )}
                        {readOnly || (!open && ofDay.length > 0) ? null : (
                          <button
                            type="button"
                            className="svc"
                            title={t('settings.hours2.addService')}
                            aria-label={t('settings.hours.addServiceOn', { day: dayName })}
                            disabled={addService.isPending}
                            onClick={() => addService.mutate(day)}
                          >
                            +
                          </button>
                        )}
                        {readOnly || ofDay.length === 0 ? null : (
                          <button
                            type="button"
                            className="btn-text"
                            style={{ padding: '2px 6px' }}
                            aria-label={t(open ? 'settings.hours2.closeDayNamed' : 'settings.hours2.openDayNamed', {
                              day: dayName,
                            })}
                            disabled={toggleDay.isPending}
                            onClick={() => {
                              if (service && ofDay.some((s) => s.id === service.id)) close();
                              toggleDay.mutate({ ofDay, open: !open });
                            }}
                          >
                            {t(open ? 'settings.hours2.closeDay' : 'settings.hours2.openDay')}
                          </button>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
            <LastSeating readOnly={readOnly} />
            <div className="card">
              <div className="spread" style={{ marginBottom: 10 }}>
                <div>
                  <h3 className="t-h3">{t('settings.hours2.closures')}</h3>
                  <p className="t-sm ink3" style={{ marginTop: 2 }}>
                    {t('settings.hours2.closuresHint')}
                  </p>
                </div>
                {readOnly ? null : (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={addClosure.isPending}
                    onClick={() => addClosure.mutate()}
                  >
                    <Icon name="plus" /> {t('settings.hours2.closureShort')}
                  </button>
                )}
              </div>
              {closures.length === 0 ? (
                <p className="t-sm ink3">{t('settings.hours2.noClosures')}</p>
              ) : (
                closures.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    className="linkrow"
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      background: closure?.id === e.id ? 'var(--selected)' : undefined,
                    }}
                    onClick={() => setSelected({ kind: 'closure', id: e.id })}
                  >
                    <span className="tx">
                      <b>{e.name ?? e.reason ?? t('settings.hours2.closureShort')}</b>
                      <span>{closureLabel(e, locale, t)}</span>
                    </span>
                    <Icon name="right" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
        {service ? (
          <SlideOver label={t('settings.hours.title')} onClose={close}>
            <ServiceEditor key={service.id} service={service} readOnly={readOnly} onClose={close} />
          </SlideOver>
        ) : closure ? (
          <SlideOver label={t('settings.hours.title')} onClose={close}>
            <ClosureEditor key={closure.id} closure={closure} readOnly={readOnly} locale={locale} onClose={close} />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

/** The prototype's "Last seating" card: the same stored value as Minimum notice (`leadMinutes`), as in v48. */
function LastSeating({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const settings = useLocationSettings();
  const auto = useAutosave(settings.data ?? null);
  if (!settings.data) return null;
  const value = auto.latest.current?.inherited.leadMinutes.value ?? settings.data.inherited.leadMinutes.value;
  const set = (next: number) =>
    void auto.save((current) => {
      const body = draftOf(current);
      return api.updateLocationSettings(scope, { ...body, overrides: { ...body.overrides, leadMinutes: next } });
    });
  return (
    <div className="card">
      <h3 className="t-h3">{t('settings.hours2.lastSeating')}</h3>
      <p className="t-sm ink3" style={{ margin: '3px 0 12px' }}>
        {t('settings.hours2.lastSeatingHint')}
      </p>
      <div className="spread">
        <span className="t-sm">{t('settings.hours2.stopBooking')}</span>
        <div className="stepper" role="group" aria-label={t('settings.hours2.stopBooking')}>
          <button
            type="button"
            aria-label={t('settings.zones.less', { label: t('settings.hours2.stopBooking') })}
            disabled={readOnly || auto.saving || value < 15}
            onClick={() => set(Math.max(0, value - 15))}
          >
            −
          </button>
          <span className="val" aria-live="polite">
            {t('settings.hours2.minutes', { count: value })}
          </span>
          <button
            type="button"
            aria-label={t('settings.zones.more', { label: t('settings.hours2.stopBooking') })}
            disabled={readOnly || auto.saving}
            onClick={() => set(value + 15)}
          >
            +
          </button>
        </div>
      </div>
      {auto.problem.length ? <span className="err">{auto.problem.join(' ')}</span> : null}
    </div>
  );
}

function Saved({ saving, error }: { saving: boolean; error?: string | null }) {
  const { t } = useTranslation();
  return (
    <span className="saved">
      {error ? (
        <span className="err">{error}</span>
      ) : saving ? (
        t('settings.autosave.saving')
      ) : (
        t('settings.hours2.allSaved')
      )}
    </span>
  );
}

/** A time field that is written on blur and refuses (not corrects) a time that is not HH:MM. */
function TimeField({
  label,
  value,
  required,
  disabled,
  onCommit,
}: {
  label: string;
  value: string;
  required?: boolean;
  disabled?: boolean;
  onCommit: (time: string) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const id = useId();
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  return (
    <div className="field" style={{ margin: 0 }}>
      <label htmlFor={id}>
        {label}
        {required ? <span className="req">*</span> : null}
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={() => {
          const next = text.trim();
          if (next === value) return;
          if (!TIME.test(next)) {
            toast.show(t('settings.hours2.badTime'));
            setText(value);
            return;
          }
          onCommit(next);
        }}
      />
    </div>
  );
}

/**
 * ZC item 14: the arrival times this service closes online, as "18:30, 19:00".
 * Written on blur, sorted and without duplicates; a time that is not HH:MM is refused, not corrected.
 */
function ClosedTimesField({
  value,
  disabled,
  onCommit,
}: {
  value: string[];
  disabled?: boolean;
  /** Resolves false when the save was refused: the field then shows the stored times again. */
  onCommit: (times: string[]) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const id = useId();
  const shown = value.join(', ');
  const [text, setText] = useState(shown);
  const [seen, setSeen] = useState(shown);
  /** Counts the edits, so a late refusal can tell whether the user typed on since (ZC item 14, Codex). */
  const edits = useRef(0);
  /** The times last confirmed by the server: a refusal goes back to these (ZC item 14, Codex: overlapping saves). */
  const confirmed = useRef(shown);
  useEffect(() => {
    confirmed.current = shown;
  }, [shown]);
  if (seen !== shown) {
    setSeen(shown);
    setText(shown);
  }
  return (
    <div className="field">
      <label htmlFor={id}>{t('settings.hours2.onlineClosed')}</label>
      <input
        id={id}
        type="text"
        // No numeric keyboard (ZC item 14, Codex): phones often leave out the colon and comma of "19:00, 19:15".
        placeholder="19:00, 19:15"
        value={text}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        onChange={(e) => {
          edits.current += 1;
          setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={() => {
          const times = text.split(/[\s,;]+/).filter(Boolean);
          if (times.some((time) => !TIME.test(time))) {
            toast.show(t('settings.hours2.badTime'));
            setText(shown);
            return;
          }
          const next = [...new Set(times)].sort();
          if (next.join(', ') === shown) {
            setText(shown);
            return;
          }
          // ZC item 14 (Codex): a refused save must not look saved; show the stored times again,
          // unless the user has typed on since (a late refusal never erases newer input).
          // An edit counter, not the text: typing the same text again is still a newer edit.
          // The reset uses the last confirmed times, not those shown at submission: an earlier
          // overlapping save may have been confirmed in between.
          const revision = edits.current;
          void onCommit(next).then((saved) => {
            if (saved) confirmed.current = next.join(', ');
            else if (edits.current === revision) setText(confirmed.current);
          });
        }}
      />
      <p className="hint" id={`${id}-hint`}>
        {t('settings.hours2.onlineClosedHint')}
      </p>
    </div>
  );
}

function ServiceEditor({ service, readOnly, onClose }: { service: Service; readOnly: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const id = useId();
  const auto = useAutosave(service);
  const capacity = useQuery({ queryKey: useSettingsKey('capacity'), queryFn: () => api.capacitySettings(scope) });
  const zones = useQuery({ queryKey: useSettingsKey('zones'), queryFn: () => api.zones(scope) });
  const [name, setName] = useState(service.name);
  // ZC item 14 (Codex): a cancelled copy says so until the next copy, even when a later save clears the refusal.
  const [copyRefused, setCopyRefused] = useState(false);
  const s = auto.latest.current ?? service;
  const day = t(`settings.days.long.${s.weekday}`);
  const save = (change: Partial<UpdateServiceRequest>) =>
    auto.save((current) => api.updateService(scope, current.id, { ...serviceBody(current), ...change }));
  const send = (change: Partial<UpdateServiceRequest>) => void save(change);
  const policy = (channel: 'online' | 'counter'): ChannelPolicy => s.channels[channel];
  const setPolicy = (channel: 'online' | 'counter', next: ChannelPolicy) =>
    send({ channels: { ...s.channels, [channel]: next } });
  const copy = useMutation({
    mutationFn: async (weekday: number) => {
      // ZC item 14 (Codex): a change still being saved (a field left by clicking Copy) is copied too;
      // when that save is refused nothing is copied, and the refusal stays in the alert.
      setCopyRefused(false);
      const from = await auto.settled();
      if (!from) {
        setCopyRefused(true);
        return null;
      }
      return api.createService(scope, {
        weekday,
        name: from.name,
        startTime: from.startTime,
        endTime: from.endTime,
        channels: from.channels,
        capacity: from.capacity,
        zoneIds: from.zoneIds,
        ...(from.onlineClosedTimes?.length ? { onlineClosedTimes: from.onlineClosedTimes } : {}),
      });
    },
    onSuccess: async (created, weekday) => {
      if (!created) return;
      await auto.refresh();
      toast.show(t('settings.hours2.copied', { name: s.name, day: t(`settings.days.long.${weekday}`).toLowerCase() }));
    },
    onError: (error) => toast.show(t(errorKey(error))),
  });
  const remove = useMutation({
    mutationFn: () =>
      auto.save((current) => api.updateService(scope, current.id, { ...serviceBody(current), archived: true })),
    onSuccess: (saved) => {
      if (!saved) return;
      onClose();
      toast.show(t('settings.hours2.serviceRemoved', { name: saved.name }), {
        label: t('settings.zones.remove.undo'),
        run: () =>
          void api
            .updateService(scope, saved.id, { ...serviceBody(saved), archived: false })
            .then(() => auto.refresh())
            .catch((error: unknown) => toast.show(t(errorKey(error)))),
      });
    },
  });
  const problems = copyRefused ? [...auto.problem, t('settings.hours2.copyCancelled')] : auto.problem;
  const cap = s.capacity;
  const generalCap = capacity.data?.serviceCap ?? null;
  return (
    <div className="edcard">
      <div className="edbar">
        <Saved saving={auto.saving} error={name.trim() === '' ? t('settings.hours2.nameService') : null} />
        <button
          type="button"
          className="icbtn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>
          {s.name} · {day}
        </h2>
        <p className="meta">
          {t(s.crossesMidnight ? 'settings.hours2.metaNextDay' : 'settings.hours2.meta', {
            from: s.startTime,
            to: s.endTime,
          })}
        </p>
      </div>
      <div className="pbody">
        {problems.length ? (
          <div className="vwrap" role="alert">
            {problems.map((message) => (
              <div key={message} className="vmsg fout">
                <Icon name="x" />
                <span>{message}</span>
              </div>
            ))}
          </div>
        ) : null}
        <div className="edsec">
          <h3>
            {t('settings.hours2.sec1')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">
            {t('settings.hours2.sec1Sub')}{' '}
            <button
              type="button"
              className="btn-text"
              style={{ padding: 0 }}
              onClick={() => navigate(`/l/${location.id}/settings/rules`)}
            >
              {t('settings.hours2.rulesLink')}
            </button>
          </p>
          <div className="field">
            <label htmlFor={`${id}-name`}>
              {t('settings.hours2.serviceName')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-name`}
              type="text"
              maxLength={100}
              className={name.trim() === '' ? 'bad' : undefined}
              value={name}
              disabled={readOnly}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              onBlur={() => {
                if (name.trim() !== '' && name.trim() !== s.name) send({ name: name.trim() });
              }}
            />
          </div>
          <div className="fgrid2">
            <TimeField
              label={t('settings.hours2.firstArrival')}
              required
              value={s.startTime}
              disabled={readOnly}
              onCommit={(startTime) => send({ startTime })}
            />
            <TimeField
              label={t('settings.hours2.lastArrival')}
              required
              value={s.endTime}
              disabled={readOnly}
              onCommit={(endTime) => send({ endTime })}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.hours.weekday')}</b>
              <span>{t('settings.hours2.weekdayHint')}</span>
            </span>
            <select
              className="selin"
              aria-label={t('settings.hours.weekday')}
              value={s.weekday}
              disabled={readOnly}
              onChange={(e) => send({ weekday: Number(e.target.value) })}
            >
              {WEEKDAYS.map((d) => (
                <option key={d} value={d}>
                  {t(`settings.days.long.${d}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.hours2.sec2')}</h3>
          <p className="sub">{t('settings.hours2.sec2Sub')}</p>
          {(['online', 'counter'] as const).map((channel) => {
            const p = policy(channel);
            const label = t(`settings.hours2.channel.${channel}`);
            return (
              <div className="field" key={channel}>
                <label htmlFor={`${id}-${channel}`}>{label}</label>
                <select
                  id={`${id}-${channel}`}
                  className="selin"
                  value={p.mode}
                  disabled={readOnly}
                  onChange={(e) => {
                    const mode = e.target.value as ChannelPolicy['mode'];
                    setPolicy(
                      channel,
                      mode === 'own' ? { mode, from: s.startTime, to: s.endTime } : ({ mode } as ChannelPolicy),
                    );
                  }}
                >
                  <option value="inherit">
                    {t('settings.hours2.followsService', { from: s.startTime, to: s.endTime })}
                  </option>
                  <option value="own">{t('settings.hours2.ownWindow')}</option>
                  <option value="closed">{t('settings.hours2.closedChannel')}</option>
                </select>
                {p.mode === 'own' ? (
                  <div className="fgrid2" style={{ marginTop: 8 }}>
                    <TimeField
                      label={t('settings.hours2.from')}
                      value={p.from}
                      disabled={readOnly}
                      onCommit={(from) => setPolicy(channel, { ...p, from })}
                    />
                    <TimeField
                      label={t('settings.hours2.until')}
                      value={p.to}
                      disabled={readOnly}
                      onCommit={(to) => setPolicy(channel, { ...p, to })}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
          <p className="hint">{t('settings.hours2.channelExample')}</p>
          {/* ZC item 14 (Zenchef "close a slot online"): single arrival times the booking page skips, every week. */}
          {policy('online').mode !== 'closed' ? (
            <ClosedTimesField
              value={s.onlineClosedTimes ?? []}
              disabled={readOnly}
              onCommit={async (onlineClosedTimes) => (await save({ onlineClosedTimes })) !== null}
            />
          ) : null}
        </div>
        <div className="edsec">
          <h3>{t('settings.hours2.sec3')}</h3>
          <p className="sub">{t('settings.hours2.sec3Sub')}</p>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`${id}-cap`}>{t('settings.hours2.cap')}</label>
            <select
              id={`${id}-cap`}
              className="selin"
              value={cap.mode}
              disabled={readOnly}
              onChange={(e) => {
                const mode = e.target.value as ServiceCapacity['mode'];
                send({
                  capacity: mode === 'own' ? { mode, value: generalCap ?? 50 } : ({ mode } as ServiceCapacity),
                });
              }}
            >
              <option value="inherit">
                {generalCap !== null
                  ? t('settings.hours2.capInherit', { count: generalCap })
                  : t('settings.hours2.capInheritOff')}
              </option>
              <option value="own">{t('settings.hours2.capOwn')}</option>
              <option value="unlimited">{t('settings.hours2.capUnlimited')}</option>
            </select>
            {cap.mode === 'own' ? (
              <CapValue
                name={s.name}
                value={cap.value}
                disabled={readOnly}
                onCommit={(value) => send({ capacity: { mode: 'own', value } })}
              />
            ) : null}
          </div>
        </div>
        {/* DR-191 (A): the zones this service seats guests in; none ticked = every zone. */}
        <div className="edsec" data-testid="service-zones">
          <h3>{t('settings.hours2.zones')}</h3>
          <p className="sub">{t('settings.hours2.zonesSub')}</p>
          {(zones.data?.items ?? [])
            .filter((zone) => !zone.archived || s.zoneIds.includes(zone.id))
            .map((zone) => {
              const linked = s.zoneIds.includes(zone.id);
              return (
                <label key={zone.id} className="linkrow" style={{ cursor: readOnly ? undefined : 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={linked}
                    disabled={readOnly}
                    onChange={() =>
                      send({
                        zoneIds: linked ? s.zoneIds.filter((other) => other !== zone.id) : [...s.zoneIds, zone.id],
                      })
                    }
                  />
                  <span className="tx">
                    <b>{zone.name}</b>
                    {zone.archived ? <span>{t('settings.hours2.zoneArchived')}</span> : null}
                  </span>
                </label>
              );
            })}
          <p className="hint">
            {s.zoneIds.length === 0
              ? t('settings.hours2.zonesAll')
              : t('settings.hours2.zonesSome', { count: s.zoneIds.length })}
          </p>
        </div>
        {readOnly ? null : (
          <div className="edsec">
            <h3>{t('settings.hours2.sec4')}</h3>
            <p className="sub">{t('settings.hours2.sec4Sub')}</p>
            <div className="rowflex" style={{ flexWrap: 'wrap' }}>
              {WEEKDAYS.filter((d) => d !== s.weekday).map((d) => (
                <button
                  key={d}
                  type="button"
                  className="chip"
                  disabled={copy.isPending}
                  aria-label={t('settings.hours2.copyTo', { day: t(`settings.days.long.${d}`) })}
                  onClick={() => copy.mutate(d)}
                >
                  {t(`settings.days.long.${d}`)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="pfoot">
        {readOnly ? (
          <span />
        ) : (
          <span className="rowflex">
            <button
              type="button"
              className="btn-secondary"
              disabled={auto.saving}
              onClick={() => send({ active: !s.active })}
            >
              <Icon name="archive" />{' '}
              {t(s.active ? 'settings.hours2.archiveService' : 'settings.hours2.restoreService')}
            </button>
            <button type="button" className="btn-danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              <Icon name="trash" /> {t('settings.hours2.deleteService')}
            </button>
          </span>
        )}
        <span className="mtd">{s.active ? day : t('settings.hours2.archivedNote')}</span>
      </div>
    </div>
  );
}

function CapValue({
  name,
  value,
  disabled,
  onCommit,
}: {
  name: string;
  value: number;
  disabled: boolean;
  onCommit: (value: number) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [text, setText] = useState(String(value));
  return (
    <div className="rowflex" style={{ marginTop: 8, gap: 6 }}>
      <input
        type="number"
        className="selin"
        style={{ width: 110 }}
        min={1}
        max={999}
        step={1}
        aria-label={t('settings.hours2.capFor', { name })}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (!/^\d{1,3}$/.test(text.trim()) || Number(text) < 1) {
            toast.show(t('settings.hours2.badCap'));
            setText(String(value));
            return;
          }
          if (Number(text) !== value) onCommit(Number(text));
        }}
      />
      <span className="t-sm ink3">{t('settings.hours2.guests')}</span>
    </div>
  );
}

function ClosureEditor({
  closure,
  readOnly,
  locale,
  onClose,
}: {
  closure: ServiceException;
  readOnly: boolean;
  locale: Locale;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const id = useId();
  const auto = useAutosave(closure);
  const c = auto.latest.current ?? closure;
  const [name, setName] = useState(c.name ?? c.reason ?? '');
  const [guestText, setGuestText] = useState(c.guestText ?? '');
  const [note, setNote] = useState(c.note ?? '');
  const [partFrom, setPartFrom] = useState(c.closedFrom ?? '14:00');
  const [partTo, setPartTo] = useState(c.closedTo ?? '17:00');
  const [error, setError] = useState<string | null>(null);
  const wholeDay = !c.closedFrom;
  const send = (change: Partial<UpdateServiceExceptionRequest>) =>
    void auto.save((current) =>
      api.updateServiceException(scope, current.id, { ...exceptionBody(current), ...change }),
    );
  const setDates = (dateFrom: string, dateTo: string) => {
    if (!dateFrom) return setError(t('settings.hours2.pickDate'));
    if (dateTo < dateFrom) return setError(t('settings.hours2.untilBeforeFrom'));
    setError(null);
    send({ dateFrom, dateTo });
  };
  const setPart = (from: string, to: string) => {
    setPartFrom(from);
    setPartTo(to);
    if (minutes(to) <= minutes(from)) return setError(t('settings.hours2.endBeforeStart'));
    setError(null);
    send({ closedFrom: from, closedTo: to });
  };
  const remove = useMutation({
    mutationFn: () =>
      auto.save((current) =>
        api.updateServiceException(scope, current.id, { ...exceptionBody(current), archived: true }),
      ),
    onSuccess: (saved) => {
      if (!saved) return;
      onClose();
      toast.show(t('settings.hours2.closureRemoved'), {
        label: t('settings.zones.remove.undo'),
        run: () =>
          void api
            .updateServiceException(scope, saved.id, { ...exceptionBody(saved), archived: false })
            .then(() => auto.refresh())
            .catch((err: unknown) => toast.show(t(errorKey(err)))),
      });
    },
  });
  const day = (date: string) => formatBusinessDate(date, locale).replace(/\s\d{4}$/, '');
  const when =
    c.dateTo !== c.dateFrom
      ? t('pub.notice.period', { from: day(c.dateFrom), to: day(c.dateTo) })
      : t('pub.notice.day', { date: day(c.dateFrom) });
  const headline =
    c.closedFrom && c.closedTo
      ? t('pub.notice.partDay', { when, from: c.closedFrom, to: c.closedTo })
      : t('pub.notice.wholeDay', { when });
  return (
    <div className="edcard">
      <div className="edbar">
        <Saved saving={auto.saving} />
        <button
          type="button"
          className="icbtn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{name.trim() || t('settings.hours2.closureShort')}</h2>
        <p className="meta">{closureLabel(c, locale, t)}</p>
      </div>
      <div className="pbody">
        {auto.problem.length ? (
          <div className="vwrap" role="alert">
            {auto.problem.map((message) => (
              <div key={message} className="vmsg fout">
                <Icon name="x" />
                <span>{message}</span>
              </div>
            ))}
          </div>
        ) : null}
        <div className="edsec">
          <h3>
            {t('settings.hours2.cSec1')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t('settings.hours2.cSec1Sub')}</p>
          <div className="field">
            <label htmlFor={`${id}-name`}>
              {t('settings.hours2.description')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-name`}
              type="text"
              maxLength={100}
              className={name.trim() === '' ? 'bad' : undefined}
              value={name}
              disabled={readOnly}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => {
                if (name.trim() !== '' && name.trim() !== c.name) send({ name: name.trim() });
              }}
            />
          </div>
          <div className="fgrid2">
            <div className="field">
              <label htmlFor={`${id}-from`}>
                {t('settings.hours2.from')}
                <span className="req">*</span>
              </label>
              <input
                id={`${id}-from`}
                type="date"
                value={c.dateFrom}
                disabled={readOnly}
                onChange={(e) => setDates(e.target.value, c.dateTo < e.target.value ? e.target.value : c.dateTo)}
              />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor={`${id}-to`}>{t('settings.hours2.untilIncl')}</label>
              <input
                id={`${id}-to`}
                type="date"
                min={c.dateFrom}
                value={c.dateTo === c.dateFrom ? '' : c.dateTo}
                disabled={readOnly}
                onChange={(e) => setDates(c.dateFrom, e.target.value || c.dateFrom)}
              />
              <p className="t-sm ink3" style={{ marginTop: 4 }}>
                {t('settings.hours2.emptyOneDay')}
              </p>
            </div>
          </div>
          <div className="linkrow" style={{ borderTop: 'none', paddingLeft: 0, paddingRight: 0 }}>
            <span className="tx">
              <b>{t('settings.hours2.wholeDay')}</b>
              <span>{t('settings.hours2.wholeDayHint')}</span>
            </span>
            <Switch
              label={t('settings.hours2.wholeDay')}
              checked={wholeDay}
              disabled={readOnly}
              onChange={(next) => (next ? send({ closedFrom: null, closedTo: null }) : setPart(partFrom, partTo))}
            />
          </div>
          {wholeDay ? null : (
            <>
              <div className="fgrid2">
                <div className="field">
                  <label htmlFor={`${id}-pf`}>{t('settings.hours2.closedFrom')}</label>
                  <select
                    id={`${id}-pf`}
                    value={partFrom}
                    disabled={readOnly}
                    onChange={(e) => setPart(e.target.value, partTo)}
                  >
                    {QUARTERS.map((q) => (
                      <option key={q}>{q}</option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ margin: 0 }}>
                  <label htmlFor={`${id}-pt`}>{t('settings.hours2.closedTo')}</label>
                  <select
                    id={`${id}-pt`}
                    value={partTo}
                    disabled={readOnly}
                    onChange={(e) => setPart(partFrom, e.target.value)}
                  >
                    {QUARTERS.map((q) => (
                      <option key={q}>{q}</option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="t-sm ink3">
                {t(c.dateTo !== c.dateFrom ? 'settings.hours2.outsidePeriod' : 'settings.hours2.outside')}
              </p>
            </>
          )}
          <div className="linkrow" style={{ paddingLeft: 0, paddingRight: 0 }}>
            <span className="tx">
              <b>{t('settings.hours2.appliesTo')}</b>
              <span>{t('settings.hours2.appliesToHint')}</span>
            </span>
            <span className="rowflex">
              <Switch
                label={t('settings.hours2.channel.online')}
                checked={c.online}
                disabled={readOnly || (c.online && !c.counter)}
                onChange={(online) => send({ online })}
              />
              <span className="t-sm">{t('settings.hours2.channel.online')}</span>
              <Switch
                label={t('settings.hours2.atDesk')}
                checked={c.counter}
                disabled={readOnly || (c.counter && !c.online)}
                onChange={(counter) => send({ counter })}
              />
              <span className="t-sm">{t('settings.hours2.atDesk')}</span>
            </span>
          </div>
          <p className="t-sm" role="status" style={{ minHeight: 20, color: 'var(--critical)' }}>
            {error}
          </p>
        </div>
        <div className="edsec">
          <h3>{t('settings.hours2.cSec2')}</h3>
          <p className="sub">{t('settings.hours2.cSec2Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none', paddingLeft: 0, paddingRight: 0 }}>
            <span className="tx">
              <b>{t('settings.hours2.showOnWidget')}</b>
            </span>
            <Switch
              label={t('settings.hours2.showOnWidget')}
              checked={c.widgetNotice}
              disabled={readOnly || !c.online}
              onChange={(widgetNotice) => send({ widgetNotice })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-text`}>{t('settings.hours2.ownText')}</label>
            <textarea
              id={`${id}-text`}
              maxLength={500}
              placeholder={t('settings.hours2.ownTextPlaceholder')}
              value={guestText}
              disabled={readOnly}
              onChange={(e) => setGuestText(e.target.value)}
              onBlur={() => {
                if (guestText.trim() !== (c.guestText ?? '')) send({ guestText: guestText.trim() || null });
              }}
            />
          </div>
          {c.widgetNotice && c.online ? (
            <>
              <p className="t-sm ink3" style={{ marginBottom: 6 }}>
                {t('settings.hours2.preview')}
              </p>
              <div className="closvb">
                <b>{headline}</b>
                <span>{guestText}</span>
              </div>
            </>
          ) : null}
        </div>
        <div className="edsec">
          <h3>{t('settings.hours2.cSec3')}</h3>
          <p className="sub">{t('settings.hours2.cSec3Sub')}</p>
          <div className="field" style={{ margin: 0 }}>
            <textarea
              aria-label={t('settings.hours2.cSec3')}
              maxLength={1000}
              value={note}
              disabled={readOnly}
              onChange={(e) => setNote(e.target.value)}
              onBlur={() => {
                if (note.trim() !== (c.note ?? '')) send({ note: note.trim() || null });
              }}
            />
          </div>
        </div>
      </div>
      <div className="pfoot">
        {readOnly ? (
          <span />
        ) : (
          <button type="button" className="btn-danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
            <Icon name="trash" /> {t('settings.delete')}
          </button>
        )}
        <span className="mtd">{t('settings.hours2.closureFoot')}</span>
      </div>
    </div>
  );
}
