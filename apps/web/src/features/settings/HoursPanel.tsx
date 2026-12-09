import type { ExceptionShift, Service, ServiceException } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, Switch, TextInput, WEEKDAYS } from './controls';
import { useSettingsKey, useSettingsMutation } from './queries';

interface ServiceDraft {
  id?: string;
  version?: number;
  weekday: number;
  name: string;
  startTime: string;
  endTime: string;
  active: boolean;
  archived: boolean;
}

interface ExceptionDraft {
  id?: string;
  version?: number;
  kind: 'close' | 'amend';
  dateFrom: string;
  dateTo: string;
  online: boolean;
  counter: boolean;
  reason: string;
  shifts: ExceptionShift[];
}

/**
 * Opening hours (block B22a screen for the services of block B10; SVC-001,
 * SVC-004): the services of each weekday and the exceptions — closed days
 * or changed hours for a date range. A service's last arrival is its end
 * time (register DR-73 d 1). Services and exceptions are archived, never
 * deleted (DR-73 d 2); archiving never moves a reservation.
 */
export function HoursPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const services = useQuery({ queryKey: useSettingsKey('services'), queryFn: () => api.services(scope) });
  const exceptions = useQuery({ queryKey: useSettingsKey('exceptions'), queryFn: () => api.serviceExceptions(scope) });
  const [selected, setSelected] = useState<{
    kind: 'service' | 'exception';
    id: string | 'new';
    weekday?: number;
  } | null>(null);
  if (services.isPending || exceptions.isPending) return <LoadingState />;
  if (services.error || exceptions.error || !services.data || !exceptions.data) {
    return <ErrorState error={services.error ?? exceptions.error} onRetry={() => void services.refetch()} />;
  }
  const list = services.data.items.filter((s) => !s.archived);
  const closures = exceptions.data.items.filter((e) => !e.archived);
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.hours.title')}</h1>
          <p className="sub">{t('settings.hours.sub', { count: list.length })}</p>
        </div>
        {readOnly ? null : (
          <button type="button" className="btn-secondary" onClick={() => setSelected({ kind: 'exception', id: 'new' })}>
            {t('settings.hours.addException')} <Icon name="plus" />
          </button>
        )}
      </div>
      <DockedLayout id="set-hours" empty={{ title: t('dock.hours.title'), body: t('dock.hours.body') }}>
        <div className="modegrid">
          <div className="card flush listscroll">
            <table className="tbl">
              <tbody>
                {WEEKDAYS.map((day) => {
                  const ofDay = list
                    .filter((s) => s.weekday === day)
                    .sort((a, b) => a.startTime.localeCompare(b.startTime));
                  return (
                    <tr key={day}>
                      <th scope="row" className="dayhead">
                        {t(`settings.days.long.${day}`)}
                      </th>
                      <td>
                        <span className="rowflex wrap">
                          {ofDay.length === 0 ? <span className="ink3 t-sm">{t('settings.hours.closed')}</span> : null}
                          {ofDay.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              className={`svcchip${s.active ? '' : ' off'}${selected?.id === s.id ? ' on' : ''}`}
                              onClick={() => setSelected({ kind: 'service', id: s.id })}
                            >
                              <b>{s.name}</b> {s.startTime}–{s.endTime}
                            </button>
                          ))}
                          {readOnly ? null : (
                            <button
                              type="button"
                              className="btn-link"
                              aria-label={t('settings.hours.addServiceOn', { day: t(`settings.days.long.${day}`) })}
                              onClick={() => setSelected({ kind: 'service', id: 'new', weekday: day })}
                            >
                              <Icon name="plus" />
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                <tr>
                  <td colSpan={2} className="grouprow">
                    {t('settings.hours.exceptions')}
                  </td>
                </tr>
                {closures.length === 0 ? (
                  <tr>
                    <td colSpan={2} className="ink3 t-sm">
                      {t('settings.hours.noExceptions')}
                    </td>
                  </tr>
                ) : (
                  closures.map((e) => (
                    <tr key={e.id} className={selected?.id === e.id ? 'on' : undefined}>
                      <th scope="row" className="dayhead mono">
                        {e.dateFrom === e.dateTo ? e.dateFrom : `${e.dateFrom} – ${e.dateTo}`}
                      </th>
                      <td>
                        <button
                          type="button"
                          className="btn-link rowname"
                          onClick={() => setSelected({ kind: 'exception', id: e.id })}
                        >
                          {t(`settings.hours.kinds.${e.kind}`)}
                        </button>{' '}
                        <span className="ink3 t-sm">{e.reason}</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {selected === null ? (
            <div className="introwrap">
              <div className="edcard">
                <div className="edtitle">
                  <h2>{t('settings.hours.introTitle')}</h2>
                </div>
                <div className="pbody">
                  <div className="edsec">
                    <p className="t-sm ink2">{t('settings.hours.intro')}</p>
                    <div className="secguide">{t('settings.hours.archiveNote')}</div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
        {selected !== null ? (
          <SlideOver label={t('settings.hours.title')} onClose={() => setSelected(null)}>
            {selected?.kind === 'service' ? (
              <ServiceEditor
                key={selected.id}
                service={list.find((s) => s.id === selected.id) ?? null}
                weekday={selected.weekday ?? 1}
                readOnly={readOnly}
                onClose={() => setSelected(null)}
              />
            ) : selected?.kind === 'exception' ? (
              <ExceptionEditor
                key={selected.id}
                exception={closures.find((e) => e.id === selected.id) ?? null}
                services={list}
                readOnly={readOnly}
                onClose={() => setSelected(null)}
              />
            ) : null}
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

function ServiceEditor({
  service,
  weekday,
  readOnly,
  onClose,
}: {
  service: Service | null;
  weekday: number;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const [draft, setDraft] = useState<ServiceDraft>(
    service
      ? { ...service }
      : {
          weekday,
          name: t('settings.hours.defaultName'),
          startTime: '17:00',
          endTime: '22:00',
          active: true,
          archived: false,
        },
  );
  const save = useSettingsMutation((d: ServiceDraft) => {
    const body = {
      weekday: d.weekday,
      name: d.name.trim(),
      startTime: d.startTime,
      endTime: d.endTime,
      active: d.active,
    };
    if (!d.id) return api.createService(scope, body);
    const current = service!;
    return api.updateService(scope, d.id, {
      ...body,
      channels: current.channels,
      capacity: current.capacity,
      sortOrder: current.sortOrder,
      archived: d.archived,
      version: d.version!,
    });
  });
  const bad = invalidFields(save.error);
  const set = (change: Partial<ServiceDraft>) => setDraft({ ...draft, ...change });
  const crosses = draft.endTime <= draft.startTime;
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{service ? t('settings.hours.editService') : t('settings.hours.newService')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{draft.name}</h2>
        <p className="meta">{t(`settings.days.long.${draft.weekday}`)}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <TextInput
            label={t('settings.hours.name')}
            required
            maxLength={100}
            value={draft.name}
            disabled={readOnly}
            invalid={bad.has('name')}
            onChange={(v) => set({ name: v })}
          />
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.hours.weekday')}</b>
            </span>
            <select
              className="selin"
              aria-label={t('settings.hours.weekday')}
              value={draft.weekday}
              disabled={readOnly}
              onChange={(e) => set({ weekday: Number(e.target.value) })}
            >
              {WEEKDAYS.map((d) => (
                <option key={d} value={d}>
                  {t(`settings.days.long.${d}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.hours.times')}</b>
              <span>{crosses ? t('settings.hours.crossesMidnight') : t('settings.hours.timesHint')}</span>
            </span>
            <span className="rowflex">
              <input
                type="time"
                className={`selin${bad.has('startTime') ? ' bad' : ''}`}
                aria-label={t('settings.hours.start')}
                value={draft.startTime}
                disabled={readOnly}
                onChange={(e) => set({ startTime: e.target.value })}
              />
              <span>–</span>
              <input
                type="time"
                className={`selin${bad.has('endTime') ? ' bad' : ''}`}
                aria-label={t('settings.hours.end')}
                value={draft.endTime}
                disabled={readOnly}
                onChange={(e) => set({ endTime: e.target.value })}
              />
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.hours.active')}</b>
              <span>{t('settings.hours.activeHint')}</span>
            </span>
            <Switch
              label={t('settings.hours.active')}
              checked={draft.active}
              disabled={readOnly}
              onChange={(v) => set({ active: v })}
            />
          </div>
          {service ? (
            <div className="linkrow">
              <span className="tx">
                <b>{t('settings.hours.archive')}</b>
                <span>{t('settings.hours.archiveHint')}</span>
              </span>
              <Switch
                label={t('settings.hours.archive')}
                checked={draft.archived}
                disabled={readOnly}
                onChange={(v) => set({ archived: v })}
              />
            </div>
          ) : null}
        </div>
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          <span />
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending || draft.name.trim() === ''}
            onClick={() => save.mutate(draft, { onSuccess: onClose })}
          >
            {t('settings.save')}
          </button>
        </div>
      )}
    </div>
  );
}

function ExceptionEditor({
  exception,
  services,
  readOnly,
  onClose,
}: {
  exception: ServiceException | null;
  services: Service[];
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const today = new Date().toISOString().slice(0, 10);
  const [draft, setDraft] = useState<ExceptionDraft>(
    exception
      ? { ...exception, reason: exception.reason ?? '' }
      : { kind: 'close', dateFrom: today, dateTo: today, online: true, counter: true, reason: '', shifts: [] },
  );
  const [archived, setArchived] = useState(false);
  const save = useSettingsMutation((d: ExceptionDraft) => {
    const body = {
      kind: d.kind,
      dateFrom: d.dateFrom,
      dateTo: d.dateTo,
      online: d.online,
      counter: d.counter,
      reason: d.reason.trim() || null,
      ...(d.kind === 'amend' ? { shifts: d.shifts } : {}),
    };
    return d.id
      ? api.updateServiceException(scope, d.id, { ...body, archived, version: d.version! })
      : api.createServiceException(scope, body);
  });
  const bad = invalidFields(save.error);
  const set = (change: Partial<ExceptionDraft>) => setDraft({ ...draft, ...change });
  const shiftOf = (serviceId: string): ExceptionShift =>
    draft.shifts.find((s) => s.serviceId === serviceId) ?? { serviceId, mode: 'inherit' };
  const setShift = (shift: ExceptionShift) =>
    set({
      shifts: [...draft.shifts.filter((s) => s.serviceId !== shift.serviceId), shift].filter(
        (s) => s.mode !== 'inherit',
      ),
    });
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">
          {exception ? t('settings.hours.editException') : t('settings.hours.newException')}
        </span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{t(`settings.hours.kinds.${draft.kind}`)}</h2>
      </div>
      <div className="pbody">
        <div className="edsec">
          <span className="seg" role="group" aria-label={t('settings.hours.kind')}>
            {(['close', 'amend'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={draft.kind === k}
                disabled={readOnly}
                onClick={() => set({ kind: k })}
              >
                {t(`settings.hours.kinds.${k}`)}
              </button>
            ))}
          </span>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.hours.dates')}</b>
            </span>
            <span className="rowflex">
              <input
                type="date"
                className={`selin${bad.has('dateFrom') ? ' bad' : ''}`}
                aria-label={t('settings.hours.dateFrom')}
                value={draft.dateFrom}
                disabled={readOnly}
                onChange={(e) =>
                  set({
                    dateFrom: e.target.value,
                    dateTo: e.target.value > draft.dateTo ? e.target.value : draft.dateTo,
                  })
                }
              />
              <input
                type="date"
                className={`selin${bad.has('dateTo') ? ' bad' : ''}`}
                aria-label={t('settings.hours.dateTo')}
                value={draft.dateTo}
                disabled={readOnly}
                onChange={(e) => set({ dateTo: e.target.value })}
              />
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.hours.channelOnline')}</b>
            </span>
            <Switch
              label={t('settings.hours.channelOnline')}
              checked={draft.online}
              disabled={readOnly}
              onChange={(v) => set({ online: v })}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.hours.channelCounter')}</b>
            </span>
            <Switch
              label={t('settings.hours.channelCounter')}
              checked={draft.counter}
              disabled={readOnly}
              onChange={(v) => set({ counter: v })}
            />
          </div>
          <TextInput
            label={t('settings.hours.reason')}
            maxLength={500}
            value={draft.reason}
            disabled={readOnly}
            onChange={(v) => set({ reason: v })}
          />
        </div>
        {draft.kind === 'amend' ? (
          <div className="edsec">
            <h3>{t('settings.hours.shifts')}</h3>
            <p className="sub">{t('settings.hours.shiftsSub')}</p>
            {services.map((s) => {
              const shift = shiftOf(s.id);
              return (
                <div className="linkrow" key={s.id}>
                  <span className="tx">
                    <b>
                      {t(`settings.days.short.${s.weekday}`)} · {s.name}
                    </b>
                    <span>
                      {s.startTime}–{s.endTime}
                    </span>
                  </span>
                  <span className="rowflex">
                    <select
                      className="selin"
                      aria-label={t('settings.hours.shiftMode', { name: s.name })}
                      value={shift.mode}
                      disabled={readOnly}
                      onChange={(e) => {
                        const mode = e.target.value as ExceptionShift['mode'];
                        setShift(
                          mode === 'override'
                            ? { serviceId: s.id, mode, from: s.startTime, to: s.endTime }
                            : { serviceId: s.id, mode },
                        );
                      }}
                    >
                      {(['inherit', 'closed', 'override'] as const).map((m) => (
                        <option key={m} value={m}>
                          {t(`settings.hours.modes.${m}`)}
                        </option>
                      ))}
                    </select>
                    {shift.mode === 'override' ? (
                      <>
                        <input
                          type="time"
                          className="selin"
                          aria-label={t('settings.hours.start')}
                          value={shift.from}
                          disabled={readOnly}
                          onChange={(e) => setShift({ ...shift, from: e.target.value })}
                        />
                        <input
                          type="time"
                          className="selin"
                          aria-label={t('settings.hours.end')}
                          value={shift.to}
                          disabled={readOnly}
                          onChange={(e) => setShift({ ...shift, to: e.target.value })}
                        />
                      </>
                    ) : null}
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}
        {exception ? (
          <div className="edsec">
            <div className="linkrow" style={{ borderTop: 'none' }}>
              <span className="tx">
                <b>{t('settings.hours.archiveException')}</b>
                <span>{t('settings.hours.archiveExceptionHint')}</span>
              </span>
              <Switch
                label={t('settings.hours.archiveException')}
                checked={archived}
                disabled={readOnly}
                onChange={setArchived}
              />
            </div>
          </div>
        ) : null}
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          <span />
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending}
            onClick={() => save.mutate(draft, { onSuccess: onClose })}
          >
            {t('settings.save')}
          </button>
        </div>
      )}
    </div>
  );
}
