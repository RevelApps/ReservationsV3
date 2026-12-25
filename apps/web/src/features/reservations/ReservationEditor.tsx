import {
  type CreateReservationRequest,
  type Floor,
  isRemark,
  type Locale,
  type Reservation,
  type ReservationSource,
  type SeatChoice,
  type TagDefinition,
  type UpdateReservationRequest,
  type VisitStatus,
  SUPPORTED_LOCALES,
} from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type FocusEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { WhyThisTable } from '../assignments/WhyThisTable';
import { AttachmentSection } from '../attachments/AttachmentSection';
import { acceptRequest, nothingFits } from './accept-request';
import { ProposeTime } from './ProposeTime';
import { AgreementsSection } from './AgreementsSection';
import { RewardPanel } from '../experiences/RewardPanel';
import { ReservationGiftCardLine } from '../gift-cards/ReservationGiftCardLine';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { addDays, formatBusinessDate, formatDateTime } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { PhoneField } from '../../ui/PhoneField';
import { Icon } from '../../ui/Icon';
import { Menu } from '../../ui/Menu';
import { useToast } from '../../ui/Toast';
import { InvoiceSection, invoiceDetailsOf, type InvoiceForm, invoiceFormOf } from './InvoiceSection';
import {
  BOOKING_PILL,
  bookingLabel,
  describeProblem,
  guestLabel,
  optionUntilFor,
  originLabel,
  type Problem,
} from './labels';
import { OptionPill } from './OptionPill';
import { useNow } from './useNow';
import { infoFacts } from './Paperclip';
import { useFeasible } from '../assignments/queries';
import { NotificationList } from '../notifications/NotificationList';
import { SimpleReservation } from './SimpleReservation';
import { PredictedStay } from '../predictions/PredictionHints';
import { actorText, changeText, entryTitle } from '../reports/activity';
import { useOffers, usePhases, useReservationTypes, useTags } from '../settings/queries';
import { availabilitySummary, offeredOn } from '../settings/type-availability';
import { TypePill } from '../settings/ReservationTypesPanel';
import {
  isLive,
  isNextDay,
  nextVisit,
  optionKey,
  type SeatInfo,
  seatChoices,
  seatIndex,
  timeOptions,
  type TimeOption,
} from './model';
import {
  useHistory,
  useOperationalDay,
  useRefreshFloor,
  useRefreshReservations,
  useReservationCommand,
  useScope,
  useSubmitKey,
} from './queries';
import {
  bothOverrides,
  holdsFor,
  onPurpose,
  type OnPurpose,
  PickButton,
  type TableChoice,
  TablePicker,
  type Wanted,
  withoutTable,
} from './TablePicker';

/** Stays offered in the editor, as the prototype (DUROPT). */
const DURATIONS = [45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 210, 240];
const STAFF_SOURCES = ['phone', 'walkin', 'manual'] as const;
/** The prototype's source chips (SRC); an imported booking also shows its own. */
const ALL_SOURCES: ReservationSource[] = ['widget', 'google', 'thefork', 'phone', 'walkin', 'manual', 'import'];
type Tab = 'general' | 'guest' | 'history' | 'messages' | 'why';

export interface EditorDefaults {
  /** The business date the new reservation starts on. */
  date: string;
  slot?: TimeOption;
  seat?: SeatChoice;
  /** FEAT-023: what the quick panel had when "Open all options" was chosen. */
  draft?: {
    partySize: number;
    name: string;
    phone: string;
    email: string;
    note: string;
    reservationTypeId: string;
    /** DR-191 (NM-2): "Geen mail sturen (overgezet)" was ticked in the quick panel. */
    transferred?: boolean;
    /** DR-210: the tables that were chosen there, with `seat` naming them. */
    tables?: TableChoice;
  };
}

interface Props {
  /** null: a new reservation. */
  reservation: Reservation | null;
  defaults: EditorDefaults;
  floor: Floor | undefined;
  onClose: () => void;
  onCreated: (reservation: Reservation) => void;
  /** The footer's "+ Add": a new reservation (prototype newRes). */
  onAdd?: () => void;
  /** Block B31: changes each time the paperclip asks to show the additional information (FEAT-004 P3). */
  jump?: number;
  /** Starts moving this booking to another table on the screen behind the panel. */
  onMove?: () => void;
}

interface Form {
  businessDate: string;
  slot: string;
  occurrence: 'first' | 'second' | null;
  partySize: number;
  durationMinutes: number | null;
  seat: string;
  bookingStatus: 'confirmed' | 'request';
  source: (typeof STAFF_SOURCES)[number];
  name: string;
  phone: string;
  email: string;
  language: Locale;
  occasion: string;
  note: string;
  /** The reservation's characteristics, by name (the location's reservation tags). */
  tags: string[];
  /** Block B22a: the offer booked ('' = none). */
  offerId: string;
  /** Block B29: the reservation type ('' = none). */
  reservationTypeId: string;
  /** Block B31: the invoice details, saved with the reservation (FEAT-006 P1, P5). */
  invoice: InvoiceForm;
  /** Block B32: keep or drop the Booking Experience reward when the date or time changes (FEAT-007 O2). */
  experienceDecision: 'keep' | 'drop' | null;
}

const seatKey = (choice: SeatChoice) =>
  choice.type === 'tables' ? `tables:${choice.ids.join(',')}` : `${choice.type}:${choice.id}`;
/** The first zone of the floor in its order: a new reservation's table field starts there. */
const defaultZone = (floor: Floor | undefined): string | undefined =>
  [...(floor?.zones ?? [])].filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder)[0]?.id;
function seatFromKey(key: string): SeatChoice {
  const [type, id] = key.split(':') as [SeatChoice['type'], string];
  if (type === 'tables') return { type, ids: id.split(',') };
  return { type, id } as SeatChoice;
}

function formOf(r: Reservation | null, defaults: EditorDefaults, floor: Floor | undefined, locale: Locale): Form {
  if (r) {
    return {
      businessDate: r.businessDate,
      slot: optionKey(r),
      occurrence: null,
      partySize: r.partySize,
      durationMinutes: r.durationMinutes,
      seat: r.seatId
        ? // What the floor does not know as a table is a combination, also one made a moment ago (DR-207).
          `${floor && !floor.tables.some((x) => x.id === r.seatId) ? 'combination' : 'table'}:${r.seatId}`
        : `zone:${r.zoneId}`,
      bookingStatus: r.bookingStatus === 'request' ? 'request' : 'confirmed',
      source: 'phone',
      name: r.guest?.name ?? '',
      phone: r.guest?.phone ?? '',
      email: r.guest?.email ?? '',
      language: r.language,
      occasion: r.occasion ?? '',
      note: r.note ?? '',
      tags: [...r.tags],
      offerId: r.offerId ?? '',
      reservationTypeId: r.reservationTypeId ?? '',
      invoice: invoiceFormOf(r.invoiceDetails),
      experienceDecision: null,
    };
  }
  const zone = defaultZone(floor);
  return {
    businessDate: defaults.date,
    slot: defaults.slot ? optionKey(defaults.slot) : '',
    occurrence: null,
    partySize: defaults.draft?.partySize ?? 2,
    durationMinutes: null,
    seat: defaults.seat ? seatKey(defaults.seat) : zone ? `zone:${zone}` : '',
    bookingStatus: 'confirmed',
    source: 'phone',
    name: defaults.draft?.name ?? '',
    phone: defaults.draft?.phone ?? '',
    email: defaults.draft?.email ?? '',
    language: locale,
    occasion: '',
    note: defaults.draft?.note ?? '',
    tags: [],
    offerId: '',
    reservationTypeId: defaults.draft?.reservationTypeId ?? '',
    invoice: invoiceFormOf(null),
    experienceDecision: null,
  };
}

/**
 * The reservation editor (the prototype's resEditor, FEAT-024 P5) — never a
 * pop-up dialog. Tabs General · Guest · History (and our Messages and Why
 * this table). A saved reservation saves itself (register DR-161 b): every
 * choice is sent at once, typed text when the field is left — each change its
 * own version-checked, idempotent request (the server audits it). A refused
 * change says why, the reservation stays as it was and "Undo the change"
 * puts the form back; a change by someone else in between reloads and says
 * so. A new reservation is saved once, with "Save as reservation". Floor
 * Staff, without reservation.modify, see the details read-only with the visit
 * actions only.
 */
export function ReservationEditor({ reservation, defaults, floor, onClose, onCreated, onAdd, jump, onMove }: Props) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { me, location } = useCurrent();
  const can = useCan();
  const toast = useToast();
  const scope = useScope();
  const refresh = useRefreshReservations();
  const refreshFloor = useRefreshFloor();
  // ZC item 6: the small form to propose another time for a request.
  const [proposing, setProposing] = useState(false);
  const submitKey = useSubmitKey();
  const navigate = useNavigate();
  const now = useNow();
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  const isNew = reservation === null;
  const live = reservation ? isLive(reservation) : true;
  const editable = isNew ? can('reservation.create') : can('reservation.modify') && live;
  const autosave = !isNew && editable;
  const [tab, setTab] = useState<Tab>('general');
  // The simple panel comes first for a saved reservation; the full editor only for who manages the location.
  const manages = can('settings.modify');
  const [advanced, setAdvanced] = useState(false);
  const simple = !isNew && !(manages && advanced);
  const [form, setForm] = useState<Form>(() => formOf(reservation, defaults, floor, locale));
  const [baseline, setBaseline] = useState<Form>(form);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [saving, setSaving] = useState(0);
  const [reload, setReload] = useState(false);
  // DR-191 (NM-2): a new booking only; off unless the quick panel had it ticked, and never remembered.
  const [transferred, setTransferred] = useState(() => reservation === null && defaults.draft?.transferred === true);
  /** DR-210: the list of every table is open, with these on; `accept`: choosing there accepts the request. */
  const [picking, setPicking] = useState<{ on: readonly string[]; accept?: boolean } | null>(null);
  /** The tables chosen there; they count while the table field still names them. */
  const [chosen, setChosen] = useState<TableChoice | null>(() => defaults.draft?.tables ?? null);

  // A different reservation, or fresh data while nothing was changed here: show what the server has
  // (adjusting state while rendering, as React recommends, instead of an effect).
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);
  const identity = `${reservation?.id ?? 'new'}|${defaults.date}|${defaults.slot ? optionKey(defaults.slot) : ''}|${defaults.seat ? seatKey(defaults.seat) : ''}`;
  const freshness = `${identity}|${reservation?.version ?? 0}|${floor === undefined}`;
  const [seen, setSeen] = useState({ identity, freshness });
  if (seen.freshness !== freshness) {
    const changedIdentity = seen.identity !== identity;
    setSeen({ identity, freshness });
    if (changedIdentity || !dirty || reload) {
      const next = formOf(reservation, defaults, floor, locale);
      setForm(next);
      setBaseline(next);
      setReload(false);
    }
    if (changedIdentity) {
      setTransferred(false);
      setPicking(null);
      setChosen(defaults.draft?.tables ?? null);
      setProblem(null);
      setTab('general');
      setAdvanced(false);
      setInvoiceOpen(false);
    }
  }

  // What autosave works from: the latest form, the last saved state and the version last read.
  const formRef = useRef(form);
  const baselineRef = useRef(baseline);
  const versionRef = useRef({ id: reservation?.id ?? '', version: reservation?.version ?? 0 });
  const queue = useRef<Promise<void>>(Promise.resolve());
  useLayoutEffect(() => {
    formRef.current = form;
    baselineRef.current = baseline;
  }, [form, baseline]);
  useLayoutEffect(() => {
    if (!reservation) return;
    const known = versionRef.current;
    versionRef.current =
      known.id === reservation.id
        ? { id: known.id, version: Math.max(known.version, reservation.version) }
        : { id: reservation.id, version: reservation.version };
  }, [reservation]);

  const day = useOperationalDay(form.businessDate);
  const currentOption = useMemo<TimeOption | undefined>(() => {
    if (!form.slot) return undefined;
    const [date, time] = form.slot.split(' ') as [string, string];
    return { date, time, nextDay: date > form.businessDate };
  }, [form.slot, form.businessDate]);
  const options = useMemo(
    () => timeOptions(day.data, form.businessDate, currentOption),
    [day.data, form.businessDate, currentOption],
  );
  // A new reservation without a chosen time takes the first time of the day's services.
  if (isNew && !form.slot && options[0]) {
    const slot = optionKey(options[0]);
    setForm((f) => ({ ...f, slot }));
    setBaseline((f) => ({ ...f, slot }));
  }

  // Register DR-94 (fixed in block B32): the floor can arrive after the user started typing; the
  // table field, still empty, then takes the default zone — the typed fields stay as they are.
  const lateZone = isNew && !form.seat ? defaultZone(floor) : undefined;
  if (lateZone) {
    const seat = `zone:${lateZone}`;
    setForm((f) => ({ ...f, seat }));
    setBaseline((f) => ({ ...f, seat }));
  }

  const seats = useMemo(() => seatIndex(floor), [floor]);
  // Block B18: for a saved reservation the server's engine lists the valid seats (acceptance 4) — while
  // time, party and stay are as saved; a changed form falls back to the size list and the server checks on save.
  const asSaved =
    form.slot === baseline.slot &&
    form.partySize === baseline.partySize &&
    form.durationMinutes === baseline.durationMinutes &&
    !form.occurrence;
  const feasible = useFeasible(
    reservation,
    !isNew && editable && can('table.assign') && reservation?.visitStatus !== 'done',
  );
  // The server's engine for the form as it stands: the standard stay ("Standard 2 h for 4 guests") and,
  // for a new reservation, the tables free at that moment.
  const [arrivalDate, arrivalTime] = form.slot.split(' ') as [string, string | undefined];
  const draft = useQuery({
    queryKey: [
      'reservations',
      scope.locationId,
      'feasible-draft',
      arrivalDate,
      arrivalTime,
      form.partySize,
      form.reservationTypeId,
    ],
    queryFn: () =>
      api.feasibleDraft(scope, {
        date: arrivalDate,
        time: arrivalTime!,
        partySize: form.partySize,
        reservationTypeId: form.reservationTypeId || null,
      }),
    enabled: editable && Boolean(arrivalTime) && (isNew ? can('reservation.create') : can('table.assign')),
    staleTime: 10_000,
  });
  const local = useMemo(() => seatChoices(floor, form.partySize), [floor, form.partySize]);
  const choices = useMemo<(SeatInfo & { best?: boolean; excluded?: boolean })[]>(() => {
    const fromServer = isNew ? draft.data?.items : asSaved ? feasible.data?.items : undefined;
    return fromServer
      ? fromServer.map((item) => ({
          id: item.id,
          kind: item.type,
          label: item.label,
          seats: item.seats,
          zoneId: item.zoneId,
          tableIds: seats.get(item.id)?.tableIds ?? [item.id],
          best: item.best,
          excluded: item.excluded,
        }))
      : local;
  }, [isNew, draft.data, asSaved, feasible.data, local, seats]);
  const free = choices.filter((c) => !c.excluded);
  const locked = reservation?.assignment?.locked === true;
  // DR-210: who may choose a table may also choose one that is too small, or put tables together.
  const mayPick = editable && !locked && can('table.assign') && reservation?.visitStatus !== 'done';
  const wanted: Wanted | null =
    mayPick && arrivalTime
      ? {
          date: arrivalDate,
          time: arrivalTime,
          party: form.partySize,
          durationMinutes: form.durationMinutes,
          reservationTypeId: form.reservationTypeId || null,
          ...(reservation ? { reservationId: reservation.id } : {}),
        }
      : null;
  const chosenAt = (key: string) => (chosen && seatKey(chosen.seat) === key ? chosen : null);
  /** The table field as one seat; undefined for a zone. */
  const seatNow = chosenAt(form.seat)?.group ?? seats.get(form.seat.split(':')[1] ?? '');
  const labelOfKey = (key: string) => chosenAt(key)?.label ?? seats.get(key.split(':')[1] ?? '')?.label ?? '—';
  const zones = useMemo(
    () => [...(floor?.zones ?? [])].filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder),
    [floor],
  );
  const zoneName = (zoneId: string) => floor?.zones.find((z) => z.id === zoneId)?.name ?? '';

  // ---- saving ----

  const contact = (f: Form) => {
    const name = f.name.trim();
    if (!name) return null;
    return {
      name,
      ...(f.email.trim() ? { email: f.email.trim() } : {}),
      ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
    };
  };

  /** DR-210: what the choice of table waives by itself: tables that are too small, or no table for a large party. */
  const byChoice = (f: Form): OnPurpose | undefined => {
    if (!mayPick) return undefined;
    if (f.seat.startsWith('zone:')) return withoutTable(t, f.partySize, f.seat.slice(5), floor);
    const at = chosenAt(f.seat);
    return at && holdsFor(at, f.partySize)
      ? onPurpose(t, f.partySize, at.label, !isNew && can('reservation.overbook'))
      : undefined;
  };

  const buildCreate = (extra: Partial<CreateReservationRequest>): CreateReservationRequest => {
    const [date, time] = form.slot.split(' ') as [string, string];
    const override = bothOverrides(extra.override, byChoice(form));
    const guest = contact(form);
    return {
      requestId: submitKey.current(),
      date,
      time,
      ...(form.occurrence ? { occurrence: form.occurrence } : {}),
      partySize: form.partySize,
      ...(form.durationMinutes ? { durationMinutes: form.durationMinutes } : {}),
      seat: seatFromKey(form.seat),
      channel: 'counter',
      source: form.source,
      bookingStatus: form.bookingStatus,
      ...(guest ? { guest } : {}),
      language: form.language,
      occasion: form.occasion.trim() || null,
      note: form.note.trim() || null,
      tags: form.tags,
      ...(form.offerId ? { offerId: form.offerId } : {}),
      ...(form.reservationTypeId ? { reservationTypeId: form.reservationTypeId } : {}),
      ...(invoiceDetailsOf(form.invoice) ? { invoiceDetails: invoiceDetailsOf(form.invoice) } : {}),
      ...(transferred ? { notifyGuest: false } : {}),
      ...extra,
      ...(override ? { override } : {}),
    };
  };

  // Block B32: moving a reservation with a live reward asks staff to keep or drop it (FEAT-007 O2).
  const movesExperience = (f: Form, base: Form) => reservation?.experience?.status === 'active' && f.slot !== base.slot;

  /** The fields that differ from the last saved state — one autosave request. */
  const buildPatch = (f: Form, base: Form): UpdateReservationRequest['patch'] => {
    const patch: UpdateReservationRequest['patch'] = {};
    if (f.slot !== base.slot || f.occurrence) {
      const [date, time] = f.slot.split(' ') as [string, string];
      patch.date = date;
      patch.time = time;
      if (f.occurrence) patch.occurrence = f.occurrence;
    }
    if (f.partySize !== base.partySize) patch.partySize = f.partySize;
    if (f.durationMinutes !== base.durationMinutes && f.durationMinutes) patch.durationMinutes = f.durationMinutes;
    if (f.seat !== base.seat) patch.seat = seatFromKey(f.seat);
    if (f.name !== base.name || f.phone !== base.phone || f.email !== base.email) patch.guest = contact(f);
    if (f.language !== base.language) patch.language = f.language;
    if (f.occasion !== base.occasion) patch.occasion = f.occasion.trim() || null;
    if (f.note !== base.note) patch.note = f.note.trim() || null;
    if (f.tags.join('\n') !== base.tags.join('\n')) patch.tags = f.tags;
    if (f.offerId !== base.offerId) patch.offerId = f.offerId || null;
    if (f.reservationTypeId !== base.reservationTypeId) patch.reservationTypeId = f.reservationTypeId || null;
    // The whole set is replaced; all fields empty removes the invoice details (FEAT-006 P1).
    if (JSON.stringify(f.invoice) !== JSON.stringify(base.invoice)) patch.invoiceDetails = invoiceDetailsOf(f.invoice);
    if (movesExperience(f, base) && f.experienceDecision) patch.experienceDecision = f.experienceDecision;
    return patch;
  };

  /**
   * Autosave: queues one request for what changed. The requests run one after the other, so each
   * carries the version the previous one returned.
   */
  const flush = (next: Form, extra: Partial<UpdateReservationRequest['patch']> = {}) => {
    if (!reservation || !autosave) return;
    queue.current = queue.current.then(async () => {
      const base = baselineRef.current;
      const patch = { ...buildPatch(next, base), ...extra };
      if (Object.keys(patch).length === 0) return;
      // The party, its table or its time changes: the choice of table goes with it, next to what staff waive here.
      if (['seat', 'partySize', 'time', 'durationMinutes'].some((key) => key in patch)) {
        const override = bothOverrides(patch.override, byChoice(next));
        if (override) patch.override = override;
      }
      if (movesExperience(next, base) && !next.experienceDecision) {
        setProblem({ messages: [t('bx.move.required')], ambiguous: [], overridable: [] });
        return;
      }
      if (patch.guest === null && !next.name.trim() && base.name.trim()) {
        setProblem({ messages: [t('res.editor.nameRequired')], ambiguous: [], overridable: [] });
        return;
      }
      setSaving((n) => n + 1);
      try {
        const result = await api.updateReservation(
          scope,
          reservation.id,
          { version: versionRef.current.version, patch },
          { idempotencyKey: crypto.randomUUID() },
        );
        versionRef.current = { id: reservation.id, version: result.reservation.version };
        const server = formOf(result.reservation, defaults, floor, locale);
        baselineRef.current = server;
        setBaseline(server);
        // What was typed meanwhile stays; what this request sent takes the server's answer.
        setForm((f) => {
          const merged = { ...f };
          for (const key of Object.keys(server) as (keyof Form)[])
            if (JSON.stringify(f[key]) === JSON.stringify(next[key]))
              (merged as Record<string, unknown>)[key] = server[key];
          return merged;
        });
        setProblem(null);
        setOverrideReason('');
        if (patch.seat?.type === 'tables') await refreshFloor();
        await refresh();
      } catch (error) {
        if (error instanceof ApiError && error.code === 'STALE_VERSION') {
          // Someone else changed it: show the newest version and say so.
          setReload(true);
          setProblem(null);
          toast.show(t('res.editor.conflict'));
          await refresh();
        } else {
          setProblem(describeProblem(error, t));
          body.current?.scrollTo?.({ top: 0 });
        }
      } finally {
        setSaving((n) => n - 1);
      }
    });
  };
  // Leaving with typed text still in a field (Escape, another reservation) saves it too.
  const flushRef = useRef(flush);
  useLayoutEffect(() => {
    flushRef.current = flush;
  });
  useEffect(() => () => flushRef.current(formRef.current), []);

  // A button in the invoice section (use the saved details, clear) can disappear with its click, so no
  // blur follows: once the focus is no longer inside the section, the changed set is saved.
  const invoiceKey = JSON.stringify(form.invoice);
  useEffect(() => {
    if (!autosave || invoiceKey === JSON.stringify(baselineRef.current.invoice)) return;
    const timer = setTimeout(() => {
      if (!document.activeElement?.closest('[data-info="invoice"]')) flushRef.current(formRef.current);
    }, 0);
    return () => clearTimeout(timer);
  }, [autosave, invoiceKey]);

  /** A choice: shown at once and, for a saved reservation, saved at once. */
  const change = <K extends keyof Form>(key: K, value: Form[K]) => {
    const next = { ...formRef.current, [key]: value };
    formRef.current = next;
    setForm(next);
    setProblem(null);
    flush(next);
  };
  /** Typing: shown at once, saved when the field is left. */
  const type = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setProblem(null);
  };
  const onLeave = (event: FocusEvent<HTMLDivElement>) => {
    const from = event.target as HTMLElement;
    const to = event.relatedTarget as HTMLElement | null;
    // The invoice details are one set: saved when the focus leaves the section, not between its fields.
    const invoice = from.closest('[data-info="invoice"]');
    if (invoice && to && invoice.contains(to)) return;
    flush(formRef.current);
  };

  const changeDate = (businessDate: string) => {
    if (!businessDate) return;
    const f = formRef.current;
    const [date, time] = f.slot.split(' ') as [string, string];
    const nextDay = date > f.businessDate;
    const next = {
      ...f,
      businessDate,
      slot: time ? `${nextDay ? addDays(businessDate, 1) : businessDate} ${time}` : '',
      occurrence: null,
    };
    formRef.current = next;
    setForm(next);
    setProblem(null);
    flush(next);
  };
  const changeSlot = (slot: string) => {
    const next = { ...formRef.current, slot, occurrence: null };
    formRef.current = next;
    setForm(next);
    setProblem(null);
    flush(next);
  };
  const stepTime = (step: -1 | 1) => {
    const at = options.findIndex((o) => optionKey(o) === form.slot);
    const target = options[at + step];
    if (target) changeSlot(optionKey(target));
  };
  const durationList = [...new Set([...DURATIONS, ...(form.durationMinutes ? [form.durationMinutes] : [])])].sort(
    (a, b) => a - b,
  );
  const stepDuration = (step: -1 | 1) => {
    const current = form.durationMinutes ?? draft.data?.durationMinutes ?? 120;
    const target =
      step < 0 ? [...durationList].reverse().find((m) => m < current) : durationList.find((m) => m > current);
    if (target) change('durationMinutes', target);
  };

  const create = useMutation({
    mutationFn: async (extra: { occurrence?: 'first' | 'second'; override?: { codes: string[]; reason: string } }) => {
      const key = submitKey.current();
      const override = extra.override as CreateReservationRequest['override'];
      return api.createReservation(
        scope,
        buildCreate({
          ...(extra.occurrence ? { occurrence: extra.occurrence } : {}),
          ...(override ? { override } : {}),
        }),
        { idempotencyKey: key },
      );
    },
    onSuccess: async (result) => {
      submitKey.renew();
      setTransferred(false);
      setProblem(null);
      setOverrideReason('');
      if (form.seat.startsWith('tables:')) await refreshFloor();
      await refresh();
      toast.show(t('res.editor.created'));
      onCreated(result.reservation);
    },
    onError: (error) => {
      // A definite answer ends this submit; a lost connection keeps its key so a retry repeats the same change.
      if (error instanceof ApiError) submitKey.renew();
      setProblem(describeProblem(error, t));
      body.current?.scrollTo?.({ top: 0 });
    },
  });

  const submit = () => {
    if (!form.name.trim()) {
      setProblem({ messages: [t('res.editor.nameRequired')], ambiguous: [], overridable: [] });
      setTab('general');
      body.current?.scrollTo?.({ top: 0 });
      return;
    }
    submitKey.once(() => create.mutateAsync({}));
  };
  /** Retry the refused change with a chosen occurrence or a staff override. */
  const retry = (extra: { occurrence?: 'first' | 'second'; override?: { codes: string[]; reason: string } }) => {
    if (isNew) {
      submitKey.once(() => create.mutateAsync(extra));
      return;
    }
    const next = extra.occurrence ? { ...formRef.current, occurrence: extra.occurrence } : formRef.current;
    formRef.current = next;
    setForm(next);
    flush(next, extra.override ? { override: extra.override as UpdateReservationRequest['patch']['override'] } : {});
  };

  // ---- status commands ----

  const onCommandError = (error: unknown) => toast.show(describeProblem(error, t).messages.join(' '));
  const visit = useMutation({
    mutationFn: ({ r, to }: { r: Reservation; to: VisitStatus }) =>
      api.setVisit(scope, r.id, { visitStatus: to, version: r.version }),
    onSettled: refresh,
    onError: onCommandError,
  });
  const runVisit = (to: VisitStatus) => {
    if (reservation && to !== reservation.visitStatus) visit.mutate({ r: reservation, to });
  };
  const cancel = useReservationCommand((s, r) => api.cancelReservation(s, r.id, { version: r.version }));
  // ZC item 1: staff record a late cancellation (it counts on the guest's card).
  const cancelLate = useReservationCommand((s, r) =>
    api.cancelReservation(s, r.id, { version: r.version, late: true }),
  );
  const noShow = useReservationCommand((s, r) => api.noShow(s, r.id, { version: r.version }));
  const restore = useReservationCommand((s, r) => api.restoreReservation(s, r.id, { version: r.version }));
  // DR-210: when nothing fits the party, staff choose from all tables, and that accepts the request.
  const confirm = useMutation({
    mutationFn: (choice: TableChoice | null) =>
      acceptRequest(scope, reservation!, {
        seat: choice?.seat,
        override: choice?.override,
        mayAssign: can('table.assign'),
      }),
    onSuccess: async (_result, choice) => {
      toast.show(t('res.done.confirmed'));
      if (choice?.seat.type === 'tables') await refreshFloor();
    },
    onError: (error, choice) => {
      if (!choice && wanted && nothingFits(error)) setPicking({ on: [], accept: true });
      else onCommandError(error);
    },
    onSettled: refresh,
  });
  /** DR-207, DR-210: the tables staff tapped, one or more, whether they are large enough or not. */
  const chooseTables = (choice: TableChoice) => {
    setPicking(null);
    if (picking?.accept) {
      confirm.mutate(choice);
      return;
    }
    const next = { ...formRef.current, seat: seatKey(choice.seat) };
    setChosen(choice);
    setProblem(null);
    formRef.current = next;
    setForm(next);
    flush(next, { override: choice.override });
  };
  const openPicker = () => setPicking({ on: seatNow?.tableIds ?? [] });
  // A saved booking that outgrows its table (DR-210): which tables go with it is asked at once, a moment after the
  // last change, so three taps on "+" ask once. Until staff answered, no message pushes the fields down.
  const [asked, setAsked] = useState<Problem | null>(null);
  const outgrown =
    autosave && wanted !== null && problem?.messages.length === 1 && problem.overridable.includes('too-small');
  const askTables = useRef(openPicker);
  useLayoutEffect(() => {
    askTables.current = openPicker;
  });
  useEffect(() => {
    if (!outgrown || asked === problem) return;
    const timer = setTimeout(() => {
      setAsked(problem);
      askTables.current();
    }, 600);
    return () => clearTimeout(timer);
  }, [outgrown, asked, problem]);
  const plus = wanted ? <PickButton onClick={openPicker} /> : null;
  const picker =
    picking && wanted ? (
      <TablePicker
        name={form.name.trim()}
        wanted={wanted}
        floor={floor}
        start={picking.on}
        zoneId={form.seat.startsWith('zone:') ? form.seat.slice(5) : null}
        rules={can('reservation.overbook')}
        onChoose={chooseTables}
        onClose={() => setPicking(null)}
      />
    ) : null;

  const lock = useReservationCommand((s, r) => api.lockAssignment(s, r.assignment!.id, r.version));
  const unlock = useReservationCommand((s, r) => api.unlockAssignment(s, r.assignment!.id, r.version));
  // FEAT-024 P5: the prototype's "Bevestiging opnieuw" and "Verwijderen" (cancel and hide, DR-161 e).
  const resend = useReservationCommand((s, r) => api.resendConfirmation(s, r.id));
  const remove = useReservationCommand((s, r) => api.deleteReservation(s, r.id, { version: r.version }));
  // ZC item 2: "under option" for a week (never past the arrival), and lifting it.
  const optionWeek = useReservationCommand((s, r) =>
    api.setReservationOption(s, r.id, { until: optionUntilFor(r, Date.now()), version: r.version }),
  );
  const optionLift = useReservationCommand((s, r) =>
    api.setReservationOption(s, r.id, { until: null, version: r.version }),
  );
  const reminder = useQuery({
    queryKey: ['reservation-reminder', scope.locationId, reservation?.id, reservation?.version],
    queryFn: () => api.reservationReminder(scope, reservation!.id),
    enabled: reservation !== null && tab === 'guest',
  });
  const command = (
    mutation: {
      mutate: (r: Reservation, options: { onError: (error: unknown) => void; onSuccess: () => void }) => void;
    },
    done: string,
  ) => {
    if (!reservation) return;
    mutation.mutate(reservation, { onError: onCommandError, onSuccess: () => toast.show(t(done)) });
  };

  // The History tab, and the footer's "last changed by".
  const history = useHistory(reservation, can('audit.activity_read'));
  // Block B22a: the offers the counter may book (the server checks day, time and party) and the phases.
  const offerQuery = useOffers(editable);
  const offers = (offerQuery.data?.items ?? []).filter(
    (o) => (o.enabledHere && o.active && !o.archived) || o.id === form.offerId,
  );
  const chosenOffer = offerQuery.data?.items.find((o) => o.id === form.offerId);
  const phaseQuery = usePhases();
  const phases = phaseQuery.data?.items ?? [];
  const reservationTags = useTags('reservation').data?.items ?? [];
  const guestTags = useTags('guest');
  const tagColour = (name: string, list: TagDefinition[]) => list.find((x) => x.name === name)?.colour ?? '#6F6F69';
  // Block B29: the active types, plus the one this reservation carries if it was switched off since.
  const typeQuery = useReservationTypes();
  const allTypes = typeQuery.data?.items ?? [];
  // FEAT-020 (AC-1): a type is not offered on a day its rules leave out; the one already chosen stays visible.
  const typeOptions = allTypes.filter(
    (x) => (x.active && offeredOn(x.availability, arrivalDate || form.businessDate)) || x.id === form.reservationTypeId,
  );
  const chosenType = allTypes.find((x) => x.id === form.reservationTypeId);
  const currentType = reservation?.reservationTypeId
    ? allTypes.find((x) => x.id === reservation.reservationTypeId)
    : undefined;
  const phase = useMutation({
    mutationFn: ({ r, phaseId }: { r: Reservation; phaseId: string | null }) =>
      api.setPhase(scope, r.id, { phaseId, version: r.version }),
    onSettled: refresh,
    onError: onCommandError,
    onSuccess: () => toast.show(t('res.phase.done')),
  });
  // The guest's profile: characteristics and history on the Guest tab (guest.read).
  const guestId = reservation?.guestId ?? null;
  const guest = useQuery({
    queryKey: ['guest', scope.organisationId, guestId],
    queryFn: () => api.guest(scope.organisationId, guestId!),
    enabled: guestId !== null && can('guest.read') && tab === 'guest',
  });
  const here = guest.data?.locations.find((l) => l.locationId === location.id);
  const openProfile = () => guestId && navigate(`/l/${location.id}/guests?g=${guestId}`);

  // Block B31: the paperclip (and the header line) open the details at the first additional information
  // that is there — the remark, the files or the invoice details — with the focus on that section's
  // heading (FEAT-004 P4, P5).
  const jumpTarget = reservation
    ? isRemark(reservation.note)
      ? 'remark'
      : reservation.attachmentCount
        ? 'attachments'
        : reservation.hasInvoiceDetails
          ? 'invoice'
          : null
    : null;
  const [tick, setTick] = useState(0);
  /** The section chosen under "Advanced" of the simple panel. */
  const [part, setPart] = useState<'attachments' | 'invoice' | null>(null);
  const showInfo = () => {
    if (!jumpTarget) return;
    setPart(null);
    if (jumpTarget !== 'remark') setAdvanced(true);
    setTab('general');
    if (jumpTarget === 'invoice') setInvoiceOpen(true);
    setTick((n) => n + 1);
  };
  const [jumped, setJumped] = useState<number | undefined>(undefined);
  if (jump !== jumped) {
    setJumped(jump);
    showInfo();
  }
  useEffect(() => {
    const goal = part ?? jumpTarget;
    if (tick === 0 || !goal) return;
    const frame = requestAnimationFrame(() => {
      const scroller = body.current;
      const target = scroller?.querySelector<HTMLElement>(`[data-info="${goal}"]`);
      const heading = target?.querySelector<HTMLElement>('h3 button') ?? target?.querySelector<HTMLElement>('h3');
      if (!scroller || !target || !heading) return;
      // Only the panel's own body scrolls; the page and the panel around it stay where they are.
      const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTo?.({ top: Math.max(0, top - 8) });
      if (heading.tagName === 'H3') heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request to show the information
  }, [tick]);

  // ---- rendering ----

  const r = reservation;
  const title = form.name.trim() || (isNew ? t('res.editor.new') : guestLabel(t, r?.guest) || t('res.noName'));
  const seatLabel = r?.seatId ? (seats.get(r.seatId)?.label ?? '') : null;
  // The one visit step of the prototype: Arrived → Seated → Table free → Put back.
  const step: VisitStatus | null = r ? (r.visitStatus === 'done' ? 'expected' : nextVisit(r)) : null;
  const seated = r?.visitStatus === 'seated' || r?.visitStatus === 'done';
  const end = r
    ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: r.timeZone }).format(
        new Date(Date.parse(r.startAt) + r.durationMinutes * 60_000),
      )
    : null;
  const clock = (instant: string) =>
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: location.timezone }).format(
      new Date(instant),
    );
  const menuItems = r
    ? [
        live && r.visitStatus === 'expected' && (r.guest?.email || r.guest?.phone) && can('reservation.modify')
          ? { key: 'resend', label: t('res.action.resend'), run: () => command(resend, 'res.done.resent') }
          : null,
        live && r.visitStatus === 'expected' && can('reservation.create')
          ? {
              key: 'toWaitlist',
              label: t('res.action.toWaitlist'),
              // The guest goes along in the router state, never in the address (personal data).
              run: () =>
                navigate(`/l/${location.id}/waitlist?date=${r.businessDate}&w=new`, {
                  state: {
                    waitlistPrefill: {
                      name: r.guest?.name ?? '',
                      phone: r.guest?.phone ?? '',
                      email: r.guest?.email ?? '',
                      language: r.language,
                      partySize: r.partySize,
                      wantedTime: r.time,
                      note: r.note ?? '',
                    },
                  },
                }),
            }
          : null,
        r.bookingStatus === 'request' && can('reservation.modify')
          ? { key: 'confirm', label: t('res.action.confirm'), run: () => confirm.mutate(null) }
          : null,
        // Lifting stays possible after the arrival time while the guest is expected (Codex finding 2);
        // setting one needs an arrival still ahead.
        live && r.visitStatus === 'expected' && can('reservation.modify') && r.optionUntil
          ? {
              key: 'optionLift',
              label: t('res.action.optionLift'),
              run: () => command(optionLift, 'res.done.optionLifted'),
            }
          : null,
        live &&
        r.visitStatus === 'expected' &&
        can('reservation.modify') &&
        !r.optionUntil &&
        Date.parse(r.startAt) > now
          ? {
              key: 'optionWeek',
              label: t('res.action.optionWeek'),
              run: () => command(optionWeek, 'res.done.optionSet'),
            }
          : null,
        r.bookingStatus === 'request' && r.visitStatus === 'expected' && can('reservation.modify')
          ? { key: 'propose', label: t('res.action.propose'), run: () => setProposing(true) }
          : null,
        r.bookingStatus === 'confirmed' && r.visitStatus === 'expected' && can('reservation.cancel')
          ? { key: 'noShow', label: t('res.action.noShow'), run: () => command(noShow, 'res.done.noShow') }
          : null,
        live && r.visitStatus === 'expected' && can('reservation.cancel')
          ? {
              key: 'cancel',
              label: t('res.action.cancel'),
              run: () => command(cancel, 'res.done.cancelled'),
              danger: true,
            }
          : null,
        live && r.visitStatus === 'expected' && can('reservation.cancel')
          ? {
              key: 'cancelLate',
              label: t('res.action.cancelLate'),
              run: () => command(cancelLate, 'res.done.cancelledLate'),
              danger: true,
            }
          : null,
        !live && can('reservation.cancel')
          ? { key: 'restore', label: t('res.action.restore'), run: () => command(restore, 'res.done.restored') }
          : null,
        live && r.assignment && r.visitStatus !== 'done' && can('table.lock')
          ? r.assignment.locked
            ? { key: 'unlock', label: t('assignment.unlock'), run: () => command(unlock, 'assignment.unlocked') }
            : { key: 'lock', label: t('assignment.lock'), run: () => command(lock, 'assignment.lockedDone') }
          : null,
        r.visitStatus === 'expected' && can('reservation.cancel')
          ? {
              key: 'delete',
              label: t('res.action.delete'),
              danger: true,
              run: () =>
                remove.mutate(r, {
                  onError: onCommandError,
                  onSuccess: () => {
                    toast.show(t('res.done.deleted'));
                    onClose();
                  },
                }),
            }
          : null,
      ].filter((item): item is NonNullable<typeof item> => item !== null)
    : [];
  /** Booking status chips: what each one does from the current status (the server checks). */
  const statusAction = (to: Reservation['bookingStatus']): (() => void) | null => {
    if (!r || to === r.bookingStatus) return null;
    if (to === 'confirmed')
      return r.bookingStatus === 'request'
        ? can('reservation.modify')
          ? () => confirm.mutate(null)
          : null
        : can('reservation.cancel')
          ? () => command(restore, 'res.done.restored')
          : null;
    if (to === 'cancelled' && live && r.visitStatus === 'expected' && can('reservation.cancel'))
      return () => command(cancel, 'res.done.cancelled');
    if (
      to === 'no_show' &&
      r.bookingStatus === 'confirmed' &&
      r.visitStatus === 'expected' &&
      can('reservation.cancel')
    )
      return () => command(noShow, 'res.done.noShow');
    return null;
  };
  const lastEntry = history.data?.items[0];
  const lastWho = lastEntry
    ? lastEntry.actor.id === me.user.id
      ? me.user.name
      : (lastEntry.actor.name ?? actorText(t, lastEntry))
    : null;

  const busy = create.isPending || saving > 0;
  const tabs: Tab[] = isNew
    ? ['general', 'guest']
    : [
        'general',
        'guest',
        ...(can('audit.activity_read') ? (['history'] as const) : []),
        // Block B22b: the guest's messages (reservation.read; DR-74 f).
        ...(can('reservation.read') ? (['messages'] as const) : []),
        // Block B20: why this table (reservation.read; OPT-008).
        ...(can('reservation.read') && r?.assignment ? (['why'] as const) : []),
      ];
  const tagPill = (name: string, colour: string, on = true) => (
    <span
      className="tagpill"
      style={on ? { color: colour, borderColor: `${colour}44`, background: `${colour}14` } : undefined}
    >
      <i className="tagdot" style={{ background: on ? colour : 'var(--hairline)' }} />
      {name}
    </span>
  );

  const problemBox = problem ? (
    <div className="vwrap" role="alert">
      {problem.messages.map((message) => (
        <div key={message} className="vmsg fout">
          <Icon name="x" />
          <span>{message}</span>
        </div>
      ))}
      {chosenType && problem.codes?.some((code) => code.startsWith('type-')) ? (
        // FEAT-020 item 4: the rule named, and when the type can be booked instead.
        <div className="vmsg waar">
          <Icon name="calendar" />
          <span>
            {t('res.type.allowed', {
              name: chosenType.name,
              rule: availabilitySummary(t, chosenType.availability, zones, locale),
            })}
          </span>
        </div>
      ) : null}
      {problem.ambiguous.length ? (
        <fieldset className="choice">
          <legend className="sr-only">{t('res.occurrence.legend')}</legend>
          {problem.ambiguous.map((option) => (
            <button
              key={option.occurrence}
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => retry({ occurrence: option.occurrence })}
            >
              {t(`res.occurrence.${option.occurrence}`, {
                time: currentOption?.time ?? '',
                offset: `UTC${option.offsetMinutes >= 0 ? '+' : '−'}${Math.abs(option.offsetMinutes) / 60}`,
              })}
            </button>
          ))}
        </fieldset>
      ) : null}
      {problem.overridable.includes('too-small') && wanted ? (
        <button type="button" className="btn-secondary" disabled={busy} onClick={openPicker}>
          <Icon name="table" /> {t('res.pick.title')}
        </button>
      ) : problem.overridable.length && can('reservation.overbook') ? (
        <div className="override">
          <label htmlFor={`${id}-reason`}>{t('res.override.reason')}</label>
          <input
            id={`${id}-reason`}
            value={overrideReason}
            onChange={(event) => setOverrideReason(event.target.value)}
            maxLength={500}
          />
          <div>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy || overrideReason.trim().length < 3}
              onClick={() =>
                retry({
                  ...(form.occurrence ? { occurrence: form.occurrence } : {}),
                  override: { codes: problem.overridable, reason: overrideReason.trim() },
                })
              }
            >
              {t('res.override.submit')}
            </button>
          </div>
        </div>
      ) : null}
      {autosave && dirty ? (
        <button
          type="button"
          className="btn-text"
          onClick={() => {
            setForm(baselineRef.current);
            formRef.current = baselineRef.current;
            setProblem(null);
          }}
        >
          {t('res.editor.undoChange')}
        </button>
      ) : null}
    </div>
  ) : null;
  const shownProblem = outgrown && (asked !== problem || picking) ? null : problemBox;

  const general = editable ? (
    <>
      {shownProblem}
      {/* Block B32: the Booking Experience reward — Floor Staff record it too (DR-95 b). */}
      {r?.experience ? (
        <RewardPanel
          r={r}
          moving={movesExperience(form, baseline)}
          decision={form.experienceDecision}
          onDecision={(decision) => change('experienceDecision', decision)}
        />
      ) : null}
      {/* FEAT-025 P1 slice 3b: the gift card or package the guest comes with (giftcard.read). */}
      {r ? <ReservationGiftCardLine reservationId={r.id} /> : null}
      {/* FEAT-024 P5 part 3: agreements and benefits (prototype voordelenSectie). */}
      {r ? <AgreementsSection reservation={r} /> : null}
      <div className="edsec">
        <h3>
          {t('res.editor.section.booking')} <span className="pill sig">{t('res.editor.required')}</span>
        </h3>
        <p className="sub">{t('res.editor.section.bookingSub')}</p>
        {reservation ? <PredictedStay reservation={reservation} /> : null}
        {isNew ? (
          <div className="field">
            <label htmlFor={`${id}-draftname`}>
              {t('res.field.name')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-draftname`}
              type="text"
              value={form.name}
              maxLength={200}
              autoComplete="off"
              onChange={(e) => type('name', e.target.value)}
            />
          </div>
        ) : null}
        <div className="fgrid3">
          <div className="field">
            <label htmlFor={`${id}-date`}>
              {t('res.field.date')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-date`}
              type="date"
              value={form.businessDate}
              onChange={(e) => changeDate(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-time`}>
              {t('res.field.time')}
              <span className="req">*</span>
            </label>
            <div className="rowflex" style={{ gap: 7 }}>
              <select
                id={`${id}-time`}
                style={{ flex: 1 }}
                value={form.slot}
                onChange={(e) => changeSlot(e.target.value)}
              >
                {options.length === 0 ? <option value="">{t('res.field.noTimes')}</option> : null}
                {options.map((o) => (
                  <option key={optionKey(o)} value={optionKey(o)}>
                    {o.time}
                    {o.nextDay ? ' +1' : ''}
                  </option>
                ))}
              </select>
              {isNew ? null : (
                <>
                  <button
                    type="button"
                    className="icbtn"
                    aria-label={t('res.field.timeEarlier')}
                    title={t('res.field.timeEarlier')}
                    onClick={() => stepTime(-1)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="icbtn"
                    aria-label={t('res.field.timeLater')}
                    title={t('res.field.timeLater')}
                    onClick={() => stepTime(1)}
                  >
                    +
                  </button>
                </>
              )}
            </div>
            {form.occurrence ? <span className="hint">{t(`res.occurrence.chosen.${form.occurrence}`)}</span> : null}
          </div>
          <div className="field">
            <label htmlFor={`${id}-party`}>
              {t('res.field.party')}
              <span className="req">*</span>
            </label>
            <div className="stepper">
              <button
                type="button"
                aria-label={t('res.field.partyLess')}
                onClick={() => change('partySize', Math.max(1, form.partySize - 1))}
              >
                −
              </button>
              <input
                id={`${id}-party`}
                className="val"
                type="number"
                min={1}
                max={1000}
                value={form.partySize}
                onChange={(e) => type('partySize', Math.min(1000, Math.max(1, Number(e.target.value) || 1)))}
                style={{ border: 'none', background: 'none', minHeight: 0, padding: 0, width: 86 }}
              />
              <button
                type="button"
                aria-label={t('res.field.partyMore')}
                onClick={() => change('partySize', Math.min(1000, form.partySize + 1))}
              >
                +
              </button>
            </div>
          </div>
        </div>
        <div className="field">
          <span className="flabel" id={`${id}-seat`}>
            {t('res.field.seat')}
          </span>
          <div className="rowflex wrap" role="group" aria-labelledby={`${id}-seat`} style={{ gap: 7 }}>
            <button
              type="button"
              className={`chip${form.seat.startsWith('zone:') ? ' on' : ''}`}
              aria-pressed={form.seat.startsWith('zone:')}
              disabled={locked}
              onClick={() => {
                if (form.seat.startsWith('zone:')) return;
                const zone = seatNow?.zoneId ?? r?.zoneId ?? defaultZone(floor);
                if (zone) change('seat', `zone:${zone}`);
              }}
            >
              {t('res.field.noAssignYet')}
            </button>
            {form.seat && !form.seat.startsWith('zone:') && !choices.some((c) => `${c.kind}:${c.id}` === form.seat) ? (
              <button type="button" className="chip on" aria-pressed="true">
                {labelOfKey(form.seat)}
              </button>
            ) : null}
            {can('table.assign')
              ? choices.slice(0, 12).map((c) => {
                  const key = `${c.kind}:${c.id}`;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`chip${form.seat === key ? ' on' : ''}`}
                      aria-pressed={form.seat === key}
                      disabled={locked}
                      title={`${zoneName(c.zoneId)} · ${t('res.field.seatSize', { count: c.seats })}${c.excluded ? ` · ${t('assign.panel.excluded')}` : ''}`}
                      onClick={() => change('seat', key)}
                    >
                      {c.label}
                      <span className="ink3"> {c.seats}p</span>
                      {c.best ? <span className="pill sig">{t('res.field.bestMatch')}</span> : null}
                    </button>
                  );
                })
              : null}
            {plus}
          </div>
          {form.seat.startsWith('zone:') ? (
            <div className="field" style={{ margin: '10px 0 0' }}>
              <label htmlFor={`${id}-zone`}>{t('res.field.zoneWithoutTable')}</label>
              <select
                id={`${id}-zone`}
                className="selin"
                value={form.seat}
                disabled={locked}
                onChange={(e) => change('seat', e.target.value)}
              >
                {zones.map((z) => (
                  <option key={z.id} value={`zone:${z.id}`}>
                    {z.name}
                  </option>
                ))}
              </select>
              <span className="hint">{t('res.field.zoneWithoutTableHint')}</span>
            </div>
          ) : null}
          <span className="hint">
            {locked
              ? t('assignment.lockedHint')
              : free.length
                ? t('res.field.freeAt', { count: free.length, time: currentOption?.time ?? '' })
                : t('res.field.nothingFree')}
          </span>
        </div>
        <div className="fgrid2">
          <div className="field">
            <label htmlFor={`${id}-duration`}>{t('res.field.duration')}</label>
            <div className="rowflex" style={{ gap: 7 }}>
              <select
                id={`${id}-duration`}
                style={{ flex: 1 }}
                value={form.durationMinutes ?? ''}
                onChange={(e) => change('durationMinutes', e.target.value ? Number(e.target.value) : null)}
              >
                {isNew ? <option value="">{t('res.field.durationDefault')}</option> : null}
                {durationList.map((m) => (
                  <option key={m} value={m}>
                    {t('res.field.minutes', { count: m })}
                  </option>
                ))}
              </select>
              {isNew ? null : (
                <>
                  <button
                    type="button"
                    className="icbtn"
                    aria-label={t('res.field.durationShorter')}
                    title={t('res.field.durationShorter')}
                    onClick={() => stepDuration(-1)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="icbtn"
                    aria-label={t('res.field.durationLonger')}
                    title={t('res.field.durationLonger')}
                    onClick={() => stepDuration(1)}
                  >
                    +
                  </button>
                </>
              )}
            </div>
            {draft.data ? (
              <span className="hint">
                {t('res.field.standardStay', {
                  stay: t('res.field.minutes', { count: draft.data.durationMinutes }),
                  guests: t('res.guests', { count: form.partySize }),
                })}
              </span>
            ) : null}
          </div>
          {offers.length ? (
            <div className="field">
              <label htmlFor={`${id}-offer`}>{t('res.field.arrangement')}</label>
              <select id={`${id}-offer`} value={form.offerId} onChange={(e) => change('offerId', e.target.value)}>
                <option value="">{t('res.offer.none')}</option>
                {offers.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              <span className="hint">
                {chosenOffer && (!chosenOffer.active || chosenOffer.archived)
                  ? t('res.offer.notValid', { name: chosenOffer.name })
                  : t('res.offer.hint')}
              </span>
            </div>
          ) : null}
        </div>
        <div className="field">
          <span className="flabel" id={`${id}-type`}>
            {t('res.type.label')}
          </span>
          {typeOptions.length ? (
            <div className="rowflex wrap" role="group" aria-labelledby={`${id}-type`}>
              <button
                type="button"
                className={`chip${form.reservationTypeId === '' ? ' on' : ''}`}
                aria-pressed={form.reservationTypeId === ''}
                onClick={() => change('reservationTypeId', '')}
              >
                {t('res.type.none')}
              </button>
              {typeOptions.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  className={`chip${form.reservationTypeId === x.id ? ' on' : ''}`}
                  aria-pressed={form.reservationTypeId === x.id}
                  onClick={() => change('reservationTypeId', x.id)}
                >
                  <i className="typedot" style={{ background: x.colour }} />
                  {x.name}
                  {x.active ? null : (
                    <>
                      {' '}
                      <span className="ink3">{t('res.type.off')}</span>
                    </>
                  )}
                </button>
              ))}
            </div>
          ) : null}
          <span className="hint">{typeOptions.length ? t('res.type.hint') : t('res.type.noneYet')}</span>
        </div>
        <div className="field">
          <span className="flabel" id={`${id}-status`}>
            {t('res.field.bookingStatus')}
          </span>
          <div className="statusrow" role="group" aria-labelledby={`${id}-status`}>
            {(isNew
              ? (['confirmed', 'request'] as const)
              : (['confirmed', 'request', 'cancelled', 'no_show'] as const)
            ).map((s) => {
              const on = isNew ? form.bookingStatus === s : r?.bookingStatus === s;
              const allowed = isNew || on || statusAction(s) !== null;
              return (
                <button
                  key={s}
                  type="button"
                  className={`chip${on ? ' on' : ''}`}
                  aria-pressed={on}
                  disabled={!allowed}
                  onClick={() => {
                    if (isNew) change('bookingStatus', s as Form['bookingStatus']);
                    else statusAction(s)?.();
                  }}
                >
                  {t(`res.booking.${s}`)}
                </button>
              );
            })}
          </div>
          <span className="hint">{t('res.field.bookingStatusHint')}</span>
        </div>
        {r && r.bookingStatus === 'confirmed' && can('reservation.service') ? (
          <div className="field">
            <span className="flabel" id={`${id}-visit`}>
              {t('res.field.visit')}
            </span>
            <div className="statusrow" role="group" aria-labelledby={`${id}-visit`}>
              {(['expected', 'arrived', 'seated', 'done'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`chip${r.visitStatus === v ? ' on' : ''}`}
                  aria-pressed={r.visitStatus === v}
                  disabled={visit.isPending}
                  onClick={() => runVisit(v)}
                >
                  {t(`res.visit.${v}`)}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {r && live && can('reservation.service') && phases.some((p) => p.active) ? (
          <div className="field">
            <span className="flabel" id={`${id}-phase`}>
              {t('res.field.phase')}
            </span>
            <div className="statusrow" role="group" aria-labelledby={`${id}-phase`}>
              {phases
                .filter((p) => (p.active && p.stage === (seated ? 'seated' : 'before')) || p.id === r.phaseId)
                .map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`chip${r.phaseId === p.id ? ' on' : ''}`}
                    aria-pressed={r.phaseId === p.id}
                    disabled={phase.isPending}
                    onClick={() => phase.mutate({ r, phaseId: r.phaseId === p.id ? null : p.id })}
                  >
                    {p.name}
                  </button>
                ))}
            </div>
            <span className="hint">
              {seated ? t('res.field.phaseHintSeated') : t('res.field.phaseHintBefore')} {t('res.field.manageAt')}{' '}
              <Link className="btn-text inline" to={`/l/${location.id}/settings/phases`}>
                {t('res.field.phasesLink')}
              </Link>
              .
            </span>
          </div>
        ) : null}
        <div className="field">
          <span className="flabel" id={`${id}-tags`}>
            {t('res.field.characteristics')}
          </span>
          <div className="rowflex wrap" role="group" aria-labelledby={`${id}-tags`} style={{ gap: 7 }}>
            {[
              ...reservationTags.filter((x) => x.active || form.tags.includes(x.name)).map((x) => x.name),
              ...form.tags.filter((name) => !reservationTags.some((x) => x.name === name)),
            ].map((name) => {
              const on = form.tags.includes(name);
              const definition = reservationTags.find((x) => x.name === name);
              return (
                <button
                  key={name}
                  type="button"
                  className="tagbtn"
                  aria-pressed={on}
                  title={definition?.description ?? undefined}
                  onClick={() => change('tags', on ? form.tags.filter((x) => x !== name) : [...form.tags, name])}
                >
                  {tagPill(name, tagColour(name, reservationTags), on)}
                </button>
              );
            })}
          </div>
          <span className="hint">
            {t('res.field.characteristicsHint')}{' '}
            <Link className="btn-text inline" to={`/l/${location.id}/settings/rtags`}>
              {t('res.field.tagsLink')}
            </Link>
            .
          </span>
        </div>
        <div className="field" style={{ margin: 0 }}>
          <span className="flabel" id={`${id}-source`}>
            {t('res.field.source')}
          </span>
          <div className="statusrow" role="group" aria-labelledby={`${id}-source`}>
            {(isNew ? STAFF_SOURCES : ALL_SOURCES.filter((s) => s !== 'import' || r?.source === 'import')).map((s) => {
              const on = isNew ? form.source === s : r?.source === s;
              return (
                <button
                  key={s}
                  type="button"
                  className={`chip${on ? ' on' : ''}`}
                  aria-pressed={on}
                  disabled={!isNew && !on}
                  onClick={() => isNew && change('source', s as Form['source'])}
                >
                  {t(`res.source.${s}`)}
                </button>
              );
            })}
          </div>
          {isNew ? (
            // DR-191 (NM-2): the quick panel's checkbox, for a new booking only.
            <label className="qp-check">
              <input type="checkbox" checked={transferred} onChange={(e) => setTransferred(e.target.checked)} />
              <span>{t('res.quick.noMail')}</span>
            </label>
          ) : null}
          {r?.transferred ? (
            <span className="hint" data-testid="transferred">
              {t('res.editor.transferred')}
            </span>
          ) : null}
          {r?.source === 'google' ? (
            <span className="hint" data-testid="origin-google">
              {originLabel(t, r)}
            </span>
          ) : !isNew ? (
            <span className="hint">{t('res.field.sourceFixed')}</span>
          ) : null}
        </div>
      </div>

      <div className="edsec" data-info="remark">
        <h3>{t('res.editor.section.note')}</h3>
        <p className="sub">{t('res.editor.section.noteSub')}</p>
        <div className="field" style={{ margin: 0 }}>
          <label className="sr-only" htmlFor={`${id}-note`}>
            {t('res.field.note')}
          </label>
          <textarea
            id={`${id}-note`}
            value={form.note}
            maxLength={1000}
            placeholder={t('res.field.notePlaceholder')}
            onChange={(e) => type('note', e.target.value)}
          />
        </div>
        <div className="field" style={{ margin: '12px 0 0' }}>
          <label htmlFor={`${id}-occasion`}>{t('res.field.occasion')}</label>
          <input
            id={`${id}-occasion`}
            type="text"
            value={form.occasion}
            maxLength={200}
            onChange={(e) => type('occasion', e.target.value)}
          />
        </div>
      </div>
    </>
  ) : r ? (
    <>
      <ReadOnly r={r} seatLabel={seatLabel} zone={zoneName(r.zoneId)} type={currentType?.name} locale={locale} />
      {r.experience ? (
        <RewardPanel
          r={r}
          moving={false}
          decision={form.experienceDecision}
          onDecision={(decision) => type('experienceDecision', decision)}
        />
      ) : null}
      <ReservationGiftCardLine reservationId={r.id} />
      <AgreementsSection reservation={r} />
    </>
  ) : null;

  const guestTab = (
    <>
      {editable ? shownProblem : null}
      <div className="edsec">
        <h3>{t('res.guestTab.contact')}</h3>
        <p className="sub">{t('res.editor.section.guestSub')}</p>
        {reminder.data && r ? (
          <p className="t-sm ink2" data-reminder={reminder.data.planned || reminder.data.sms ? 'yes' : 'no'}>
            {reminder.data.planned
              ? t(reminder.data.sms ? 'res.reminder.plannedSms' : 'res.reminder.planned', {
                  // ZC item 4: the stored moment's lead, not an assumed 24 hours.
                  count: reminderLeadHours(r.startAt, reminder.data.dueAt ?? r.startAt),
                })
              : reminder.data.sms
                ? // ZC item 4 (Codex): only a phone number, so the reminder goes by text message only.
                  t('res.reminder.plannedSmsOnly')
                : !reminder.data.enabled
                  ? t('res.reminder.off')
                  : // ZC item 4 (Codex): a night service can give daysAhead -1; only a real count below a real threshold.
                    reminder.data.minDays > 0 &&
                      reminder.data.daysAhead >= 0 &&
                      reminder.data.daysAhead < reminder.data.minDays
                    ? t('res.reminder.none', { count: reminder.data.daysAhead, min: reminder.data.minDays })
                    : // ZC item 4 (Codex): the API gives no skip reason (no address, the hours window,
                      // a cancellation), so the line names none rather than a wrong one.
                      t('res.reminder.noneNeutral')}
          </p>
        ) : null}
        <div className="fgrid2">
          <div className="field">
            <label htmlFor={`${id}-name`}>
              {t('res.field.name')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-name`}
              type="text"
              value={form.name}
              maxLength={200}
              autoComplete="off"
              readOnly={!editable}
              onChange={(e) => type('name', e.target.value)}
            />
          </div>
          {editable ? (
            <PhoneField
              label={t('res.field.phone')}
              value={form.phone}
              defaultCountry={location.address.country}
              onChange={(v) => type('phone', v)}
            />
          ) : (
            <div className="field">
              <label htmlFor={`${id}-phone`}>{t('res.field.phone')}</label>
              <input id={`${id}-phone`} type="text" value={form.phone} readOnly />
            </div>
          )}
          <div className="field">
            <label htmlFor={`${id}-email`}>{t('res.field.email')}</label>
            <input
              id={`${id}-email`}
              type="email"
              value={form.email}
              maxLength={254}
              autoComplete="off"
              readOnly={!editable}
              onChange={(e) => type('email', e.target.value)}
            />
          </div>
          <div className="field">
            <span className="flabel">{t('res.guestTab.traits')}</span>
            <div className="rowflex wrap" style={{ gap: 7, minHeight: 38, alignItems: 'center' }}>
              {guest.data?.tags.length ? (
                guest.data.tags.map((name) => (
                  <span key={name}>{tagPill(name, tagColour(name, guestTags.data?.items ?? []))}</span>
                ))
              ) : (
                <span className="t-sm ink3">{t('res.guestTab.noTraits')}</span>
              )}
            </div>
            <span className="hint">
              {t('res.guestTab.traitsHint')}{' '}
              {guestId ? (
                <button type="button" className="btn-text inline" onClick={openProfile}>
                  {t('res.guestTab.profileLink')}
                </button>
              ) : (
                t('res.guestTab.profileLink')
              )}
              .
            </span>
          </div>
          <div className="field">
            <span className="flabel" id={`${id}-language`}>
              {t('res.field.language')}
            </span>
            <div className="statusrow" role="group" aria-labelledby={`${id}-language`}>
              {SUPPORTED_LOCALES.map((l) => (
                <button
                  key={l}
                  type="button"
                  className={`chip${form.language === l ? ' on' : ''}`}
                  aria-pressed={form.language === l}
                  disabled={!editable}
                  onClick={() => change('language', l)}
                >
                  {t(`language.${l}`)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      {here && (here.visits > 0 || here.noShows > 0) ? (
        <div className="edsec">
          <h3>
            {t('res.guestTab.history')}{' '}
            <span className="pill neu">{t('res.guestTab.visitsPill', { count: here.visits })}</span>
          </h3>
          <p className="sub">{t('res.guestTab.historySub')}</p>
          <div className="fgrid3">
            <div>
              <span className="t-sm ink3">{t('res.guestTab.visits')}</span>
              <div className="bigfig">{here.visits}</div>
            </div>
            <div>
              <span className="t-sm ink3">{t('res.guestTab.noShows')}</span>
              <div className={`bigfig${here.noShows ? ' cau' : ''}`}>
                {t('res.guestTab.times', { count: here.noShows })}
              </div>
            </div>
          </div>
          {here.notes ? (
            <div className="secguide" style={{ margin: '14px 0 0' }}>
              {here.notes}
            </div>
          ) : null}
          <button type="button" className="btn-text" style={{ padding: '8px 0 0' }} onClick={openProfile}>
            {t('res.guestTab.openProfile')} <Icon name="arrow" />
          </button>
        </div>
      ) : (
        <div className="edsec">
          <h3>{t('res.guestTab.history')}</h3>
          <p className="sub">{t('res.guestTab.firstTime')}</p>
          {guestId && can('guest.read') ? (
            <button type="button" className="btn-text" style={{ padding: 0 }} onClick={openProfile}>
              {t('res.guestTab.openProfile')} <Icon name="arrow" />
            </button>
          ) : null}
        </div>
      )}
    </>
  );

  if (simple && r) {
    const request = r.bookingStatus === 'request' && r.visitStatus === 'expected';
    const savedSeat = seats.get(r.seatId ?? '');
    const tables = [
      ...(form.seat.startsWith('zone:') ? [{ value: form.seat, label: t('res.noTable') }] : []),
      ...(!form.seat.startsWith('zone:') && !choices.some((c) => `${c.kind}:${c.id}` === form.seat)
        ? [{ value: form.seat, label: labelOfKey(form.seat) }]
        : []),
      ...choices.map((c) => ({
        value: `${c.kind}:${c.id}`,
        label: `${c.label} · ${t('res.field.seatSize', { count: c.seats })}`,
      })),
    ];
    const offerName = r.offerId ? offerQuery.data?.items.find((o) => o.id === r.offerId)?.name : undefined;
    const waits = live && r.visitStatus === 'expected';
    return (
      <>
        {picker}
        <SimpleReservation
          key={r.id}
          onMove={onMove}
          reservation={r}
          title={title}
          status={
            request
              ? { kind: 'waiting', label: t('res.waiting.title') }
              : live
                ? {
                    kind: r.visitStatus === 'expected' ? 'expected' : r.visitStatus === 'done' ? 'ended' : 'here',
                    label: t(`res.visit.${r.visitStatus}`),
                  }
                : { kind: 'ended', label: bookingLabel(t, r) }
          }
          day={formatBusinessDate(r.businessDate, locale)}
          hours={`${r.time}${isNextDay(r) ? ' (+1)' : ''} – ${end}`}
          table={savedSeat ? t('res.simple.table', { table: savedSeat.label }) : t('res.noTable')}
          marks={[
            ...(currentType ? [{ key: 'type', label: currentType.name }] : []),
            ...(offerName ? [{ key: 'offer', label: offerName }] : []),
            ...r.tags.map((name) => ({ key: `tag-${name}`, label: name })),
            ...(r.occasion ? [{ key: 'occasion', label: r.occasion }] : []),
          ]}
          saved={
            busy
              ? t('res.editor.saving')
              : !editable
                ? t('res.editor.readOnly')
                : problem && dirty
                  ? t('res.editor.notSaved')
                  : t('res.editor.allSaved')
          }
          problem={shownProblem}
          extras={
            <>
              {r.experience ? (
                <RewardPanel
                  r={r}
                  moving={editable && movesExperience(form, baseline)}
                  decision={form.experienceDecision}
                  onDecision={(decision) => change('experienceDecision', decision)}
                />
              ) : null}
              <ReservationGiftCardLine reservationId={r.id} />
            </>
          }
          editable={editable}
          party={form.partySize}
          onParty={(n) => change('partySize', n)}
          onTypeParty={(n) => type('partySize', n)}
          date={form.businessDate}
          onDate={changeDate}
          times={options.map((o) => ({ value: optionKey(o), label: `${o.time}${o.nextDay ? ' +1' : ''}` }))}
          time={form.slot}
          onTime={changeSlot}
          tables={tables}
          addTable={plus}
          tableValue={form.seat}
          onTable={can('table.assign') && !locked ? (value) => change('seat', value) : null}
          note={form.note}
          onNote={(value) => type('note', value)}
          onLeave={() => flush(formRef.current)}
          step={
            request
              ? can('reservation.modify')
                ? {
                    label: t('res.waiting.accept'),
                    icon: 'check',
                    busy: confirm.isPending,
                    run: () => confirm.mutate(null),
                  }
                : null
              : step && live && can('reservation.service')
                ? {
                    label: t(`res.visitAction.${step === 'expected' ? 'back' : step}`),
                    icon: step === 'seated' ? 'seat' : step === 'expected' ? 'undo' : 'check',
                    busy: visit.isPending,
                    run: () => runVisit(step),
                  }
                : null
          }
          onNoShow={
            waits && r.bookingStatus === 'confirmed' && can('reservation.cancel') && Date.parse(r.startAt) <= now
              ? () => command(noShow, 'res.done.noShow')
              : null
          }
          onCancel={waits && can('reservation.cancel') ? () => command(cancel, 'res.done.cancelled') : null}
          onAdvanced={
            manages
              ? (part) => {
                  setAdvanced(true);
                  setTab('general');
                  if (part === 'invoice') setInvoiceOpen(true);
                  setPart(part);
                  if (part) setTick((n) => n + 1);
                }
              : null
          }
          onClose={onClose}
        />
      </>
    );
  }

  return (
    <div className="edcard" aria-labelledby={`${id}-title`} role="region">
      {picker}
      <div className="edbar">
        {isNew ? null : (
          <button type="button" className="btn-secondary" onClick={() => setAdvanced(false)}>
            <Icon name="left" /> {t('res.simple.back')}
          </button>
        )}
        <span className="saved">
          {busy
            ? t('res.editor.saving')
            : !editable && !isNew
              ? t('res.editor.readOnly')
              : isNew
                ? t('res.editor.unsaved')
                : problem && dirty
                  ? t('res.editor.notSaved')
                  : t('res.editor.allSaved')}
        </span>
        {isNew ? (
          <button type="button" className="btn-primary" disabled={busy} aria-busy={busy} onClick={submit}>
            {t('res.editor.create')}
          </button>
        ) : null}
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

      <div className="ophead">
        <div className="op-id">
          <h2 id={`${id}-title`}>{title}</h2>
          {r ? (
            <p className="op-meta">
              <b>{t('res.guests', { count: r.partySize })}</b> · {r.time}
              {isNextDay(r) ? ' (+1)' : ''}–{end} · {seatLabel ?? <span className="cau">{t('res.noTable')}</span>} ·{' '}
              {formatBusinessDate(r.businessDate, locale)}
            </p>
          ) : null}
          {r && jumpTarget ? (
            <button
              type="button"
              className="infoline"
              data-testid="info-line"
              title={infoLine(t, r)}
              onClick={showInfo}
            >
              <Icon name="clip" />
              <span>{infoLine(t, r)}</span>
            </button>
          ) : null}
          {r && proposing && r.bookingStatus === 'request' ? (
            <ProposeTime reservation={r} onClose={() => setProposing(false)} />
          ) : null}
          {r ? (
            <div className="op-chips">
              <span className={`pill ${BOOKING_PILL[r.bookingStatus]}`}>{bookingLabel(t, r)}</span>
              <OptionPill r={r} />
              {r.proposal ? (
                <span className="pill sig">
                  {t('res.proposal.pill', { date: r.proposal.date, time: r.proposal.time })}
                </span>
              ) : null}
              {currentType ? <TypePill name={currentType.name} colour={currentType.colour} /> : null}
              {live && r.visitStatus !== 'expected' ? (
                <span className="pill sig" data-visit={r.visitStatus}>
                  {t(`res.visit.${r.visitStatus}`)}
                  {r.arrivedAt ? ` · ${clock(r.arrivedAt)}` : ''}
                </span>
              ) : null}
              {r.phaseId ? (
                <span className="pill neu">{phases.find((p) => p.id === r.phaseId)?.name ?? ''}</span>
              ) : null}
              {r.tags.slice(0, 2).map((name) => (
                <span key={name}>{tagPill(name, tagColour(name, reservationTags))}</span>
              ))}
              {r.guest?.phone ? <span className="pill neu">{r.guest.phone}</span> : null}
              {r.assignment?.locked ? (
                <span className="pill neu" title={t('assignment.lockedHint')}>
                  <Icon name="lock" /> {t('assignment.locked')}
                </span>
              ) : r.assignment?.state === 'provisional' ? (
                <span className="pill neu" title={t('assignment.provisionalHint')}>
                  {t('assignment.provisional')}
                </span>
              ) : null}
              {r.offerId ? (
                <span className="pill neu">
                  <Icon name="gift" />{' '}
                  {offerQuery.data?.items.find((o) => o.id === r.offerId)?.name ?? t('res.offer.booked')}
                </span>
              ) : null}
              {r.occasion ? <span className="pill neu">{r.occasion}</span> : null}
              {r.noShowFee ? (
                <span className="pill neg">
                  {t('res.editor.noShowFee', { amount: `${r.noShowFee.amount} ${r.noShowFee.currency}` })}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        {r ? (
          <div className="op-acts">
            {step && can('reservation.service') ? (
              <button
                type="button"
                className={step === 'arrived' || step === 'seated' ? 'btn-primary' : 'btn-secondary'}
                disabled={visit.isPending}
                onClick={() => runVisit(step)}
              >
                <Icon name={step === 'seated' ? 'seat' : step === 'expected' ? 'undo' : 'check'} />{' '}
                {t(`res.visitAction.${step === 'expected' ? 'back' : step}`)}
              </button>
            ) : null}
            {r.guestId ? (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => navigate(`/l/${location.id}/messages?guest=${r.guestId}`)}
              >
                <Icon name="chat" /> {t('res.editor.message')}
              </button>
            ) : null}
            {menuItems.length ? (
              <Menu label={t('res.editor.more')} triggerClassName="icbtn" trigger={<Icon name="dots" />}>
                {menuItems.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="menuitem"
                    className={item.danger ? 'danger' : undefined}
                    onClick={item.run}
                  >
                    {item.label}
                  </button>
                ))}
              </Menu>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="edtabs">
        <div className="pivot" role="tablist" aria-label={t('res.editor.tabs')}>
          {tabs.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={tab === key ? 'on' : undefined}
              onClick={() => setTab(key)}
            >
              {t(`res.editor.tab.${key}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="pbody" ref={body} onBlur={onLeave}>
        {r?.guestBlocked ? (
          // DR-191 (BG): staff see the block on every tab; the guest never does.
          <div className="vwrap" role="note" data-testid="guest-blocked">
            <div className="vmsg waar">
              <Icon name="userx" />
              <span>
                <strong>{t('res.guestBlocked.title')}</strong> {t('res.guestBlocked.detail')}
              </span>
            </div>
          </div>
        ) : null}
        {tab === 'messages' && r ? (
          <div className="edsec">
            <h3>{t('notify.reservation.title')}</h3>
            <p className="sub">{t('notify.reservation.sub')}</p>
            <NotificationList reservationId={r.id} />
          </div>
        ) : tab === 'why' && r?.assignment ? (
          <WhyThisTable assignmentId={r.assignment.id} />
        ) : tab === 'history' && r ? (
          <History query={history} meId={me.user.id} timeZone={location.timezone} locale={locale} />
        ) : tab === 'guest' ? (
          guestTab
        ) : (
          <>
            {general}
            {/* Block B30: screenshots and documents (FEAT-005; reservation.read to view). */}
            {r && can('reservation.read') ? <AttachmentSection reservationId={r.id} /> : null}
            {/* Block B31: invoice details, below the remark and the files (FEAT-006 P3). */}
            {editable || r ? (
              <InvoiceSection
                value={form.invoice}
                onChange={(invoice) => type('invoice', invoice)}
                open={invoiceOpen}
                onToggle={setInvoiceOpen}
                editable={editable}
                guestName={form.name}
                guestEmail={form.email}
                guestId={r?.guestId ?? null}
              />
            ) : null}
          </>
        )}
      </div>

      <div className="pfoot">
        {isNew ? (
          <>
            <button type="button" className="btn-quiet" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <span className="mtd">{t('res.editor.draftHint')}</span>
          </>
        ) : (
          <>
            {onAdd && can('reservation.create') ? (
              <button type="button" className="btn-secondary" onClick={onAdd}>
                <Icon name="plus" /> {t('res.editor.add')}
              </button>
            ) : null}
            <span className="mtd">
              {lastWho
                ? t('res.editor.lastChanged', { who: lastWho })
                : r
                  ? t('res.editor.updated', { at: formatDateTime(r.updatedAt, locale, location.timezone) })
                  : null}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

/** The header's one line (FEAT-004 P5): remark · 2 files · invoice name. */
function infoLine(t: TFunction, r: Reservation): string {
  const facts = infoFacts(r);
  return [
    facts.hasRemark ? t('clip.remark') : null,
    facts.attachmentCount ? t('clip.files', { count: facts.attachmentCount }) : null,
    facts.hasInvoiceDetails ? (r.invoiceDetails?.name ?? t('clip.invoice')) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function ReadOnly({
  r,
  seatLabel,
  zone,
  type,
  locale,
}: {
  r: Reservation;
  seatLabel: string | null;
  zone: string;
  type: string | undefined;
  locale: Locale;
}) {
  const { t } = useTranslation();
  const rows: [string, string][] = [
    [t('res.field.date'), formatBusinessDate(r.businessDate, locale)],
    [t('res.field.time'), `${r.time}${isNextDay(r) ? ' +1' : ''}`],
    [t('res.field.party'), String(r.partySize)],
    [t('res.field.seat'), seatLabel ?? t('res.field.zoneOnly', { zone })],
    [t('res.field.duration'), t('res.field.minutes', { count: r.durationMinutes })],
    [t('res.field.name'), r.guest?.name ?? '—'],
    [t('res.field.phone'), r.guest?.phone ?? '—'],
    [t('res.field.language'), t(`language.${r.language}`)],
    [t('res.type.label'), type ?? '—'],
    [t('res.field.occasion'), r.occasion ?? '—'],
    [t('res.field.tags'), r.tags.join(', ') || '—'],
    [t('res.field.note'), r.note ?? '—'],
  ];
  return (
    <div className="edsec" data-info="remark">
      <h3>{t('res.editor.section.booking')}</h3>
      <p className="sub">{t('res.editor.readOnlyHint')}</p>
      <dl className="readonly">
        {rows.map(([label, value]) => (
          <div key={label} style={{ display: 'contents' }}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The History tab (FEAT-016 item 9; register DR-141): the entries of the
 * activity log for this reservation, worded as in Reports → Log — what
 * changed with old → new values, and who did it, by name.
 */
function History({
  query,
  meId,
  timeZone,
  locale,
}: {
  query: ReturnType<typeof useHistory>;
  meId: string;
  timeZone: string;
  locale: Locale;
}) {
  const { t } = useTranslation();
  return (
    <div className="edsec">
      <h3>{t('res.history.title')}</h3>
      <p className="sub">{t('res.history.sub')}</p>
      {query.isPending ? (
        <p className="t-sm ink3">{t('common.loading')}</p>
      ) : query.isError ? (
        <p className="t-sm ink3">{t('res.history.failed')}</p>
      ) : query.data.items.length === 0 ? (
        <p className="t-sm ink3">{t('res.history.empty')}</p>
      ) : (
        query.data.items.map((entry) => {
          const change = changeText(t, entry, locale);
          // Your own entries say "you" instead of your name, and keep "via head office".
          const who = actorText(
            t,
            entry.actor.id === meId ? { ...entry, actor: { ...entry.actor, name: t('res.history.you') } } : entry,
          );
          return (
            <div key={entry.id} className="linkrow">
              <span className="mono t-sm ink3" style={{ width: 120, flex: 'none' }}>
                {formatDateTime(entry.occurredAt, locale, timeZone)}
              </span>
              <span className="tx">
                <b>{entryTitle(t, entry)}</b>
                <span>{[change, who].filter(Boolean).join(' · ')}</span>
              </span>
            </div>
          );
        })
      )}
    </div>
  );
}

/** ZC item 4: how many hours before arrival the planned reminder goes, from its stored moment. */
export function reminderLeadHours(startAt: string, dueAt: string): number {
  return Math.round((Date.parse(startAt) - Date.parse(dueAt)) / 3_600_000);
}
