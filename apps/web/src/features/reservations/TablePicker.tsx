import type { FeasibleDraftList, Floor, SeatChoice, UpdateReservationRequest } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { type SeatInfo, seatChoices } from './model';
import { useScope } from './queries';

export type OnPurpose = NonNullable<UpdateReservationRequest['patch']['override']>;

/** The moment and party tables are sought for. */
export interface Wanted {
  date: string;
  time: string;
  party: number;
  durationMinutes?: number | null;
  /** The type of a new booking: its zones limit the tables. */
  reservationTypeId?: string | null;
  /** The saved booking: its own tables count as free, and its own type and table requirements apply. */
  reservationId?: string;
}

/** The tables staff chose for a party, whether they are large enough or not. */
export interface TableChoice {
  seat: Extract<SeatChoice, { type: 'table' | 'tables' }>;
  label: string;
  override: OnPurpose;
  /** The party they were chosen for. */
  party: number;
  /** The tables as one seat. */
  group: SeatInfo;
}

/** What a table chosen on purpose waives for who may override rules: a saved booking keeps its time. */
const RULES_WAIVED: OnPurpose['codes'] = [
  'too-small',
  'outside-service',
  'arrival-cap',
  'service-cap',
  'type-day',
  'type-time',
  'type-period',
  'type-zone',
  'service-zone',
];

/**
 * The override of tables staff choose on purpose (DR-207, DR-210); the reason is written for them. `rules`: a saved
 * booking and a person with `reservation.overbook`. Everybody else waives the size of the table only.
 */
export const onPurpose = (t: TFunction, party: number, table: string, rules: boolean): OnPurpose => ({
  codes: rules ? RULES_WAIVED : ['too-small'],
  reason: t('res.pick.reason', { party, table }),
});

/**
 * DR-210: a party larger than every table of a zone may wait there for its tables; any other needs nothing. Tables that
 * are not for guests online do not count here: for a booking of the widget the server leaves them out too.
 */
export const withoutTable = (
  t: TFunction,
  party: number,
  zoneId: string | null | undefined,
  floor: Floor | undefined,
): OnPurpose | undefined => {
  const online = new Set(
    [...(floor?.tables ?? []), ...(floor?.combinations ?? [])].filter((s) => s.onlineBookable).map((s) => s.id),
  );
  const fits = seatChoices(floor, party).some(
    (s) => s.zoneId === zoneId && [s.id, ...s.tableIds].every((x) => online.has(x)),
  );
  return fits ? undefined : { codes: ['too-small'], reason: t('res.pick.reasonLater', { party }) };
};

/** Two overrides as one: the codes of both, and what staff typed (`first`) before what was written for them. */
export const bothOverrides = (first?: OnPurpose, second?: OnPurpose): OnPurpose | undefined =>
  first && second
    ? {
        codes: [...new Set([...first.codes, ...second.codes])],
        reason: `${first.reason} · ${second.reason}`.slice(0, 500),
      }
    : (first ?? second);

/** Whether a choice still holds for a party of this size; a larger one is asked again. */
export const holdsFor = (choice: TableChoice, party: number) => Math.max(choice.party, choice.group.seats) >= party;

type FloorTable = Floor['tables'][number];
type Unavailable = NonNullable<FeasibleDraftList['unavailable']>[number]['reason'];

/** What the server says of the tables at that moment: which are free, and the best seat that fits. */
export function useTableStates(wanted: Wanted | null) {
  const scope = useScope();
  const { data } = useQuery({
    queryKey: ['reservations', scope.locationId, 'table-states', wanted],
    queryFn: () =>
      api.feasibleDraft(scope, {
        date: wanted!.date,
        time: wanted!.time,
        partySize: wanted!.party,
        ...(wanted!.durationMinutes ? { durationMinutes: wanted!.durationMinutes } : {}),
        ...(wanted!.reservationTypeId ? { reservationTypeId: wanted!.reservationTypeId } : {}),
        ...(wanted!.reservationId ? { reservationId: wanted!.reservationId } : {}),
        anySize: true,
      }),
    enabled: wanted !== null,
    staleTime: 10_000,
  });
  const free = new Set(data?.items.filter((s) => s.type === 'table').map((s) => s.id));
  const taken = new Map(data?.unavailable?.map((x) => [x.id, x.reason]));
  return {
    /** Whether any table is free, large enough or not; undefined while that is not known yet. */
    anyFree: data ? free.size > 0 : undefined,
    best: data?.items.find((s) => s.best),
    /** Null: free, or not known yet; the server checks again on save. */
    stateOf: (tableId: string): Unavailable | null =>
      !data || free.has(tableId) ? null : (taken.get(tableId) ?? 'other'),
  };
}

const byLabel = (a: { label: string }, b: { label: string }) =>
  a.label.localeCompare(b.label, undefined, { numeric: true });

/** One table as itself, more of them as one seat; a combination that exists has the seats the restaurant gave it. */
function groupOf(floor: Floor, tables: readonly FloorTable[]): SeatInfo {
  const first = tables[0]!;
  const tableIds = tables.map((x) => x.id);
  if (tables.length === 1)
    return { id: first.id, kind: 'table', label: first.label, seats: first.seats, zoneId: first.zoneId, tableIds };
  const known = floor.combinations.find(
    (c) => !c.archived && c.tableIds.length === tableIds.length && c.tableIds.every((x) => tableIds.includes(x)),
  );
  return {
    id: known?.id ?? '',
    kind: 'combination',
    label: tables.map((x) => x.label).join(' + '),
    seats: known?.seats ?? tables.reduce((sum, x) => sum + x.seats, 0),
    zoneId: first.zoneId,
    tableIds,
  };
}

/** The server puts no more tables than this together (JoinedTables). */
const MOST = 20;

interface Props {
  /** Who the tables are for. */
  name: string;
  wanted: Wanted;
  floor: Floor | undefined;
  /** The tables that are on when it opens: the booking's own, or the one that was tapped. */
  start?: readonly string[];
  /** The zone shown first while no table is on. */
  zoneId?: string | null;
  /** This person may override rules (see `onPurpose`). */
  rules: boolean;
  onChoose: (choice: TableChoice) => void;
  /** A new booking may also be saved without a table. */
  onLater?: () => void;
  onClose: () => void;
}

/**
 * Every table of the restaurant as a tile (owner of De Koncurrent, 2026-12-25; DR-210): tap one or more, "Assign",
 * done. A table that is too small is no question, a table in use cannot be tapped, and what fits best is proposed
 * already. Tables together are of one zone: a tap in another zone starts again there. Nothing on it moves.
 */
export function TablePicker({ name, wanted, floor, start, zoneId, rules, onChoose, onLater, onClose }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const { stateOf, best } = useTableStates(wanted);
  const [picked, setPicked] = useState<readonly string[]>(start ?? []);

  const live = (floor?.tables ?? []).filter((x) => !x.archived);
  const byId = new Map(live.map((x) => [x.id, x]));
  const own = picked.filter((x) => byId.has(x) && !stateOf(x));
  const proposed = best ? (floor?.combinations.find((c) => c.id === best.id)?.tableIds ?? [best.id]) : [];
  const on = own.length ? own : proposed.filter((x) => byId.has(x));
  const group = floor && on.length ? groupOf(floor, on.map((x) => byId.get(x)!).sort(byLabel)) : null;

  const [firstZone] = useState(() => byId.get(start?.[0] ?? '')?.zoneId ?? zoneId);
  const zones = (floor?.zones ?? [])
    .filter((z) => !z.archived && live.some((x) => x.zoneId === z.id))
    .sort((a, b) => Number(b.id === firstZone) - Number(a.id === firstZone) || a.sortOrder - b.sortOrder);

  const tap = (table: FloorTable) => {
    const here = own.filter((x) => byId.get(x)!.zoneId === table.zoneId);
    if (here.includes(table.id)) setPicked(here.filter((x) => x !== table.id));
    else if (here.length < MOST) setPicked([...here, table.id]);
  };
  const assign = () => {
    if (!group) return;
    onChoose({
      seat: group.kind === 'table' ? { type: 'table', id: group.id } : { type: 'tables', ids: group.tableIds },
      label: group.label,
      override: onPurpose(t, wanted.party, group.label, rules && wanted.reservationId !== undefined),
      party: wanted.party,
      group,
    });
  };

  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    // Before the panel underneath hears it: Escape closes this list only.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close.current();
      } else if (event.key === 'Tab') {
        const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
        const edge = event.shiftKey ? stops[0] : stops.at(-1);
        const at = document.activeElement;
        if (at === edge || at === dialog.current || !dialog.current?.contains(at)) {
          event.preventDefault();
          (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div className="tp-wrap">
      <div className="tp-back" aria-hidden="true" onClick={onClose} />
      <div ref={dialog} className="tp" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1}>
        <div className="tp-top">
          <div>
            <h2 id={`${id}-title`}>{t('res.pick.title')}</h2>
            <p>
              {name ? `${name}, ` : ''}
              {t('res.guests', { count: wanted.party })}
            </p>
          </div>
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
        <div className="tp-list">
          {zones.map((zone) => (
            <div key={zone.id} role="group" aria-labelledby={`${id}-${zone.id}`}>
              <h3 id={`${id}-${zone.id}`}>{zone.name}</h3>
              <div className="tp-tiles">
                {live
                  .filter((x) => x.zoneId === zone.id)
                  .sort((a, b) => a.sortOrder - b.sortOrder || byLabel(a, b))
                  .map((table) => {
                    const state = stateOf(table.id);
                    const says = state ? t(`res.pick.state.${state}`) : t('res.field.seatSize', { count: table.seats });
                    return (
                      <button
                        key={table.id}
                        type="button"
                        className={`tp-tile${!own.length && on.includes(table.id) ? ' best' : ''}`}
                        aria-pressed={own.includes(table.id)}
                        aria-label={t('res.move.at', { table: table.label, state: says })}
                        disabled={state !== null}
                        onClick={() => tap(table)}
                      >
                        <b>{table.label}</b>
                        <span>{says}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </div>
        <div className="tp-foot">
          <p aria-live="polite">
            <b>
              {!group ? t('res.pick.none') : own.length ? group.label : t('res.pick.best', { tables: group.label })}
            </b>
            <span className={group && group.seats >= wanted.party ? 'ok' : ''}>
              {t('res.pick.sum', { seats: group?.seats ?? 0, party: wanted.party })}
            </span>
          </p>
          <div>
            {onLater ? (
              <button type="button" className="btn-secondary" onClick={onLater}>
                {t('res.quick.later')}
              </button>
            ) : null}
            <button type="button" className="btn-primary" disabled={!group} onClick={assign}>
              {t('res.pick.save')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** "+" beside the table of a booking (owner of De Koncurrent, 2026-12-24): every table, with this one on. */
export function PickButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="tp-add"
      aria-label={t('res.pick.title')}
      title={t('res.pick.title')}
      onClick={onClick}
    >
      <Icon name="plus" />
    </button>
  );
}
