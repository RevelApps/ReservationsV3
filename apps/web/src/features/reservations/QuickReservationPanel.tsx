import {
  type CreateReservationRequest,
  type CreateSeatChoice,
  type Floor,
  type Guest,
  type GuestSummary,
  type Locale,
  type Reservation,
  type ReservationTypeAvailability,
  type Salutation,
  type SeatChoice,
} from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { addDays, businessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { PhoneField } from '../../ui/PhoneField';
import { useToast } from '../../ui/Toast';
import { daysText, inPeriod, offeredOn, weekdayOf } from '../settings/type-availability';
import { useReservationTypes } from '../settings/queries';
import { InvoiceSection, invoiceDetailsOf, type InvoiceForm, invoiceFormOf } from './InvoiceSection';
import { describeProblem } from './labels';
import { optionKey, timeOptions, type TimeOption } from './model';
import { useOperationalDay, useRefreshReservations, useScope, useSubmitKey } from './queries';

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
}

const SALUTATIONS: readonly Salutation[] = ['mr', 'mrs', 'family', 'company'];
const DAYS_AHEAD = 28;
const SUGGESTIONS = 5;
const NO_TYPE_COLOUR = '#4A5160';
const digits = (text: string) => text.replace(/\D/g, '');

/** Black or white text, whichever reads better on the colour (WCAG relative luminance). */
function inkOn(hex: string): string {
  const value = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.4 ? '#111111' : '#FFFFFF';
}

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
 * planner stays usable. It asks only what a phone booking needs; everything
 * else is under Advanced or in the full editor. The server checks and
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
  const submitKey = useSubmitKey();
  const id = useId();
  const mayAssign = can('table.assign');
  // DR-202: the extra options and the full editor are for who manages the location; the server refuses them too.
  const manages = can('settings.modify');
  const today = businessDate(new Date(), location.timezone);

  const [businessDay, setBusinessDay] = useState(slot?.date && !slot.nextDay ? slot.date : date);
  const [time, setTime] = useState(slot ? optionKey(slot) : '');
  const [partySize, setPartySize] = useState(2);
  const [typeId, setTypeId] = useState('');
  const [salutation, setSalutation] = useState<Salutation | null>(null);
  const [company, setCompany] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [guest, setGuest] = useState<Guest | null>(null);
  const [advanced, setAdvanced] = useState(false);
  /** 'auto' (the engine's best, the default), 'none' (assign later) or a seat key `table:<id>`. */
  const [table, setTable] = useState<string>(seat && seat.type !== 'zone' ? `${seat.type}:${seat.id}` : 'auto');
  const [note, setNote] = useState('');
  // DR-191 (NM): off for every new booking; never remembered.
  const [transferred, setTransferred] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [business, setBusiness] = useState(false);
  const [invoice, setInvoice] = useState<InvoiceForm>(() => invoiceFormOf(null));
  const [missing, setMissing] = useState<'lastName' | 'company' | 'phone' | null>(null);
  const [refusal, setRefusal] = useState<string[]>([]);
  /**
   * B18: the moment (date, time, party, type) staff confirmed taking the booking without a table. Asked again
   * when any of them changes, so a later "Opslaan" never takes a tableless booking that was not seen.
   */
  const [withoutTableFor, setWithoutTableFor] = useState<string | null>(null);
  const [askWithoutTable, setAskWithoutTable] = useState(false);
  const lastNameField = useRef<HTMLInputElement>(null);
  const companyField = useRef<HTMLInputElement>(null);
  const phoneField = useRef<HTMLInputElement>(null);
  const focus = (field: 'lastName' | 'company' | 'phone' | 'first') =>
    (field === 'lastName'
      ? lastNameField
      : field === 'company'
        ? companyField
        : field === 'phone'
          ? phoneField
          : first
    ).current?.focus();
  const first = useRef<HTMLInputElement>(null);
  const save = useRef<HTMLButtonElement>(null);

  // A tap on another slot while the panel is open moves only date, time and table (AC-2).
  const [seenTap, setSeenTap] = useState(tap);
  if (seenTap !== tap) {
    setSeenTap(tap);
    if (slot) {
      setBusinessDay(slot.nextDay ? addDays(slot.date, -1) : slot.date);
      setTime(optionKey(slot));
    }
    setTable(seat && seat.type !== 'zone' ? `${seat.type}:${seat.id}` : 'auto');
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
  const colour = chosenType?.colour ?? NO_TYPE_COLOUR;

  const dates = useMemo(() => {
    const list = Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(today, i));
    return list.includes(businessDay) ? list : [businessDay, ...list];
  }, [today, businessDay]);
  const dateLabel = (value: string) => {
    const text = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(`${value}T12:00:00Z`));
    if (value === today) return t('res.quick.today', { date: text });
    if (value === addDays(today, 1)) return t('res.quick.tomorrow', { date: text });
    return text;
  };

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
  const label = (key: string) => seats.find((s) => `${s.type}:${s.id}` === key)?.label ?? tableName(floor, key);
  const stay = draft.data?.durationMinutes;
  const moment = `${arrival?.date}|${arrival?.time}|${partySize}|${typeId}`;
  // B18: "automatic", the engine answered, nothing blocks the booking, and yet no table is free.
  const noTableFree =
    table === 'auto' && mayAssign && draft.data !== undefined && draft.data.reasons.length === 0 && !best;
  if (askWithoutTable && !noTableFree) setAskWithoutTable(false);
  const status = (() => {
    if (refusal.length) return null;
    if (draft.data?.reasons.length) {
      return draft.data.reasons.map((code) => t(`res.problem.codes.${code}`, { defaultValue: code })).join(' ');
    }
    if (!arrival) return t('res.quick.noTimes');
    const span = stay ? `${arrival.time}–${hhmm(minutes(arrival.time) + stay)}` : arrival.time;
    const where =
      table === 'auto'
        ? mayAssign && best
          ? t('res.quick.tableAuto', { table: best.label })
          : t('res.quick.noTableFree')
        : table === 'none'
          ? t('res.quick.tableLater')
          : t('res.quick.table', { table: label(table) });
    return `${span} · ${where}`;
  })();

  // ---- guest suggestions (organisation guests, from 2 characters) ----
  // Typed in the first-name field, the last-name field or both: the search is the whole name (owner 2026-12-10).
  const query = [firstName.trim(), lastName.trim()].filter(Boolean).join(' ');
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
      // A profile keeps one name: the first word fills First name, the rest Last name ("Lucas Jansen").
      const [first, ...rest] = (full.name ?? '').trim().split(/\s+/);
      setFirstName(rest.length ? (first ?? '') : '');
      setLastName(rest.length ? rest.join(' ') : (first ?? ''));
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
  const seatChoice = (): CreateSeatChoice => {
    if (table === 'auto' && mayAssign) return { type: 'auto' };
    if (table !== 'auto' && table !== 'none' && mayAssign) {
      const [kind, seatId] = table.split(':') as ['table' | 'combination', string];
      return { type: kind, id: seatId };
    }
    return { type: 'zone', id: zoneOfDraft() ?? '' };
  };
  const fullName = [firstName.trim(), lastName.trim()].filter(Boolean).join(' ');
  const body = (): CreateReservationRequest => ({
    requestId: submitKey.current(),
    date: arrival!.date,
    time: arrival!.time,
    partySize,
    seat: seatChoice(),
    channel: 'counter',
    source: 'phone',
    bookingStatus: 'confirmed',
    ...(guest ? { guestId: guest.id } : {}),
    guest: {
      name: fullName,
      salutation,
      firstName: firstName.trim() || null,
      lastName: lastName.trim(),
      companyName: salutation === 'company' ? company.trim() || null : null,
      phone: phone.trim(),
      ...(email.trim() ? { email: email.trim() } : {}),
    },
    language: guest?.language ?? locale,
    note: note.trim() || null,
    ...(typeId ? { reservationTypeId: typeId } : {}),
    ...(transferred ? { notifyGuest: false } : {}),
    ...(business && salutation === 'company' && invoiceDetailsOf(invoice)
      ? { invoiceDetails: invoiceDetailsOf(invoice) }
      : {}),
  });
  const create = useMutation({
    mutationFn: (key: string) => api.createReservation(scope, body(), { idempotencyKey: key }),
    onSuccess: async (result) => {
      submitKey.renew();
      setTransferred(false);
      // Files go up once the reservation exists (FEAT-005 rules on the server).
      for (const file of files) {
        try {
          await api.uploadAttachment(scope, result.reservation.id, file, file.name);
        } catch (error) {
          toast.show(describeProblem(error, t).messages.join(' '));
        }
      }
      await refresh();
      // B18: the server may still have found no table (taken in the meantime): say so, never silently.
      toast.show(
        table === 'auto' && !result.reservation.seatId ? t('res.quick.createdNoTable') : t('res.editor.created'),
      );
      onCreated(result.reservation);
    },
    onError: (error) => {
      if (error instanceof ApiError) submitKey.renew();
      setRefusal(describeProblem(error, t).messages);
    },
  });
  const submit = () => {
    const blank = !lastName.trim()
      ? 'lastName'
      : salutation === 'company' && !company.trim()
        ? 'company'
        : digits(phone).length < 8
          ? 'phone'
          : null;
    setMissing(blank);
    if (blank) {
      setRefusal([
        t(
          blank === 'lastName'
            ? 'res.quick.needLastName'
            : blank === 'company'
              ? 'res.quick.needCompany'
              : phone.trim()
                ? 'res.quick.checkPhone'
                : 'res.quick.needPhone',
        ),
      ]);
      focus(blank);
      return;
    }
    if (!arrival) return;
    setRefusal([]);
    if (noTableFree && withoutTableFor !== moment) {
      setAskWithoutTable(true);
      return;
    }
    submitKey.once(() => create.mutateAsync(submitKey.current()));
  };

  const pickSalutation = (value: Salutation) => {
    const next = salutation === value ? null : value;
    setSalutation(next);
    if (next !== 'company') setBusiness(false);
    setTimeout(() => focus(next === 'company' ? 'company' : 'first'), 0);
  };
  const chip = [
    table === 'auto'
      ? best && mayAssign
        ? t('res.quick.chipAuto', { table: best.label })
        : t('res.quick.chipNoTable')
      : table === 'none'
        ? t('res.quick.chipNoTable')
        : t('res.quick.table', { table: label(table) }),
    note.trim() ? t('res.quick.chipNote') : '',
    files.length ? t('res.quick.chipFiles', { count: files.length }) : '',
    business ? t('res.quick.chipInvoice') : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const remark = (
    <>
      <label className="t" htmlFor={`${id}-note`}>
        {t('res.quick.note')}
      </label>
      <textarea
        id={`${id}-note`}
        value={note}
        maxLength={2000}
        placeholder={t('res.quick.notePlaceholder')}
        onChange={(e) => setNote(e.target.value)}
      />
    </>
  );

  return (
    <div className="qp" role="dialog" aria-modal="false" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="sr-only">
        {t('res.editor.new')}
      </h2>
      <div className="qp-top">
        <button
          type="button"
          className="icbtn"
          aria-label={t('res.quick.close')}
          title={t('res.quick.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
        <span className="iconseg qp-kind" role="group" aria-label={t('res.quick.kind')}>
          {onWalkIn ? (
            <button type="button" aria-pressed="false" onClick={onWalkIn}>
              {t('walkin.button')}
            </button>
          ) : null}
          <button type="button" className="on" aria-pressed="true">
            {t('res.new')}
          </button>
        </span>
        <button ref={save} type="button" className="btn-primary" disabled={create.isPending} onClick={submit}>
          {create.isPending ? t('res.quick.saving') : t('res.quick.save')}
        </button>
      </div>

      <label className="qp-type" style={{ background: colour, color: inkOn(colour) }}>
        <i aria-hidden="true" />
        <select aria-label={t('res.quick.type')} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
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
      </label>

      <div className="qp-row">
        <label className="qp-sel">
          <select
            aria-label={t('res.quick.date')}
            value={businessDay}
            onChange={(e) => {
              setBusinessDay(e.target.value);
              setTime('');
            }}
          >
            {dates.map((value) => (
              <option key={value} value={value}>
                {dateLabel(value)}
              </option>
            ))}
          </select>
          <Icon name="down" />
        </label>
        <label className="qp-sel">
          <select
            aria-label={t('res.quick.time')}
            value={arrival ? optionKey(arrival) : ''}
            onChange={(e) => setTime(e.target.value)}
          >
            {times.length === 0 ? <option value="">{t('res.quick.noTimes')}</option> : null}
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
        </label>
      </div>

      <div className="qp-pax" role="group" aria-label={t('res.quick.persons')}>
        <span className="lbl">{t('res.quick.persons')}</span>
        <button
          type="button"
          aria-label={t('res.quick.fewer')}
          disabled={partySize <= 1}
          onClick={() => setPartySize((n) => Math.max(1, n - 1))}
        >
          −
        </button>
        <b aria-live="polite">{partySize}</b>
        <button
          type="button"
          aria-label={t('res.quick.more')}
          onClick={() => setPartySize((n) => Math.min(1000, n + 1))}
        >
          +
        </button>
      </div>

      <p
        className={`qp-status${refusal.length || draft.data?.reasons.length ? ' bad' : ''}`}
        role="status"
        aria-live="polite"
      >
        {refusal.length ? refusal.join(' ') : status}
      </p>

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
                submitKey.once(() => create.mutateAsync(submitKey.current()));
              }}
            >
              {t('res.quick.noTableTake')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setAskWithoutTable(false)}>
              {t('res.quick.noTableOther')}
            </button>
          </div>
        </div>
      ) : null}

      <div className="qp-salutation" role="group" aria-label={t('res.quick.salutation')}>
        {SALUTATIONS.map((value) => (
          <button
            key={value}
            type="button"
            className={salutation === value ? 'on' : ''}
            aria-pressed={salutation === value}
            onClick={() => pickSalutation(value)}
          >
            {t(`res.salutation.${value}`)}
          </button>
        ))}
      </div>
      {salutation === 'company' ? (
        <input
          ref={companyField}
          type="text"
          className={missing === 'company' && !company.trim() ? 'bad' : ''}
          value={company}
          placeholder={t('res.quick.company')}
          aria-label={t('res.quick.companyRequired')}
          aria-invalid={missing === 'company' && !company.trim() ? true : undefined}
          autoComplete="off"
          autoCapitalize="words"
          maxLength={200}
          onChange={(e) => setCompany(e.target.value)}
        />
      ) : null}

      <div className="qp-name">
        <div className="qp-name2">
          <input
            ref={first}
            type="text"
            value={firstName}
            placeholder={t('res.quick.firstName')}
            aria-label={salutation === 'company' ? t('res.quick.contactFirstName') : t('res.quick.firstName')}
            autoComplete="off"
            autoCapitalize="words"
            maxLength={100}
            aria-autocomplete="list"
            aria-controls={`${id}-suggest`}
            onChange={(e) => {
              setFirstName(e.target.value);
              // Changing the name after choosing a guest makes it a new guest again.
              if (guest) setGuest(null);
            }}
          />
          <input
            ref={lastNameField}
            type="text"
            className={missing === 'lastName' && !lastName.trim() ? 'bad' : ''}
            value={lastName}
            placeholder={t('res.quick.lastName')}
            aria-label={
              salutation === 'company' ? t('res.quick.contactLastNameRequired') : t('res.quick.lastNameRequired')
            }
            aria-invalid={missing === 'lastName' && !lastName.trim() ? true : undefined}
            aria-autocomplete="list"
            aria-controls={`${id}-suggest`}
            autoComplete="off"
            autoCapitalize="words"
            maxLength={200}
            onChange={(e) => {
              setLastName(e.target.value);
              if (guest) setGuest(null);
            }}
          />
        </div>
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
          label={t('res.quick.phoneRequired')}
          hideLabel
          inputRef={phoneField}
          required
          value={phone}
          defaultCountry={location.address.country}
          invalid={missing === 'phone' && digits(phone).length < 8}
          onChange={setPhone}
        />
      </div>
      <input
        type="email"
        value={email}
        placeholder={t('res.quick.email')}
        aria-label={t('res.quick.email')}
        autoComplete="off"
        inputMode="email"
        maxLength={254}
        onChange={(e) => setEmail(e.target.value)}
      />

      {manages ? (
        <details
          className="qp-adv"
          open={advanced}
          onToggle={(e) => setAdvanced((e.target as HTMLDetailsElement).open)}
        >
          <summary>
            {t('res.quick.advanced')} <span className="pill neu">{chip}</span>
          </summary>
          <div className="in">
            {mayAssign ? (
              <>
                <label className="t" htmlFor={`${id}-table`}>
                  {t('res.quick.tableLabel')}
                </label>
                <span className="qp-sel">
                  <select id={`${id}-table`} value={table} onChange={(e) => setTable(e.target.value)}>
                    <option value="auto">
                      {best ? t('res.quick.optionAuto', { table: best.label }) : t('res.quick.optionAutoNone')}
                    </option>
                    {seats.slice(0, 8).map((s) => (
                      <option key={s.id} value={`${s.type}:${s.id}`}>
                        {s.label} · {t('res.quick.seats', { count: s.seats })}
                        {zoneName(floor, s.zoneId) ? ` · ${zoneName(floor, s.zoneId)}` : ''}
                      </option>
                    ))}
                    {table !== 'auto' && table !== 'none' && !seats.some((s) => `${s.type}:${s.id}` === table) ? (
                      <option value={table}>{label(table)}</option>
                    ) : null}
                    <option value="none">{t('res.quick.optionNone')}</option>
                  </select>
                  <Icon name="down" />
                </span>
                <p className="t-sm ink3">{t('res.quick.tableHint')}</p>
              </>
            ) : null}
            {remark}
            <label className="qp-file">
              <Icon name="clip" />
              <span>{t('res.quick.addFile')}</span>
              <input
                type="file"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  setFiles((list) => [...list, ...picked]);
                  e.target.value = '';
                }}
              />
            </label>
            {files.length ? <div className="qp-att">{files.map((f) => f.name).join(' · ')}</div> : null}
            {salutation === 'company' ? (
              <>
                <div className="qp-sw">
                  <span className="tx">{t('res.quick.businessInvoice')}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={business}
                    aria-label={t('res.quick.businessInvoice')}
                    className={`msw${business ? ' on' : ''}`}
                    onClick={() => {
                      const on = !business;
                      setBusiness(on);
                      if (on && !invoiceDetailsOf(invoice)) {
                        setInvoice({
                          ...invoiceFormOf(null),
                          name: company.trim(),
                          email: email.trim(),
                          attn: fullName,
                        } as InvoiceForm);
                      }
                    }}
                  />
                </div>
                {business ? (
                  <InvoiceSection
                    value={invoice}
                    onChange={setInvoice}
                    open
                    onToggle={() => undefined}
                    editable
                    guestName={fullName}
                    guestEmail={email.trim()}
                    guestId={guest?.id ?? null}
                  />
                ) : null}
              </>
            ) : null}
            <button
              type="button"
              className="btn-text"
              onClick={() =>
                onFull({
                  date: businessDay,
                  ...(arrival ? { slot: arrival } : {}),
                  ...(table !== 'auto' && table !== 'none'
                    ? { seat: { type: table.split(':')[0] as 'table' | 'combination', id: table.split(':')[1]! } }
                    : seat?.type === 'zone'
                      ? { seat }
                      : {}),
                  partySize,
                  name: fullName,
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
          </div>
        </details>
      ) : (
        remark
      )}
      {/* DR-191 (NM): visible without opening the extra options; off for every new booking. */}
      <label className="qp-check">
        <input type="checkbox" checked={transferred} onChange={(e) => setTransferred(e.target.checked)} />
        <span>{t('res.quick.noMail')}</span>
      </label>
    </div>
  );
}

function tableName(floor: Floor | undefined, key: string): string {
  const [, seatId] = key.split(':');
  return (
    floor?.tables.find((x) => x.id === seatId)?.label ?? floor?.combinations.find((x) => x.id === seatId)?.name ?? ''
  );
}

function zoneName(floor: Floor | undefined, zoneId: string): string {
  return floor?.zones.find((z) => z.id === zoneId)?.name ?? '';
}
