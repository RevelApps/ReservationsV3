import type { Floor, FloorPlanSet, Locale, Reservation, ReservationType } from '@guestit/contracts';
import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { formatTime } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { bookingColour } from '../reservations/block-colour';
import { guestLabel } from '../reservations/labels';
import { isLive, type SeatInfo } from '../reservations/model';
import type { TableMove, useCardDrag } from '../reservations/useTableMove';
import { bandColour, type DrawnTable, drawTables, PlanDecor, type Stage } from './plan-drawing';
import { type PlanState, planStates, withoutTable } from './plan-state';

const MINUTE = 60_000;
const start = (r: Reservation) => Date.parse(r.startAt);
const colourOf = (r: Reservation, types: readonly ReservationType[]) => bandColour(bookingColour(r, types));
const end = (r: Reservation) => start(r) + r.durationMinutes * MINUTE;

/** The size of the drawing on the screen, followed as the window or the panel beside it changes. */
function useStage() {
  const [size, setSize] = useState<Stage>({ width: 0, height: 0 });
  const [element, ref] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { ref, size };
}

export interface FloorPlanViewProps {
  drawing: FloorPlanSet;
  planId: string | null;
  floor: Floor;
  rows: readonly Reservation[];
  seats: Map<string, SeatInfo>;
  types: readonly ReservationType[];
  moment: number;
  /** The plan shows the present: whoever is at the table keeps it. */
  live: boolean;
  move: TableMove;
  cards: ReturnType<typeof useCardDrag>;
  canCreate: boolean;
  looseOpen: boolean;
  onOpen: (r: Reservation) => void;
  onNew: (tableId: string) => void;
  /** Sets the time to this booking. */
  onTime: (r: Reservation) => void;
  onMove: (r: Reservation) => void;
}

/**
 * The drawn floor plan (FEAT-041; register DR-208): every table where it
 * stands, with a band in the colour of the reservation type. Hold a guest and
 * drag them to another table; the rules, the question and Undo are those of
 * `useTableMove`. While a guest is carried the plan shows the time of that
 * booking, so a table says whether it is free then.
 */
export function FloorPlanView(props: FloorPlanViewProps) {
  const { drawing, floor, rows, seats, types, moment, move, cards } = props;
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const { ref, size } = useStage();
  const [openId, setOpenId] = useState<string | null>(null);
  const plan = drawing.plans.find((p) => p.id === props.planId) ?? drawing.plans[0];

  const marked = cards.carried ?? move.moving;
  const at = marked && !(start(marked) <= moment && moment < end(marked)) ? start(marked) : moment;
  const live = props.live && at === moment;
  const states = useMemo(() => planStates(floor, rows, seats, at, live), [floor, rows, seats, at, live]);
  const tables = useMemo(() => new Map(floor.tables.map((table) => [table.id, table])), [floor]);
  const drawn = useMemo(
    () => (plan ? drawTables(plan, new Map(floor.tables.map((table) => [table.id, table.seats])), size) : []),
    [plan, floor, size],
  );
  const clock = useCallback(
    (instant: number) => formatTime(new Date(instant), locale, location.timezone),
    [locale, location.timezone],
  );
  const nameOf = (r: Reservation) =>
    guestLabel(t, r.guest) ?? (r.source === 'walkin' ? t('walkin.name') : t('res.noName'));

  const busy = marked !== null;
  const openTable = openId && !busy ? tables.get(openId) : undefined;
  const openAt = drawn.find((d) => d.tableId === openId);
  useEffect(() => {
    if (!openId) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenId(null);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [openId]);

  if (!plan) return null;

  const table = (state: PlanState, box?: DrawnTable) => {
    const { shown, leaving, next, block } = state;
    const { id, label } = state.table;
    const other = leaving ?? (next && next !== shown ? next : null);
    const colour = shown ? colourOf(shown, types) : undefined;
    const says = shown
      ? t('floorPlan.tableTaken', {
          table: label,
          name: nameOf(shown),
          count: shown.partySize,
          from: shown.time,
          until: clock(end(shown)),
        })
      : block
        ? t('floor.tileBlocked', { table: label, reason: t(`settings.blocks.reasons.${block.reason}`) })
        : t('floor.tileFree', { table: label });
    const tap = () => {
      if (move.moving) move.pick(id);
      else setOpenId(openId === id ? null : id);
    };
    return (
      <div
        key={id}
        className={
          `fp-table${box?.round ? ' round' : ''}${box ? '' : ' loose'}` +
          `${shown ? ' taken' : block ? ' blocked' : ''}${openId === id ? ' open' : ''}` +
          `${move.mark(marked, id)}${cards.over === id ? ' mv-hot' : ''}`
        }
        data-table={id}
        data-label={label}
        style={
          {
            ...(box ? { left: box.left, top: box.top, width: box.width, height: box.height } : undefined),
            '--tc': colour,
          } as CSSProperties
        }
        onPointerDown={(event) => cards.down(event, shown ?? next)}
      >
        {box?.chairs.map((chair, i) => (
          <i
            key={i}
            className="fp-chair"
            aria-hidden="true"
            style={{ left: `${chair.x}%`, top: `${chair.y}%`, '--turn': `${chair.turn}deg` } as CSSProperties}
          />
        ))}
        <button type="button" className="fp-top" aria-label={says} onClick={tap}>
          <span className="fp-head">
            <b>{label}</b>
            {busy ? null : (
              <span>
                <Icon name="user" />
                {shown ? shown.partySize : state.table.seats}
              </span>
            )}
          </span>
          {busy ? (
            <span className="mv-why">{move.says(marked, id)}</span>
          ) : shown ? (
            <>
              <span className="fp-band">{nameOf(shown)}</span>
              <span className="fp-when">
                {shown.time}
                <span className="until">–{clock(end(shown))}</span>
              </span>
            </>
          ) : block ? (
            <span className="fp-when">{t('phone.tiles.blocked')}</span>
          ) : null}
        </button>
        {!busy && live && state.current ? (
          <span className="fp-here" title={t('phone.tiles.seated')}>
            <Icon name="user" />
          </span>
        ) : null}
        {/* Hidden instead of taken away: a finger that carries the next guest started on this button. */}
        <button
          type="button"
          className={`fp-chip${leaving ? ' leaving' : ''}`}
          hidden={busy || !other}
          aria-label={
            other
              ? t(leaving ? 'floorPlan.showLeaving' : 'floorPlan.showNext', {
                  name: nameOf(other),
                  time: leaving ? clock(end(other)) : other.time,
                })
              : undefined
          }
          onPointerDown={(event) => {
            event.stopPropagation();
            cards.down(event, other);
          }}
          onClick={() => (other ? props.onTime(other) : undefined)}
        >
          <i>{other ? (leaving ? t('phone.tiles.until', { time: clock(end(other)) }) : other.time) : null}</i>
        </button>
      </div>
    );
  };

  const unseated = props.looseOpen ? withoutTable(rows) : [];
  const undrawn = drawing.unplacedTableIds.flatMap((id) => states.get(id) ?? []);

  return (
    <div className={`fp${busy ? ' busy' : ''}`}>
      <div className="fp-work">
        <div
          className="fp-room"
          ref={ref}
          role="group"
          aria-label={t('floorPlan.label', { plan: plan.name })}
          style={{ background: plan.backgroundColour ?? undefined }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setOpenId(null);
          }}
        >
          <PlanDecor plan={plan} />
          {drawn.map((box) => {
            const state = states.get(box.tableId);
            return state ? table(state, box) : null;
          })}
          {openTable && openAt ? (
            <TableCard
              label={openTable.label}
              seats={openTable.seats}
              box={openAt}
              stage={size}
              rows={rows
                .filter((r) => isLive(r) && r.seatId && (seats.get(r.seatId)?.tableIds ?? []).includes(openTable.id))
                .sort((a, b) => start(a) - start(b))}
              shown={states.get(openTable.id)?.shown ?? null}
              types={types}
              clock={clock}
              nameOf={nameOf}
              canMove={move.allowed}
              onClose={() => setOpenId(null)}
              onOpen={(r) => {
                setOpenId(null);
                props.onOpen(r);
              }}
              onMove={(r) => {
                setOpenId(null);
                props.onMove(r);
              }}
              onNew={
                props.canCreate
                  ? () => {
                      setOpenId(null);
                      props.onNew(openTable.id);
                    }
                  : undefined
              }
            />
          ) : null}
        </div>
        {props.looseOpen ? (
          <aside className={`fp-list${cards.carried ? ' quiet' : ''}`} aria-label={t('floorPlan.withoutTable')}>
            {unseated.length === 0 ? <p>{t('floorPlan.allSeated')}</p> : null}
            {unseated.map((r) => (
              <button
                key={r.id}
                type="button"
                className="fp-row"
                style={{ '--tc': colourOf(r, types) } as CSSProperties}
                onPointerDown={(event) => cards.down(event, r)}
                onClick={() => (move.allowed(r) ? props.onMove(r) : props.onOpen(r))}
              >
                <span>{r.time}</span>
                <b>{nameOf(r)}</b>
                <span>
                  <Icon name="user" /> {r.partySize}
                </span>
              </button>
            ))}
          </aside>
        ) : null}
      </div>
      {undrawn.length ? (
        <div className="fp-undrawn" role="group" aria-label={t('floorPlan.notDrawn')}>
          <span>{t('floorPlan.notDrawn')}</span>
          {undrawn.map((state) => table(state))}
        </div>
      ) : null}
    </div>
  );
}

const CARD_WIDTH = 332;

/** All bookings of one table that day: open one, move one, or make a new one there. */
function TableCard(props: {
  label: string;
  seats: number;
  box: DrawnTable;
  stage: Stage;
  rows: Reservation[];
  shown: Reservation | null;
  types: readonly ReservationType[];
  clock: (instant: number) => string;
  nameOf: (r: Reservation) => string;
  canMove: (r: Reservation) => boolean;
  onClose: () => void;
  onOpen: (r: Reservation) => void;
  onMove: (r: Reservation) => void;
  onNew?: () => void;
}) {
  const { t } = useTranslation();
  const { box, stage, rows, shown, types } = props;
  const [height, setHeight] = useState(200);
  const right = box.left + box.width / 2 + 20;
  const left = right + CARD_WIDTH < stage.width - 8 ? right : Math.max(8, box.left - box.width / 2 - 20 - CARD_WIDTH);
  const top = Math.min(Math.max(8, box.top - height / 2), Math.max(8, stage.height - height - 8));
  return (
    <div
      ref={(node) => {
        if (node && node.offsetHeight !== height) setHeight(node.offsetHeight);
      }}
      className="fp-card"
      role="dialog"
      aria-label={t('floorPlan.table', { table: props.label })}
      style={{ left, top, width: CARD_WIDTH }}
    >
      <div className="fp-cardhead">
        <b>{t('floorPlan.table', { table: props.label })}</b>
        <span>{t('floorPlan.seats', { count: props.seats })}</span>
        <button type="button" aria-label={t('common.close')} onClick={props.onClose}>
          <Icon name="x" />
        </button>
      </div>
      {rows.length === 0 ? <p>{t('floorPlan.freeAllDay')}</p> : null}
      {rows.map((r) => {
        const type = types.find((x) => x.id === r.reservationTypeId);
        return (
          <div
            key={r.id}
            className={`fp-cardrow${r === shown ? ' on' : ''}`}
            style={{ '--tc': colourOf(r, types) } as CSSProperties}
          >
            <button type="button" className="fp-who" onClick={() => props.onOpen(r)}>
              <span>
                {r.time}–{props.clock(end(r))}
              </span>
              <b>{props.nameOf(r)}</b>
              <span>
                {t('res.guests', { count: r.partySize })}
                {type ? ` · ${type.name}` : ''}
              </span>
            </button>
            {props.canMove(r) ? (
              <button type="button" className="btn-secondary" onClick={() => props.onMove(r)}>
                {t('res.move.button')}
              </button>
            ) : null}
          </div>
        );
      })}
      {props.onNew ? (
        <button type="button" className="btn-secondary fp-new" onClick={props.onNew}>
          <Icon name="plus" /> {t('res.new')}
        </button>
      ) : null}
    </div>
  );
}
