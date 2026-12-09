import type {
  ExceptionShift,
  Locale,
  Service,
  ServiceException,
  UpdateServiceExceptionRequest,
} from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { addDays, businessDate, localeTag } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { OnlineDefaultsCard } from './AvailabilityPanel';
import { exceptionBody } from './HoursPanel';
import { useLocationSettings, useSettingsKey } from './queries';

const AV0 = 10 * 60;
const AV1 = 23.5 * 60;
const AVH = 34;
const avTop = (m: number) => ((m - AV0) / 60) * AVH;
const mins = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** ISO weekday (1 = Monday) of a YYYY-MM-DD date. */
const weekdayOf = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
};

function shortDate(
  date: string,
  locale: Locale,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' },
) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(localeTag(locale), { ...options, timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** The services (active, not archived) on the weekdays of a date range, once each. */
function servicesIn(services: Service[], from: string, to: string): Service[] {
  const days = new Set<number>();
  for (let d = from, n = 0; d <= to && n < 7; d = addDays(d, 1), n++) days.add(weekdayOf(d));
  return services
    .filter((s) => days.has(s.weekday))
    .sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
}

/**
 * Bookability as in the prototype v48 (FEAT-024 P8; `SCR.avail`,
 * `availInfo`, `excEditor`): the date exceptions — closed, or other times —
 * as a list, and the availability calendar that shows what a guest can
 * choose online now (green bookable, grey closed, exceptions on top). The
 * exception opens in the docked pane and saves each valid change on its own
 * (DR-161 b). Our HQ-inherited online values stay below until the
 * Reservation rules take them (DR-72).
 */
export function BookabilityPanel({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const scope = useScope();
  const { location } = useCurrent();
  const toast = useToast();
  const queryClient = useQueryClient();
  const services = useQuery({ queryKey: useSettingsKey('services'), queryFn: () => api.services(scope) });
  const exceptions = useQuery({ queryKey: useSettingsKey('exceptions'), queryFn: () => api.serviceExceptions(scope) });
  const settings = useLocationSettings();
  const [selected, setSelected] = useState<string | null>(null);
  const [days, setDays] = useState<2 | 7>(7);
  const [offset, setOffset] = useState(0);
  const today = businessDate(new Date(), location.timezone);
  const create = useMutation({
    mutationFn: (kind: 'close' | 'amend') => {
      const tomorrow = addDays(today, 1);
      const live = (services.data?.items ?? []).filter((s) => !s.archived && s.active);
      return api.createServiceException(scope, {
        kind,
        dateFrom: tomorrow,
        dateTo: tomorrow,
        online: true,
        counter: false,
        shifts:
          kind === 'amend'
            ? servicesIn(live, tomorrow, tomorrow).map((s) => ({
                serviceId: s.id,
                mode: 'override' as const,
                from: s.startTime,
                to: s.endTime,
              }))
            : [],
      });
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] });
      setSelected(created.id);
    },
    onError: (error) => toast.show(t(errorKey(error))),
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
  const live = services.data.items.filter((s) => !s.archived && s.active);
  const list = exceptions.data.items.filter((e) => !e.archived).sort((a, b) => a.dateFrom.localeCompare(b.dateFrom));
  const current = list.find((e) => e.id === selected);
  const lead = settings.data?.inherited.leadMinutes.value ?? 0;
  const start = days === 7 ? addDays(today, 1 - weekdayOf(today) + offset * 7) : addDays(today, offset * 2);
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const add = (kind: 'close' | 'amend') => create.mutate(kind);
  const hours: number[] = [];
  for (let m = AV0; m <= AV1; m += 60) hours.push(m);

  const column = (date: string) => {
    const ofDay = live
      .filter((s) => s.weekday === weekdayOf(date))
      .map((s) => {
        const p = s.channels.online;
        if (p.mode === 'closed') return null;
        const [f, to] = p.mode === 'own' ? [p.from, p.to] : [s.startTime, s.endTime];
        const a = mins(f);
        let b = mins(to);
        if (b <= a) b += 1440;
        return { a, b: Math.min(b, AV1), f, to };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null && x.a < AV1)
      .sort((x, y) => x.a - y.a);
    const blocks: { cls: string; a: number; b: number; txt: string }[] = [];
    let cursor = AV0;
    for (const w of ofDay) {
      const a = Math.max(w.a, AV0);
      if (a > cursor) blocks.push({ cls: 'dicht', a: cursor, b: a, txt: `${hhmm(cursor)} – ${hhmm(a)}` });
      blocks.push({ cls: 'res', a, b: w.b, txt: `${w.f} – ${w.to}` });
      cursor = Math.max(cursor, w.b);
    }
    if (cursor < AV1) blocks.push({ cls: 'dicht', a: cursor, b: AV1, txt: `${hhmm(cursor)} – ${hhmm(AV1)}` });
    if (!ofDay.length)
      blocks.splice(0, blocks.length, { cls: 'dicht', a: AV0, b: AV1, txt: t('settings.hours.closed') });
    const overlays = list
      .filter((e) => e.online && date >= e.dateFrom && date <= e.dateTo)
      .map((e) => {
        const open = e.shifts.find((s) => s.mode === 'override') as
          Extract<ExceptionShift, { mode: 'override' }> | undefined;
        const [a, b] =
          e.kind === 'close'
            ? e.closedFrom && e.closedTo
              ? [mins(e.closedFrom), mins(e.closedTo)]
              : [AV0, AV1]
            : [mins(open?.from ?? '12:00'), mins(open?.to ?? '15:00')];
        return { e, a: Math.max(a, AV0), b: Math.min(Math.max(b, a + 30), AV1) };
      });
    return (
      <div className="avcol" key={date}>
        {hours.map((m) => (
          <i key={m} className="hr" style={{ top: avTop(m) }} />
        ))}
        {blocks.map((x) => (
          <div
            key={`${x.cls}${x.a}`}
            className={`avblk ${x.cls}`}
            style={{ top: avTop(x.a), height: Math.max(16, avTop(x.b) - avTop(x.a) - 2) }}
          >
            {x.txt}
          </div>
        ))}
        {overlays.map(({ e, a, b }) => (
          <button
            key={e.id}
            type="button"
            className={`avblk ${e.kind === 'close' ? 'spclose' : 'spopen'}`}
            style={{ top: avTop(a), height: avTop(b) - avTop(a) - 2 }}
            title={e.name ?? e.reason ?? t('settings.avail2.exception')}
            onClick={() => setSelected(e.id)}
          >
            {t(e.kind === 'close' ? 'settings.avail2.closedPill' : 'settings.avail2.customPill')}
          </button>
        ))}
      </div>
    );
  };

  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.avail2.title')}</h1>
          <p className="sub">{t('settings.avail2.sub', { count: list.length, minutes: lead })}</p>
        </div>
        {readOnly ? null : (
          <button type="button" className="btn-primary" disabled={create.isPending} onClick={() => add('close')}>
            {t('settings.avail2.exception')} <Icon name="plus" />
          </button>
        )}
      </div>
      <DockedLayout id="set-avail" empty={{ title: t('settings.avail2.title'), body: t('settings.avail2.infoMeta') }}>
        <div className="modegrid">
          <div className="stack">
            <div className="card flush">
              <div className="spread" style={{ padding: '14px 16px', borderBottom: '1px solid var(--divider)' }}>
                <div>
                  <b className="t-h3">{t('settings.avail2.exceptions')}</b>
                  <p className="t-sm ink3" style={{ marginTop: 2 }}>
                    {t('settings.avail2.exceptionsHint')}
                  </p>
                </div>
                {readOnly ? null : (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={create.isPending}
                    onClick={() => add('close')}
                  >
                    <Icon name="plus" /> {t('settings.avail2.new')}
                  </button>
                )}
              </div>
              {list.length ? (
                <table className="tbl">
                  <caption className="sr-only">{t('settings.avail2.exceptions')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('settings.avail2.colDate')}</th>
                      <th scope="col">{t('settings.avail2.colKind')}</th>
                      <th scope="col">{t('settings.avail2.colReason')}</th>
                      <th scope="col">{t('settings.avail2.colApplies')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((e) => (
                      <tr key={e.id} className={selected === e.id ? 'on' : undefined} onClick={() => setSelected(e.id)}>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            className="rowlink"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelected(e.id);
                            }}
                          >
                            <b>{shortDate(e.dateFrom, locale)}</b>
                          </button>
                          {e.dateTo !== e.dateFrom ? (
                            <div className="t-sm ink3">
                              {t('settings.avail2.until', { date: shortDate(e.dateTo, locale) })}
                            </div>
                          ) : null}
                        </td>
                        <td>
                          <span className={`pill ${e.kind === 'close' ? 'cau' : 'sig'}`}>
                            {t(e.kind === 'close' ? 'settings.avail2.kindClosed' : 'settings.avail2.kindOther')}
                          </span>
                        </td>
                        <td className="ink2">{e.reason ?? e.name ?? <span className="ink3">—</span>}</td>
                        <td className="ink2 t-sm">
                          {[e.online ? t('settings.avail2.online') : '', e.counter ? t('settings.avail2.desk') : '']
                            .filter(Boolean)
                            .join(' + ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="empty" style={{ padding: 26 }}>
                  <b>{t('settings.avail2.none')}</b>
                  {t('settings.avail2.noneBody')}
                </div>
              )}
            </div>
            <div>
              <div style={{ marginBottom: 10 }}>
                <b className="t-h3">{t('settings.avail2.calendar')}</b>
                <p className="t-sm ink3" style={{ marginTop: 2 }}>
                  {t('settings.avail2.calendarHint')}
                </p>
              </div>
              <div className="spread" style={{ marginBottom: 10 }}>
                <div className="rowflex">
                  <button
                    type="button"
                    className="icbtn"
                    aria-label={t('settings.avail2.previous')}
                    title={t('settings.avail2.previous')}
                    onClick={() => setOffset((o) => o - 1)}
                  >
                    <Icon name="left" />
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => setOffset(0)}>
                    {t('settings.avail2.today')}
                  </button>
                  <button
                    type="button"
                    className="icbtn"
                    aria-label={t('settings.avail2.next')}
                    title={t('settings.avail2.next')}
                    onClick={() => setOffset((o) => o + 1)}
                  >
                    <Icon name="right" />
                  </button>
                  <b className="t-sm" style={{ marginLeft: 6 }}>
                    {shortDate(dates[0]!, locale)} –{' '}
                    {shortDate(dates.at(-1)!, locale, { day: 'numeric', month: 'short', year: 'numeric' })}
                  </b>
                </div>
                <div className="seg" role="group" aria-label={t('settings.avail2.calendar')}>
                  {([2, 7] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={days === n ? 'on' : undefined}
                      aria-pressed={days === n}
                      onClick={() => {
                        setDays(n);
                        setOffset(0);
                      }}
                    >
                      {t('settings.avail2.days', { count: n })}
                    </button>
                  ))}
                </div>
              </div>
              <div className="avcal" role="region" aria-label={t('settings.avail2.calendar')}>
                <div className="avhead">
                  <div className="avcorner" />
                  {dates.map((d) => (
                    <div key={d} className={`avdh${d === today ? ' today' : ''}`}>
                      {shortDate(d, locale, { weekday: 'short' })}
                      <small>{shortDate(d, locale)}</small>
                    </div>
                  ))}
                </div>
                <div className="avbody" style={{ height: avTop(AV1) + AVH }}>
                  <div className="avaxis">
                    {hours.map((m) => (
                      <i key={m}>{hhmm(m)}</i>
                    ))}
                  </div>
                  {dates.map(column)}
                </div>
                <div className="avlegend">
                  <span>
                    <i style={{ background: '#E4F1E3', borderColor: '#A3CBA1' }} /> {t('settings.avail2.legendOpen')}
                  </span>
                  <span>
                    <i style={{ background: '#F2F2EE', borderColor: '#E2E2DB' }} /> {t('settings.avail2.legendClosed')}
                  </span>
                  <span>
                    <i style={{ background: 'rgba(217,164,65,.18)', borderColor: 'rgba(217,164,65,.55)' }} />{' '}
                    {t('settings.avail2.legendCustom')}
                  </span>
                  <span>
                    <i style={{ background: 'rgba(200,75,75,.12)', borderColor: 'rgba(200,75,75,.42)' }} />{' '}
                    {t('settings.avail2.legendException')}
                  </span>
                </div>
              </div>
            </div>
            <OnlineDefaultsCard readOnly={readOnly} />
          </div>
          {current ? null : (
            <div className="introwrap">
              <AvailInfo
                closures={list.filter((e) => e.kind === 'close').length}
                openDays={new Set(live.map((s) => s.weekday)).size}
                readOnly={readOnly}
                onMake={add}
              />
            </div>
          )}
        </div>
        {current ? (
          <SlideOver label={t('settings.avail2.title')} onClose={() => setSelected(null)}>
            <ExceptionEditor
              key={current.id}
              exception={current}
              services={live}
              readOnly={readOnly}
              locale={locale}
              onClose={() => setSelected(null)}
            />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

function AvailInfo({
  closures,
  openDays,
  readOnly,
  onMake,
}: {
  closures: number;
  openDays: number;
  readOnly: boolean;
  onMake: (kind: 'close' | 'amend') => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const go = (section: string) => navigate(`/l/${location.id}/${section}`);
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.avail2.infoBar')}</span>
      </div>
      <div className="edtitle">
        <h2>{t('settings.avail2.infoTitle')}</h2>
        <p className="meta">{t('settings.avail2.infoMeta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.avail2.info1')}</h3>
          <p className="sub">{t('settings.avail2.info1Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.avail2.times')}</b>
              <span>{t('settings.avail2.timesBody', { count: openDays })}</span>
            </span>
            <button type="button" className="btn-secondary" onClick={() => go('settings/hours')}>
              {t('settings.avail2.adjust')}
            </button>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.hours2.closures')}</b>
              <span>{t('settings.avail2.closuresBody', { count: closures })}</span>
            </span>
            <button type="button" className="btn-secondary" onClick={() => go('settings/hours')}>
              {t('settings.avail2.adjust')}
            </button>
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.avail2.info2')}</h3>
          <p className="sub">{t('settings.avail2.info2Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {t('settings.avail2.info2Body')}
          </p>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.avail2.floor')}</b>
              <span>{t('settings.avail2.floorBody')}</span>
            </span>
            <button type="button" className="btn-secondary" onClick={() => go('floor')}>
              {t('settings.zones.intro2.open')}
            </button>
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.avail2.info3')}</h3>
          <p className="sub">{t('settings.avail2.info3Sub')}</p>
          {(['close', 'amend'] as const).map((kind, index) => (
            <div className="linkrow" key={kind} style={index === 0 ? { borderTop: 'none' } : undefined}>
              <span className="tx">
                <b>{t(`settings.avail2.make.${kind}`)}</b>
                <span>{t(`settings.avail2.make.${kind}Body`)}</span>
              </span>
              {readOnly ? null : (
                <button type="button" className="btn-secondary" onClick={() => onMake(kind)}>
                  {t('settings.avail2.makeButton')}
                </button>
              )}
            </div>
          ))}
          <div className="secguide" style={{ margin: '12px 0 0' }}>
            {t('settings.avail2.onlyNew')}
          </div>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.avail2.allZones')}</span>
      </div>
    </div>
  );
}

function ExceptionEditor({
  exception,
  services,
  readOnly,
  locale,
  onClose,
}: {
  exception: ServiceException;
  services: Service[];
  readOnly: boolean;
  locale: Locale;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const id = useId();
  const auto = useAutosave(exception);
  const [draft, setDraft] = useState<UpdateServiceExceptionRequest>(exceptionBody(exception));
  const [reason, setReason] = useState(exception.reason ?? '');
  const affected = servicesIn(services, draft.dateFrom, draft.dateTo);
  const shifts = draft.shifts ?? [];
  const noChannel = !draft.online && !draft.counter;
  const noneOpen = draft.kind === 'amend' && !shifts.some((s) => s.mode !== 'closed');
  /** Applies a change; sends it when the exception is valid (at least one channel; amend: one service open). */
  const change = (patch: Partial<UpdateServiceExceptionRequest>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    const bad =
      (!next.online && !next.counter) ||
      (next.kind === 'amend' && !(next.shifts ?? []).some((s) => s.mode !== 'closed')) ||
      next.dateTo < next.dateFrom;
    if (bad || readOnly) return;
    void auto.save((current) =>
      api.updateServiceException(scope, current.id, {
        ...next,
        shifts: next.kind === 'amend' ? next.shifts : [],
        closedFrom: next.kind === 'amend' ? null : next.closedFrom,
        closedTo: next.kind === 'amend' ? null : next.closedTo,
        archived: false,
        version: current.version,
      }),
    );
  };
  const defaultShifts = (from: string, to: string): ExceptionShift[] =>
    servicesIn(services, from, to).map((s) => ({
      serviceId: s.id,
      mode: 'override',
      from: s.startTime,
      to: s.endTime,
    }));
  const setKind = (kind: 'close' | 'amend') => {
    if (kind === draft.kind) return;
    change(
      kind === 'amend'
        ? {
            kind,
            dateTo: draft.dateFrom,
            shifts: shifts.length ? shifts : defaultShifts(draft.dateFrom, draft.dateFrom),
          }
        : { kind, shifts: [] },
    );
  };
  const shiftOf = (s: Service): ExceptionShift =>
    shifts.find((x) => x.serviceId === s.id) ?? { serviceId: s.id, mode: 'closed' };
  const setShift = (next: ExceptionShift) =>
    change({ shifts: [...shifts.filter((x) => x.serviceId !== next.serviceId), next] });
  const remove = useMutation({
    mutationFn: () =>
      auto.save((current) =>
        api.updateServiceException(scope, current.id, { ...exceptionBody(current), archived: true }),
      ),
    onSuccess: (saved) => {
      if (!saved) return;
      onClose();
      toast.show(t('settings.avail2.removed'), {
        label: t('settings.zones.remove.undo'),
        run: () =>
          void api
            .updateServiceException(scope, saved.id, { ...exceptionBody(saved), archived: false })
            .then(() => auto.refresh())
            .catch((error: unknown) => toast.show(t(errorKey(error)))),
      });
    },
  });
  const title =
    draft.dateTo !== draft.dateFrom
      ? `${shortDate(draft.dateFrom, locale)} – ${shortDate(draft.dateTo, locale)}`
      : shortDate(draft.dateFrom, locale);
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">
          {noChannel ? (
            <span className="err">{t('settings.avail2.pickChannel')}</span>
          ) : noneOpen ? (
            <span className="err">{t('settings.avail2.oneOpen')}</span>
          ) : auto.saving ? (
            t('settings.autosave.saving')
          ) : (
            t('settings.hours2.allSaved')
          )}
        </span>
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
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2>{title}</h2>
            <p className="meta">{reason.trim() || exception.name || t('settings.avail2.noReason')}</p>
          </div>
          <span className={`pill ${draft.kind === 'close' ? 'cau' : 'sig'}`}>
            {t(draft.kind === 'close' ? 'settings.avail2.pillClosed' : 'settings.avail2.pillCustom')}
          </span>
        </div>
      </div>
      <div className="edtabs">
        <div className="pivot" role="tablist" aria-label={t('settings.avail2.colKind')}>
          {(['close', 'amend'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              role="tab"
              aria-selected={draft.kind === kind}
              className={draft.kind === kind ? 'on' : undefined}
              disabled={readOnly}
              onClick={() => setKind(kind)}
            >
              {t(`settings.avail2.make.${kind}`)}
            </button>
          ))}
        </div>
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
            {t('settings.avail2.e1')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">
            {t(draft.kind === 'close' ? 'settings.avail2.e1SubClose' : 'settings.avail2.e1SubAmend')}
          </p>
          <div className="rowflex" style={{ gap: 0 }}>
            {(['online', 'counter'] as const).map((channel) => (
              <span className="chkrow" key={channel}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={draft[channel]}
                  aria-label={t(channel === 'online' ? 'settings.avail2.chkOnline' : 'settings.hours2.atDesk')}
                  className={`chk${draft[channel] ? ' on' : ''}`}
                  disabled={readOnly}
                  onClick={() => change({ [channel]: !draft[channel] })}
                />{' '}
                {t(channel === 'online' ? 'settings.avail2.chkOnline' : 'settings.hours2.atDesk')}
              </span>
            ))}
          </div>
          <p className="hint">{t('settings.avail2.channelHint')}</p>
        </div>
        <div className="edsec">
          <h3>
            {t(draft.kind === 'close' ? 'settings.avail2.e2Close' : 'settings.avail2.e2Amend')}{' '}
            <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">
            {t(draft.kind === 'close' ? 'settings.avail2.e2SubClose' : 'settings.avail2.e2SubAmend')}
          </p>
          <div className="fgrid2">
            <div className="field" style={{ marginBottom: draft.kind === 'close' ? 14 : 0 }}>
              <label htmlFor={`${id}-from`}>
                {t(draft.kind === 'close' ? 'settings.avail2.from' : 'settings.avail2.date')}
                <span className="req">*</span>
              </label>
              <input
                id={`${id}-from`}
                type="date"
                value={draft.dateFrom}
                disabled={readOnly}
                onChange={(e) => {
                  const from = e.target.value;
                  if (!from) return;
                  const to = draft.kind === 'amend' || draft.dateTo < from ? from : draft.dateTo;
                  change(
                    draft.kind === 'amend'
                      ? { dateFrom: from, dateTo: to, shifts: defaultShifts(from, to) }
                      : { dateFrom: from, dateTo: to },
                  );
                }}
              />
            </div>
            {draft.kind === 'close' ? (
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor={`${id}-to`}>
                  {t('settings.hours2.untilIncl')}
                  <span className="req">*</span>
                </label>
                <input
                  id={`${id}-to`}
                  type="date"
                  min={draft.dateFrom}
                  value={draft.dateTo}
                  disabled={readOnly}
                  onChange={(e) => e.target.value && change({ dateTo: e.target.value })}
                />
              </div>
            ) : null}
          </div>
        </div>
        {draft.kind === 'amend' ? (
          <div className="edsec">
            <h3>{t('settings.avail2.e3')}</h3>
            <p className="sub">{t('settings.avail2.e3Sub')}</p>
            {affected.length === 0 ? (
              <p className="t-sm ink3">{t('settings.avail2.noServices')}</p>
            ) : (
              <div className="grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {affected.map((s) => {
                  const shift = shiftOf(s);
                  return (
                    <div className="shiftcard" key={s.id}>
                      <div className="sh-h">{s.name}</div>
                      <div className="sh-b" style={{ display: 'block' }}>
                        <select
                          className="selin"
                          aria-label={t('settings.avail2.shiftMode', { name: s.name })}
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
                          <option value="inherit">{t('settings.avail2.shiftInherit')}</option>
                          <option value="override">{t('settings.avail2.shiftOverride')}</option>
                          <option value="closed">{t('settings.avail2.shiftClosed')}</option>
                        </select>
                        {shift.mode === 'override' ? (
                          <div className="rowflex" style={{ gap: 6, marginTop: 8 }}>
                            {(['from', 'to'] as const).map((edge) => (
                              <ShiftTime
                                key={edge}
                                label={t(edge === 'from' ? 'settings.avail2.shiftFrom' : 'settings.avail2.shiftTo', {
                                  name: s.name,
                                })}
                                value={shift[edge]}
                                disabled={readOnly}
                                onCommit={(value) => setShift({ ...shift, [edge]: value })}
                              />
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
        <div className="edsec">
          <h3>{t(draft.kind === 'amend' ? 'settings.avail2.e4Amend' : 'settings.avail2.e4Close')}</h3>
          <p className="sub">{t('settings.avail2.e4Sub')}</p>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`${id}-reason`}>{t('settings.avail2.reasonLabel')}</label>
            <input
              id={`${id}-reason`}
              type="text"
              maxLength={500}
              placeholder={t('settings.avail2.reasonPlaceholder')}
              value={reason}
              disabled={readOnly}
              onChange={(e) => setReason(e.target.value)}
              onBlur={() => {
                if (reason.trim() !== (draft.reason ?? '')) change({ reason: reason.trim() || null });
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
        <span className="mtd">{t('settings.avail2.existingStay')}</span>
      </div>
    </div>
  );
}

function ShiftTime({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onCommit: (value: string) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [text, setText] = useState(value);
  return (
    <input
      aria-label={label}
      value={text}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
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
  );
}
