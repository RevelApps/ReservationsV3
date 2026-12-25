import type { BookingStatus, Locale, Reservation, SeatChoice, VisitStatus } from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams, useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate, isBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { useFoldedGroups } from '../../ui/GroupHeading';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { sampleDates, useStableWidth } from '../../ui/useStableWidth';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useMedia } from '../../ui/useMedia';
import { describeProblem, guestLabel } from './labels';
import {
  activeFilterCount,
  type Filters,
  filterReservations,
  isLive,
  matrixWindow,
  seatIndex,
  serviceIndexOf,
  totals,
  typeCounts,
  wallClock,
} from './model';
import { QuickReservationPanel } from './QuickReservationPanel';
import { type EditorDefaults, ReservationEditor } from './ReservationEditor';
import { WalkInPanel } from '../assignments/WalkInPanel';
import { DayForecast } from '../predictions/PredictionHints';
import { useReservationTypes } from '../settings/queries';
import { ReservationList, type RowActions, type TypeInfo } from './ReservationList';
import { FilterRow, FiltersMenu } from './FiltersMenu';
import { TypeBar } from './TypeBar';
import { DayWaiting } from './DayWaiting';
import { ServicePrint } from './ServicePrint';
import { useFloor, useOperationalDay, useRefreshReservations, useReservations, useScope } from './queries';
import { type MatrixActions, TimeMatrix } from './TimeMatrix';
import { useTableMove } from './useTableMove';
import { useNow } from './useNow';
import { type Period, PeriodOverview, periodLabel, shiftMonth } from './PeriodOverview';
import { countBy, relativeDay, useMatrixOrientation, usePlanFocus } from './toolbar';

const STATUSES: BookingStatus[] = ['confirmed', 'request', 'cancelled', 'no_show'];
const VISITS: VisitStatus[] = ['expected', 'arrived', 'seated', 'done'];

/** A phone, also on its side: there the day opens as the list (register DR-130). */
const LIST_FIRST = '(max-width: 640px), (max-height: 500px) and (pointer: coarse)';

/**
 * The reservations screen (A-01; the prototype's SCR.res): the business date
 * in the location's own zone, as a day or per service, as a list or a time
 * matrix (the default, as in the approved UI; on a phone the list is), with search and filters; the
 * editor opens as a slide-over (ui/SlideOver; register DR-27). State
 * that is worth sharing or reloading (date, view, service, zone, open
 * reservation) lives in the address; search and filters are per visit.
 */
export function ReservationsPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const toast = useToast();
  const scope = useScope();
  const refresh = useRefreshReservations();
  const now = useNow();
  const [params, setParams] = useSearchParams();

  const today = businessDate(new Date(now), location.timezone);
  const requested = params.get('date');
  const date = isBusinessDate(requested) ? requested : today;
  // Quick taps on previous/next count from the date the last tap went to, not from a render that is not there yet.
  const stepFrom = useRef(date);
  useEffect(() => {
    stepFrom.current = date;
  }, [date]);
  const mode = params.get('mode') === 'service' ? 'service' : 'day';
  // FEAT-024 P3: Day, Week or Month (prototype `resPeriode`); Week and Month show one card per day.
  const periodParam = params.get('period');
  const period: Period = periodParam === 'week' || periodParam === 'month' ? periodParam : 'day';
  const inDay = period === 'day';
  // The time matrix is the default of the day view (approved UI: resView 'matrix'), on a phone the list is;
  // a view in the address wins. The service view is a list.
  const listFirst = useMedia(LIST_FIRST);
  const chosenView = params.get('view') ?? (listFirst ? 'list' : 'matrix');
  const view = mode === 'day' && chosenView !== 'list' ? 'matrix' : 'list';
  const zone = params.get('zone');
  const selected = params.get('r');

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<BookingStatus | null>(null);
  const [visit, setVisit] = useState<VisitStatus | null>(null);
  const [unassigned, setUnassigned] = useState(false);
  const [type, setType] = useState<string | null>(null);
  const [invoice, setInvoice] = useState(false);
  // Block B31: the paperclip asks the details to show the additional information (FEAT-004 P4).
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // FEAT-024 P2: the search opens from its icon; full-screen planning is remembered on this device.
  const [searchOpen, setSearchOpen] = useState(false);
  const [focus, setFocus] = usePlanFocus();
  const [vertical, setVertical] = useMatrixOrientation();
  const [walkIn, setWalkIn] = useState(false);
  // DR-191 (P): the print view of this service's list, while the browser prints it.
  const [printing, setPrinting] = useState(false);
  const donePrinting = useCallback(() => setPrinting(false), []);
  const folds = useFoldedGroups();
  // A new reservation at a table (block B18: a free table on the floor overview links here with ?table=).
  const [defaults, setDefaults] = useState<EditorDefaults>(() => {
    const table = params.get('table');
    return selected === 'new' && table ? { date, seat: { type: 'table', id: table } } : { date };
  });

  const update = useCallback(
    (patch: Record<string, string | null>) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            if (value === null) next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: false },
      ),
    [setParams],
  );

  const stepDay = (delta: number) => {
    const next = addDays(stepFrom.current, delta);
    stepFrom.current = next;
    update({ date: next === today ? null : next, svc: null, r: null });
  };

  const reservations = useReservations(date);
  const day = useOperationalDay(date);
  const floor = useFloor(date);
  const seats = useMemo(() => seatIndex(floor.data), [floor.data]);
  const zones = useMemo(
    () => [...(floor.data?.zones ?? [])].filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder),
    [floor.data],
  );
  const zoneNames = useMemo(() => new Map((floor.data?.zones ?? []).map((z) => [z.id, z.name])), [floor.data]);
  // Codex 740360c6: while another day's floor loads, the toolbar keeps the zones it knew, so the zone choice never
  // disappears and nothing beside it moves (OS-002 § 8.2, nothing jumps).
  // Codex a81ed4c7: the kept zones belong to one restaurant; another restaurant starts without them.
  const zonesOf = `${scope.organisationId}/${scope.locationId}`;
  const [known, setKnown] = useState({ of: zonesOf, zones });
  if (floor.data && (known.zones !== zones || known.of !== zonesOf)) setKnown({ of: zonesOf, zones });
  const barZones = floor.data ? zones : known.of === zonesOf ? known.zones : [];
  const navigate = useNavigate();
  const rows = useMemo(() => reservations.data?.items ?? [], [reservations.data]);
  // Block B29: the location's reservation types (colours for the team; FEAT-003 C5, C10).
  const reservationTypes = useReservationTypes();
  const types = useMemo(
    () =>
      new Map(
        (reservationTypes.data?.items ?? []).map((x): [string, TypeInfo] => [
          x.id,
          { name: x.name, colour: x.colour, active: x.active },
        ]),
      ),
    [reservationTypes.data],
  );
  const services = useMemo(() => day.data?.services ?? [], [day.data]);

  // The service view: the chosen service, or the one running now (today), or the first.
  const outside = useMemo(() => rows.filter((r) => serviceIndexOf(r, day.data) === -1), [rows, day.data]);
  const svcParam = params.get('svc');
  const service = useMemo(() => {
    if (mode !== 'service') return null;
    if (svcParam === 'out') return -1;
    const index = Number(svcParam);
    if (svcParam !== null && Number.isInteger(index) && index >= 0 && index < services.length) return index;
    const running = services.findIndex((s) => Date.parse(s.startsAt) <= now && now <= Date.parse(s.endsAt));
    if (running >= 0) return running;
    const upcoming = services.findIndex((s) => Date.parse(s.startsAt) > now);
    return date === today && upcoming >= 0 ? upcoming : services.length ? 0 : -1;
  }, [mode, svcParam, services, now, date, today]);

  const filters: Filters = { q, zone, status, visit, unassigned, service, type, invoice };
  const visible = useMemo(
    () => filterReservations(rows, filters, seats, day.data),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, q, zone, status, visit, unassigned, service, type, invoice, seats, day.data],
  );
  const scoped = useMemo(
    () => (service === null ? rows : rows.filter((r) => serviceIndexOf(r, day.data) === service)),
    [rows, service, day.data],
  );
  const count = totals(scoped);
  const perType = useMemo(() => typeCounts(scoped), [scoped]);
  // FEAT-024 P2: the Filters popover shows a count on every chip, as in the prototype.
  const statusCounts = useMemo(() => countBy(scoped, (r) => r.bookingStatus), [scoped]);
  const visitCounts = useMemo(() => countBy(scoped.filter(isLive), (r) => r.visitStatus), [scoped]);
  // Block B18: the live bookings of this service still without a table (prototype "Toewijzen · N").
  const toAssign = scoped.filter((r) => isLive(r) && !r.seatId).length;
  const selectedReservation = selected && selected !== 'new' ? (rows.find((r) => r.id === selected) ?? null) : null;

  // ---- actions ----

  const onError = (error: unknown) => toast.show(describeProblem(error, t).messages.join(' '));
  // A quick action announces its result, as the editor does; a refusal says why.
  const command = useMutation({
    mutationFn: ({ run }: { run: () => Promise<unknown>; done: string }) => run(),
    onSuccess: (_result, { done }) => toast.show(t(done)),
    onSettled: refresh,
    onError,
  });

  const open = useCallback(
    (id: string) => {
      setJump(null);
      update({ r: id });
    },
    [update],
  );
  const openInfo = useCallback(
    (id: string) => {
      setJump((j) => ({ id, n: (j?.n ?? 0) + 1 }));
      update({ r: id });
    },
    [update],
  );
  const rowActions: RowActions = useMemo(
    () => ({
      open,
      openInfo,
      visit: (r, to) =>
        command.mutate({
          run: () => api.setVisit(scope, r.id, { visitStatus: to, version: r.version }),
          done: `res.visit.${to}`,
        }),
      noShow: (r) =>
        command.mutate({ run: () => api.noShow(scope, r.id, { version: r.version }), done: 'res.done.noShow' }),
      cancel: (r) =>
        command.mutate({
          run: () => api.cancelReservation(scope, r.id, { version: r.version }),
          done: 'res.done.cancelled',
        }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, openInfo, scope],
  );

  // FEAT-023: a new reservation starts in the quick panel; "Open all options" switches to the full editor.
  const [fullEditor, setFullEditor] = useState(false);
  const [tap, setTap] = useState(0);
  const startNew = (next: Partial<EditorDefaults> = {}) => {
    setDefaults({ date, ...next });
    setTap((n) => n + 1);
    if (selected !== 'new') setFullEditor(false);
    update({ r: 'new' });
  };

  // A drag the capacity refuses says why (describeProblem) and the list refreshes
  // (onSettled); it is not "someone else changed this" (block B26, DR-111 e).
  const dragAnswers = { answers: ['CAPACITY_CHANGED'] } as const;
  const move = useTableMove({ rows, floor: floor.data, seats, turnMinutes: day.data?.turnMinutes });
  // The planner shows every table, so moving from the list goes there. A booking without a table stays open below the
  // list of tables (DR-210).
  const beginMove = (r: Reservation) => {
    if (r.seatId) update({ r: null, view: 'matrix' });
    move.begin(r);
  };
  const matrixActions: MatrixActions = {
    open,
    create: (at, tableId, zoneId) => {
      const clock = wallClock(at, location.timezone);
      const seat: SeatChoice | undefined = tableId
        ? { type: 'table', id: tableId }
        : zoneId
          ? { type: 'zone', id: zoneId }
          : undefined;
      startNew({ slot: { date: clock.date, time: clock.time, nextDay: clock.date > date }, ...(seat ? { seat } : {}) });
    },
    resize: (r, minutes) =>
      command.mutate({
        run: () =>
          api.updateReservation(scope, r.id, { version: r.version, patch: { durationMinutes: minutes } }, dragAnswers),
        done: 'res.editor.saved',
      }),
  };

  const closePanel = () => update({ r: null });

  // ---- rendering ----

  const loading = reservations.isPending || day.isPending || floor.isPending;
  const failed = reservations.error ?? day.error ?? floor.error;
  const label = formatBusinessDate(date, locale);
  // Codex 740360c6: the samples (about 500 formatted dates) are built once per business date and language, not on
  // every render.
  const dateSets = useMemo(
    () => ({
      'time, span[aria-live]': sampleDates(today).flatMap((d) => [
        relativeDay(t, d, today, locale),
        periodLabel('week', d, locale),
        periodLabel('month', d, locale),
      ]),
    }),
    [t, today, locale],
  );
  const dateBox = useStableWidth<HTMLLabelElement>(dateSets);
  const closed = !loading && services.length === 0;
  const fallback = useMemo(() => {
    const noon = Date.parse(`${date}T12:00:00Z`);
    return { start: noon - 2 * 3600_000, end: noon + 10 * 3600_000 };
  }, [date]);
  const window = useMemo(() => matrixWindow(day.data, rows, fallback), [day.data, rows, fallback]);
  const filterCount = activeFilterCount(filters);
  // FEAT-014 item 2: the zone is in the Filters menu too, so the button counts it.
  const menuCount = filterCount + (zone ? 1 : 0);
  const clearFilters = () => {
    setStatus(null);
    setVisit(null);
    setUnassigned(false);
    setType(null);
    setInvoice(false);
    update({ zone: null });
  };

  let body: React.ReactNode;
  if (loading) body = <LoadingState />;
  else if (failed)
    body = (
      <ErrorState
        error={failed}
        onRetry={() => {
          void reservations.refetch();
          void day.refetch();
          void floor.refetch();
        }}
      />
    );
  else if (rows.length === 0 && !q && (view === 'list' || closed))
    body = (
      <div className="card state">
        <Icon name="inbox" className="state-icon" />
        <h2>{t('day.emptyTitle')}</h2>
        <p>{closed ? t('res.empty.closed', { date: label }) : t('res.empty.none', { date: label })}</p>
      </div>
    );
  else if (view === 'matrix' && floor.data)
    body = (
      <TimeMatrix
        rows={visible}
        floor={floor.data}
        day={day.data}
        window={window}
        zoneFilter={zone}
        folds={folds}
        showAll={q.trim() !== '' || status !== null || visit !== null || unassigned || type !== null || invoice}
        seats={seats}
        types={types}
        turnMinutes={day.data?.turnMinutes ?? 0}
        move={move}
        vertical={vertical}
        selectedId={selected}
        now={now}
        canCreate={can('reservation.create')}
        canMove={can('reservation.modify')}
        actions={matrixActions}
      />
    );
  else
    body = (
      <ReservationList
        rows={visible}
        selectedId={selected}
        seats={seats}
        zones={zoneNames}
        types={types}
        showEnd={mode === 'service'}
        can={can}
        actions={rowActions}
        empty={{ title: t('res.empty.filteredTitle'), body: t('res.empty.filteredBody') }}
      />
    );

  return (
    <div className={`resscreen${selected ? ' panel-open' : ''}`}>
      <div className={`planhead dayhead-bar${filtersOpen ? ' more' : ''}${zone ? ' zoned' : ''}`}>
        <div className="ph-left">
          {/* FEAT-014 item 1: the toolbar shows no title (prototype); the selected menu item names the page. */}
          <h1 id="day-title" className="sr-only">
            {t('day.title')}
          </h1>
          {!inDay ? (
            <div className="datenav" role="group" aria-label={t(`res.period.pick.${period}`)}>
              <button
                type="button"
                className="iconbtn"
                aria-label={t(`res.period.previous.${period}`)}
                title={t(`res.period.previous.${period}`)}
                onClick={() => {
                  const next = period === 'week' ? addDays(stepFrom.current, -7) : shiftMonth(stepFrom.current, -1);
                  stepFrom.current = next;
                  update({ date: next === today ? null : next });
                }}
              >
                <Icon name="left" />
              </button>
              <label className="datebox datepick" ref={dateBox}>
                <Icon name="calendar" />
                <span aria-live="polite">{periodLabel(period, date, locale)}</span>
                <input
                  type="date"
                  aria-label={t('day.pick')}
                  value={date}
                  onChange={(e) => {
                    if (isBusinessDate(e.target.value))
                      update({ date: e.target.value === today ? null : e.target.value });
                  }}
                />
              </label>
              <button
                type="button"
                className="iconbtn"
                aria-label={t(`res.period.next.${period}`)}
                title={t(`res.period.next.${period}`)}
                onClick={() => {
                  const next = period === 'week' ? addDays(stepFrom.current, 7) : shiftMonth(stepFrom.current, 1);
                  stepFrom.current = next;
                  update({ date: next === today ? null : next });
                }}
              >
                <Icon name="right" />
              </button>
            </div>
          ) : (
            <div className="datenav" role="group" aria-label={t('day.dateLabel')}>
              <button type="button" className="iconbtn" aria-label={t('day.previous')} onClick={() => stepDay(-1)}>
                <Icon name="left" />
              </button>
              {/* FEAT-024 P2: a relative label (today, tomorrow, yesterday) that opens the browser's date picker. */}
              <label className="datebox datepick" title={label} ref={dateBox}>
                <Icon name="calendar" />
                <time dateTime={date} aria-live="polite">
                  {relativeDay(t, date, today, locale)}
                </time>
                <span className="sr-only">{label}</span>
                <input
                  type="date"
                  aria-label={t('day.pick')}
                  value={date}
                  onChange={(e) => {
                    if (isBusinessDate(e.target.value))
                      update({ date: e.target.value === today ? null : e.target.value, svc: null, r: null });
                  }}
                />
              </label>
              <button type="button" className="iconbtn" aria-label={t('day.next')} onClick={() => stepDay(1)}>
                <Icon name="right" />
              </button>
            </div>
          )}
          <button
            type="button"
            className="btn-text todaybtn"
            disabled={date === today}
            onClick={() => update({ date: null, svc: null, r: null })}
          >
            {t('day.today')}
          </button>
        </div>
        <div className="ph-mid">
          <label className="tbselect periodselect">
            <span className="sr-only">{t('res.period.label')}</span>
            <select
              value={period}
              onChange={(e) => {
                const p = e.target.value as Period;
                setFiltersOpen(false);
                update({ period: p === 'day' ? null : p, r: null });
              }}
            >
              {(['day', 'week', 'month'] as const).map((p) => (
                <option key={p} value={p}>
                  {t(`res.period.${p}`)}
                </option>
              ))}
            </select>
            <Icon name="chev" />
          </label>
          {barZones.length > 1 ? (
            <label className="tbselect zoneselect">
              <span className="sr-only">{t('res.zone.label')}</span>
              <select
                value={zone ?? ''}
                disabled={!inDay || !floor.data}
                title={inDay ? undefined : t('res.toolbar.dayOnly')}
                onChange={(e) => update({ zone: e.target.value || null })}
              >
                <option value="">{t('res.toolbar.allZones')}</option>
                {barZones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
              <Icon name="chev" />
            </label>
          ) : null}
          <span className="iconseg" role="group" aria-label={t('res.view.label')}>
            <button
              type="button"
              className={view === 'matrix' ? 'on' : undefined}
              aria-pressed={view === 'matrix'}
              aria-label={t('res.view.matrix')}
              title={mode === 'service' ? t('res.view.matrixDayOnly') : t('res.view.matrix')}
              disabled={!inDay || mode === 'service'}
              onClick={() => update({ view: listFirst ? 'matrix' : null })}
            >
              <Icon name="matrix" />
            </button>
            <button
              type="button"
              className={view === 'list' ? 'on' : undefined}
              aria-pressed={view === 'list'}
              aria-label={t('res.view.list')}
              title={t('res.view.list')}
              disabled={!inDay}
              onClick={() => update({ view: 'list' })}
            >
              <Icon name="list" />
            </button>
          </span>
          <FiltersMenu
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            active={menuCount}
            onClear={clearFilters}
            icon="dots"
            label={t('res.toolbar.more')}
          >
            {/* OS-002 § 8.2: the actions that do not need a place of their own in the toolbar. */}
            <FilterRow label={t('res.toolbar.actions')}>
              <button
                type="button"
                className="chip"
                disabled={!inDay}
                onClick={() => {
                  setFiltersOpen(false);
                  setSearchOpen(true);
                }}
              >
                <Icon name="search" /> {t('res.search.label')}
              </button>
              <button
                type="button"
                className="chip"
                aria-pressed={focus}
                disabled={!inDay}
                onClick={() => {
                  setFiltersOpen(false);
                  setFocus(!focus);
                }}
              >
                <Icon name={focus ? 'shrink' : 'expand'} /> {focus ? t('res.focus.leave') : t('res.focus.enter')}
              </button>
              {inDay && count.unassigned ? (
                <button
                  type="button"
                  className="chip"
                  aria-pressed={unassigned}
                  onClick={() => {
                    setUnassigned((u) => !u);
                    update({ view: 'list' });
                  }}
                >
                  {t('res.withoutTable', { count: count.unassigned })}
                </button>
              ) : null}
            </FilterRow>
            {/* FEAT-024 P2: the prototype keeps Whole day / Per service in the Filters popover. */}
            <FilterRow label={t('res.filter.view')}>
              {(['day', 'service'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`chip${mode === m ? ' on' : ''}`}
                  aria-pressed={mode === m}
                  onClick={() => update({ mode: m === 'day' ? null : 'service', svc: null })}
                >
                  {t(`res.mode.${m}`)}
                </button>
              ))}
            </FilterRow>
            {view === 'matrix' && !listFirst ? (
              <FilterRow label={t('res.filter.orientation')}>
                {([false, true] as const).map((v) => (
                  <button
                    key={String(v)}
                    type="button"
                    className={`chip${vertical === v ? ' on' : ''}`}
                    aria-pressed={vertical === v}
                    onClick={() => setVertical(v)}
                  >
                    {t(v ? 'res.filter.vertical' : 'res.filter.horizontal')}
                  </button>
                ))}
              </FilterRow>
            ) : null}
            {/* the known zones while another day loads, as in the toolbar: no row appears or vanishes */}
            {barZones.length > 1 ? (
              <FilterRow label={t('res.zone.label')}>
                {barZones.map((z) => (
                  <button
                    key={z.id}
                    type="button"
                    className={`chip${zone === z.id ? ' on' : ''}`}
                    aria-pressed={zone === z.id}
                    onClick={() => update({ zone: zone === z.id ? null : z.id })}
                  >
                    {z.name}
                  </button>
                ))}
              </FilterRow>
            ) : null}
            <FilterRow label={t('res.filter.status')}>
              <button
                type="button"
                className={`chip${status === null ? ' on' : ''}`}
                aria-pressed={status === null}
                onClick={() => setStatus(null)}
              >
                {t('res.filter.all')}
              </button>
              {STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`chip${status === s ? ' on' : ''}`}
                  aria-pressed={status === s}
                  onClick={() => setStatus(status === s ? null : s)}
                >
                  {t(`res.booking.${s}`)} <span className="n">{statusCounts.get(s) ?? 0}</span>
                </button>
              ))}
            </FilterRow>
            <FilterRow label={t('res.filter.visit')}>
              <button
                type="button"
                className={`chip${visit === null ? ' on' : ''}`}
                aria-pressed={visit === null}
                onClick={() => setVisit(null)}
              >
                {t('res.filter.all')}
              </button>
              {VISITS.map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`chip${visit === v ? ' on' : ''}`}
                  aria-pressed={visit === v}
                  onClick={() => setVisit(visit === v ? null : v)}
                >
                  {t(`res.visit.${v}`)} <span className="n">{visitCounts.get(v) ?? 0}</span>
                </button>
              ))}
            </FilterRow>
            <TypeBar types={types} counts={perType} value={type} onChange={setType} />
            <FilterRow label={t('res.filter.more')}>
              <button
                type="button"
                className={`chip${unassigned ? ' on' : ''}`}
                aria-pressed={unassigned}
                onClick={() => setUnassigned((u) => !u)}
              >
                {t('res.filter.unassigned')} <span className="n">{count.unassigned}</span>
              </button>
              <button
                type="button"
                className={`chip${invoice ? ' on' : ''}`}
                aria-pressed={invoice}
                onClick={() => setInvoice((v) => !v)}
              >
                {t('res.filter.invoice')} <span className="n">{scoped.filter((r) => r.hasInvoiceDetails).length}</span>
              </button>
            </FilterRow>
            {/* Our forecast (B-extra, DR-161 f) stays, inside the popover so the toolbar keeps the prototype's look. */}
            <div className="filterrow forecast">
              <DayForecast date={date} />
            </div>
          </FiltersMenu>
        </div>
        <div className="ph-right">
          {can('import.execute') ? (
            <Link className="icbtn" to="import" aria-label={t('res.import.title')} title={t('res.import.title')}>
              <Icon name="upload" />
            </Link>
          ) : null}
          {/* OS-002 § 8.2: a day-only control stays in its place, disabled outside the day. */}
          <button
            type="button"
            className="icbtn"
            aria-label={t('res.print.button')}
            title={t('res.print.button')}
            disabled={!inDay || printing || reservations.isPending}
            onClick={() => setPrinting(true)}
          >
            <Icon name="print" />
          </button>
          {printing ? (
            <ServicePrint
              rows={scoped}
              date={date}
              serviceName={service !== null && service >= 0 ? (services[service]?.name ?? '') : t('res.print.wholeDay')}
              locationName={location.name}
              organisationId={scope.organisationId}
              timeZone={location.timezone}
              locale={locale}
              seats={seats}
              onDone={donePrinting}
            />
          ) : null}
          {inDay && (searchOpen || q) ? (
            <div className="srch klein open">
              <Icon name="search" />
              <input
                type="search"
                autoFocus
                aria-label={t('res.search.label')}
                placeholder={t('res.search.placeholder')}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setQ('');
                    setSearchOpen(false);
                  }
                }}
              />
              <button
                type="button"
                className="srch-x"
                aria-label={t('res.search.close')}
                onClick={() => {
                  setQ('');
                  setSearchOpen(false);
                }}
              >
                <Icon name="x" />
              </button>
            </div>
          ) : null}
          {/* Full screen always has a visible way out (owner 2026-12-10). */}
          {focus ? (
            <button
              type="button"
              className="iconbtn planfocus"
              aria-pressed
              aria-label={t('res.focus.leave')}
              title={t('res.focus.leave')}
              onClick={() => setFocus(false)}
            >
              <Icon name="shrink" />
            </button>
          ) : null}
          {can('reservation.create') && can('table.assign') ? (
            <button
              type="button"
              className="btn-secondary walkinbtn"
              disabled={date !== today}
              title={date !== today ? t('res.toolbar.walkinTodayOnly') : undefined}
              onClick={() => setWalkIn(true)}
            >
              <Icon name="plus" /> {t('walkin.button')}
            </button>
          ) : null}
          {can('reservation.create') ? (
            <button type="button" className="btn-primary newresbtn" onClick={() => startNew()}>
              <Icon name="plus" /> <span className="btn-label">{t('res.new')}</span>
            </button>
          ) : null}
        </div>
      </div>

      {inDay && mode === 'service' ? (
        <div
          className="calbar dienstbar"
          role="group"
          aria-label={t('res.service.label')}
          style={{ gap: 6, margin: '0 0 10px' }}
        >
          {services.length ? (
            services.map((s, index) => (
              <button
                key={s.serviceKey}
                type="button"
                className={`chip${service === index ? ' on' : ''}`}
                aria-pressed={service === index}
                onClick={() => update({ svc: String(index) })}
              >
                {s.name} · {s.startTime}–{s.endTime}
                {s.crossesMidnight ? ' +1' : ''}
              </button>
            ))
          ) : (
            <span className="t-sm ink3">{t('res.service.none')}</span>
          )}
          {outside.length ? (
            <button
              type="button"
              className={`chip cau${service === -1 ? ' on' : ''}`}
              aria-pressed={service === -1}
              title={t('res.service.outsideTitle')}
              onClick={() => update({ svc: 'out' })}
            >
              {t('res.service.outside', { count: outside.length })}
            </button>
          ) : null}
          {service !== null && service >= 0 && services[service]?.crossesMidnight ? (
            <span className="t-sm ink3">{t('res.service.crosses', { time: services[service]!.endTime })}</span>
          ) : null}
          {service !== null && service >= 0 && services[service] && toAssign > 0 ? (
            <Link
              className="chip cau"
              to={`/l/${location.id}/assign?date=${date}&service=${services[service]!.serviceId}`}
            >
              {t('res.service.toAssign', { count: toAssign })}
            </Link>
          ) : null}
        </div>
      ) : null}

      {move.bar}
      <div className="modegrid">
        {inDay ? (
          <div className="planbody desk">{body}</div>
        ) : (
          <PeriodOverview
            period={period}
            date={date}
            onOpenDay={(d) => update({ period: null, date: d === today ? null : d })}
          />
        )}
      </div>
      {inDay ? (
        <DayWaiting
          key={date}
          date={date}
          dayLabel={formatBusinessDate(date, locale)}
          reservations={rows}
          onOpenRequest={(r) => update({ r })}
          onOpenEntry={(w) => navigate(`/l/${location.id}/waitlist?date=${date}&w=${w}`)}
        />
      ) : null}
      {selected === 'new' && can('reservation.create') && !fullEditor ? (
        <QuickReservationPanel
          date={date}
          slot={defaults.slot}
          seat={defaults.seat}
          tap={tap}
          floor={floor.data}
          onClose={closePanel}
          onCreated={(r) => update({ r: null, date: r.businessDate === today ? null : r.businessDate })}
          onFull={(draft) => {
            setDefaults({ date: draft.date, slot: draft.slot, seat: draft.seat, draft });
            setFullEditor(true);
          }}
          onWalkIn={
            date === today && can('table.assign')
              ? () => {
                  closePanel();
                  setWalkIn(true);
                }
              : undefined
          }
        />
      ) : selected === 'new' && can('reservation.create') ? (
        <SlideOver label={t('res.editor.new')} onClose={closePanel}>
          <ReservationEditor
            reservation={null}
            defaults={defaults}
            floor={floor.data}
            onClose={closePanel}
            onCreated={(r) => {
              // The quick panel's draft belongs to this booking only (DR-191 NM-2: never remembered).
              setDefaults(({ draft: _draft, ...rest }) => rest);
              update({ r: r.id, date: r.businessDate === today ? null : r.businessDate });
            }}
          />
        </SlideOver>
      ) : selectedReservation ? (
        <SlideOver label={guestLabel(t, selectedReservation.guest) ?? t('day.title')} onClose={closePanel} light>
          <ReservationEditor
            reservation={selectedReservation}
            jump={jump?.id === selectedReservation.id ? jump.n : undefined}
            defaults={{ date }}
            floor={floor.data}
            onClose={closePanel}
            onCreated={() => undefined}
            onAdd={() => update({ r: 'new' })}
            onMove={move.allowed(selectedReservation) ? () => beginMove(selectedReservation) : undefined}
          />
        </SlideOver>
      ) : selected && selected !== 'new' && !loading ? (
        <SlideOver label={t('res.panel.goneTitle')} onClose={closePanel} light>
          <div className="panelstate">
            <h2>{t('res.panel.goneTitle')}</h2>
            <p>{t('res.panel.goneBody')}</p>
            <button type="button" className="btn-secondary" onClick={closePanel}>
              {t('res.editor.close')}
            </button>
          </div>
        </SlideOver>
      ) : null}
      {walkIn ? <WalkInPanel onClose={() => setWalkIn(false)} /> : null}
    </div>
  );
}
