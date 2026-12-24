import type { Locale, Reservation } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, formatBusinessDate, formatBusinessDateShort, isBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { SlideOver } from '../../ui/SlideOver';
import { BOOKING_PILL, guestLabel } from './labels';
import { isLive, seatIndex, totals } from './model';
import { infoFacts, Paperclip } from './Paperclip';
import { ProposalBadge } from './ProposeTime';
import { DayWaiting } from './DayWaiting';
import { type EditorDefaults, ReservationEditor } from './ReservationEditor';
import { QuickReservationPanel } from './QuickReservationPanel';
import { useFloor, useOperationalDay, useReservations, useScope } from './queries';
import { type TableMove, useCardDrag, useTableMove } from './useTableMove';

/**
 * Bookings on a phone (FEAT-017 item 3; register DR-142): the date row with
 * the + button, fourteen days to tap, and the day as a Calendar (by time) or
 * as Tables (per zone). The whole page scrolls, so everything above the list
 * goes out of view under the navigation. A reservation opens full screen
 * over the list, so closing it returns to the same scroll position (item 4).
 */
export function PhoneBookings() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const scope = useScope();
  const [params, setParams] = useSearchParams();
  const today = businessDate(new Date(), location.timezone);
  const requested = params.get('date');
  const date = isBusinessDate(requested) ? requested : today;
  const view = params.get('view') === 'tables' ? 'tables' : 'calendar';
  const selected = params.get('r');
  /** "Open all options" in the quick panel: the full editor with what was typed. */
  const [full, setFull] = useState<EditorDefaults | null>(null);

  const update = useCallback(
    (patch: Record<string, string | null>, replace = true) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            if (value === null) next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace },
      ),
    [setParams],
  );
  const go = (next: string) => update({ date: next === today ? null : next, r: null });

  const reservations = useReservations(date);
  const floor = useFloor(date);
  const strip = useQuery({
    queryKey: ['reservations', scope.locationId, 'day-strip', today],
    queryFn: () => api.dayStrip(scope, today),
  });
  const seats = useMemo(() => seatIndex(floor.data), [floor.data]);
  const rows = useMemo(
    () => [...(reservations.data?.items ?? [])].sort((a, b) => a.startAt.localeCompare(b.startAt)),
    [reservations.data],
  );
  const operational = useOperationalDay(date);
  const move = useTableMove({ rows, floor: floor.data, seats, turnMinutes: operational.data?.turnMinutes });
  const sum = totals(rows);
  const open = (id: string) => update({ r: id }, false);
  const close = () => {
    setFull(null);
    update({ r: null });
  };
  const created = (r: Reservation) => {
    setFull(null);
    update({ r: r.id, date: r.businessDate === today ? null : r.businessDate });
  };
  const selectedReservation = selected && selected !== 'new' ? rows.find((r) => r.id === selected) : undefined;

  return (
    <div className="phonebookings">
      <div className="pb-head">
        <p className="pb-crumb">
          {t('phone.bookings')} <span aria-hidden="true">›</span> {t(`phone.view.${view}`)}
        </p>
        <div className="pb-date" role="group" aria-label={t('day.dateLabel')}>
          <button
            type="button"
            className="iconbtn"
            aria-label={t('day.previous')}
            onClick={() => go(addDays(date, -1))}
          >
            <Icon name="left" />
          </button>
          <label className="datebox pb-datebox">
            <Icon name="calendar" />
            <time dateTime={date}>{formatBusinessDateShort(date, locale, today)}</time>
            <input
              type="date"
              className="pb-dateinput"
              aria-label={t('phone.pickDate')}
              value={date}
              onChange={(event) => {
                if (isBusinessDate(event.target.value)) go(event.target.value);
              }}
            />
          </label>
          <button type="button" className="iconbtn" aria-label={t('day.next')} onClick={() => go(addDays(date, 1))}>
            <Icon name="right" />
          </button>
          {can('reservation.create') ? (
            <button
              type="button"
              className="btn-primary pb-new"
              aria-label={t('today.newReservation')}
              onClick={() => update({ r: 'new' }, false)}
            >
              <Icon name="plus" />
            </button>
          ) : null}
        </div>
        {strip.data ? (
          <ul className="pb-strip" aria-label={t('phone.strip')}>
            {strip.data.days.map((d) => {
              const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(
                new Date(`${d.date}T12:00:00Z`),
              );
              return (
                <li key={d.date}>
                  <button
                    type="button"
                    className={`pb-day${d.closed ? ' closed' : ''}`}
                    aria-pressed={d.date === date}
                    aria-label={`${formatBusinessDate(d.date, locale)}: ${
                      d.closed ? t('phone.closed') : t('phone.count', { count: d.reservations })
                    }`}
                    onClick={() => go(d.date)}
                  >
                    <span className="pb-wd">{weekday}</span>
                    <b>{Number(d.date.slice(8, 10))}</b>
                    <span className="pb-n">{d.closed ? t('phone.closedShort') : d.reservations}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        <div className="seg pb-switch" role="group" aria-label={t('phone.viewLabel')}>
          {(['calendar', 'tables'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => update({ view: v === 'calendar' ? null : v })}
            >
              {t(`phone.view.${v}`)}
            </button>
          ))}
        </div>
        <p className="pb-totals">{t('phone.totals', { reservations: sum.reservations, guests: sum.guests })}</p>
        <DayWaiting
          key={date}
          date={date}
          dayLabel={formatBusinessDate(date, locale)}
          reservations={rows}
          onOpenRequest={open}
        />
      </div>

      {reservations.isPending || floor.isPending ? (
        <LoadingState />
      ) : reservations.isError ? (
        <ErrorState error={reservations.error} onRetry={() => void reservations.refetch()} />
      ) : rows.length === 0 && view === 'calendar' ? (
        <p className="pb-empty">{t('phone.empty')}</p>
      ) : view === 'calendar' ? (
        <Calendar rows={rows} seats={seats} onOpen={open} />
      ) : (
        <Tables rows={rows} floor={floor.data} live={date === today} onOpen={open} move={move} />
      )}

      {selected === 'new' && can('reservation.create') && !full ? (
        <QuickReservationPanel
          date={date}
          tap={0}
          floor={floor.data}
          onClose={close}
          onCreated={created}
          onFull={(draft) => setFull({ date: draft.date, slot: draft.slot, seat: draft.seat, draft })}
        />
      ) : selected === 'new' && full && can('reservation.create') ? (
        <SlideOver label={t('res.editor.new')} onClose={close}>
          <ReservationEditor
            reservation={null}
            defaults={full}
            floor={floor.data}
            onClose={close}
            onCreated={created}
          />
        </SlideOver>
      ) : selectedReservation ? (
        <SlideOver label={guestLabel(t, selectedReservation.guest) ?? t('day.title')} onClose={close} light>
          <ReservationEditor
            reservation={selectedReservation}
            defaults={{ date }}
            floor={floor.data}
            onClose={close}
            onCreated={() => undefined}
            onAdd={() => update({ r: 'new' })}
            onMove={
              move.allowed(selectedReservation)
                ? () => {
                    update({ r: null, view: 'tables' });
                    move.begin(selectedReservation);
                  }
                : undefined
            }
          />
        </SlideOver>
      ) : null}
      {move.bar}
    </div>
  );
}

function Line({ r, table, onOpen }: { r: Reservation; table: string | null; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const live = isLive(r);
  return (
    <button type="button" className="pb-res" onClick={() => onOpen(r.id)} data-reservation={r.id}>
      <span className="pb-res-main">
        <b>{guestLabel(t, r.guest) ?? t('res.noName')}</b>
        <Paperclip facts={infoFacts(r)} />
      </span>
      <span className="pb-res-meta">
        <span className={`pill ${BOOKING_PILL[r.bookingStatus]}`}>
          {live && r.visitStatus !== 'expected' ? t(`res.visit.${r.visitStatus}`) : t(`res.booking.${r.bookingStatus}`)}
        </span>
        <ProposalBadge reservation={r} />
        <span>
          <Icon name="users" className="cardicon" />
          {r.partySize}
        </span>
        <span className="mono">{table ?? (live ? t('res.toPlace') : '—')}</span>
      </span>
    </button>
  );
}

function Calendar({
  rows,
  seats,
  onOpen,
}: {
  rows: Reservation[];
  seats: ReturnType<typeof seatIndex>;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const groups = new Map<string, Reservation[]>();
  for (const r of rows) groups.set(r.time, [...(groups.get(r.time) ?? []), r]);
  return (
    <div className="pb-list" aria-label={t('phone.view.calendar')} role="region">
      {[...groups].map(([time, items]) => (
        <section key={time} className="pb-group" aria-label={time}>
          <h3 className="pb-time mono">{time}</h3>
          {items.map((r) => (
            <Line key={r.id} r={r} table={r.seatId ? (seats.get(r.seatId)?.label ?? null) : null} onOpen={onOpen} />
          ))}
        </section>
      ))}
    </div>
  );
}

function Tables({
  rows,
  floor,
  live,
  onOpen,
  move,
}: {
  rows: Reservation[];
  floor: ReturnType<typeof useFloor>['data'];
  live: boolean;
  onOpen: (id: string) => void;
  move: TableMove;
}) {
  const { t } = useTranslation();
  const seats = seatIndex(floor);
  const cards = useCardDrag(move);
  const marked = cards.carried ?? move.moving;
  const onTable = (tableId: string) =>
    rows.filter((r) => r.seatId && (seats.get(r.seatId)?.tableIds ?? []).includes(tableId));
  const unplaced = rows.filter((r) => isLive(r) && !r.seatId);
  const zones = (floor?.zones ?? []).filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <div className={`pb-list${marked ? ' mv-on' : ''}`} aria-label={t('phone.view.tables')} role="region">
      {cards.ghost}
      {zones.map((zone) => {
        const tables = (floor?.tables ?? [])
          .filter((x) => x.zoneId === zone.id && !x.archived)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        if (tables.length === 0) return null;
        return (
          <section key={zone.id} className="pb-zone" aria-label={zone.name}>
            <h3>{zone.name}</h3>
            {tables.map((table) => {
              const here = onTable(table.id);
              const seated = here.some((r) => isLive(r) && (r.visitStatus === 'seated' || r.visitStatus === 'arrived'));
              return (
                <div
                  key={table.id}
                  className={`pb-table${move.mark(marked, table.id)}${cards.over === table.id ? ' mv-hot' : ''}`}
                  data-table={table.id}
                  data-label={table.label}
                  onClickCapture={
                    move.moving
                      ? (event) => {
                          event.stopPropagation();
                          move.pick(table.id);
                        }
                      : undefined
                  }
                >
                  <div className="pb-table-head">
                    <b className="mono">{table.label}</b>
                    <span className="ink3">{t('phone.seats', { count: table.seats })}</span>
                    {marked ? (
                      <span className="mv-why">{move.says(marked, table.id)}</span>
                    ) : live ? (
                      <span className={`pill ${seated ? 'pos' : 'neu'}`}>
                        {seated ? t('phone.state.seated') : t('phone.state.free')}
                      </span>
                    ) : null}
                  </div>
                  {here.length === 0 ? (
                    <p className="pb-none">{t('phone.noReservations')}</p>
                  ) : (
                    here.map((r) => (
                      <div key={r.id} className="pb-at" onPointerDown={(event) => cards.down(event, r)}>
                        <span className="pb-time mono">{r.time}</span>
                        <Line r={r} table={table.label} onOpen={onOpen} />
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
      {unplaced.length ? (
        <section className="pb-zone" aria-label={t('phone.unplaced')}>
          <h3>{t('phone.unplaced')}</h3>
          {unplaced.map((r) => (
            <div key={r.id} className="pb-at" onPointerDown={(event) => cards.down(event, r)}>
              <span className="pb-time mono">{r.time}</span>
              <Line r={r} table={null} onOpen={onOpen} />
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
