import type { Locale, Reservation } from '@guestit/contracts';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import {
  addDays,
  businessDate,
  formatBusinessDate,
  formatBusinessDateShort,
  formatTime,
  isBusinessDate,
} from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { DockedLayout } from '../../ui/Docked';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { sampleDates, useStableWidth } from '../../ui/useStableWidth';
import { isLive, seatIndex } from '../reservations/model';
import { useFloor, useOperationalDay, useReservations } from '../reservations/queries';
import { guestLabel } from '../reservations/labels';
import { QuickReservationPanel } from '../reservations/QuickReservationPanel';
import { type EditorDefaults, ReservationEditor } from '../reservations/ReservationEditor';
import { useNow } from '../reservations/useNow';
import { useCardDrag, useTableMove } from '../reservations/useTableMove';
import { SOON_MINUTES, tableStates } from './model';
import { WalkInPanel } from './WalkInPanel';

/**
 * The floor overview (block B18; the prototype's SCR.floor; register DR-71
 * c): a card per table of one zone — free, or the party at the table, and
 * the next booking with "in N min" when it starts within 45 minutes. A
 * seated table opens its reservation, a free table starts one there; today
 * a walk-in is placed from here. Tables have no positions: there is no
 * layout editor. Computed in the browser from the day's reservations;
 * every change goes to the server.
 */
export function FloorPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const now = useNow();
  const [params, setParams] = useSearchParams();
  const today = businessDate(new Date(now), location.timezone);
  const requested = params.get('date');
  const date = isBusinessDate(requested) ? requested : today;
  const isToday = date === today;
  const [walkIn, setWalkIn] = useState(false);
  const samples = sampleDates(today);
  const dateBox = useStableWidth({
    '.date-full': samples.map((d) => formatBusinessDate(d, locale)),
    '.date-short': samples.map((d) => formatBusinessDateShort(d, locale, today)),
  });

  const go = (patch: Record<string, string | null>) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      return next;
    });

  const reservations = useReservations(date);
  const floor = useFloor(date);
  const seats = useMemo(() => seatIndex(floor.data), [floor.data]);
  const zones = useMemo(
    () => [...(floor.data?.zones ?? [])].filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder),
    [floor.data],
  );
  const zone = zones.find((z) => z.id === params.get('zone')) ?? zones[0];
  const rows = useMemo(() => reservations.data?.items ?? [], [reservations.data]);
  // Another day: the overview at the start of its first service (prototype dayRange().from), else its first booking.
  const day = useOperationalDay(date);
  const moment = useMemo(() => {
    if (isToday) return now;
    const service = day.data?.services[0];
    if (service) return Date.parse(service.startsAt);
    const first = rows.filter(isLive).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))[0];
    return first ? Date.parse(first.startAt) : now;
  }, [isToday, now, rows, day.data]);
  const states = useMemo(
    () => (zone ? tableStates(floor.data, zone.id, rows, seats, moment) : []),
    [floor.data, zone, rows, seats, moment],
  );
  // FEAT-024 P4 (prototype SCR.floor): the reservation opens in the right pane of this screen.
  const selected = params.get('r');
  const selectedReservation = selected && selected !== 'new' ? (rows.find((r) => r.id === selected) ?? null) : null;
  const tableParam = params.get('table');
  const newSeat = useMemo(() => (tableParam ? ({ type: 'table', id: tableParam } as const) : undefined), [tableParam]);
  const [full, setFull] = useState<EditorDefaults | null>(null);
  const closePanel = () => {
    setFull(null);
    go({ r: null, table: null });
  };
  const move = useTableMove({ rows, floor: floor.data, seats, turnMinutes: day.data?.turnMinutes });
  const cards = useCardDrag(move, (id) => go({ zone: id }));
  const marked = cards.carried ?? move.moving;
  const beginMove = (r: Reservation) => {
    closePanel();
    move.begin(r);
  };
  const canWalkIn = isToday && can('reservation.create') && can('table.assign');

  const loading = reservations.isPending || floor.isPending;
  const failed = reservations.error ?? floor.error;

  return (
    <div className={`resscreen${marked ? ' mv-on' : ''}`}>
      {/* FEAT-014 item 1: the same toolbar as Bookings — same row, height and place, counters out. */}
      <div className="planhead dayhead-bar floorhead">
        <div className="ph-left">
          <h1 className="sr-only">{t('floor.title')}</h1>
        </div>
        <div className="ph-mid">
          <button type="button" className="btn-secondary" disabled={isToday} onClick={() => go({ date: null })}>
            {t('day.today')}
          </button>
          <div className="datenav" role="group" aria-label={t('day.dateLabel')}>
            <button
              type="button"
              className="iconbtn"
              aria-label={t('day.previous')}
              onClick={() => go({ date: addDays(date, -1) })}
            >
              <Icon name="left" />
            </button>
            <span className="datebox" aria-live="polite" ref={dateBox}>
              <time dateTime={date}>
                <span className="date-full">{formatBusinessDate(date, locale)}</span>
                <span className="date-short" aria-hidden="true">
                  {formatBusinessDateShort(date, locale, today)}
                </span>
              </time>
            </span>
            <button
              type="button"
              className="iconbtn"
              aria-label={t('day.next')}
              onClick={() => go({ date: addDays(date, 1) })}
            >
              <Icon name="right" />
            </button>
          </div>
          {zones.length ? (
            <span className="zonewrap">
              <span className="zoneseg" role="group" aria-label={t('floor.zoneLabel')}>
                {zones.map((z) => (
                  <button
                    key={z.id}
                    type="button"
                    className={zone?.id === z.id ? 'on' : undefined}
                    aria-pressed={zone?.id === z.id}
                    data-zone={z.id}
                    onClick={() => go({ zone: z.id })}
                  >
                    {z.name}
                  </button>
                ))}
              </span>
            </span>
          ) : null}
        </div>
        <div className="ph-right">
          {canWalkIn ? (
            <button type="button" className="btn-secondary walkinbtn" onClick={() => setWalkIn(true)}>
              <Icon name="plus" /> {t('walkin.button')}
            </button>
          ) : null}
          {can('reservation.create') ? (
            <button type="button" className="btn-primary newresbtn" onClick={() => go({ r: 'new', table: null })}>
              <Icon name="plus" /> <span className="btn-label">{t('res.new')}</span>
            </button>
          ) : null}
        </div>
      </div>
      <DockedLayout
        id="floor"
        empty={{
          title: t('floor.dock.title'),
          body: t('floor.dock.body'),
          action: can('reservation.create') ? (
            <button type="button" className="btn-secondary" onClick={() => go({ r: 'new', table: null })}>
              {t('res.new')} <Icon name="plus" />
            </button>
          ) : undefined,
        }}
      >
        {loading ? (
          <LoadingState />
        ) : failed ? (
          <ErrorState
            error={failed}
            onRetry={() => {
              void reservations.refetch();
              void floor.refetch();
            }}
          />
        ) : (
          <>
            <div className="card pad14 floorlegend">
              <span className="rowflex">
                <i className="ft-dot vrij" aria-hidden="true" />
                <span className="t-sm ink2">{t('floor.free')}</span>
              </span>
              <span className="rowflex">
                <i className="ft-dot bezet" aria-hidden="true" />
                <span className="t-sm ink2">{t('floor.atTable')}</span>
              </span>
              <span className="t-sm ink3">{t('floor.hint')}</span>
            </div>
            {states.length === 0 ? (
              <div className="empty">
                <b>{t('floor.emptyTitle')}</b>
                {t('floor.emptyBody')}
              </div>
            ) : (
              <ul className="fgrid" aria-label={t('floor.tablesLabel', { zone: zone?.name ?? '' })}>
                {states.map(({ table, current, next, minutesToNext, block }) => {
                  const soon = next && minutesToNext !== null && minutesToNext < SOON_MINUTES && minutesToNext >= 0;
                  const nextText = next
                    ? t('floor.next', {
                        time: next.time,
                        name: next.guest?.name ?? t('res.noName'),
                        count: next.partySize,
                      })
                    : null;
                  const label = current
                    ? t('floor.tileSeated', {
                        table: table.label,
                        name: current.guest?.name ?? t('walkin.name'),
                        count: current.partySize,
                      })
                    : block
                      ? t('floor.tileBlocked', {
                          table: table.label,
                          reason: t(`settings.blocks.reasons.${block.reason}`),
                        })
                      : t('floor.tileFree', { table: table.label });
                  return (
                    <li
                      key={table.id}
                      className={`ftcell${move.mark(marked, table.id)}${cards.over === table.id ? ' mv-hot' : ''}`}
                      data-table={table.id}
                      data-label={table.label}
                      onPointerDown={(event) => cards.down(event, current ?? next)}
                    >
                      <button
                        type="button"
                        className={`ftile ${current ? 'bezet' : 'vrij'}`}
                        aria-label={label}
                        disabled={!marked && !current && !can('reservation.create')}
                        onClick={() =>
                          move.moving
                            ? move.pick(table.id)
                            : go(current ? { r: current.id, table: null } : { r: 'new', table: table.id })
                        }
                      >
                        <span className="ft-head">
                          <b>{table.label}</b>
                          <span className="ink3">{table.seats}p</span>
                          <span className={`ft-dot ${current ? 'bezet' : 'vrij'}`} aria-hidden="true" />
                        </span>
                        {current ? (
                          <>
                            <span className="ft-gast">
                              {guestLabel(t, current.guest) ?? t('walkin.name')} · {current.partySize}p
                            </span>
                            <span className="ft-sub">
                              {t('floor.since', {
                                time: formatTime(
                                  current.seatedAt ?? current.arrivedAt ?? current.startAt,
                                  locale,
                                  location.timezone,
                                ),
                              })}
                            </span>
                            {current.assignment?.locked ? (
                              <span className="pill neu">
                                <Icon name="lock" /> {t('assignment.locked')}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <>
                            {/* DR-191 (T): a blocked table says so, with its reason and end. */}
                            {block ? (
                              <span className="pill neu" data-testid="floor-blocked">
                                {t('floor.blocked', {
                                  reason: t(`settings.blocks.reasons.${block.reason}`),
                                  until: block.localUntil.time,
                                })}
                              </span>
                            ) : null}
                            <span className="ft-gast vrij">{t('floor.free')}</span>
                            <span className="ft-sub">
                              {next ? t('floor.nextAt', { time: next.time }) : t('floor.restFree')}
                            </span>
                          </>
                        )}
                        {next && (current || soon) ? (
                          <span className="ft-next">
                            {nextText}
                            {soon ? (
                              <>
                                {' '}
                                <span className="cau">{t('floor.inMinutes', { count: minutesToNext! })}</span>
                              </>
                            ) : null}
                          </span>
                        ) : null}
                      </button>
                      {marked ? <span className="mv-why">{move.says(marked, table.id)}</span> : null}
                      {current && !marked && selected === current.id && move.allowed(current) ? (
                        <button type="button" className="mv-btn" data-move="" onClick={() => beginMove(current)}>
                          {t('res.move.button')}
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
        {selected === 'new' && can('reservation.create') && full ? (
          <SlideOver label={t('res.new')} onClose={closePanel}>
            <ReservationEditor
              reservation={null}
              defaults={full}
              floor={floor.data}
              onClose={closePanel}
              onCreated={(r) => {
                // The quick panel's draft belongs to this booking only (DR-191 NM-2: never remembered).
                setFull(null);
                go({ r: r.id, table: null });
              }}
            />
          </SlideOver>
        ) : selected === 'new' && can('reservation.create') ? (
          // Prototype newRes(): a free table opens the quick "New reservation" panel at that table.
          <QuickReservationPanel
            date={date}
            seat={newSeat}
            tap={0}
            floor={floor.data}
            onClose={closePanel}
            onCreated={() => closePanel()}
            onFull={(draft) => setFull({ date: draft.date, slot: draft.slot, seat: draft.seat, draft })}
            onWalkIn={
              canWalkIn
                ? () => {
                    closePanel();
                    setWalkIn(true);
                  }
                : undefined
            }
          />
        ) : selectedReservation ? (
          <SlideOver label={guestLabel(t, selectedReservation.guest) ?? t('floor.title')} onClose={closePanel} light>
            <ReservationEditor
              reservation={selectedReservation}
              defaults={{ date }}
              floor={floor.data}
              onClose={closePanel}
              onCreated={() => undefined}
              onAdd={() => go({ r: 'new', table: null })}
              onMove={move.allowed(selectedReservation) ? () => beginMove(selectedReservation) : undefined}
            />
          </SlideOver>
        ) : null}
      </DockedLayout>
      {cards.ghost}
      {move.bar}
      {walkIn ? <WalkInPanel onClose={() => setWalkIn(false)} /> : null}
    </div>
  );
}
