import type { FeasibleSeat, Locale, Reservation } from '@guestit/contracts';
import { localeTag } from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate, isBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { describeProblem, guestLabel } from '../reservations/labels';
import { isNextDay } from '../reservations/model';
import { useFloor, useOperationalDay, useRefreshReservations, useScope } from '../reservations/queries';
import { type Period, PERIODS, periodRange, sortWorkList, WORK_LIST_MAX, WORK_SORTS, type WorkSort } from './model';
import { suggestion, useFeasible, useWorkList } from './queries';
import { RecommendationPanel } from './RecommendationPanel';
import { stackTable } from '../../ui/stackTable';

/**
 * "To be assigned" (block B18; the prototype's SCR.assign; register DR-71):
 * live bookings without a table over today, tomorrow, the next 7 days or one
 * service, by zone and sorted by arrival, zone or party size. One click gives
 * a booking the server's best seat (own zone first) with an undo; the panel
 * lists every valid seat, or keeps the booking in another zone. Every change
 * is the reservation change with a seat: the server checks it under the lock.
 */
export function AssignPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshReservations();
  const [params, setParams] = useSearchParams();
  const today = businessDate(new Date(), location.timezone);

  const serviceId = params.get('service');
  const serviceDate = params.get('date');
  const inService = serviceId !== null && isBusinessDate(serviceDate);
  const period: Period = (PERIODS as readonly string[]).includes(params.get('period') ?? '')
    ? (params.get('period') as Period)
    : 'today';
  const sort: WorkSort = (WORK_SORTS as readonly string[]).includes(params.get('sort') ?? '')
    ? (params.get('sort') as WorkSort)
    : 'arrival';
  const zone = params.get('zone');
  const selected = params.get('sel');

  const go = (patch: Record<string, string | null>) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      return next;
    });

  const range = useMemo(
    () => (inService ? { businessDate: serviceDate!, serviceId: serviceId! } : periodRange(period, today)),
    [inService, serviceDate, serviceId, period, today],
  );
  const list = useWorkList(range);
  const floor = useFloor(inService ? serviceDate! : today);
  const day = useOperationalDay(inService ? serviceDate! : today);
  const zones = useMemo(
    () => [...(floor.data?.zones ?? [])].filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder),
    [floor.data],
  );
  const zoneName = (id: string) => floor.data?.zones.find((z) => z.id === id)?.name ?? '—';
  const service = inService ? day.data?.services.find((s) => s.serviceId === serviceId) : undefined;

  const all = useMemo(() => {
    const rows = (list.data?.items ?? []).filter((r) => !zone || r.zoneId === zone);
    return sortWorkList(rows, sort, (id) => floor.data?.zones.find((z) => z.id === id)?.name ?? '', locale);
  }, [list.data, zone, sort, floor.data, locale]);
  const rows = all.slice(0, WORK_LIST_MAX);
  const chosen = all.find((r) => r.id === selected) ?? null;

  const assign = useMutation({
    mutationFn: async ({ r, seat }: { r: Reservation; seat: Pick<FeasibleSeat, 'type' | 'id' | 'label'> }) =>
      (
        await api.updateReservation(scope, r.id, {
          version: r.version,
          patch: { seat: { type: seat.type, id: seat.id } },
        })
      ).reservation,
    onSuccess: (after, { r, seat }) => {
      toast.show(t('assign.done', { name: r.guest?.name ?? t('res.noName'), table: seat.label }), {
        label: t('assign.undo'),
        run: () => undo.mutate({ r: after, zoneId: r.zoneId }),
      });
      if (selected === r.id) go({ sel: null });
    },
    onError: (error) => toast.show(describeProblem(error, t).messages.join(' ')),
    onSettled: refresh,
  });
  const undo = useMutation({
    mutationFn: ({ r, zoneId }: { r: Reservation; zoneId: string }) =>
      api.updateReservation(scope, r.id, { version: r.version, patch: { seat: { type: 'zone', id: zoneId } } }),
    onSuccess: () => toast.show(t('assign.undone')),
    onError: (error) => toast.show(describeProblem(error, t).messages.join(' ')),
    onSettled: refresh,
  });
  const quick = useMutation({
    mutationFn: async (r: Reservation) => {
      const found = await api.feasible(scope, r.id);
      const best = suggestion(found.items, r.zoneId);
      if (!best) throw new NothingFree();
      return { r, best };
    },
    onSuccess: ({ r, best }) => assign.mutate({ r, seat: best }),
    onError: (error) =>
      toast.show(error instanceof NothingFree ? t('assign.nothingFree') : describeProblem(error, t).messages.join(' ')),
  });
  const busy = assign.isPending || quick.isPending || undo.isPending;

  const periodLabel = (p: Period) => t(`assign.period.${p}`);
  const dayLabel = (r: Reservation) =>
    r.businessDate === today
      ? t('assign.today')
      : r.businessDate === addDays(today, 1)
        ? t('assign.tomorrow')
        : new Intl.DateTimeFormat(localeTag(locale), {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            timeZone: 'UTC',
          }).format(new Date(`${r.businessDate}T12:00:00Z`));

  return (
    <div className="resscreen">
      <div className="screenhead">
        <div>
          <h1>{t('assign.title')}</h1>
          <p className="sub">{t('assign.sub')}</p>
        </div>
      </div>
      <DockedLayout id="assign" empty={{ title: t('assign.dock.title'), body: t('assign.dock.body') }}>
        <div className="calbar assignbar">
          <span className="rowflex" role="group" aria-label={t('assign.periodLabel')}>
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                className={`chip${!inService && period === p ? ' on' : ''}`}
                aria-pressed={!inService && period === p}
                onClick={() => go({ period: p === 'today' ? null : p, service: null, date: null, sel: null })}
              >
                {periodLabel(p)}
              </button>
            ))}
            {inService ? (
              <button type="button" className="chip on" aria-pressed="true">
                {t('assign.thisService', {
                  service: service?.name ?? '…',
                  date: formatBusinessDate(serviceDate!, locale),
                })}
              </button>
            ) : null}
          </span>
          <span className="rowflex" role="group" aria-label={t('assign.zoneLabel')}>
            <button
              type="button"
              className={`chip${zone ? '' : ' on'}`}
              aria-pressed={!zone}
              onClick={() => go({ zone: null })}
            >
              {t('assign.allZones')}
            </button>
            {zones.map((z) => (
              <button
                key={z.id}
                type="button"
                className={`chip${zone === z.id ? ' on' : ''}`}
                aria-pressed={zone === z.id}
                onClick={() => go({ zone: z.id })}
              >
                {z.name}
              </button>
            ))}
          </span>
          <span className="rowflex" role="group" aria-label={t('assign.sortLabel')}>
            <span className="t-sm ink3">{t('assign.sortBy')}</span>
            {WORK_SORTS.map((s) => (
              <button
                key={s}
                type="button"
                className={`chip${sort === s ? ' on' : ''}`}
                aria-pressed={sort === s}
                onClick={() => go({ sort: s === 'arrival' ? null : s })}
              >
                {t(`assign.sort.${s}`)}
              </button>
            ))}
          </span>
        </div>
        <div className="modegrid">
          <div className="planbody desk">
            {/* Block B20: the planner's suggestions for the service or day shown (table.assign). */}
            {can('table.assign') ? (
              <RecommendationPanel date={inService ? serviceDate! : today} serviceId={inService ? serviceId : null} />
            ) : null}
            {list.isPending ? (
              <LoadingState />
            ) : list.isError ? (
              <ErrorState error={list.error} onRetry={() => void list.refetch()} />
            ) : (
              <div className="card flush listscroll">
                {all.length > WORK_LIST_MAX ? (
                  <div className="secguide" role="status">
                    {t('assign.capped', { shown: WORK_LIST_MAX, total: all.length })}
                  </div>
                ) : null}
                <table className="tbl rowcards" ref={stackTable} aria-label={t('assign.title')}>
                  <thead>
                    <tr>
                      <th scope="col">{t('assign.col.arrival')}</th>
                      <th scope="col">{t('assign.col.guest')}</th>
                      <th scope="col">{t('assign.col.party')}</th>
                      <th scope="col">{t('assign.col.zone')}</th>
                      <th scope="col" style={{ textAlign: 'right' }}>
                        {t('assign.col.suggestion')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={5}>
                          <div className="empty">
                            <b>{t('assign.emptyTitle')}</b>
                            {zone ? t('assign.emptyBodyZone') : t('assign.emptyBody')}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      rows.map((r) => {
                        const name = guestLabel(t, r.guest) ?? t('res.noName');
                        return (
                          <tr
                            key={r.id}
                            className={r.id === selected ? 'on' : undefined}
                            onClick={() => go({ sel: r.id })}
                          >
                            <td className="mono">
                              {dayLabel(r)} {r.time}
                              {isNextDay(r) ? ' +1' : ''}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="rowlink"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  go({ sel: r.id });
                                }}
                              >
                                {name}
                              </button>
                              <div className="t-sm ink3">{t(`res.booking.${r.bookingStatus}`)}</div>
                            </td>
                            <td className="mono">{r.partySize}</td>
                            <td>{zoneName(r.zoneId)}</td>
                            <td style={{ textAlign: 'right' }}>
                              {can('table.assign') ? (
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  disabled={busy}
                                  aria-label={t('assign.quickLabel', { name })}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    quick.mutate(r);
                                  }}
                                >
                                  <Icon name="seat" /> {t('assign.quick')}
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
        {chosen ? (
          <SlideOver label={guestLabel(t, chosen.guest) ?? t('assign.title')} onClose={() => go({ sel: null })} light>
            <AssignPanel
              r={chosen}
              zones={zones}
              zoneName={zoneName}
              dayLabel={dayLabel(chosen)}
              canAssign={can('table.assign')}
              canModify={can('reservation.modify')}
              busy={busy}
              onAssign={(seat) => assign.mutate({ r: chosen, seat })}
              onZone={(zoneId) =>
                undo.mutate(
                  { r: chosen, zoneId },
                  { onSuccess: () => toast.show(t('assign.zoneMoved', { zone: zoneName(zoneId) })) },
                )
              }
              onClose={() => go({ sel: null })}
            />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </div>
  );
}

class NothingFree extends Error {}

function AssignPanel({
  r,
  zones,
  zoneName,
  dayLabel,
  canAssign,
  canModify,
  busy,
  onAssign,
  onZone,
  onClose,
}: {
  r: Reservation;
  zones: { id: string; name: string }[];
  zoneName: (id: string) => string;
  dayLabel: string;
  canAssign: boolean;
  canModify: boolean;
  busy: boolean;
  onAssign: (seat: FeasibleSeat) => void;
  onZone: (zoneId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const feasible = useFeasible(r, canAssign);
  const items = feasible.data?.items ?? [];
  const best = suggestion(items, r.zoneId);
  const name = guestLabel(t, r.guest) ?? t('res.noName');
  return (
    <div className="edcard" role="region" aria-labelledby="assign-panel-title">
      <div className="edbar">
        <span className="saved">{t('assign.panel.without', { zone: zoneName(r.zoneId) })}</span>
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
      <div className="edtitle">
        <h2 id="assign-panel-title">{name}</h2>
        <p className="meta">
          {dayLabel} · {r.time} · {t('res.guests', { count: r.partySize })} ·{' '}
          {t('res.field.minutes', { count: r.durationMinutes })}
        </p>
      </div>
      <div className="pbody">
        {canAssign ? (
          <div className="edsec">
            <h3>{t('assign.panel.seatTitle')}</h3>
            <p className="sub">{t('assign.panel.seatSub')}</p>
            {feasible.isPending ? (
              <p className="t-sm ink3">{t('common.loading')}</p>
            ) : feasible.isError ? (
              <p className="t-sm ink3">{describeProblem(feasible.error, t).messages.join(' ')}</p>
            ) : items.length === 0 ? (
              <p className="t-sm ink3">
                {feasible.data.reasons.length
                  ? feasible.data.reasons
                      .map((code) => t(`res.problem.codes.${code}`, { defaultValue: code }))
                      .join(' ')
                  : t('assign.panel.nothing')}
              </p>
            ) : (
              <div className="rowflex seatchips" role="group" aria-label={t('assign.panel.seatTitle')}>
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`chip${item.id === best?.id ? ' best' : ''}`}
                    disabled={busy}
                    title={`${zoneName(item.zoneId)} · ${t('res.field.seatSize', { count: item.seats })}`}
                    onClick={() => onAssign(item)}
                  >
                    {item.label}
                    <span className="ink3">
                      {' '}
                      {zoneName(item.zoneId)} · {item.seats}p
                      {item.type === 'combination' ? ` · ${t('assign.panel.combination')}` : ''}
                    </span>
                    {item.id === best?.id ? <span className="pill sig">{t('assign.panel.best')}</span> : null}
                    {item.excluded ? <span className="pill neu">{t('assign.panel.excluded')}</span> : null}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}
        {canModify ? (
          <div className="edsec">
            <h3>{t('assign.panel.zoneTitle')}</h3>
            <p className="sub">{t('assign.panel.zoneSub')}</p>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="assign-zone">{t('assign.col.zone')}</label>
              <select id="assign-zone" value={r.zoneId} disabled={busy} onChange={(e) => onZone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : null}
      </div>
      <div className="pfoot">
        <Link className="btn-secondary" to={`/l/${location.id}/reservations?date=${r.businessDate}&r=${r.id}`}>
          {t('assign.panel.open')}
        </Link>
        <span className="mtd">{t('assign.panel.foot')}</span>
      </div>
    </div>
  );
}
