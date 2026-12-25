import {
  ATTACHMENT_LIMITS,
  type CreateReservationRequest,
  type Floor,
  type Guest,
  type GuestSummary,
  type Locale,
  type Reservation,
  type ReservationTypeAvailability,
  type SeatChoice,
} from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate, isBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { PhoneField } from '../../ui/PhoneField';
import { useToast } from '../../ui/Toast';
import { ATTACHMENT_ACCEPT, isAttachable } from '../attachments/files';
import { daysText, inPeriod, offeredOn, weekdayOf } from '../settings/type-availability';
import { useReservationTypes } from '../settings/queries';
import { describeProblem } from './labels';
import { seatChoices, seatIndex, optionKey, timeOptions, type TimeOption } from './model';
import { PartyInput } from './PartyInput';
import { useOperationalDay, useRefreshFloor, useRefreshReservations, useScope, useSubmitKey } from './queries';
import {
  holdsFor,
  onPurpose,
  type TableChoice,
  TablePicker,
  useTableStates,
  type Wanted,
  withoutTable,
} from './TablePicker';

/** What the quick panel hands to the full editor ("Open all options"). */
export interface QuickDraft {
  date: string;
  slot?: TimeOption;
  seat?: SeatChoice;
  partySize: number;
  name: string;
  phone: string;
  email: string;
  note: string;
  reservationTypeId: string;
  /** DR-191 (NM-2): "Geen mail sturen (overgezet)" as ticked here. */
  transferred: boolean;
  /** DR-210: the tables chosen here from the list of every table; `seat` names them. */
  tables?: TableChoice;
}

/** Where the new booking sits: the table, or the zone it waits in. */
type Place = Pick<CreateReservationRequest, 'seat' | 'override'>;

const SUGGESTIONS = 5;
const digits = (text: string) => text.replace(/\D/g, '');

/** The minutes of an HH:MM time. */
const minutes = (time: string) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};
const hhmm = (total: number) => {
  const m = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** FEAT-020: is this arrival inside the type's window for that weekday (no days = always)? */
function typeAllows(availability: ReservationTypeAvailability | undefined, date: string, time: string): boolean {
  const days = availability?.days ?? [];
  if (days.length === 0) return true;
  const day = days.find((d) => d.weekday === weekdayOf(date));
  if (!day) return false;
  const at = minutes(time);
  return (day.from === null || at >= minutes(day.from)) && (day.until === null || at <= minutes(day.until));
}

/** The location's wall-clock time now, HH:MM. */
function nowIn(timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    new Date(),
  );
}

interface Props {
  /** The business date the planner shows; the draft starts there. */
  date: string;
  /** A slot tapped in the planner; a new tap (another `tap` number) moves only date, time and table. */
  slot?: TimeOption;
  seat?: SeatChoice;
  tap: number;
  floor: Floor | undefined;
  onClose: () => void;
  onCreated: (reservation: Reservation) => void;
  /** "Open all options": the full editor with what was typed. */
  onFull: (draft: QuickDraft) => void;
  /** Walk-in on (today, walk-ins allowed, the user may seat one): the switch opens the walk-in flow. */
  onWalkIn?: () => void;
}

/**
 * The quick "New reservation" panel (FEAT-023; register DR-160): a floating
 * panel beside the planner, as the prototype's `qpHTML` — no dark layer, the
 * planner stays usable; on a phone it fills the screen. It asks only what a
 * phone booking needs, and only the name is required (DR-205); e-mail and type
 * are folded, everything else is in the full editor. The server checks and
 * chooses: the table list and "Automatic" come from its engine, Save is the
 * one create endpoint (idempotent, audited) and a refusal keeps the panel
 * open with the server's reason.
 */
export function QuickReservationPanel({ date, slot, seat, tap, floor, onClose, onCreated, onFull, onWalkIn }: Props) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const toast = useToast();
  const scope = useScope();
  const refresh = useRefreshReservations();
  const refreshFloor = useRefreshFloor();
  const submitKey = useSubmitKey();
  const id = useId();
  const mayAssign = can('table.assign');
  // DR-202: the extra options and the full editor are for who manages the location; the server refuses them too.
  const manages = can('settings.modify');
  const today = businessDate(new Date(), location.timezone);

  const [businessDay, setBusinessDay] = useState(slot?.date && !slot.nextDay ? slot.date : date);
  /** What the date field shows; a half-typed or past date never becomes the day of the booking. */
  const [dateText, setDateText] = useState(businessDay);
  const [time, setTime] = useState(slot ? optionKey(slot) : '');
  const [partySize, setPartySize] = useState(2);
  const [typeId, setTypeId] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [guest, setGuest] = useState<Guest | null>(null);
  /** E-mail and type stay folded: most bookings need neither (DR-205). */
  const [more, setMore] = useState(false);
  const [choosing, setChoosing] = useState(false);
  /** 'auto' (the engine's best, the default), 'none' (assign later), 'picked' (`picked`) or a seat key `table:<id>`. */
  const [table, setTable] = useState<string>(keyOf(seat));
  /** DR-210: the tables staff tapped in the list of every table, one or more. */
  const [picked, setPicked] = useState<TableChoice | null>(null);
  /** That list is open, with these tables on; `save`: the booking follows at once. */
  const [picking, setPicking] = useState<{ on: readonly string[]; save: boolean } | null>(null);
  const [note, setNote] = useState('');
  // DR-191 (NM): off for every new booking; never remembered.
  const [transferred, setTransferred] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [missing, setMissing] = useState<'name' | 'phone' | null>(null);
  const [refusal, setRefusal] = useState<string[]>([]);
  /**
   * B18: the moment (date, time, party, type) staff confirmed taking the booking without a table. Asked again
   * when any of them changes, so a later "Opslaan" never takes a tableless booking that was not seen.
   */
  const [withoutTableFor, setWithoutTableFor] = useState<string | null>(null);
  const [askWithoutTable, setAskWithoutTable] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const phoneField = useRef<HTMLInputElement>(null);
  const tableButton = useRef<HTMLButtonElement>(null);
  const save = useRef<HTMLButtonElement>(null);

  // A tap on another slot while the panel is open moves only date, time and table (AC-2).
  const [seenTap, setSeenTap] = useState(tap);
  if (seenTap !== tap) {
    setSeenTap(tap);
    if (slot) {
      const next = slot.nextDay ? addDays(slot.date, -1) : slot.date;
      setBusinessDay(next);
      setDateText(next);
      setTime(optionKey(slot));
    }
    setTable(keyOf(seat));
    setRefusal([]);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // ---- type, date and time ----
  const types = (useReservationTypes().data?.items ?? []).filter((x) => x.active || x.id === typeId);
  const chosenType = types.find((x) => x.id === typeId);

  const day = useOperationalDay(businessDay);
  const times = useMemo(() => {
    const all = timeOptions(day.data, businessDay);
    if (businessDay !== today) return all;
    const now = nowIn(location.timezone);
    return all.filter((o) => o.nextDay || o.time >= now);
  }, [day.data, businessDay, today, location.timezone]);
  // The default is the next time inside a service — never a closed time.
  const current = times.find((o) => optionKey(o) === time);
  if (!current && times[0] && day.data) setTime(optionKey(times[0]));
  const arrival = current ?? times[0];
  // While the day is on its way there are no times yet; that is not a closed day.
  const noTimes = t(day.data ? 'res.quick.noTimes' : day.isError ? 'res.quick.timesFailed' : 'res.quick.timesLoading');

  // ---- the table and the stay, from the server's engine ----
  const draft = useQuery({
    queryKey: ['reservations', scope.locationId, 'feasible-draft', arrival?.date, arrival?.time, partySize, typeId],
    queryFn: () =>
      api.feasibleDraft(scope, {
        date: arrival!.date,
        time: arrival!.time,
        partySize,
        reservationTypeId: typeId || null,
      }),
    enabled: arrival !== undefined && mayAssign,
    staleTime: 10_000,
  });
  const seats = draft.data?.items ?? [];
  const best = seats.find((s) => s.best);
  // DR-210: who may choose a table may also choose one that is too small, or put tables together.
  const wanted: Wanted | null =
    mayAssign && arrival
      ? { date: arrival.date, time: arrival.time, party: partySize, reservationTypeId: typeId || null }
      : null;
  const known = useMemo(() => seatIndex(floor), [floor]);
  /** The chosen table, or the tables put together, as one seat. */
  const seatNow = table === 'picked' ? picked?.group : known.get(table.split(':')[1] ?? '');
  const label = (key: string) =>
    key === 'picked'
      ? (picked?.label ?? '')
      : (seats.find((s) => `${s.type}:${s.id}` === key)?.label ?? tableName(floor, key));
  const stay = draft.data?.durationMinutes;
  const moment = `${arrival?.date}|${arrival?.time}|${partySize}|${typeId}`;
  // B18: "automatic", the engine answered, nothing blocks the booking, and yet no table is free.
  const noTableFree =
    table === 'auto' && mayAssign && draft.data !== undefined && draft.data.reasons.length === 0 && !best;
  if (askWithoutTable && !noTableFree) setAskWithoutTable(false);
  // DR-210: no table fits the party, but there are free ones to put together.
  const { anyFree } = useTableStates(noTableFree ? wanted : null);
  // Not known yet counts as free: the list of tables says which ones are.
  const together = noTableFree && anyFree !== false;
  const status = (() => {
    if (refusal.length) return null;
    if (draft.data?.reasons.length) {
      return draft.data.reasons.map((code) => t(`res.problem.codes.${code}`, { defaultValue: code })).join(' ');
    }
    if (!arrival) return noTimes;
    return stay ? `${arrival.time}–${hhmm(minutes(arrival.time) + stay)}` : arrival.time;
  })();
  const where =
    table === 'auto'
      ? best
        ? t('res.quick.tableAuto', { table: best.label })
        : noTableFree
          ? t(together ? 'res.quick.tableLater' : 'res.quick.noTableFree')
          : t('res.quick.auto')
      : table === 'none'
        ? t('res.quick.tableLater')
        : t('res.quick.table', { table: label(table) });

  // ---- guest suggestions (organisation guests, from 2 characters) ----
  const query = name.trim();
  const [typed, setTyped] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTyped(query), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const suggestions = useQuery({
    queryKey: ['guests', scope.organisationId, 'suggest', typed],
    queryFn: () => api.guests(scope.organisationId, { q: typed }),
    enabled: !guest && typed.length >= 2 && can('guest.read'),
    staleTime: 30_000,
  });
  const found: GuestSummary[] = guest ? [] : (suggestions.data?.items ?? []).slice(0, SUGGESTIONS);
  const choose = async (summary: GuestSummary) => {
    try {
      const full = await api.guest(scope.organisationId, summary.id);
      setGuest(full);
      setName(full.name ?? '');
      setPhone(full.phone ?? '');
      setEmail(full.email ?? '');
      setMissing(null);
      save.current?.focus();
    } catch (error) {
      toast.show(describeProblem(error, t).messages.join(' '));
    }
  };
  const visits = guest?.locations.find((l) => l.locationId === location.id)?.visits ?? 0;

  // ---- saving ----
  const zoneOfDraft = (): string | undefined => {
    if (seat?.type === 'zone') return seat.id;
    return [...(floor?.zones ?? [])].filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder)[0]?.id;
  };
  /** Without a table: the booking waits in the zone, also when it is larger than every table there (DR-210). */
  const later = (): Place => {
    const zoneId = zoneOfDraft() ?? '';
    const override = mayAssign ? withoutTable(t, partySize, zoneId, floor) : undefined;
    return { seat: { type: 'zone', id: zoneId }, ...(override ? { override } : {}) };
  };
  const at = (choice: TableChoice): Place => ({
    seat: choice.seat,
    override: onPurpose(t, partySize, choice.label, false),
  });
  const place = (): Place => {
    if (!mayAssign || table === 'none') return later();
    if (table === 'auto') return { seat: { type: 'auto' } };
    if (table === 'picked') return picked ? at(picked) : later();
    const [kind, seatId] = table.split(':') as ['table' | 'combination', string];
    return { seat: { type: kind, id: seatId } };
  };
  const body = (where: Place): CreateReservationRequest => ({
    requestId: submitKey.current(),
    date: arrival!.date,
    time: arrival!.time,
    partySize,
    ...where,
    channel: 'counter',
    source: 'phone',
    bookingStatus: 'confirmed',
    ...(guest ? { guestId: guest.id } : {}),
    guest: {
      name: name.trim(),
      ...(phone.trim() ? { phone: phone.trim() } : {}),
      ...(email.trim() ? { email: email.trim() } : {}),
    },
    language: guest?.language ?? locale,
    note: note.trim() || null,
    ...(typeId ? { reservationTypeId: typeId } : {}),
    ...(transferred ? { notifyGuest: false } : {}),
  });
  const create = useMutation({
    mutationFn: ({ key, where }: { key: string; where: Place }) =>
      api.createReservation(scope, body(where), { idempotencyKey: key }),
    onSuccess: async (result, { where }) => {
      submitKey.renew();
      setTransferred(false);
      // Files go up once the reservation exists (FEAT-005 rules on the server).
      const failed: string[] = [];
      for (const file of files) {
        try {
          await api.uploadAttachment(scope, result.reservation.id, file, file.name);
        } catch {
          failed.push(file.name);
        }
      }
      if (where.seat.type === 'tables') await refreshFloor();
      await refresh();
      // B18: the server may still have found no table (taken in the meantime): say so, never silently.
      toast.show(
        failed.length
          ? t('res.quick.filesFailed', { names: failed.join(', ') })
          : where.seat.type === 'auto' && !result.reservation.seatId
            ? t('res.quick.createdNoTable')
            : t('res.editor.created'),
      );
      onCreated(result.reservation);
    },
    onError: (error) => {
      if (error instanceof ApiError) submitKey.renew();
      setRefusal(describeProblem(error, t).messages);
    },
  });
  const send = (where: Place) => submitKey.once(() => create.mutateAsync({ key: submitKey.current(), where }));
  const submit = () => {
    const blank = !name.trim() ? 'name' : phone.trim() && digits(phone).length < 8 ? 'phone' : null;
    setMissing(blank);
    if (blank) {
      setRefusal([t(blank === 'name' ? 'res.quick.needName' : 'res.quick.checkPhone')]);
      (blank === 'name' ? nameField : phoneField).current?.focus();
      return;
    }
    if (dateText !== businessDay) {
      setRefusal([t('res.quick.needDate')]);
      return;
    }
    if (!arrival) {
      // Never silently nothing. A new date starts at another time, so staff check it and press again.
      setRefusal([day.data ? noTimes : t('res.quick.timesNotYet')]);
      if (day.isError) void day.refetch();
      return;
    }
    setRefusal([]);
    if (noTableFree && withoutTableFor !== moment) {
      // DR-210: a party no table is large enough for: which tables go together. Nothing free at all: B18's question.
      if (together) setPicking({ on: [], save: true });
      else setAskWithoutTable(true);
      return;
    }
    // The chosen tables are too small for the party, and staff did not see that yet: the list, with them on.
    if (mayAssign && seatNow && seatNow.seats < partySize && !(table === 'picked' && holdsFor(picked!, partySize))) {
      setPicking({ on: seatNow.tableIds, save: true });
      return;
    }
    void send(place());
  };
  /** The answer of the list of every table: these, or none for now. */
  const choosePlace = (choice: TableChoice | null) => {
    if (choice) setPicked(choice);
    setTable(choice ? 'picked' : 'none');
    setPicking(null);
    setChoosing(false);
    setRefusal([]);
    if (picking?.save) void send(choice ? at(choice) : later());
  };

  const pick = (value: string) => {
    setTable(value);
    setChoosing(false);
    tableButton.current?.focus();
  };
  const addFiles = (picked: File[]) => {
    const next = [...files];
    let problem: string | null = null;
    for (const file of picked) {
      if (!isAttachable(file)) problem = t('attach.error.ATTACHMENT_TYPE');
      else if (file.size > ATTACHMENT_LIMITS.fileBytes) problem = t('attach.error.ATTACHMENT_TOO_LARGE');
      else if (next.length >= ATTACHMENT_LIMITS.perReservation)
        problem = t('attach.error.ATTACHMENT_LIMIT_RESERVATION');
      else next.push(file);
    }
    setFiles(next);
    setRefusal(problem ? [problem] : []);
  };
  const extra = [email.trim(), chosenType?.name].filter(Boolean).join(' · ');

  return (
    <div className="qp" role="dialog" aria-modal="false" aria-labelledby={`${id}-title`}>
      {picking && wanted ? (
        <TablePicker
          name={name.trim()}
          wanted={wanted}
          floor={floor}
          start={picking.on}
          zoneId={zoneOfDraft()}
          rules={false}
          onChoose={choosePlace}
          onLater={() => choosePlace(null)}
          onClose={() => setPicking(null)}
        />
      ) : null}
      <div className="qp-top">
        <h2 id={`${id}-title`} className={onWalkIn ? 'sr-only' : ''}>
          {t('res.editor.new')}
        </h2>
        {onWalkIn ? (
          <span className="iconseg qp-kind" role="group" aria-label={t('res.quick.kind')}>
            <button type="button" aria-pressed="false" onClick={onWalkIn}>
              {t('walkin.button')}
            </button>
            <button type="button" className="on" aria-pressed="true">
              {t('res.new')}
            </button>
          </span>
        ) : null}
        <button
          type="button"
          className="icbtn"
          aria-label={t('res.quick.close')}
          title={t('res.quick.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>

      <div className="qp-body">
        <div className="qp-row">
          <label className="qp-f">
            <span>{t('res.quick.date')}</span>
            <input
              type="date"
              value={dateText}
              min={today}
              onChange={(e) => {
                setDateText(e.target.value);
                if (!isBusinessDate(e.target.value) || e.target.value < today) return;
                setBusinessDay(e.target.value);
                setTime('');
                setRefusal([]);
              }}
            />
          </label>
          <label className="qp-f">
            <span>{t('res.quick.time')}</span>
            <span className="qp-sel">
              <select value={arrival ? optionKey(arrival) : ''} onChange={(e) => setTime(e.target.value)}>
                {times.length === 0 ? <option value="">{noTimes}</option> : null}
                {times.map((o) => {
                  const allowed = !chosenType || typeAllows(chosenType.availability, o.date, o.time);
                  return (
                    <option key={optionKey(o)} value={optionKey(o)} disabled={!allowed && optionKey(o) !== time}>
                      {o.time}
                      {o.nextDay ? ' (+1)' : ''}
                      {allowed ? '' : ` — ${t('res.quick.notFor', { type: chosenType!.name })}`}
                    </option>
                  );
                })}
              </select>
              <Icon name="down" />
            </span>
          </label>
        </div>

        <div className="qp-f" role="group" aria-label={t('res.quick.persons')}>
          <span>{t('res.quick.persons')}</span>
          <div className="qp-pax">
            <button
              type="button"
              aria-label={t('res.quick.fewer')}
              disabled={partySize <= 1}
              onClick={() => setPartySize((n) => Math.max(1, n - 1))}
            >
              −
            </button>
            <PartyInput label={t('res.quick.persons')} value={partySize} onChange={setPartySize} />
            <button
              type="button"
              aria-label={t('res.quick.more')}
              onClick={() => setPartySize((n) => Math.min(1000, n + 1))}
            >
              +
            </button>
          </div>
        </div>

        <div className="qp-name">
          <label className="qp-f">
            <span>{t('res.quick.name')}</span>
            <input
              ref={nameField}
              type="text"
              className={missing === 'name' && !name.trim() ? 'bad' : ''}
              value={name}
              aria-required="true"
              aria-invalid={missing === 'name' && !name.trim() ? true : undefined}
              aria-autocomplete="list"
              aria-controls={`${id}-suggest`}
              autoComplete="off"
              autoCapitalize="words"
              maxLength={200}
              onChange={(e) => {
                setName(e.target.value);
                if (missing === 'name') {
                  setMissing(null);
                  setRefusal([]);
                }
                // Changing the name after choosing a guest makes it a new guest again.
                if (guest) setGuest(null);
              }}
            />
          </label>
          {found.length ? (
            <div className="qp-sug" id={`${id}-suggest`} role="listbox" aria-label={t('res.quick.existingGuests')}>
              <div className="kop">{t('res.quick.existingGuests')}</div>
              {found.map((g) => (
                <button key={g.id} type="button" role="option" aria-selected="false" onClick={() => void choose(g)}>
                  <b>{g.name ?? t('res.noName')}</b>
                  <span>{[g.phone, g.email, ...g.tags].filter(Boolean).join(' · ')}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {guest ? (
          <div className="qp-guest">
            <b>{t('res.quick.existingGuest')}</b> · {t('res.quick.visits', { count: visits })}
            {guest.tags.length ? ` · ${guest.tags.join(', ')}` : ''}
            {guest.notes ? (
              <>
                <br />
                {guest.notes}
              </>
            ) : null}
          </div>
        ) : null}

        <div className="qp-phone">
          <PhoneField
            label={t('res.quick.phoneOptional')}
            inputRef={phoneField}
            value={phone}
            defaultCountry={location.address.country}
            invalid={missing === 'phone' && phone.trim() !== '' && digits(phone).length < 8}
            onChange={setPhone}
          />
        </div>

        {mayAssign ? (
          <div className="qp-box">
            <button
              ref={tableButton}
              type="button"
              className="qp-line"
              aria-expanded={choosing}
              onClick={() => (!choosing && together ? setPicking({ on: [], save: false }) : setChoosing(!choosing))}
            >
              <span className="qp-ico">
                <Icon name="table" />
              </span>
              <b>{where}</b>{' '}
              <span className="r">
                {t(choosing ? 'res.quick.fold' : together ? 'res.pick.title' : 'res.quick.change')}
              </span>
            </button>
            {choosing ? (
              <div className="qp-tables" role="group" aria-label={t('res.quick.tableLabel')}>
                <button type="button" aria-pressed={table === 'auto'} onClick={() => pick('auto')}>
                  {t('res.quick.auto')}
                </button>
                {seats.slice(0, 8).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={table === `${s.type}:${s.id}`}
                    onClick={() => pick(`${s.type}:${s.id}`)}
                  >
                    {s.label} <small>{t('res.quick.seats', { count: s.seats })}</small>
                  </button>
                ))}
                {table !== 'auto' &&
                table !== 'none' &&
                !seats.slice(0, 8).some((s) => `${s.type}:${s.id}` === table) ? (
                  <button type="button" aria-pressed="true" onClick={() => pick(table)}>
                    {label(table)}
                  </button>
                ) : null}
                {wanted ? (
                  <button type="button" onClick={() => setPicking({ on: seatNow?.tableIds ?? [], save: false })}>
                    {t('res.pick.other')}
                  </button>
                ) : null}
                <button type="button" aria-pressed={table === 'none'} onClick={() => pick('none')}>
                  {t('res.quick.later')}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <label className="qp-f">
          <span>{t('res.quick.note')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>

        {/* DR-202: the server takes files from who manages the location only. */}
        {manages ? (
          <div className="qp-box">
            {files.map((file, index) => (
              <div className="qp-line" key={`${file.name}-${index}`}>
                <span className="qp-ico">
                  <Icon name="file" />
                </span>
                <b className="nm">{file.name}</b>
                <button
                  type="button"
                  className="icbtn"
                  aria-label={t('res.quick.removeFile', { name: file.name })}
                  onClick={() => setFiles(files.filter((_, i) => i !== index))}
                >
                  <Icon name="x" />
                </button>
              </div>
            ))}
            {files.length < ATTACHMENT_LIMITS.perReservation ? (
              <label className="qp-line qp-file">
                <span className="qp-ico">
                  <Icon name="clip" />
                </span>
                <b>{t(files.length ? 'res.quick.addMore' : 'res.quick.addFile')}</b>
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  accept={ATTACHMENT_ACCEPT}
                  onChange={(e) => {
                    addFiles(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                />
              </label>
            ) : null}
          </div>
        ) : null}

        <div className="qp-box">
          <button type="button" className="qp-line" aria-expanded={more} onClick={() => setMore(!more)}>
            <b>{t('res.quick.moreTitle')}</b>{' '}
            <span className="r">{more ? t('res.quick.fold') : extra || t('res.quick.moreAdd')}</span>
          </button>
          {more ? (
            <div className="qp-more">
              <label className="qp-f">
                <span>{t('res.quick.email')}</span>
                <input
                  type="email"
                  value={email}
                  placeholder={t('res.quick.emailHint')}
                  autoComplete="off"
                  inputMode="email"
                  maxLength={254}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label className="qp-f">
                <span>{t('res.quick.type')}</span>
                <span className="qp-sel">
                  <select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                    <option value="">{t('res.quick.noType')}</option>
                    {types.map((x) => {
                      const offered = !arrival || offeredOn(x.availability, arrival.date);
                      return (
                        <option key={x.id} value={x.id} disabled={!offered && x.id !== typeId}>
                          {x.name}
                          {offered
                            ? ''
                            : arrival && !inPeriod(x.availability, arrival.date)
                              ? ` — ${t('res.quick.outsidePeriod')}`
                              : ` — ${t('res.quick.onlyOn', {
                                  days: daysText(
                                    t,
                                    (x.availability?.days ?? []).map((d) => d.weekday),
                                    locale,
                                  ),
                                })}`}
                        </option>
                      );
                    })}
                  </select>
                  <Icon name="down" />
                </span>
              </label>
              {/* DR-191 (NM), DR-205: beside the e-mail address it is about; off for every new booking. */}
              <label className="qp-check">
                <input type="checkbox" checked={transferred} onChange={(e) => setTransferred(e.target.checked)} />
                <span>{t('res.quick.noMail')}</span>
              </label>
              {manages ? (
                <button
                  type="button"
                  className="btn-text"
                  onClick={() =>
                    onFull({
                      date: businessDay,
                      ...(arrival ? { slot: arrival } : {}),
                      ...(table === 'picked' && picked
                        ? { seat: picked.seat, tables: picked }
                        : table !== 'auto' && table !== 'none'
                          ? { seat: { type: table.split(':')[0] as 'table' | 'combination', id: table.split(':')[1]! } }
                          : seat?.type === 'zone'
                            ? { seat }
                            : {}),
                      partySize,
                      name: name.trim(),
                      phone,
                      email,
                      note,
                      reservationTypeId: typeId,
                      transferred,
                    })
                  }
                >
                  {t('res.quick.allOptions')}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="qp-foot">
        {askWithoutTable && arrival ? (
          <div className="qp-notable" role="alert">
            <p>{t('res.quick.noTableAsk', { time: arrival.time, count: partySize })}</p>
            <div className="qp-notable-acts">
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  setWithoutTableFor(moment);
                  setAskWithoutTable(false);
                  void send(seatChoices(floor, partySize).length ? { seat: { type: 'auto' } } : later());
                }}
              >
                {t('res.quick.noTableTake')}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setAskWithoutTable(false)}>
                {t('res.quick.noTableOther')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <p
              className={`qp-status${refusal.length || draft.data?.reasons.length ? ' bad' : ''}`}
              role="status"
              aria-live="polite"
            >
              {refusal.length ? refusal.join(' ') : status}
            </p>
            <button ref={save} type="button" className="btn-primary" disabled={create.isPending} onClick={submit}>
              {create.isPending ? t('res.quick.saving') : t('res.quick.save')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** The table a new booking starts with: the one that was tapped, or the server's best. */
const keyOf = (seat: SeatChoice | undefined) =>
  seat && (seat.type === 'table' || seat.type === 'combination') ? `${seat.type}:${seat.id}` : 'auto';

function tableName(floor: Floor | undefined, key: string): string {
  const [, seatId] = key.split(':');
  return (
    floor?.tables.find((x) => x.id === seatId)?.label ?? floor?.combinations.find((x) => x.id === seatId)?.name ?? ''
  );
}
