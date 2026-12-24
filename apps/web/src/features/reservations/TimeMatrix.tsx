import { type Floor, hasAdditionalInfo, type Locale, type OperationalDay, type Reservation } from '@guestit/contracts';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { GiftMark } from '../experiences/RewardPanel';
import { infoFacts, infoLabel, Paperclip } from './Paperclip';
import { useTranslation } from 'react-i18next';
import { formatTime } from '../../lib/i18n';
import type { useFoldedGroups } from '../../ui/GroupHeading';
import { Icon } from '../../ui/Icon';
import type { TypeInfo } from './ReservationList';
import { blockClass, guestLabel } from './labels';
import { textOn, topTag, TYPE_NONE, TYPE_WALKIN, vividColour } from './block-colour';
import { openProposal, ProposalBadge } from './ProposeTime';
import { isLive, type MatrixWindow, packLanes, snap, type SeatInfo } from './model';
import { edgeScroll, HOLD_MS, type TableMove, ZONE_MS } from './useTableMove';

/** Pixels per 15 minutes and the width of the table column, as in the prototype (MXW, .mx-tab). */
const COL = 64;
const TAB = 132;
/** FEAT-024 P2: pixels per slot in the vertical matrix (prototype MXH). */
const ROW = 44;
const MINUTE = 60_000;
const DRAG_THRESHOLD = 6;
// B18: on a touch screen a swipe scrolls the planner, also across bookings; a block is picked up only
// after the finger rests on it for HOLD_MS. A mouse picks a block up at once.

export interface MatrixActions {
  open: (id: string) => void;
  /**
   * An empty spot on a table lane was clicked: start a new reservation there.
   * FEAT-023: a time in the header starts one at that time without a table (zoneId null).
   */
  create: (at: number, tableId: string | null, zoneId: string | null) => void;
  /** A block's right edge was dragged to a new length. */
  resize: (r: Reservation, minutes: number) => void;
}

interface Props {
  rows: Reservation[];
  floor: Floor;
  day: OperationalDay | undefined;
  window: MatrixWindow;
  zoneFilter: string | null;
  /** Folded zones (register DR-127); the page keeps them, so they stay folded on another day. */
  folds: ReturnType<typeof useFoldedGroups>;
  /** While searching or filtering every zone is shown: a match is never hidden in a folded zone. */
  showAll: boolean;
  seats: Map<string, SeatInfo>;
  /** The location's reservation types by id (block B29): the block is filled in the type's colour (FEAT-024 P2). */
  types: Map<string, TypeInfo>;
  /** FEAT-024 P2: the turn time after a live stay, drawn as a hatched stripe (0 = none). */
  turnMinutes?: number;
  /** FEAT-024 P2: time runs down and the tables are columns (prototype matrixV). */
  vertical?: boolean;
  selectedId: string | null;
  now: number;
  canCreate: boolean;
  canMove: boolean;
  actions: MatrixActions;
  /** Moving a block to another table; its time never changes by dragging (owner of De Koncurrent, 2026-12-24). */
  move: TableMove;
}

interface Drag {
  id: string;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  active: boolean;
  minutes: number;
  tableId: string | null;
  laneKey: string;
  /** B18: a touch drag waits for the hold; until then the browser may scroll. */
  touch: boolean;
  armed: boolean;
}

/** B18: a mouse drag on empty space pans the planner. */
interface Pan {
  pointerId: number;
  x: number;
  y: number;
  left: number;
  top: number;
  moved: boolean;
}

/**
 * The time matrix (the prototype's matrix()): one lane per table, grouped by
 * zone, with a "without table" lane per zone; columns of 15 minutes. Blocks
 * are positioned by their UTC instant, so a clock change shows correctly.
 * Moving and resizing use one Pointer Events model (mouse, touch, pen): the
 * block changes only after the server accepted the change — a refused change
 * leaves it where it was (acceptance 2).
 */
export function TimeMatrix(props: Props) {
  const {
    rows,
    floor,
    day,
    window,
    zoneFilter,
    folds,
    showAll,
    seats,
    types,
    turnMinutes = 0,
    vertical = false,
    selectedId,
    now,
    canCreate,
    canMove,
    actions,
    move,
  } = props;
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const timeZone = floor.timeZone;
  // One axis model for both orientations: along time a slot is COL wide, or ROW high when vertical.
  const UNIT = vertical ? ROW : COL;
  const width = window.columns.length * UNIT;
  const leftOf = (w: MatrixWindow, at: number) => ((at - w.start) / (w.step * MINUTE)) * UNIT;
  const span = (start: number, size: number): React.CSSProperties =>
    vertical ? { top: start, height: size } : { left: start, width: size };
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const swallowClick = useRef(false);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spot = useRef({ x: 0, y: 0 });
  const frame = useRef(0);
  const overZone = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const pan = useRef<Pan | null>(null);
  const [panning, setPanning] = useState(false);

  // B18: once a touch drag is armed, the page must not scroll under the finger. A touchmove listener
  // that may cancel has to be registered by hand (React's are passive).
  useEffect(() => {
    const element = wrap.current;
    if (!element) return;
    const stopScroll = (event: TouchEvent) => {
      if (dragRef.current?.touch && dragRef.current.armed && event.cancelable) event.preventDefault();
    };
    // B18: the mouse wheel over the time bar moves through the day instead of down the tables.
    const wheel = (event: WheelEvent) => {
      if (vertical || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (!(event.target as HTMLElement).closest('.mx-head, .mx-svcrow')) return;
      event.preventDefault();
      element.scrollLeft += event.deltaY;
    };
    element.addEventListener('touchmove', stopScroll, { passive: false });
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      element.removeEventListener('touchmove', stopScroll);
      element.removeEventListener('wheel', wheel);
    };
  }, [vertical]);
  useEffect(
    () => () => {
      if (hold.current) clearTimeout(hold.current);
    },
    [],
  );

  const onPanDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !wrap.current) return;
    if ((event.target as HTMLElement).closest('.mx-blk, button, a, input, select, textarea')) return;
    pan.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: wrap.current.scrollLeft,
      top: wrap.current.scrollTop,
      moved: false,
    };
  };
  const onPanMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = pan.current;
    const element = wrap.current;
    if (!current || !element || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      current.moved = true;
      setPanning(true);
      element.setPointerCapture?.(event.pointerId);
    }
    element.scrollLeft = current.left - dx;
    element.scrollTop = current.top - dy;
  };
  const onPanEnd = () => {
    const moved = pan.current?.moved ?? false;
    pan.current = null;
    if (!moved) return;
    setPanning(false);
    // The click that ends a pan is not a click on a free slot.
    swallowClick.current = true;
    setTimeout(() => {
      swallowClick.current = false;
    }, 0);
  };

  const zones = useMemo(
    () =>
      floor.zones
        .filter((z) => !z.archived && (!zoneFilter || z.id === zoneFilter))
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [floor.zones, zoneFilter],
  );

  const byTable = useMemo(() => {
    const map = new Map<string, Reservation[]>();
    for (const r of rows) {
      const seat = r.seatId ? seats.get(r.seatId) : undefined;
      for (const tableId of seat?.tableIds ?? []) map.set(tableId, [...(map.get(tableId) ?? []), r]);
    }
    return map;
  }, [rows, seats]);

  const unassigned = useMemo(() => {
    const map = new Map<string, Reservation[][]>();
    for (const zone of zones) {
      const items = rows.filter((r) => r.seatId === null && r.zoneId === zone.id && isLive(r));
      if (items.length) map.set(zone.id, packLanes(items));
    }
    return map;
  }, [rows, zones]);

  // The zone of the reservation that is opened (or was just made) unfolds.
  const selected = selectedId ? rows.find((r) => r.id === selectedId) : undefined;
  const selectedTables = selected?.seatId ? seats.get(selected.seatId)?.tableIds : undefined;
  const selectedZones = selectedTables
    ? floor.tables.filter((tb) => selectedTables.includes(tb.id)).map((tb) => tb.zoneId)
    : selected?.zoneId
      ? [selected.zoneId]
      : [];
  const unfold = selectedZones.join(' ');
  const openZone = folds.open;
  useEffect(() => {
    for (const id of unfold.split(' ')) if (id) openZone(id);
  }, [selectedId, unfold, openZone]);
  // While a booking waits for its new table, every table is on the screen.
  const foldable = zones.length > 1 && !showAll && !move.moving;

  const services = day?.services ?? [];
  const inService = (at: number) =>
    services.some((s) => Date.parse(s.startsAt) <= at && at <= Date.parse(s.endsAt) && !s.closed);

  const closedSpans = useMemo(() => {
    const spans: [number, number][] = [];
    let from: number | null = null;
    window.columns.forEach((at, index) => {
      const closed = !inService(at);
      if (closed && from === null) from = index;
      if (!closed && from !== null) {
        spans.push([from, index]);
        from = null;
      }
    });
    if (from !== null) spans.push([from, window.columns.length]);
    return spans;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [window, services]);

  const background = (
    <>
      {now > window.start ? (
        <span className="mx-weg" style={span(0, Math.min(width, leftOf(window, now)))} aria-hidden="true" />
      ) : null}
      {closedSpans.map(([a, b]) => (
        <span key={a} className="mx-dicht" style={span(a * UNIT, (b - a) * UNIT)} aria-hidden="true" />
      ))}
    </>
  );

  // ---- pointer model ----

  const laneAt = (x: number, y: number) => {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-lane]');
    return element ? { key: element.dataset.lane!, tableId: element.dataset.table ?? null } : null;
  };

  const onPointerDown = (event: React.PointerEvent, r: Reservation, laneKey: string, tableId: string | null) => {
    if (event.button !== 0 || !canMove || !isLive(r) || move.moving) return;
    const grip = (event.target as HTMLElement).closest('[data-grip]') !== null;
    if (!grip && !move.allowed(r)) return;
    const next: Omit<Drag, 'touch' | 'armed'> = {
      id: r.id,
      mode: grip ? 'resize' : 'move',
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      minutes: r.durationMinutes,
      tableId,
      laneKey,
    };
    const touch = event.pointerType === 'touch';
    dragRef.current = { ...next, touch, armed: !touch };
    const element = event.currentTarget as HTMLElement;
    if (!touch) {
      element.setPointerCapture?.(event.pointerId);
      return;
    }
    // B18: a resting finger picks the block up; a moving one scrolls (onPointerMove lets go).
    const pointerId = event.pointerId;
    if (hold.current) clearTimeout(hold.current);
    hold.current = setTimeout(() => {
      hold.current = null;
      const current = dragRef.current;
      if (!current || current.id !== r.id) return;
      dragRef.current = { ...current, armed: true };
      element.setPointerCapture?.(pointerId);
      navigator.vibrate?.(10);
    }, HOLD_MS);
  };

  /** The table under the finger; near an edge the planner scrolls along, and a folded zone opens. */
  const follow = () => {
    const current = dragRef.current;
    if (!current?.active || current.mode !== 'move') return;
    const { x, y } = spot.current;
    const lane = laneAt(x, y);
    const next = { ...current, laneKey: lane?.key ?? '', tableId: lane?.tableId ?? null };
    if (next.laneKey !== current.laneKey) {
      dragRef.current = next;
      setDrag(next);
    }
    const zone = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-fold]')?.dataset.fold ?? null;
    if (zone !== (overZone.current?.id ?? null)) {
      if (overZone.current) clearTimeout(overZone.current.timer);
      overZone.current = zone ? { id: zone, timer: setTimeout(() => openZone(zone), ZONE_MS) } : null;
    }
  };
  const stopDrag = () => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
    if (overZone.current) clearTimeout(overZone.current.timer);
    overZone.current = null;
    cancelAnimationFrame(frame.current);
    dragRef.current = null;
    setDrag(null);
  };
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      if (overZone.current) clearTimeout(overZone.current.timer);
    },
    [],
  );

  const onPointerMove = (event: React.PointerEvent, r: Reservation) => {
    const current = dragRef.current;
    if (!current || current.id !== r.id) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (!current.active && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!current.armed) {
      // B18: the finger moved before the hold: this is a swipe, the browser scrolls.
      stopDrag();
      return;
    }
    if (current.mode === 'resize') {
      const steps = Math.round((vertical ? dy : dx) / UNIT);
      const next = {
        ...current,
        active: true,
        minutes: Math.max(window.step, r.durationMinutes + steps * window.step),
      };
      dragRef.current = next;
      setDrag(next);
      return;
    }
    spot.current = { x: event.clientX, y: event.clientY };
    if (!current.active) {
      dragRef.current = { ...current, active: true };
      setDrag(dragRef.current);
      const along = () => {
        if (edgeScroll(wrap.current, spot.current.x, spot.current.y, vertical)) follow();
        frame.current = requestAnimationFrame(along);
      };
      frame.current = requestAnimationFrame(along);
    }
    follow();
  };

  const onPointerUp = (r: Reservation) => {
    const current = dragRef.current;
    stopDrag();
    if (!current || !current.active) return;
    swallowClick.current = true;
    // A drop on another lane gives no click on the block, so the next real tap must not be lost.
    setTimeout(() => {
      swallowClick.current = false;
    }, 60);
    if (current.mode === 'resize') {
      if (current.minutes !== r.durationMinutes) actions.resize(r, current.minutes);
      return;
    }
    if (current.tableId) move.drop(r, current.tableId);
  };

  const onLaneClick = (event: React.MouseEvent<HTMLDivElement>, tableId: string | null, zoneId: string) => {
    if (swallowClick.current) {
      swallowClick.current = false;
      return;
    }
    if (move.moving) {
      if (tableId) move.pick(tableId);
      return;
    }
    if (!canCreate || (event.target as HTMLElement).closest('.mx-blk')) return;
    const box = event.currentTarget.getBoundingClientRect();
    const offset = vertical ? event.clientY - box.top : event.clientX - box.left;
    const at = snap(window, window.start + Math.floor(offset / UNIT) * window.step * MINUTE);
    actions.create(at, tableId, zoneId);
  };

  // ---- rendering ----

  const block = (r: Reservation, laneKey: string, tableId: string | null, first: boolean) => {
    const left = leftOf(window, Date.parse(r.startAt));
    const w = (r.durationMinutes / window.step) * UNIT;
    const seat = r.seatId ? seats.get(r.seatId) : undefined;
    const name = guestLabel(t, r.guest) ?? t('res.noName');
    const dragging = drag?.id === r.id && drag.active;
    const type = r.reservationTypeId ? types.get(r.reservationTypeId) : undefined;
    // ZC item 6: an open time proposal on a request.
    const proposed = openProposal(r);
    const proposal = proposed ? t('res.proposal.pill', { date: proposed.date, time: proposed.time }) : null;
    const title = [
      `${name} · ${t('res.guests', { count: r.partySize })}`,
      type?.name,
      `${r.time} (${r.durationMinutes} min) · ${seat?.label ?? t('res.noTable')}`,
      `${t(`res.booking.${r.bookingStatus}`)} · ${t(`res.visit.${r.visitStatus}`)}`,
      proposal,
      r.occasion,
      r.note,
      r.tags.join(', ') || null,
    ]
      .filter(Boolean)
      .join('\n');
    // A locked table is not moved until staff unlock it (block B18; DR-71 b).
    const movable = canMove && move.allowed(r);
    // FEAT-024 P2: live blocks in the type's colour (slate without one, amber for a walk-in).
    const kind = blockClass(r);
    const vivid = ['bev', 'arr', 'aanv', 'walk'].includes(kind);
    const fill = type ? vividColour(type.colour) : kind === 'walk' ? TYPE_WALKIN : TYPE_NONE;
    const colours = vivid ? ({ '--tc': fill, '--tt': textOn(fill) } as React.CSSProperties) : {};
    const short = w < (vertical ? 70 : 96);
    const tag = first ? topTag(r.tags) : null;
    const buffer = (turnMinutes / window.step) * UNIT;
    const icons = (
      <>
        {first && r.note?.trim() ? (
          <span className="mx-opm" title={r.note}>
            <Icon name="bubble" />
          </span>
        ) : null}
        {first ? <GiftMark r={r} /> : null}
        {first ? <Paperclip facts={infoFacts(r)} /> : null}
        {tag ? (
          <span className="btag" title={tag.name}>
            {tag.icon}
          </span>
        ) : null}
      </>
    );
    const freeAt = formatTime(
      new Date(Date.parse(r.startAt) + (r.durationMinutes + turnMinutes) * MINUTE),
      locale,
      timeZone,
    );
    return (
      <Fragment key={`${r.id}-${laneKey}`}>
        {buffer > 2 && isLive(r) && !dragging ? (
          <span
            className="mx-buf"
            style={span(left + w - 1, buffer)}
            title={t('res.matrix.turn', { minutes: turnMinutes, time: freeAt })}
            aria-hidden="true"
          />
        ) : null}
        <button
          type="button"
          className={`mx-blk ${kind}${vivid ? ' fel' : ''}${short ? ' kort' : ''}${r.id === selectedId ? ' sel' : ''}${seat?.kind === 'combination' ? ' combo' : ''}${dragging && drag?.mode === 'move' ? ' dragging' : ''}${dragging && drag?.mode === 'resize' ? ' resizing' : ''}${movable ? '' : ' still'}${r.assignment?.state === 'provisional' ? ' prov' : ''}${r.assignment?.locked ? ' locked' : ''}`}
          style={{
            ...colours,
            ...span(
              left,
              Math.max(
                vertical ? 30 : 26,
                (dragging && drag?.mode === 'resize' ? (drag.minutes / window.step) * UNIT : w) - 2,
              ),
            ),
          }}
          title={title}
          aria-description={`${t(`res.booking.${r.bookingStatus}`)} · ${t(`res.visit.${r.visitStatus}`)}`}
          aria-label={`${name}, ${r.time}, ${t('res.guests', { count: r.partySize })}${type ? `, ${type.name}` : ''}${proposal ? `, ${proposal}` : ''}${hasAdditionalInfo(infoFacts(r)) ? `, ${infoLabel(t, i18n.resolvedLanguage ?? 'nl', infoFacts(r))}` : ''}${r.hasExperience ? `, ${t(r.experienceIssued ? 'bx.mark.issued' : 'bx.mark.open')}` : ''}${r.assignment?.locked ? `, ${t('assignment.locked')}` : r.assignment?.state === 'provisional' ? `, ${t('assignment.provisional')}` : ''}`}
          onClick={() => {
            if (swallowClick.current) {
              swallowClick.current = false;
              return;
            }
            // While a booking waits for a table, a tap on a block means its table (the lane hears it).
            if (!move.moving) actions.open(r.id);
          }}
          onPointerDown={(event) => onPointerDown(event, r, laneKey, tableId)}
          onPointerMove={(event) => onPointerMove(event, r)}
          onPointerUp={() => onPointerUp(r)}
          onPointerCancel={stopDrag}
        >
          {type && !vivid ? <span className="mx-type" style={{ background: type.colour }} aria-hidden="true" /> : null}
          <span className="pax">{r.partySize}</span>
          <span className="nm">{first ? name : `↔ ${name}`}</span>
          {first && !short && r.offerName ? <span className="bar-arr">{r.offerName.split('·')[0]!.trim()}</span> : null}
          {first && w >= (vertical ? 120 : 170) ? <ProposalBadge reservation={r} /> : null}
          {vertical ? <span className="mxv-ic">{icons}</span> : icons}
          {r.assignment?.locked ? <Icon name="lock" /> : null}
          {movable ? <span className="mx-grip" data-grip="1" aria-hidden="true" /> : null}
        </button>
      </Fragment>
    );
  };

  const carried = drag?.active && drag.mode === 'move' ? rows.find((x) => x.id === drag.id) : move.moving;
  const marks = (tableId: string) =>
    `${move.mark(carried, tableId)}${drag?.active && drag.tableId === tableId ? ' mv-hot' : ''}`;

  const ghost = (laneKey: string) => {
    if (!drag?.active || drag.mode !== 'move' || drag.laneKey !== laneKey) return null;
    const r = rows.find((x) => x.id === drag.id);
    if (!r) return null;
    return (
      <span
        className="mx-ghost"
        style={span(leftOf(window, Date.parse(r.startAt)), (r.durationMinutes / window.step) * UNIT - 2)}
        aria-hidden="true"
      >
        {drag.tableId
          ? t('res.move.at', { table: seats.get(drag.tableId)?.label ?? '', state: move.says(r, drag.tableId) })
          : null}
      </span>
    );
  };

  const head = window.columns.map((at) => {
    const label = formatTime(new Date(at), locale, timeZone);
    const minute = label.slice(3);
    const hour = minute === '00';
    const className = `mx-th${hour ? ' uur' : ''}${inService(at) ? '' : ' dicht'}${at + window.step * MINUTE <= now ? ' weg' : ''}`;
    // FEAT-023: a time inside a service, not past, starts a new reservation at that time (prototype GB-QUICK).
    if (canCreate && inService(at) && at + window.step * MINUTE > now) {
      return (
        <button
          key={at}
          type="button"
          className={`${className} mx-th-new`}
          title={t('res.quick.newAt', { time: label })}
          aria-label={t('res.quick.newAt', { time: label })}
          onClick={() => actions.create(at, null, null)}
        >
          <b>{hour ? label : minute === '30' ? minute : ''}</b>
        </button>
      );
    }
    return (
      <div key={at} className={className}>
        <b>{hour ? label : minute === '30' ? minute : ''}</b>
      </div>
    );
  });

  const nowLeft = TAB + leftOf(window, now);
  const showNow = now >= window.start && now <= window.end;

  if (vertical) {
    // FEAT-024 P2 (prototype matrixV): one column per table, zone names over the first table of a zone.
    const columns = zones.flatMap((zone) =>
      floor.tables
        .filter((tb) => tb.zoneId === zone.id && !tb.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, undefined, { numeric: true }))
        .map((table, index) => ({ zone, table, zstart: index === 0 })),
    );
    const viewport = typeof globalThis.innerWidth === 'number' ? globalThis.innerWidth : 1024;
    const colW = Math.max(76, Math.min(132, Math.floor((viewport - 260) / Math.max(1, columns.length))));
    return (
      <>
        <div className="mx-wrap" ref={wrap} aria-label={t('res.matrix.label')} role="region" tabIndex={0}>
          <div className="mx v" style={{ '--mxv-col': `${colW}px`, '--mxv-row': `${ROW}px` } as React.CSSProperties}>
            <div className="mxv-head">
              <div className="mxv-corner">{t('res.matrix.time')}</div>
              {columns.map(({ zone, table, zstart }) => (
                <div
                  key={table.id}
                  className={`mxv-th${zstart ? ' zstart' : ''}${selectedTables?.includes(table.id) ? ' mark' : ''}`}
                >
                  <small title={zstart ? zone.name : undefined} aria-hidden={zstart ? undefined : true}>
                    {zstart ? zone.name : '\u00a0'}
                  </small>
                  <b>{table.label}</b>
                  <span className="cap">{t('res.matrix.seatsShort', { count: table.seats })}</span>
                </div>
              ))}
            </div>
            <div className="mxv-body">
              <div className="mxv-times">
                {window.columns.map((at) => {
                  const label = formatTime(new Date(at), locale, timeZone);
                  const minute = label.slice(3);
                  return (
                    <div
                      key={at}
                      className={`mxv-t${minute === '00' ? ' uur' : ''}${inService(at) ? '' : ' dicht'}${at + window.step * MINUTE <= now ? ' weg' : ''}`}
                    >
                      {minute === '00' || minute === '30' ? label : ''}
                    </div>
                  );
                })}
              </div>
              {columns.map(({ zone, table, zstart }) => {
                const laneKey = `t:${table.id}`;
                return (
                  <div
                    key={table.id}
                    className={`mx-lane${canCreate ? ' free' : ''}${zstart ? ' zstart' : ''}${selectedTables?.includes(table.id) ? ' markrow' : ''}${marks(table.id)}`}
                    style={{ height: width }}
                    data-lane={laneKey}
                    data-table={table.id}
                    aria-label={t('res.matrix.lane', { table: table.label, seats: table.seats })}
                    onClick={(event) => onLaneClick(event, table.id, zone.id)}
                  >
                    {background}
                    {(byTable.get(table.id) ?? []).map((r) => {
                      const seat = seats.get(r.seatId!);
                      return block(r, laneKey, table.id, !seat || seat.tableIds[0] === table.id);
                    })}
                    {ghost(laneKey)}
                  </div>
                );
              })}
              {showNow ? (
                <div className="mx-now" style={{ top: leftOf(window, now) }}>
                  <b>{formatTime(new Date(now), locale, timeZone)}</b>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div
        className={`mx-wrap${panning ? ' panning' : ''}`}
        ref={wrap}
        aria-label={t('res.matrix.label')}
        role="region"
        tabIndex={0}
        onPointerDown={onPanDown}
        onPointerMove={onPanMove}
        onPointerUp={onPanEnd}
        onPointerCancel={onPanEnd}
      >
        <div className="mx" style={{ width: TAB + width }}>
          <div className="mx-head">
            <div className="mx-corner">
              <b>{t('res.matrix.table')}</b>
              <small>{t('res.matrix.seats')}</small>
            </div>
            <div className="mx-headlane" style={{ width }}>
              {head}
            </div>
          </div>
          <div className="mx-svcrow" style={{ overflow: 'visible' }}>
            <div className="mx-corner sub" />
            <div className="mx-svclane" style={{ width }}>
              {services.map((s) => {
                const a = Math.max(window.start, Date.parse(s.startsAt));
                const b = Math.min(window.end, Date.parse(s.endsAt));
                return (
                  <div
                    key={s.serviceKey}
                    className="mx-svc"
                    style={{ left: leftOf(window, a), width: Math.max(0, leftOf(window, b) - leftOf(window, a)) }}
                  >
                    {s.name} · {s.startTime}–{s.endTime}
                    {s.crossesMidnight ? ' (+1)' : ''}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mx-body">
            {zones.map((zone) => {
              const tables = floor.tables
                .filter((tb) => tb.zoneId === zone.id && !tb.archived)
                .sort(
                  (a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, undefined, { numeric: true }),
                );
              const lanes = unassigned.get(zone.id) ?? [];
              const open = !foldable || folds.isOpen(zone.id);
              return (
                <Fragment key={zone.id}>
                  {/* The whole bar folds; the button in it is there for the keyboard and its click reaches the bar. */}
                  <div
                    className={`mx-zone${foldable ? ' foldable' : ''}`}
                    data-fold={foldable && !open ? zone.id : undefined}
                    style={{ width: TAB + width }}
                    onClick={foldable ? () => folds.toggle(zone.id) : undefined}
                  >
                    <span className="mx-zone-in">
                      {foldable ? (
                        <button type="button" className="mx-fold" aria-expanded={open}>
                          <b>{zone.name}</b>
                        </button>
                      ) : (
                        <b>{zone.name}</b>
                      )}
                      <span className="ink3">
                        {t('res.matrix.zoneInfo', {
                          tables: tables.length,
                          seats: tables.reduce((sum, tb) => sum + tb.seats, 0),
                        })}
                        {' · '}
                        {t('res.matrix.inUse', {
                          count: tables.filter((tb) => (byTable.get(tb.id) ?? []).some((r) => isLive(r))).length,
                        })}
                      </span>
                    </span>
                  </div>
                  {(open ? tables : []).map((table) => {
                    const laneKey = `t:${table.id}`;
                    const items = byTable.get(table.id) ?? [];
                    return (
                      <div key={table.id} className="mx-row">
                        <div className="mx-tab">
                          <b>{table.label}</b>
                          <span className="cap">{table.seats}</span>
                        </div>
                        <div
                          className={`mx-lane${canCreate ? ' free' : ''}${marks(table.id)}`}
                          style={{ width }}
                          data-lane={laneKey}
                          data-table={table.id}
                          aria-label={t('res.matrix.lane', { table: table.label, seats: table.seats })}
                          onClick={(event) => onLaneClick(event, table.id, zone.id)}
                        >
                          {background}
                          {items.map((r) => {
                            const seat = seats.get(r.seatId!);
                            const first = !seat || seat.tableIds[0] === table.id;
                            return block(r, laneKey, table.id, first);
                          })}
                          {ghost(laneKey)}
                        </div>
                      </div>
                    );
                  })}
                  {(open ? lanes : []).map((items, index) => {
                    const laneKey = `z:${zone.id}:${index}`;
                    return (
                      <div key={laneKey} className="mx-row">
                        <div className="mx-tab unassigned">
                          <b>{index === 0 ? t('res.matrix.unassigned') : ''}</b>
                        </div>
                        <div className="mx-lane" style={{ width }} data-lane={laneKey}>
                          {background}
                          {items.map((r) => block(r, laneKey, null, true))}
                          {ghost(laneKey)}
                        </div>
                      </div>
                    );
                  })}
                </Fragment>
              );
            })}
            {showNow ? (
              <div className="mx-now" style={{ left: nowLeft }}>
                <b>{formatTime(new Date(now), locale, timeZone)}</b>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
