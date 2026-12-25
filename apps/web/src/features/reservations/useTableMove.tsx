import type { Floor, Reservation } from '@guestit/contracts';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { useToast } from '../../ui/Toast';
import { describeProblem, guestLabel } from './labels';
import { isLive, type SeatInfo } from './model';
import { useRefreshFloor, useRefreshReservations, useScope } from './queries';
import { canBeMoved, type Fit, fitOn } from './table-move';
import { onPurpose, type TableChoice, TablePicker, withoutTable } from './TablePicker';

/** A resting finger picks a booking up after this long; a moving one scrolls (as on the kitchen screens). */
export const HOLD_MS = 350;
const THRESHOLD = 6;
/** How long a carried booking rests on a zone's name before that zone opens. */
export const ZONE_MS = 450;

export interface TableMove {
  allowed: (r: Reservation) => boolean;
  /** The booking that waits for a tap on its new table. */
  moving: Reservation | null;
  /** "Move" was pressed on a booking; one without a table gets the list of every table at once (DR-210). */
  begin: (r: Reservation) => void;
  /** A table was tapped while a booking waits: asks before it moves. */
  pick: (tableId: string) => void;
  /** A booking was dropped on a table: a free table at once (with Undo), a taken one asks to swap. */
  drop: (r: Reservation, tableId: string) => void;
  /** The class that marks a table while this booking is carried or waits. */
  mark: (r: Reservation | null | undefined, tableId: string) => string;
  /** "vrij", "max. 4 personen", … */
  says: (r: Reservation, tableId: string) => string;
  /** The bar with the question; always in the same place, over the page. */
  bar: ReactNode;
}

/**
 * Moving a booking to another table (owner of De Koncurrent, 2026-12-24): hold and drag, or "Move", tap
 * the table and agree. Only the table changes, never the time. The server checks every move again.
 */
export function useTableMove({
  rows,
  floor,
  seats,
  turnMinutes = 0,
}: {
  rows: readonly Reservation[];
  floor: Floor | undefined;
  seats: Map<string, SeatInfo>;
  turnMinutes?: number;
}): TableMove {
  const { t } = useTranslation();
  const can = useCan();
  const toast = useToast();
  const scope = useScope();
  const refresh = useRefreshReservations();
  const refreshFloor = useRefreshFloor();
  const [movingId, setMovingId] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ id: string; tableId: string } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  /** DR-210: the booking that gets the list of every table, and the table it was put on that is too small. */
  const [choosing, setChoosing] = useState<{ id: string; tableId: string | null } | null>(null);

  // Somebody put tables together: their combination is not on the floor this screen read before.
  const asked207 = useRef(new Set<string>());
  useEffect(() => {
    if (!floor) return;
    const unknown = rows.filter(
      (r) => isLive(r) && r.seatId && !seats.has(r.seatId) && !asked207.current.has(r.seatId),
    );
    if (!unknown.length) return;
    for (const r of unknown) asked207.current.add(r.seatId!);
    void refreshFloor();
  }, [rows, floor, seats, refreshFloor]);

  const may = can('reservation.modify') && can('table.assign');
  const rules = can('reservation.overbook');
  const byId = (id: string | null | undefined) => rows.find((r) => r.id === id) ?? null;
  const moving = byId(movingId);
  const asked = byId(ask?.id);

  const fit = (r: Reservation, tableId: string): Fit =>
    floor ? fitOn(r, tableId, { rows, floor, seats, turnMinutes, flexible: may }) : { kind: 'no', why: 'blocked' };
  const nameOf = (r: Reservation) => guestLabel(t, r.guest) ?? t('res.noName');
  const labelOf = (seatId: string | null) => (seatId && seats.get(seatId)?.label) || '';
  const says = (r: Reservation, tableId: string) => {
    const f = fit(r, tableId);
    if (f.kind === 'small') return t('res.move.fit.max', { count: f.count });
    return f.kind !== 'no'
      ? t(`res.move.fit.${f.kind}`)
      : f.why === 'max' || f.why === 'min'
        ? t(`res.move.fit.${f.why}`, { count: f.count })
        : t(`res.move.fit.${f.why}`);
  };

  const stop = () => {
    setMovingId(null);
    setAsk(null);
    setRefused(null);
    setChoosing(null);
  };
  useEffect(() => {
    if (!movingId && !ask) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') stop();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [movingId, ask]);

  const onError = (error: unknown) => toast.show(describeProblem(error, t).messages.join(' '));
  const answers = { answers: ['CAPACITY_CHANGED'] } as const;
  const undone = () => toast.show(t('res.undone'));

  const run = (r: Reservation, target: string | TableChoice) => {
    const chosen = typeof target === 'string' ? null : target;
    const f: Fit = typeof target === 'string' ? fit(r, target) : { kind: 'free' };
    stop();
    if (f.kind === 'swap') {
      const { other } = f;
      void api
        .swapTables(scope, r.id, { version: r.version, otherId: other.id, otherVersion: other.version }, answers)
        .then((result) =>
          toast.show(
            t('res.swap.done', {
              a: nameOf(r),
              b: nameOf(other),
              to: labelOf(other.seatId),
              from: labelOf(r.seatId),
            }),
            {
              label: t('res.undo'),
              run: () =>
                void api
                  .swapTables(
                    scope,
                    r.id,
                    { version: result.moved.version, otherId: other.id, otherVersion: result.other.version },
                    answers,
                  )
                  .then(undone)
                  .catch(onError)
                  .finally(() => void refresh()),
            },
          ),
        )
        .catch(onError)
        .finally(() => void refresh());
      return;
    }
    if (f.kind !== 'free') return;
    const table = floor?.tables.find((x) => x.id === target);
    const to = chosen?.label ?? table?.label ?? '';
    // DR-207: a small party at a large table is a choice too; the server keeps who chose it.
    const override =
      chosen?.override ?? (table && r.partySize < table.minParty ? onPurpose(t, r.partySize, to, rules) : undefined);
    const before = r.seatId ? seats.get(r.seatId) : undefined;
    const back = r.seatId
      ? ({ type: before?.kind === 'combination' ? 'combination' : 'table', id: r.seatId } as const)
      : r.zoneId
        ? ({ type: 'zone', id: r.zoneId } as const)
        : null;
    // DR-210: back to a table that was too small, or to waiting without one, is allowed as it was.
    const again =
      back?.type === 'zone'
        ? withoutTable(t, r.partySize, back.id, floor)
        : before && before.seats < r.partySize
          ? onPurpose(t, r.partySize, before.label, rules)
          : undefined;
    void api
      .updateReservation(
        scope,
        r.id,
        {
          version: r.version,
          patch: {
            seat: chosen?.seat ?? { type: 'table', id: target as string },
            ...(override ? { override } : {}),
          },
        },
        answers,
      )
      .then((result) =>
        toast.show(
          t('res.move.done', { name: nameOf(r), table: to }),
          back
            ? {
                label: t('res.undo'),
                run: () =>
                  void api
                    .updateReservation(
                      scope,
                      r.id,
                      {
                        version: result.reservation.version,
                        patch: { seat: back, ...(again ? { override: again } : {}) },
                      },
                      answers,
                    )
                    .then(undone)
                    .catch(onError)
                    .finally(() => void refresh()),
              }
            : undefined,
        ),
      )
      .catch(onError)
      .finally(() => void refresh());
  };

  const askFit = asked && ask ? fit(asked, ask.tableId) : null;
  let bar: ReactNode = null;
  if (asked && ask && askFit && (askFit.kind === 'free' || askFit.kind === 'swap')) {
    const swap = askFit.kind === 'swap' ? askFit.other : null;
    bar = (
      <div className="movebar" role="alertdialog" aria-label={t('res.move.button')}>
        <p>
          <b>{t(swap ? 'res.move.askSwap' : 'res.move.ask', { table: labelOf(swap ? swap.seatId : ask.tableId) })}</b>
          <span>
            {swap
              ? t('res.move.swapDetail', {
                  a: nameOf(asked),
                  to: labelOf(swap.seatId),
                  b: nameOf(swap),
                  from: labelOf(asked.seatId),
                })
              : `${nameOf(asked)}, ${t('res.guests', { count: asked.partySize })}`}
          </span>
        </p>
        <button type="button" onClick={() => (movingId ? setAsk(null) : stop())}>
          {t('res.move.no')}
        </button>
        <button type="button" className="yes" onClick={() => run(asked, ask.tableId)}>
          {t('res.move.yes')}
        </button>
      </div>
    );
  } else if (moving) {
    bar = (
      <div className="movebar" role="status">
        <p>
          <b>{refused ?? t('res.move.pick')}</b>
          <span>
            {nameOf(moving)}, {t('res.guests', { count: moving.partySize })}
          </span>
        </p>
        <button type="button" onClick={stop}>
          {t('res.move.stop')}
        </button>
      </div>
    );
  }

  const seated = byId(choosing?.id);
  const picker =
    choosing && seated ? (
      <TablePicker
        key={`${choosing.id}-${choosing.tableId}`}
        name={nameOf(seated)}
        wanted={{
          date: seated.date,
          time: seated.time,
          party: seated.partySize,
          durationMinutes: seated.durationMinutes,
          reservationId: seated.id,
        }}
        floor={floor}
        start={choosing.tableId ? [choosing.tableId] : []}
        zoneId={seated.zoneId}
        rules={rules}
        onChoose={(choice) => run(seated, choice)}
        onClose={() => setChoosing(null)}
      />
    ) : null;

  return {
    allowed: (r) => may && canBeMoved(r),
    moving,
    begin: (r) => {
      setAsk(null);
      setRefused(null);
      if (r.seatId) setMovingId(r.id);
      else setChoosing({ id: r.id, tableId: null });
    },
    pick: (tableId) => {
      if (!moving) return;
      const f = fit(moving, tableId);
      if (f.kind === 'small') {
        setAsk(null);
        setRefused(null);
        setChoosing({ id: moving.id, tableId });
        return;
      }
      const good = f.kind === 'free' || f.kind === 'swap';
      setAsk(good ? { id: moving.id, tableId } : null);
      setRefused(good ? null : t('res.move.at', { table: labelOf(tableId), state: says(moving, tableId) }));
    },
    drop: (r, tableId) => {
      const f = fit(r, tableId);
      if (f.kind === 'free') run(r, tableId);
      else if (f.kind === 'swap') {
        setMovingId(null);
        setAsk({ id: r.id, tableId });
      } else if (f.kind === 'small') {
        setMovingId(null);
        setAsk(null);
        setChoosing({ id: r.id, tableId });
      } else if (f.kind === 'no') {
        toast.show(t('res.move.at', { table: labelOf(tableId), state: says(r, tableId) }));
      }
    },
    mark: (r, tableId) => (r ? ` mv-${fit(r, tableId).kind}${ask?.tableId === tableId ? ' mv-hot' : ''}` : ''),
    says,
    bar: (
      <>
        {bar ? createPortal(bar, document.body) : null}
        {picker}
      </>
    ),
  };
}

/** Scrolls the list while a booking is carried near its edge. */
export function edgeScroll(element: Element | null, x: number, y: number, sideways = false): boolean {
  if (!element) return false;
  const page = element === document.scrollingElement;
  const box = element.getBoundingClientRect();
  const top = page ? 0 : Math.max(0, box.top);
  const bottom = page ? window.innerHeight : Math.min(window.innerHeight, box.bottom);
  const before = [element.scrollLeft, element.scrollTop];
  if (y > bottom - 56) element.scrollTop += 9;
  else if (y < top + 56 && y > top - 20) element.scrollTop -= 9;
  if (sideways) {
    if (x > Math.min(window.innerWidth, box.right) - 48) element.scrollLeft += 9;
    else if (x < Math.max(0, box.left) + 72) element.scrollLeft -= 9;
  }
  return before[0] !== element.scrollLeft || before[1] !== element.scrollTop;
}

function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  }
  return document.scrollingElement;
}

/**
 * Hold and drag on cards (the floor overview and the phone's tables). A table is any element with
 * `data-table`, a zone button one with `data-zone`.
 */
export function useCardDrag(move: TableMove, onZone?: (zoneId: string) => void) {
  const { t } = useTranslation();
  const [carried, setCarried] = useState<{ r: Reservation; over: string | null } | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const spot = useRef({ x: 0, y: 0 });
  const latest = useRef({ move, onZone });
  useEffect(() => {
    latest.current = { move, onZone };
  });
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);

  const down = (event: React.PointerEvent, r: Reservation | null | undefined) => {
    if (!r || event.button !== 0 || move.moving || !move.allowed(r)) return;
    if ((event.target as HTMLElement).closest('[data-move]')) return;
    cancel.current?.();
    const target = event.target as HTMLElement;
    const scroller = scrollerOf(target);
    const mouse = event.pointerType === 'mouse';
    const from = { x: event.clientX, y: event.clientY };
    const id = event.pointerId;
    let on = false;
    let over: string | null = null;
    let frame = 0;
    let zone: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;

    const place = () => {
      const { x, y } = spot.current;
      if (ghost.current) {
        ghost.current.style.left = `${Math.min(Math.max(x, 96), window.innerWidth - 96)}px`;
        ghost.current.style.top = `${Math.max(y, 84)}px`;
      }
      const element = document.elementFromPoint(x, y);
      const table = element?.closest<HTMLElement>('[data-table]')?.dataset.table ?? null;
      if (table !== over) {
        over = table;
        setCarried({ r, over });
      }
      const name = element?.closest<HTMLElement>('[data-zone]')?.dataset.zone ?? null;
      if (name !== (zone?.id ?? null)) {
        if (zone) clearTimeout(zone.timer);
        zone = name ? { id: name, timer: setTimeout(() => latest.current.onZone?.(name), ZONE_MS) } : null;
      }
    };
    const tick = () => {
      if (edgeScroll(scroller, spot.current.x, spot.current.y)) place();
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      on = true;
      clearTimeout(timer);
      if (!mouse) navigator.vibrate?.(10);
      setCarried({ r, over });
      frame = requestAnimationFrame(() => {
        place();
        tick();
      });
    };
    const timer = mouse ? undefined : setTimeout(start, HOLD_MS);
    const moved = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      spot.current = { x: e.clientX, y: e.clientY };
      if (on) return place();
      const far = Math.hypot(e.clientX - from.x, e.clientY - from.y);
      if (mouse ? far >= THRESHOLD : far > 12) {
        if (mouse) start();
        else end();
      }
    };
    const hold = (e: Event) => {
      if (on && e.cancelable) e.preventDefault();
    };
    const menu = (e: Event) => {
      if (!mouse) e.preventDefault();
    };
    const end = () => {
      clearTimeout(timer);
      if (zone) clearTimeout(zone.timer);
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', moved);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stopped);
      window.removeEventListener('contextmenu', menu);
      window.removeEventListener('keydown', key);
      target.removeEventListener('touchmove', hold);
      cancel.current = null;
      setCarried(null);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      const dropped = on;
      end();
      if (!dropped) return;
      // The click that ends a drag opens nothing.
      const swallow = (c: Event) => {
        c.stopPropagation();
        c.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 60);
      if (over) latest.current.move.drop(r, over);
    };
    const stopped = (e: PointerEvent) => {
      if (e.pointerId === id) end();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') end();
    };
    spot.current = from;
    window.addEventListener('pointermove', moved);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stopped);
    window.addEventListener('contextmenu', menu);
    window.addEventListener('keydown', key);
    // On the element itself: it keeps getting the touch, also when another zone replaced it on the screen.
    target.addEventListener('touchmove', hold, { passive: false });
    cancel.current = end;
  };

  return {
    carried: carried?.r ?? null,
    over: carried?.over ?? null,
    down,
    ghost: carried
      ? createPortal(
          <div ref={ghost} className="mv-ghost" aria-hidden="true">
            <b>{guestLabel(t, carried.r.guest) ?? t('res.noName')}</b>
            <span>
              {carried.over
                ? t('res.move.at', {
                    table: document.querySelector<HTMLElement>(`[data-table="${carried.over}"]`)?.dataset.label ?? '',
                    state: move.says(carried.r, carried.over),
                  })
                : `${carried.r.time} · ${t('res.guests', { count: carried.r.partySize })}`}
            </span>
          </div>,
          document.body,
        )
      : null,
  };
}
