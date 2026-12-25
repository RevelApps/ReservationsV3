import type { Locale, Reservation } from '@guestit/contracts';
import { type CSSProperties, useMemo, useState } from 'react';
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
import { useMedia } from '../../ui/useMedia';
import { sampleDates, useStableWidth } from '../../ui/useStableWidth';
import { bookingColour } from '../reservations/block-colour';
import { isLive, seatIndex } from '../reservations/model';
import { hourOf, tileMoments } from '../reservations/phone-tables';
import { useFloor, useOperationalDay, useReservations } from '../reservations/queries';
import { guestLabel } from '../reservations/labels';
import { QuickReservationPanel } from '../reservations/QuickReservationPanel';
import { type EditorDefaults, ReservationEditor } from '../reservations/ReservationEditor';
import { useNow } from '../reservations/useNow';
import { useCardDrag, useTableMove } from '../reservations/useTableMove';
import { useReservationTypes } from '../settings/queries';
import { useFloorPlan } from './floor-plan-queries';
import { FloorPlanView } from './FloorPlanView';
import { SOON_MINUTES, tableStates } from './model';
import { PlanBar } from './PlanBar';
import { withoutTable } from './plan-state';
import { WalkInPanel } from './WalkInPanel';

/**
 * The floor overview (block B18; the prototype's SCR.floor; register DR-71
 * c): a card per table of one zone — free, the party at the table or the one
 * booked for this moment (DR-206), now or at a chosen hour, and
 * the next booking with "in N min" when it starts within 45 minutes. A
 * seated table opens its reservation, a free table starts one there; today
 * a walk-in is placed from here. A location whose drawing was taken over from
 * the till can show that instead of the cards (FEAT-041, DR-208); there is no
 * layout editor. Computed in the browser from the day's reservations;
 * every change goes to the server.
 */
/** Cards or the drawn plan, as this device showed it last. */
const VIEW_KEY = 'guestit.floor.view';
const readTiles = () => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'tiles';
  } catch {
    return false;
  }
};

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
  // FEAT-041: the drawn plan, for a location that has one and a screen with room for it.
  const drawing = useFloorPlan().data;
  const roomy = useMedia('(min-width: 768px) and (min-height: 600px)');
  const [tiles, setTiles] = useState(readTiles);
  const drawn = roomy && drawing !== undefined && drawing.plans.length > 0;
  const showPlan = drawn && !tiles;
  const veryWide = useMedia('(min-width: 1700px)');
  const [loose, setLoose] = useState<boolean | null>(null);
  const looseOpen = loose ?? veryWide;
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
  const types = useReservationTypes().data?.items ?? [];
  // DR-206: now (today) or any whole hour of the services, as on the phone.
  const hours = useMemo(
    () => tileMoments(day.data, rows, showPlan ? 15 : 60).filter((m) => !isToday || m.instant > now),
    [day.data, rows, showPlan, isToday, now],
  );
  const chosen = hours.find((m) => m.time === params.get('at')) ?? null;
  const moment = useMemo(() => {
    if (chosen) return chosen.instant;
    if (isToday) return now;
    const service = day.data?.services[0];
    if (service) return Date.parse(service.startsAt);
    const first = rows.filter(isLive).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))[0];
    return first ? Date.parse(first.startAt) : now;
  }, [chosen, isToday, now, rows, day.data]);
  const states = useMemo(
    () => (zone ? tableStates(floor.data, zone.id, rows, seats, moment, chosen === null) : []),
    [floor.data, zone, rows, seats, moment, chosen],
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
  const cards = useCardDrag(move, (id) => go(showPlan ? { plan: id } : { zone: id }));
  const plan = drawing?.plans.find((p) => p.id === params.get('plan')) ?? drawing?.plans[0];
  const choose = (next: boolean) => {
    setTiles(next);
    // The plan has quarters, the cards whole hours: a time the other view does not have starts at now again.
    go({ at: null });
    try {
      localStorage.setItem(VIEW_KEY, next ? 'tiles' : 'plan');
    } catch {
      /* private mode: the choice lasts for this page */
    }
  };
  const marked = cards.carried ?? move.moving;
  const beginMove = (r: Reservation) => {
    closePanel();
    move.begin(r);
  };
  const canWalkIn = isToday && can('reservation.create') && can('table.assign');

  const loading = reservations.isPending || floor.isPending;
  const failed = reservations.error ?? floor.error;

  const panels =
    selected === 'new' && can('reservation.create') && full ? (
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
        slot={chosen ?? undefined}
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
    ) : null;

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
          {showPlan ? (
            drawing.plans.length > 1 ? (
              <span className="zonewrap">
                <span className="zoneseg" role="group" aria-label={t('floorPlan.rooms')}>
                  {drawing.plans.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={p.id === plan?.id ? 'on' : undefined}
                      aria-pressed={p.id === plan?.id}
                      data-zone={p.id}
                      onClick={() => go({ plan: p.id })}
                    >
                      {p.name}
                    </button>
                  ))}
                </span>
              </span>
            ) : null
          ) : zones.length ? (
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
          {drawn ? (
            <span className="zoneseg" role="group" aria-label={t('floorPlan.view')}>
              <button
                type="button"
                className={tiles ? undefined : 'on'}
                aria-pressed={!tiles}
                onClick={() => choose(false)}
              >
                {t('floorPlan.drawing')}
              </button>
              <button
                type="button"
                className={tiles ? 'on' : undefined}
                aria-pressed={tiles}
                onClick={() => choose(true)}
              >
                {t('floorPlan.tiles')}
              </button>
            </span>
          ) : null}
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
      {showPlan ? (
        <div className="planbody fp-page">
          {loading ? (
            <LoadingState />
          ) : failed || !floor.data ? (
            <ErrorState
              error={failed}
              onRetry={() => {
                void reservations.refetch();
                void floor.refetch();
              }}
            />
          ) : (
            <>
              <PlanBar
                moments={hours}
                chosen={chosen}
                isToday={isToday}
                shown={chosen?.time ?? formatTime(new Date(moment), locale, location.timezone)}
                rows={rows}
                onTime={(at) => go({ at })}
                loose={withoutTable(rows).length}
                looseOpen={looseOpen}
                onLoose={() => setLoose(!looseOpen)}
              />
              <FloorPlanView
                drawing={drawing}
                planId={plan?.id ?? null}
                floor={floor.data}
                rows={rows}
                seats={seats}
                types={types}
                moment={moment}
                live={chosen === null && isToday}
                move={move}
                cards={cards}
                canCreate={can('reservation.create')}
                looseOpen={looseOpen}
                onOpen={(r) => go({ r: r.id, table: null })}
                onNew={(id) => go({ r: 'new', table: id })}
                onTime={(r) => go({ at: hourOf(hours, r, isToday ? now : null) })}
                onMove={beginMove}
              />
            </>
          )}
          {panels}
        </div>
      ) : (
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
              <div className="pt-row pt-times ft-hours" role="group" aria-label={t('phone.tiles.time')}>
                {isToday ? (
                  <button type="button" aria-pressed={!chosen} onClick={() => go({ at: null })}>
                    {t('phone.tiles.now')}
                  </button>
                ) : null}
                {hours.map((m) => (
                  <button
                    key={m.instant}
                    type="button"
                    aria-pressed={chosen ? m === chosen : m.instant === moment}
                    onClick={() => go({ at: m.time })}
                  >
                    {m.time}
                  </button>
                ))}
              </div>
              <div className="card pad14 floorlegend">
                <span className="rowflex">
                  <i className="ft-dot vrij" aria-hidden="true" />
                  <span className="t-sm ink2">{t('floor.free')}</span>
                </span>
                <span className="rowflex">
                  <i className="ft-dot bezet" aria-hidden="true" />
                  <span className="t-sm ink2">{t('floor.atTable')}</span>
                </span>
                <span className="rowflex">
                  <i className="ft-dot verwacht" aria-hidden="true" />
                  <span className="t-sm ink2">{t('phone.tiles.expected')}</span>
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
                  {states.map(({ table, current, expected, next, minutesToNext, block }) => {
                    const party = current ?? expected;
                    const awaited = expected
                      ? t(expected.bookingStatus === 'request' ? 'res.booking.request' : 'phone.tiles.expected')
                      : '';
                    const soon = next && minutesToNext !== null && minutesToNext < SOON_MINUTES && minutesToNext >= 0;
                    const nextText = next
                      ? t('floor.next', {
                          time: next.time,
                          name: next.guest?.name ?? t('res.noName'),
                          count: next.partySize,
                        })
                      : null;
                    const label = party
                      ? t('floor.tileSeated', {
                          table: table.label,
                          name: party.guest?.name ?? t('walkin.name'),
                          count: party.partySize,
                        }) + (expected ? `, ${awaited}` : '')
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
                        onPointerDown={(event) => cards.down(event, party ?? next)}
                      >
                        <button
                          type="button"
                          className={`ftile ${party ? 'bezet' : 'vrij'}`}
                          style={party ? ({ '--tc': bookingColour(party, types) } as CSSProperties) : undefined}
                          aria-label={label}
                          disabled={!marked && !party && !can('reservation.create')}
                          onClick={() =>
                            move.moving
                              ? move.pick(table.id)
                              : go(party ? { r: party.id, table: null } : { r: 'new', table: table.id })
                          }
                        >
                          <span className="ft-head">
                            <b>{table.label}</b>
                            <span className="ink3">{table.seats}p</span>
                            <span
                              className={`ft-dot ${current ? 'bezet' : expected ? 'verwacht' : 'vrij'}`}
                              aria-hidden="true"
                            />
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
                          ) : expected ? (
                            <>
                              <span className="ft-gast">
                                {guestLabel(t, expected.guest) ?? t('res.noName')} · {expected.partySize}p
                              </span>
                              <span className="ft-sub">
                                {awaited} {t('phone.tiles.at', { time: expected.time })}
                              </span>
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
                          {next && (party || soon) ? (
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
                        {party && !marked && selected === party.id && move.allowed(party) ? (
                          <button type="button" className="mv-btn" data-move="" onClick={() => beginMove(party)}>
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
          {panels}
        </DockedLayout>
      )}
      {cards.ghost}
      {move.bar}
      {walkIn ? <WalkInPanel onClose={() => setWalkIn(false)} /> : null}
    </div>
  );
}
