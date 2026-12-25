import type { Reservation, WaitlistEntry } from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { useToast } from '../../ui/Toast';
import { acceptRequest } from './accept-request';
import { WaitingAdvanced } from './AdvancedRows';
import { BookingFacts, BookingNote, StatusChip } from './BookingFacts';
import { type JoinChoice, JoinTables, useFreeTables, type Wanted } from './JoinTables';
import { describeProblem, guestLabel } from './labels';
import { type SeatInfo, seatIndex } from './model';
import { useFloor, useRefreshFloor, useRefreshReservations, useReservations, useScope } from './queries';

const POLL_MS = 60_000;

/** One guest who waits for an answer: a booking request, or somebody on the waiting list. */
interface Waiting {
  id: string;
  name: string;
  party: number;
  time: string | null;
  note: string | null;
  phone: string | null;
  since: string;
  /** The table a request already has. */
  seatId: string | null;
  request: Reservation | null;
  entry: WaitlistEntry | null;
}

/** The table staff chose: one that fits, or one they put together on purpose (DR-207). */
type Chosen = Pick<JoinChoice, 'seat' | 'label'> & Partial<Pick<JoinChoice, 'override'>>;

interface Props {
  date: string;
  dayLabel: string;
  reservations: Reservation[];
  onOpenRequest: (id: string) => void;
  /** Absent on the phone, which has no waiting-list screen. */
  onOpenEntry?: (id: string) => void;
}

/**
 * The day's guests who wait for an answer, on the bookings page itself (owner of De Koncurrent,
 * 2026-12-23): a floating button appears as soon as somebody waits, and each guest can be
 * accepted there. The server checks the table; when nothing is free it says so and the guest stays.
 */
export function DayWaiting({ date, dayLabel, reservations, onOpenRequest, onOpenEntry }: Props) {
  const { t } = useTranslation();
  const can = useCan();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshReservations();
  const refreshFloor = useRefreshFloor();
  const [panel, setPanel] = useState<'open' | 'closing' | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shut = () => setPanel((now) => (now ? 'closing' : null));
  /** The table staff chose per guest; without one the server takes the best. */
  const [chosen, setChosen] = useState<Record<string, Chosen>>({});
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(null);
  // A request made online has to light the button on a screen that nobody touches.
  useReservations(date, POLL_MS);
  const floor = useFloor(date);
  const seats = useMemo(() => seatIndex(floor.data), [floor.data]);
  const list = useQuery({
    queryKey: ['waitlist', scope.locationId, date],
    queryFn: () => api.waitlist(scope, date),
    staleTime: 30_000,
    refetchInterval: POLL_MS,
  });
  const waiting: Waiting[] = [
    ...reservations
      .filter((r) => r.bookingStatus === 'request' && r.visitStatus === 'expected')
      .map((r) => ({
        id: r.id,
        name: guestLabel(t, r.guest) ?? t('res.noName'),
        party: r.partySize,
        time: r.time,
        note: r.note,
        phone: r.guest?.phone ?? null,
        since: r.createdAt,
        seatId: r.seatId,
        request: r,
        entry: null,
      })),
    ...(list.data?.items ?? [])
      .filter((e) => e.status === 'waiting' || e.status === 'offered')
      .map((e) => ({
        id: e.id,
        name: e.name,
        party: e.partySize,
        time: e.wantedTime,
        note: e.note,
        phone: e.phone,
        since: e.createdAt,
        seatId: null,
        request: null,
        entry: e,
      })),
  ].sort((a, b) => a.since.localeCompare(b.since));

  const accept = useMutation({
    mutationFn: async (w: Waiting) => {
      if (w.request) {
        await acceptRequest(scope, w.request, {
          seat: chosen[w.id]?.seat ?? null,
          override: chosen[w.id]?.override,
          mayAssign: can('table.assign'),
        });
        return;
      }
      const { reservation } = await api.convertWaitlist(scope, w.id, {
        version: w.entry!.version,
        ...(chosen[w.id] ? { seat: chosen[w.id]!.seat } : {}),
        ...(chosen[w.id]?.override ? { override: chosen[w.id]!.override } : {}),
      });
      // The server does not take the remark along; it may hold an allergy, so it is written to the booking.
      if (!w.note || !reservation || reservation.note) return;
      await api
        .updateReservation(scope, reservation.id, { version: reservation.version, patch: { note: w.note } })
        .catch(() => toast.show(t('res.waiting.noteLost', { note: w.note })));
    },
    onSuccess: async (_done, w) => {
      if (chosen[w.id]?.seat.type === 'tables') void refreshFloor();
      setRefused(null);
      toast.show(t('res.waiting.accepted', { name: w.name }));
    },
    onError: (error, w) => setRefused({ id: w.id, text: describeProblem(error, t).messages.join(' ') }),
    onSettled: refresh,
  });
  const mayAccept = (w: Waiting) => can(w.request ? 'reservation.modify' : 'reservation.create');
  const count = waiting.length;
  useEndRoom(count > 0);
  const close = (
    <button
      type="button"
      className="icbtn"
      aria-label={t('res.editor.close')}
      title={t('res.editor.close')}
      onClick={shut}
    >
      <Icon name="x" />
    </button>
  );
  // Nobody waits: nothing on the screen (DR-202, less is more).
  if (!count && !panel) return null;

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`daywaiting${count ? '' : ' none'}`}
        data-testid="day-waiting"
        aria-haspopup="dialog"
        onClick={() => setPanel('open')}
      >
        <Icon name="clock" />
        <span>{t('res.waiting.button', { count })}</span>
        <Icon name="right" />
      </button>
      {panel ? (
        <SlideOver
          label={t('res.waiting.title')}
          onClose={shut}
          light
          growFrom={{ button, closing: panel === 'closing', onClosed: () => setPanel(null) }}
        >
          <div className="waitcards" role="region" aria-label={t('res.waiting.title')}>
            {waiting.length === 0 ? (
              <article className="edcard waitcard">
                <div className="bc-top">
                  <span className="bc-day">{t('res.waiting.none')}</span>
                  {close}
                </div>
              </article>
            ) : null}
            {waiting.map((w, index) => (
              <article key={w.id} className="edcard waitcard">
                <div className="bc-top">
                  <StatusChip status="waiting" label={t('res.waiting.title')} />
                  {index === 0 ? close : null}
                </div>
                <h2>{w.name}</h2>
                <p className="bc-day">{dayLabel}</p>
                <BookingFacts
                  party={w.party}
                  time={w.time ?? t('res.waiting.noTime')}
                  table={
                    <TableChoice
                      date={date}
                      waiting={w}
                      seats={seats}
                      value={chosen[w.id] ?? null}
                      disabled={!mayAccept(w) || !can('table.assign') || accept.isPending}
                      onChoose={(seat) =>
                        setChosen(({ [w.id]: _old, ...rest }) => (seat ? { ...rest, [w.id]: seat } : rest))
                      }
                    />
                  }
                />
                {w.note ? (
                  <div className="bc-lines">
                    <BookingNote note={w.note} />
                  </div>
                ) : null}
                {refused?.id === w.id ? (
                  <div className="vmsg fout" role="alert">
                    <Icon name="x" />
                    <span>{refused.text}</span>
                  </div>
                ) : null}
                {mayAccept(w) ? (
                  <button
                    type="button"
                    className="btn-primary sr-step"
                    disabled={accept.isPending}
                    onClick={() => accept.mutate(w)}
                  >
                    <Icon name="check" /> {t('res.waiting.accept')}
                  </button>
                ) : null}
                <div className="sr-two">
                  {w.phone ? (
                    <a className="btn-secondary" href={`tel:${w.phone}`}>
                      <Icon name="phone" /> {t('res.waiting.call')}
                    </a>
                  ) : null}
                  {w.request || onOpenEntry ? (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        // The booking's own panel takes this one's place.
                        setPanel(null);
                        if (w.request) onOpenRequest(w.id);
                        else onOpenEntry?.(w.id);
                      }}
                    >
                      <Icon name="eye" /> {t('res.waiting.open')}
                    </button>
                  ) : null}
                </div>
                {can('settings.modify') ? (
                  <WaitingAdvanced request={w.request} entry={w.entry} onDeclined={() => setRefused(null)} />
                ) : null}
              </article>
            ))}
          </div>
        </SlideOver>
      ) : null}
    </>
  );
}

interface ChoiceProps {
  date: string;
  waiting: Waiting;
  seats: ReadonlyMap<string, SeatInfo>;
  value: Chosen | null;
  disabled: boolean;
  onChoose: (seat: Chosen | null) => void;
}

/** "Choose a table": only the tables that are free for this guest; nothing chosen means the best one. */
function TableChoice({ date, waiting, seats, value, disabled, onChoose }: ChoiceProps) {
  const { t } = useTranslation();
  const scope = useScope();
  const can = useCan();
  const [base, setBase] = useState<SeatInfo | null>(null);
  const free = useQuery({
    queryKey: ['reservations', scope.locationId, 'waiting-tables', waiting.id, waiting.request?.version ?? 0],
    queryFn: async () => {
      const found = waiting.request
        ? await api.feasible(scope, waiting.id)
        : await api.feasibleDraft(scope, { date, time: waiting.time!, partySize: waiting.party });
      return found.items;
    },
    enabled: !disabled && waiting.time !== null,
    staleTime: 15_000,
  });
  // DR-207: who may overbook also sees the free tables that are too small, and is asked which one goes with it.
  const wanted: Wanted | null =
    !disabled && waiting.time !== null && can('reservation.overbook')
      ? {
          date: waiting.request?.date ?? date,
          time: waiting.time,
          party: waiting.party,
          ...(waiting.request
            ? { durationMinutes: waiting.request.durationMinutes, reservationId: waiting.request.id }
            : {}),
        }
      : null;
  const small = useFreeTables(wanted).tables.filter((x) => x.seats < waiting.party);
  const own = waiting.seatId ? seats.get(waiting.seatId)?.label : undefined;
  const none = own ? t('res.simple.table', { table: own }) : t('res.waiting.chooseTable');
  if (disabled || waiting.time === null) return <b>{own ? none : t('res.noTable')}</b>;
  const key = !value ? '' : value.seat.type === 'tables' ? 'joined' : value.override ? 'joined' : value.seat.id;
  const pick = (id: string) => {
    if (id === 'joined') return;
    const tooSmall = small.find((s) => `small:${s.id}` === id);
    if (tooSmall) return setBase(seats.get(tooSmall.id) ?? null);
    const fits = free.data?.find((s) => s.id === id);
    onChoose(fits ? { seat: { type: fits.type, id: fits.id }, label: fits.label } : null);
  };
  return (
    <>
      <select
        className="bc-table"
        aria-label={t('res.waiting.chooseTableFor', { name: waiting.name })}
        value={key}
        onChange={(e) => pick(e.target.value)}
      >
        <option value="">{none}</option>
        {key === 'joined' ? <option value="joined">{t('res.simple.table', { table: value!.label })}</option> : null}
        {free.data
          ?.filter((s) => s.id !== waiting.seatId)
          .map((s) => (
            <option key={s.id} value={s.id}>
              {t('res.simple.table', { table: s.label })}
            </option>
          ))}
        {small.map((s) => (
          <option key={s.id} value={`small:${s.id}`}>
            {t('res.simple.table', { table: s.label })} · {t('res.field.seatSize', { count: s.seats })}
          </option>
        ))}
      </select>
      {base && wanted ? (
        <JoinTables
          base={base}
          wanted={wanted}
          onChoose={(choice) => {
            setBase(null);
            onChoose(choice);
          }}
          onClose={() => setBase(null)}
        />
      ) : null}
    </>
  );
}

/** The height the floating button needs below the last booking (simple-reservation.css). */
const END_ROOM = 84;

/**
 * Marks the planner or the list when the floating button would cover its last bookings, so only then
 * there is room to scroll past them; a short day keeps a field no higher than its bookings.
 */
function useEndRoom(active: boolean) {
  // On every render: another view, zone or day brings other elements.
  useLayoutEffect(() => {
    const body = document.querySelector<HTMLElement>('.resscreen .planbody');
    if (!body) return;
    const measure = () => {
      let content = 0;
      for (const child of body.children)
        content += child.matches('.mx-wrap, .listscroll')
          ? [...child.children].reduce((sum, el) => sum + (el as HTMLElement).offsetHeight, 0)
          : (child as HTMLElement).offsetHeight;
      body.toggleAttribute('data-endroom', active && content > body.clientHeight - END_ROOM);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    for (const el of body.querySelectorAll(':scope > :is(.mx-wrap, .listscroll) > *')) observer.observe(el);
    return () => observer.disconnect();
  });
}
