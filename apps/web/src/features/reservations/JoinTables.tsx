import type { FeasibleSeat, SeatChoice, UpdateReservationRequest } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import type { SeatInfo } from './model';
import { useScope } from './queries';

export type OnPurpose = NonNullable<UpdateReservationRequest['patch']['override']>;

/** The moment and party a table is sought for. */
export interface Wanted {
  date: string;
  time: string;
  party: number;
  durationMinutes?: number | null;
  /** The saved booking: its own tables count as free. */
  reservationId?: string;
}

export interface JoinChoice {
  seat: Extract<SeatChoice, { type: 'table' | 'combination' | 'tables' }>;
  label: string;
  override: OnPurpose;
  /** The tables as one seat: what the next "+" adds to. */
  group: SeatInfo;
}

/** What only a table chosen on purpose waives; a saved booking keeps its time, so its time is not judged again. */
const SAVED_WAIVED: OnPurpose['codes'] = [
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

/** The override of a table staff choose on purpose (DR-207); the reason is written for them. */
export const onPurpose = (t: TFunction, party: number, table: string, saved: boolean): OnPurpose => ({
  codes: saved ? SAVED_WAIVED : ['too-small'],
  reason: t('res.join.reason', { party, table }),
});

/** Every free table at that moment, whatever its size: what staff may put together (DR-207). */
export function useFreeTables(wanted: Wanted | null): { tables: FeasibleSeat[]; loading: boolean } {
  const scope = useScope();
  const found = useQuery({
    queryKey: ['reservations', scope.locationId, 'free-tables', wanted],
    queryFn: () =>
      api.feasibleDraft(scope, {
        date: wanted!.date,
        time: wanted!.time,
        partySize: wanted!.party,
        ...(wanted!.durationMinutes ? { durationMinutes: wanted!.durationMinutes } : {}),
        ...(wanted!.reservationId ? { reservationId: wanted!.reservationId } : {}),
        anySize: true,
      }),
    enabled: wanted !== null,
    staleTime: 10_000,
  });
  const tables = (found.data?.items ?? [])
    .filter((s) => s.type === 'table')
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  return { tables, loading: found.isPending && wanted !== null };
}

/** The tables of `group`, chosen on purpose: one table as itself, more as a combination the server keeps. */
const choiceOf = (t: TFunction, group: SeatInfo, { party, reservationId }: Wanted): JoinChoice => ({
  seat: group.id ? { type: group.kind, id: group.id } : { type: 'tables', ids: group.tableIds },
  label: group.label,
  override: onPurpose(t, party, group.label, reservationId !== undefined),
  group,
});

const withTable = (group: SeatInfo, table: FeasibleSeat): SeatInfo => ({
  id: '',
  kind: 'combination',
  label: `${group.label} + ${table.label}`,
  seats: group.seats + table.seats,
  zoneId: group.zoneId,
  tableIds: [...group.tableIds, table.id],
});

/**
 * "+" beside a chosen table (owner of De Koncurrent, 2026-12-24; DR-207): the list of every table that can be
 * added to it. The device's own list opens, so nothing on the screen moves.
 */
export function AddTable({
  base,
  wanted,
  onAdd,
}: {
  base: SeatInfo;
  wanted: Wanted;
  onAdd: (choice: JoinChoice) => void;
}) {
  const { t } = useTranslation();
  const free = useFreeTables(wanted);
  const others = free.tables.filter((x) => x.zoneId === base.zoneId && !base.tableIds.includes(x.id));
  return (
    <span className="jt-add">
      <Icon name="plus" />
      <select
        aria-label={t('res.join.add')}
        title={t('res.join.add')}
        value=""
        onChange={(event) => {
          const table = others.find((x) => x.id === event.target.value);
          if (table) onAdd(choiceOf(t, withTable(base, table), wanted));
        }}
      >
        <option value="" disabled>
          {t(!free.loading && others.length === 0 ? 'res.join.none' : 'res.join.add')}
        </option>
        {others.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label} · {t('res.field.seatSize', { count: x.seats })}
          </option>
        ))}
      </select>
    </span>
  );
}

interface Props {
  /** The table (or combination) that is too small. */
  base: SeatInfo;
  wanted: Wanted;
  onChoose: (choice: JoinChoice) => void;
  onClose: () => void;
}

/**
 * A table that is too small for the party is never a refusal (DR-207): this says so, "+" adds tables, and
 * staff assign when they are content, also when there are still too few seats.
 */
export function JoinTables({ base, wanted, onChoose, onClose }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const [group, setGroup] = useState(base);
  const { party } = wanted;

  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    // Before the panel underneath hears it: Escape closes this question only.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close.current();
      } else if (event.key === 'Tab') {
        const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('button, select') ?? [])];
        const edge = event.shiftKey ? stops[0] : stops.at(-1);
        if (document.activeElement === edge || !dialog.current?.contains(document.activeElement)) {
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
    <div className="jt-wrap">
      <div className="jt-back" aria-hidden="true" onClick={onClose} />
      <div ref={dialog} className="jt" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1}>
        <h2 id={`${id}-title`}>{t('res.join.title', { table: base.label, seats: base.seats, party })}</h2>
        <div className="jt-row">
          <b className="jt-now">{group.label}</b>
          <AddTable base={group} wanted={wanted} onAdd={(choice) => setGroup(choice.group)} />
        </div>
        <p className={`jt-sum${group.seats >= party ? ' ok' : ''}`} aria-live="polite">
          {t('res.join.sum', { seats: group.seats, party })}
        </p>
        <div className="jt-two">
          <button type="button" className="btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn-primary" onClick={() => onChoose(choiceOf(t, group, wanted))}>
            {t('res.join.save')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
