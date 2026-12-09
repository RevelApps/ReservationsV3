import {
  type CreateReservationRequest,
  type Floor,
  isRemark,
  type Locale,
  type Reservation,
  type SeatChoice,
  type UpdateReservationRequest,
  type VisitStatus,
  SUPPORTED_LOCALES,
} from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { WhyThisTable } from '../assignments/WhyThisTable';
import { AttachmentSection } from '../attachments/AttachmentSection';
import { RewardPanel } from '../experiences/RewardPanel';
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
import { BOOKING_PILL, describeProblem, guestLabel, originLabel, type Problem } from './labels';
import { infoFacts } from './Paperclip';
import { useFeasible } from '../assignments/queries';
import { NotificationList } from '../notifications/NotificationList';
import { PredictedStay } from '../predictions/PredictionHints';
import { actorText, changeText, entryTitle } from '../reports/activity';
import { useOffers, usePhases, useReservationTypes } from '../settings/queries';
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
  useRefreshReservations,
  useReservationCommand,
  useScope,
  useSubmitKey,
} from './queries';

/** Stays offered in the editor, as the prototype (DUROPT). */
const DURATIONS = [45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 210, 240];
const STAFF_SOURCES = ['phone', 'walkin', 'manual'] as const;
const PREVIOUS_VISIT: Record<VisitStatus, VisitStatus | null> = {
  expected: null,
  arrived: 'expected',
  seated: 'arrived',
  done: 'seated',
};

export interface EditorDefaults {
  /** The business date the new reservation starts on. */
  date: string;
  slot?: TimeOption;
  seat?: SeatChoice;
  /** FEAT-023: what the quick panel had when "Open all options" was chosen. */
  draft?: { partySize: number; name: string; phone: string; email: string; note: string; reservationTypeId: string };
}

interface Props {
  /** null: a new reservation. */
  reservation: Reservation | null;
  defaults: EditorDefaults;
  floor: Floor | undefined;
  onClose: () => void;
  onCreated: (reservation: Reservation) => void;
  /** Block B31: changes each time the paperclip asks to show the additional information (FEAT-004 P3). */
  jump?: number;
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
  tags: string;
  /** Block B22a: the offer booked ('' = none). */
  offerId: string;
  /** Block B29: the reservation type ('' = none). */
  reservationTypeId: string;
  /** Block B31: the invoice details, saved with the reservation (FEAT-006 P1, P5). */
  invoice: InvoiceForm;
  /** Block B32: keep or drop the Booking Experience reward when the date or time changes (FEAT-007 O2). */
  experienceDecision: 'keep' | 'drop' | null;
}

const seatKey = (choice: SeatChoice) => `${choice.type}:${choice.id}`;
/** The first zone of the floor in its order: a new reservation's table field starts there. */
const defaultZone = (floor: Floor | undefined): string | undefined =>
  [...(floor?.zones ?? [])].filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder)[0]?.id;
function seatFromKey(key: string): SeatChoice {
  const [type, id] = key.split(':') as [SeatChoice['type'], string];
  return { type, id } as SeatChoice;
}
const tagList = (text: string) =>
  text
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);

function formOf(r: Reservation | null, defaults: EditorDefaults, floor: Floor | undefined, locale: Locale): Form {
  if (r) {
    return {
      businessDate: r.businessDate,
      slot: optionKey(r),
      occurrence: null,
      partySize: r.partySize,
      durationMinutes: r.durationMinutes,
      seat: r.seatId
        ? `${floor?.combinations.some((c) => c.id === r.seatId) ? 'combination' : 'table'}:${r.seatId}`
        : `zone:${r.zoneId}`,
      bookingStatus: r.bookingStatus === 'request' ? 'request' : 'confirmed',
      source: 'phone',
      name: r.guest?.name ?? '',
      phone: r.guest?.phone ?? '',
      email: r.guest?.email ?? '',
      language: r.language,
      occasion: r.occasion ?? '',
      note: r.note ?? '',
      tags: r.tags.join(', '),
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
    tags: '',
    offerId: '',
    reservationTypeId: defaults.draft?.reservationTypeId ?? '',
    invoice: invoiceFormOf(null),
    experienceDecision: null,
  };
}

/**
 * The reservation editor (the prototype's resEditor) as an inline panel —
 * never a pop-up dialog. Changes are saved with one explicit submit: one
 * Idempotency-Key per submit (a double click is one change), and a refused
 * change shows why while the reservation stays as it was (acceptance 2).
 * Floor Staff, without reservation.modify, see the details read-only with the
 * visit actions only (acceptance 5).
 */
export function ReservationEditor({ reservation, defaults, floor, onClose, onCreated, jump }: Props) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { me, location } = useCurrent();
  const can = useCan();
  const toast = useToast();
  const scope = useScope();
  const refresh = useRefreshReservations();
  const submitKey = useSubmitKey();
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  const isNew = reservation === null;
  const live = reservation ? isLive(reservation) : true;
  const editable = isNew ? can('reservation.create') : can('reservation.modify') && live;
  const [tab, setTab] = useState<'general' | 'messages' | 'why' | 'history'>('general');
  const [form, setForm] = useState<Form>(() => formOf(reservation, defaults, floor, locale));
  const [baseline, setBaseline] = useState<Form>(form);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [invoiceOpen, setInvoiceOpen] = useState(false);

  // A different reservation, or fresh data while nothing was changed here: show what the server has
  // (adjusting state while rendering, as React recommends, instead of an effect).
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);
  const identity = `${reservation?.id ?? 'new'}|${defaults.date}|${defaults.slot ? optionKey(defaults.slot) : ''}|${defaults.seat ? seatKey(defaults.seat) : ''}`;
  const freshness = `${identity}|${reservation?.version ?? 0}|${floor === undefined}`;
  const [seen, setSeen] = useState({ identity, freshness });
  if (seen.freshness !== freshness) {
    const changedIdentity = seen.identity !== identity;
    setSeen({ identity, freshness });
    if (changedIdentity || !dirty) {
      const next = formOf(reservation, defaults, floor, locale);
      setForm(next);
      setBaseline(next);
    }
    if (changedIdentity) {
      setProblem(null);
      setTab('general');
      setInvoiceOpen(false);
    }
  }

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
  const local = useMemo(() => seatChoices(floor, form.partySize), [floor, form.partySize]);
  const choices = useMemo<(SeatInfo & { best?: boolean; excluded?: boolean })[]>(
    () =>
      asSaved && feasible.data
        ? feasible.data.items.map((item) => ({
            id: item.id,
            kind: item.type,
            label: item.label,
            seats: item.seats,
            zoneId: item.zoneId,
            tableIds: seats.get(item.id)?.tableIds ?? [item.id],
            best: item.best,
            excluded: item.excluded,
          }))
        : local,
    [asSaved, feasible.data, local, seats],
  );
  const locked = reservation?.assignment?.locked === true;
  const zones = useMemo(
    () => [...(floor?.zones ?? [])].filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder),
    [floor],
  );
  const zoneName = (zoneId: string) => floor?.zones.find((z) => z.id === zoneId)?.name ?? '';

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setProblem(null);
  };

  const changeDate = (businessDate: string) => {
    if (!businessDate) return;
    setForm((f) => {
      const [date, time] = f.slot.split(' ') as [string, string];
      const nextDay = date > f.businessDate;
      return {
        ...f,
        businessDate,
        slot: time ? `${nextDay ? addDays(businessDate, 1) : businessDate} ${time}` : '',
        occurrence: null,
      };
    });
    setProblem(null);
  };

  // ---- saving ----

  const contact = () => {
    const name = form.name.trim();
    if (!name) return null;
    return {
      name,
      ...(form.email.trim() ? { email: form.email.trim() } : {}),
      ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
    };
  };

  const buildCreate = (extra: Partial<CreateReservationRequest>): CreateReservationRequest => {
    const [date, time] = form.slot.split(' ') as [string, string];
    const guest = contact();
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
      tags: tagList(form.tags),
      ...(form.offerId ? { offerId: form.offerId } : {}),
      ...(form.reservationTypeId ? { reservationTypeId: form.reservationTypeId } : {}),
      ...(invoiceDetailsOf(form.invoice) ? { invoiceDetails: invoiceDetailsOf(form.invoice) } : {}),
      ...extra,
    };
  };

  // Block B32: moving a reservation with a live reward asks staff to keep or drop it (FEAT-007 O2).
  const movesExperience = reservation?.experience?.status === 'active' && form.slot !== baseline.slot;

  const buildPatch = (r: Reservation, extra: Partial<UpdateReservationRequest['patch']>) => {
    const patch: UpdateReservationRequest['patch'] = {};
    if (form.slot !== baseline.slot || form.occurrence) {
      const [date, time] = form.slot.split(' ') as [string, string];
      patch.date = date;
      patch.time = time;
      if (form.occurrence) patch.occurrence = form.occurrence;
    }
    if (form.partySize !== baseline.partySize) patch.partySize = form.partySize;
    if (form.durationMinutes !== baseline.durationMinutes && form.durationMinutes)
      patch.durationMinutes = form.durationMinutes;
    if (form.seat !== baseline.seat) patch.seat = seatFromKey(form.seat);
    if (form.name !== baseline.name || form.phone !== baseline.phone || form.email !== baseline.email)
      patch.guest = contact();
    if (form.language !== baseline.language) patch.language = form.language;
    if (form.occasion !== baseline.occasion) patch.occasion = form.occasion.trim() || null;
    if (form.note !== baseline.note) patch.note = form.note.trim() || null;
    if (form.tags !== baseline.tags) patch.tags = tagList(form.tags);
    if (form.offerId !== baseline.offerId) patch.offerId = form.offerId || null;
    if (form.reservationTypeId !== baseline.reservationTypeId) patch.reservationTypeId = form.reservationTypeId || null;
    // The whole set is replaced; all fields empty removes the invoice details (FEAT-006 P1).
    if (JSON.stringify(form.invoice) !== JSON.stringify(baseline.invoice))
      patch.invoiceDetails = invoiceDetailsOf(form.invoice);
    if (movesExperience && form.experienceDecision) patch.experienceDecision = form.experienceDecision;
    return { version: r.version, patch: { ...patch, ...extra } };
  };

  const save = useMutation({
    mutationFn: async (extra: { occurrence?: 'first' | 'second'; override?: { codes: string[]; reason: string } }) => {
      const key = submitKey.current();
      const override = extra.override as CreateReservationRequest['override'];
      const withOccurrence = extra.occurrence ? { occurrence: extra.occurrence } : {};
      if (reservation) {
        return api.updateReservation(
          scope,
          reservation.id,
          buildPatch(reservation, { ...withOccurrence, ...(override ? { override } : {}) }),
          { idempotencyKey: key },
        );
      }
      return api.createReservation(scope, buildCreate({ ...withOccurrence, ...(override ? { override } : {}) }), {
        idempotencyKey: key,
      });
    },
    onSuccess: async (result) => {
      submitKey.renew();
      setProblem(null);
      setOverrideReason('');
      await refresh();
      if (isNew) {
        toast.show(t('res.editor.created'));
        onCreated(result.reservation);
      } else {
        toast.show(t('res.editor.saved'));
        const next = formOf(result.reservation, defaults, floor, locale);
        setForm(next);
        setBaseline(next);
      }
    },
    onError: (error) => {
      // A definite answer ends this submit; a lost connection keeps its key so a retry repeats the same change.
      if (error instanceof ApiError) submitKey.renew();
      setProblem(describeProblem(error, t));
      body.current?.scrollTo?.({ top: 0 });
    },
  });

  const missingName = isNew && !form.name.trim();
  const submit = () => {
    if (missingName) {
      setProblem({ messages: [t('res.editor.nameRequired')], ambiguous: [], overridable: [] });
      body.current?.scrollTo?.({ top: 0 });
      return;
    }
    if (movesExperience && !form.experienceDecision) {
      setProblem({ messages: [t('bx.move.required')], ambiguous: [], overridable: [] });
      body.current?.scrollTo?.({ top: 0 });
      return;
    }
    submitKey.once(() => save.mutateAsync({}));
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
    if (reservation) visit.mutate({ r: reservation, to });
  };
  const cancel = useReservationCommand((s, r) => api.cancelReservation(s, r.id, { version: r.version }));
  const noShow = useReservationCommand((s, r) => api.noShow(s, r.id, { version: r.version }));
  const restore = useReservationCommand((s, r) => api.restoreReservation(s, r.id, { version: r.version }));
  const confirm = useReservationCommand((s, r) => api.confirmRequest(s, r.id, { version: r.version }));
  const lock = useReservationCommand((s, r) => api.lockAssignment(s, r.assignment!.id, r.version));
  const unlock = useReservationCommand((s, r) => api.unlockAssignment(s, r.assignment!.id, r.version));
  const command = (
    mutation: {
      mutate: (r: Reservation, options: { onError: (error: unknown) => void; onSuccess: () => void }) => void;
    },
    done: string,
  ) => {
    if (!reservation) return;
    mutation.mutate(reservation, { onError: onCommandError, onSuccess: () => toast.show(t(done)) });
  };

  const history = useHistory(reservation, tab === 'history' && can('audit.activity_read'));
  // Block B22a: the offers the counter may book (the server checks day, time and party) and the phases.
  const offerQuery = useOffers(editable);
  const offers = (offerQuery.data?.items ?? []).filter(
    (o) => (o.enabledHere && o.active && !o.archived) || o.id === form.offerId,
  );
  const phaseQuery = usePhases();
  const phases = phaseQuery.data?.items ?? [];
  // Block B29: the active types, plus the one this reservation carries if it was switched off since.
  const typeQuery = useReservationTypes();
  const allTypes = typeQuery.data?.items ?? [];
  // FEAT-020 (AC-1): a type is not offered on a day its rules leave out; the one already chosen stays visible.
  const arrivalDate = form.slot.split(' ')[0] || form.businessDate;
  const typeOptions = allTypes.filter(
    (x) => (x.active && offeredOn(x.availability, arrivalDate)) || x.id === form.reservationTypeId,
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
  const showInfo = () => {
    if (!jumpTarget) return;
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
    if (tick === 0 || !jumpTarget) return;
    const frame = requestAnimationFrame(() => {
      const scroller = body.current;
      const target = scroller?.querySelector<HTMLElement>(`[data-info="${jumpTarget}"]`);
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
  const title = (isNew ? form.name.trim() : guestLabel(t, r?.guest)) || (isNew ? t('res.editor.new') : t('res.noName'));
  const seatLabel = r?.seatId ? (seats.get(r.seatId)?.label ?? '') : null;
  const next = r ? nextVisit(r) : null;
  const previous = r && r.bookingStatus === 'confirmed' ? PREVIOUS_VISIT[r.visitStatus] : null;
  const end = r
    ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: r.timeZone }).format(
        new Date(Date.parse(r.startAt) + r.durationMinutes * 60_000),
      )
    : null;
  const menuItems = r
    ? [
        r.bookingStatus === 'request' && can('reservation.modify')
          ? { key: 'confirm', label: t('res.action.confirm'), run: () => command(confirm, 'res.done.confirmed') }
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
        !live && can('reservation.cancel')
          ? { key: 'restore', label: t('res.action.restore'), run: () => command(restore, 'res.done.restored') }
          : null,
        live && r.assignment && r.visitStatus !== 'done' && can('table.lock')
          ? r.assignment.locked
            ? { key: 'unlock', label: t('assignment.unlock'), run: () => command(unlock, 'assignment.unlocked') }
            : { key: 'lock', label: t('assignment.lock'), run: () => command(lock, 'assignment.lockedDone') }
          : null,
      ].filter((item): item is NonNullable<typeof item> => item !== null)
    : [];

  const busy = save.isPending;

  return (
    <div className="edcard" aria-labelledby={`${id}-title`} role="region">
      <div className="edbar">
        <span className="saved">
          {busy
            ? t('res.editor.saving')
            : !editable && !isNew
              ? t('res.editor.readOnly')
              : dirty || isNew
                ? t('res.editor.unsaved')
                : t('res.editor.allSaved')}
        </span>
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
          {r ? (
            <div className="op-chips">
              <span className={`pill ${BOOKING_PILL[r.bookingStatus]}`}>{t(`res.booking.${r.bookingStatus}`)}</span>
              {live && r.visitStatus !== 'expected' ? (
                <span className="pill sig" data-visit={r.visitStatus}>
                  {t(`res.visit.${r.visitStatus}`)}
                </span>
              ) : null}
              {r.assignment?.locked ? (
                <span className="pill neu" title={t('assignment.lockedHint')}>
                  <Icon name="lock" /> {t('assignment.locked')}
                </span>
              ) : r.assignment?.state === 'provisional' ? (
                <span className="pill neu" title={t('assignment.provisionalHint')}>
                  {t('assignment.provisional')}
                </span>
              ) : null}
              {r.phaseId ? (
                <span className="pill vio">{phases.find((p) => p.id === r.phaseId)?.name ?? ''}</span>
              ) : null}
              {r.offerId ? (
                <span className="pill neu">
                  <Icon name="gift" />{' '}
                  {offerQuery.data?.items.find((o) => o.id === r.offerId)?.name ?? t('res.offer.booked')}
                </span>
              ) : null}
              {currentType ? <TypePill name={currentType.name} colour={currentType.colour} /> : null}
              {r.occasion ? <span className="pill neu">{r.occasion}</span> : null}
              {r.source === 'google' ? (
                <span className="pill info" data-testid="origin-google">
                  {originLabel(t, r)}
                </span>
              ) : null}
              {r.guest?.phone ? <span className="pill neu">{r.guest.phone}</span> : null}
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
            {next && can('reservation.service') ? (
              <button
                type="button"
                className={next === 'done' ? 'btn-secondary' : 'btn-primary'}
                disabled={visit.isPending}
                onClick={() => runVisit(next)}
              >
                <Icon name={next === 'seated' ? 'seat' : 'check'} /> {t(`res.visitAction.${next}`)}
              </button>
            ) : null}
            {previous && can('reservation.service') ? (
              <button
                type="button"
                className="btn-secondary"
                disabled={visit.isPending}
                onClick={() => runVisit(previous)}
              >
                <Icon name="undo" /> {t('res.visitAction.back')}
              </button>
            ) : null}
            {live && can('reservation.service') && phases.some((p) => p.active) ? (
              <select
                className="selin phasesel"
                aria-label={t('res.phase.label')}
                value={r.phaseId ?? ''}
                disabled={phase.isPending}
                onChange={(e) => phase.mutate({ r, phaseId: e.target.value || null })}
              >
                <option value="">{t('res.phase.none')}</option>
                {phases
                  .filter((p) => p.active || p.id === r.phaseId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {t(`settings.phases.stages.${p.stage}`)} · {p.name}
                    </option>
                  ))}
              </select>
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

      {r && (can('audit.activity_read') || can('reservation.read')) ? (
        <div className="edtabs">
          <div className="pivot" role="tablist" aria-label={t('res.editor.tabs')}>
            {(
              [
                'general',
                // Block B22b: the guest's messages (reservation.read; DR-74 f).
                ...(can('reservation.read') ? (['messages'] as const) : []),
                // Block B20: why this table (reservation.read; OPT-008).
                ...(can('reservation.read') && r.assignment ? (['why'] as const) : []),
                // FEAT-016 item 9: the activity log of this reservation (audit.activity_read).
                ...(can('audit.activity_read') ? (['history'] as const) : []),
              ] as const
            ).map((key) => (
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
      ) : null}

      <div className="pbody" ref={body}>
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
        ) : editable ? (
          <>
            {problem ? (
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
                        onClick={() => {
                          setForm((f) => ({ ...f, occurrence: option.occurrence }));
                          submitKey.once(() => save.mutateAsync({ occurrence: option.occurrence }));
                        }}
                      >
                        {t(`res.occurrence.${option.occurrence}`, {
                          time: currentOption?.time ?? '',
                          offset: `UTC${option.offsetMinutes >= 0 ? '+' : '−'}${Math.abs(option.offsetMinutes) / 60}`,
                        })}
                      </button>
                    ))}
                  </fieldset>
                ) : null}
                {problem.overridable.length && can('reservation.overbook') ? (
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
                          submitKey.once(() =>
                            save.mutateAsync({
                              ...(form.occurrence ? { occurrence: form.occurrence } : {}),
                              override: { codes: problem.overridable, reason: overrideReason.trim() },
                            }),
                          )
                        }
                      >
                        {t('res.override.submit')}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="edsec">
              <h3>
                {t('res.editor.section.booking')} <span className="pill sig">{t('res.editor.required')}</span>
              </h3>
              <p className="sub">{t('res.editor.section.bookingSub')}</p>
              {reservation ? <PredictedStay reservation={reservation} /> : null}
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
                  <select
                    id={`${id}-time`}
                    value={form.slot}
                    onChange={(e) => setForm((f) => ({ ...f, slot: e.target.value, occurrence: null }))}
                  >
                    {options.length === 0 ? <option value="">{t('res.field.noTimes')}</option> : null}
                    {options.map((o) => (
                      <option key={optionKey(o)} value={optionKey(o)}>
                        {o.time}
                        {o.nextDay ? ' +1' : ''}
                      </option>
                    ))}
                  </select>
                  {form.occurrence ? (
                    <span className="hint">{t(`res.occurrence.chosen.${form.occurrence}`)}</span>
                  ) : null}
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
                      onClick={() => set('partySize', Math.max(1, form.partySize - 1))}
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
                      onChange={(e) => set('partySize', Math.min(1000, Math.max(1, Number(e.target.value) || 1)))}
                      style={{ border: 'none', background: 'none', minHeight: 0, padding: 0, width: 86 }}
                    />
                    <button
                      type="button"
                      aria-label={t('res.field.partyMore')}
                      onClick={() => set('partySize', Math.min(1000, form.partySize + 1))}
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
              <div className="fgrid2">
                <div className="field">
                  <label htmlFor={`${id}-seat`}>{t('res.field.seat')}</label>
                  <select
                    id={`${id}-seat`}
                    value={form.seat}
                    onChange={(e) => set('seat', e.target.value)}
                    disabled={locked || (!can('table.assign') && !form.seat.startsWith('zone:'))}
                  >
                    <optgroup label={t('res.field.noTableYet')}>
                      {zones.map((z) => (
                        <option key={z.id} value={`zone:${z.id}`}>
                          {t('res.field.zoneOnly', { zone: z.name })}
                        </option>
                      ))}
                    </optgroup>
                    {can('table.assign') || !form.seat.startsWith('zone:') ? (
                      <optgroup label={t('res.field.tables')}>
                        {form.seat &&
                        !form.seat.startsWith('zone:') &&
                        !choices.some((c) => `${c.kind}:${c.id}` === form.seat) ? (
                          <option value={form.seat}>{seats.get(form.seat.split(':')[1]!)?.label ?? '—'}</option>
                        ) : null}
                        {choices.map((c) => (
                          <option key={c.id} value={`${c.kind}:${c.id}`}>
                            {c.label} · {t('res.field.seatSize', { count: c.seats })} · {zoneName(c.zoneId)}
                            {c.best ? ` · ${t('assign.panel.best')}` : ''}
                            {c.excluded ? ` · ${t('assign.panel.excluded')}` : ''}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                  <span className="hint">{locked ? t('assignment.lockedHint') : t('res.field.seatHint')}</span>
                </div>
                <div className="field">
                  <label htmlFor={`${id}-duration`}>{t('res.field.duration')}</label>
                  <select
                    id={`${id}-duration`}
                    value={form.durationMinutes ?? ''}
                    onChange={(e) => set('durationMinutes', e.target.value ? Number(e.target.value) : null)}
                  >
                    {isNew ? <option value="">{t('res.field.durationDefault')}</option> : null}
                    {[...new Set([...DURATIONS, ...(form.durationMinutes ? [form.durationMinutes] : [])])]
                      .sort((a, b) => a - b)
                      .map((m) => (
                        <option key={m} value={m}>
                          {t('res.field.minutes', { count: m })}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              {isNew ? (
                <>
                  <div className="field">
                    <span
                      className="lbl-text"
                      id={`${id}-status`}
                      style={{ fontWeight: 600, fontSize: 'var(--fs-ui)' }}
                    >
                      {t('res.field.bookingStatus')}
                    </span>
                    <div className="statusrow" role="group" aria-labelledby={`${id}-status`}>
                      {(['confirmed', 'request'] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={`chip${form.bookingStatus === s ? ' on' : ''}`}
                          aria-pressed={form.bookingStatus === s}
                          onClick={() => set('bookingStatus', s)}
                        >
                          {t(`res.booking.${s}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="field">
                    <span id={`${id}-source`} style={{ fontWeight: 600, fontSize: 'var(--fs-ui)' }}>
                      {t('res.field.source')}
                    </span>
                    <div className="statusrow" role="group" aria-labelledby={`${id}-source`}>
                      {STAFF_SOURCES.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={`chip${form.source === s ? ' on' : ''}`}
                          aria-pressed={form.source === s}
                          onClick={() => set('source', s)}
                        >
                          {t(`res.source.${s}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : null}
            </div>

            <div className="edsec">
              <h3>{t('res.editor.section.guest')}</h3>
              <p className="sub">{t('res.editor.section.guestSub')}</p>
              <div className="fgrid2">
                <div className="field">
                  <label htmlFor={`${id}-name`}>
                    {t('res.field.name')}
                    {isNew ? <span className="req">*</span> : null}
                  </label>
                  <input
                    id={`${id}-name`}
                    type="text"
                    value={form.name}
                    maxLength={200}
                    autoComplete="off"
                    onChange={(e) => set('name', e.target.value)}
                  />
                </div>
                <PhoneField
                  label={t('res.field.phone')}
                  value={form.phone}
                  defaultCountry={location.address.country}
                  onChange={(v) => set('phone', v)}
                />
                <div className="field">
                  <label htmlFor={`${id}-email`}>{t('res.field.email')}</label>
                  <input
                    id={`${id}-email`}
                    type="email"
                    value={form.email}
                    maxLength={254}
                    autoComplete="off"
                    onChange={(e) => set('email', e.target.value)}
                  />
                </div>
                <div className="field">
                  <span id={`${id}-language`} style={{ fontWeight: 600, fontSize: 'var(--fs-ui)' }}>
                    {t('res.field.language')}
                  </span>
                  <div className="statusrow" role="group" aria-labelledby={`${id}-language`}>
                    {SUPPORTED_LOCALES.map((l) => (
                      <button
                        key={l}
                        type="button"
                        className={`chip${form.language === l ? ' on' : ''}`}
                        aria-pressed={form.language === l}
                        onClick={() => set('language', l)}
                      >
                        {t(`language.${l}`)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="edsec" data-info="remark">
              <h3>{t('res.editor.section.details')}</h3>
              <p className="sub">{t('res.editor.section.detailsSub')}</p>
              {offers.length ? (
                <div className="field">
                  <label htmlFor={`${id}-offer`}>{t('res.field.offer')}</label>
                  <select id={`${id}-offer`} value={form.offerId} onChange={(e) => set('offerId', e.target.value)}>
                    <option value="">{t('res.offer.none')}</option>
                    {offers.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <span className="hint">{t('res.offer.hint')}</span>
                </div>
              ) : null}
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
                      onClick={() => set('reservationTypeId', '')}
                    >
                      {t('res.type.none')}
                    </button>
                    {typeOptions.map((x) => (
                      <button
                        key={x.id}
                        type="button"
                        className={`chip${form.reservationTypeId === x.id ? ' on' : ''}`}
                        aria-pressed={form.reservationTypeId === x.id}
                        onClick={() => set('reservationTypeId', x.id)}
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
                <label htmlFor={`${id}-occasion`}>{t('res.field.occasion')}</label>
                <input
                  id={`${id}-occasion`}
                  type="text"
                  value={form.occasion}
                  maxLength={200}
                  onChange={(e) => set('occasion', e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor={`${id}-tags`}>{t('res.field.tags')}</label>
                <input id={`${id}-tags`} type="text" value={form.tags} onChange={(e) => set('tags', e.target.value)} />
                <span className="hint">{t('res.field.tagsHint')}</span>
              </div>
              <div className="field">
                <label htmlFor={`${id}-note`}>{t('res.field.note')}</label>
                <textarea
                  id={`${id}-note`}
                  value={form.note}
                  maxLength={1000}
                  onChange={(e) => set('note', e.target.value)}
                />
              </div>
            </div>
          </>
        ) : r ? (
          <ReadOnly r={r} seatLabel={seatLabel} zone={zoneName(r.zoneId)} type={currentType?.name} locale={locale} />
        ) : null}
        {/* Block B32: the Booking Experience reward — Floor Staff record it too (DR-95 b). */}
        {tab === 'general' && r?.experience ? (
          <RewardPanel
            r={r}
            moving={movesExperience}
            decision={form.experienceDecision}
            onDecision={(decision) => set('experienceDecision', decision)}
          />
        ) : null}
        {/* Block B30: screenshots and documents (FEAT-005; reservation.read to view). */}
        {tab === 'general' && r && can('reservation.read') ? <AttachmentSection reservationId={r.id} /> : null}
        {/* Block B31: invoice details, below the remark and the files (FEAT-006 P3). */}
        {tab === 'general' && (editable || r) ? (
          <InvoiceSection
            value={form.invoice}
            onChange={(invoice) => set('invoice', invoice)}
            open={invoiceOpen}
            onToggle={setInvoiceOpen}
            editable={editable}
            guestName={form.name}
            guestEmail={form.email}
            guestId={r?.guestId ?? null}
          />
        ) : null}
      </div>

      <div className="pfoot">
        {isNew ? (
          <>
            <button type="button" className="btn-quiet" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn-primary" disabled={busy} aria-busy={busy} onClick={submit}>
              {t('res.editor.create')}
            </button>
          </>
        ) : editable ? (
          <>
            <button
              type="button"
              className="btn-quiet"
              disabled={!dirty || busy}
              onClick={() => {
                setForm(baseline);
                setProblem(null);
              }}
            >
              {t('res.editor.discard')}
            </button>
            <button type="button" className="btn-primary" disabled={!dirty || busy} aria-busy={busy} onClick={submit}>
              {t('res.editor.save')}
            </button>
          </>
        ) : null}
        <span className="mtd">
          {r
            ? t('res.editor.updated', { at: formatDateTime(r.updatedAt, locale, location.timezone) })
            : t('res.editor.draftHint')}
        </span>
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
