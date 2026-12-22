import {
  type AnalysisPeriod,
  type AnswerOutcome,
  type AttemptDevice,
  type AttemptEventKind,
  type AttemptPreference,
  type BookedAs,
  type BookingAnalysis,
  type BookingAnalysisQuery,
  type BookingStatus,
  MISSED_REASONS,
  type MissedReason,
  type Ratio,
  WITHHELD_REASONS,
  type WithheldReason,
} from '@guestit/contracts';

/**
 * Booking analysis, phase 1 (FEAT-039, DR-199): pure rules, so a period gives the same answer every
 * time it is computed. The measurement plan is this object: change it only with a new version.
 */
export const MEASUREMENT = {
  version: 'RM1-2026-12-22',
  /** An attempt with no open request closes after this much quiet. */
  inactivityMinutes: 30,
  /** The party size of the main question. */
  partySize: 2,
  /** A comparison group below this many attempts is marked small. */
  smallGroup: 10,
  /** First review, per pilot location (the brief's proposals). */
  review: {
    minDays: 14,
    minWeekendDays: 4,
    minSearchedAttempts: 200,
    minLinkedShare: 0.98,
    minRefusedOfTwo: 30,
  },
} as const;

export interface AttemptEvent {
  attemptId: string;
  queryId: string | null;
  kind: AttemptEventKind;
  at: Date;
  device: AttemptDevice | null;
  date: string | null;
  partySize: number | null;
  preference: AttemptPreference | null;
  desiredTime: string | null;
  offeredTimes: string[] | null;
  /** `availability_returned`: the day's status; an empty offer on a bookable or full day is "no offer". */
  dayStatus: string | null;
  /** `availability_returned`: per reason the times the online channel left out; null when not known. */
  withheld: Partial<Record<WithheldReason, number>> | null;
  chosenTime: string | null;
  errorCode: string | null;
  reservationId: string | null;
  /** `booking_confirmed`: the status the booking was made with. */
  bookingStatus: 'confirmed' | 'request' | null;
}

/** The reservation as it is now, from the reservations table (the source of truth). */
export interface ReservationNow {
  id: string;
  status: BookingStatus;
  date: string;
  time: string;
  partySize: number;
}

export interface Attempt {
  attemptId: string;
  openedAt: Date;
  /** The local business date the attempt started: the axis of the conversion figures. */
  openedOn: string;
  lastAt: Date;
  device: AttemptDevice | null;
  opened: boolean;
  searched: boolean;
  /** The first valid answer to the first search; null = none (a technical failure, or no search). */
  answer: {
    date: string;
    partySize: number;
    preference: AttemptPreference;
    desiredTime: string | null;
    offered: string[];
    outcome: AnswerOutcome;
  } | null;
  offerViewed: boolean;
  slotSelected: boolean;
  formStarted: boolean;
  submitted: boolean;
  /** The largest party the widget said was above the online maximum (requests off); null = none. */
  tooLarge: number | null;
  /** When the widget last said the party was too large. */
  tooLargeAt: number | null;
  /** Every valid answer of the attempt: its party, how many times it offered, and why it left others out. */
  answers: {
    at: number;
    date: string;
    partySize: number;
    offered: number;
    withheld: Partial<Record<WithheldReason, number>> | null;
  }[];
  /** Signals that the shown days or times did not fit. */
  signals: { calendar: boolean; weeks: boolean; allTimes: boolean };
  technicalError: boolean;
  /** A technical error after a valid answer, without a booking: the follow-up step failed. */
  followUpFailed: boolean;
  reservation: ReservationNow | null;
  linkedWithoutReservation: boolean;
  /** Booked, and the booking is (or was) confirmed. Cancelled later still counts, shown apart. */
  converted: boolean;
  pendingRequest: boolean;
  cancelled: boolean;
  closed: boolean;
  bookedAs: BookedAs | null;
  guests: number;
}

const byTime = (a: AttemptEvent, b: AttemptEvent) => a.at.getTime() - b.at.getTime();

/** The local date of an instant in the location's time zone (summer and winter time included). */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

function outcomeOf(preference: AttemptPreference, desired: string | null, offered: string[]): AnswerOutcome {
  if (offered.length === 0) return 'no_offer';
  if (preference !== 'explicit' || desired === null) return 'unknown_with_offer';
  return offered.includes(desired) ? 'preference_available' : 'alternative_only';
}

function bookedAsOf(answer: Attempt['answer'], reservation: ReservationNow): BookedAs {
  if (!answer) return 'unknown';
  if (reservation.partySize !== answer.partySize) return 'other_party';
  if (reservation.date !== answer.date) return 'other_date';
  if (answer.preference !== 'explicit' || answer.desiredTime === null) return 'unknown';
  return reservation.time.slice(0, 5) === answer.desiredTime ? 'preference' : 'other_time';
}

/** Every event of one attempt → what happened in it. Events may come in any order and more than once. */
/**
 * A technical failure: the page or the server could not answer. A booking the server refused for a reason the
 * guest can act on (time taken, captcha, expired hold, a missing field) is `booking_failed` with that reason's
 * code and is not technical; a booking that failed on the server or the network has the code `server` or
 * `network`.
 */
export const TECHNICAL_CODES = new Set(['server', 'network']);
function isTechnical(event: AttemptEvent): boolean {
  if (event.kind === 'technical_error') return true;
  return event.kind === 'booking_failed' && event.errorCode !== null && TECHNICAL_CODES.has(event.errorCode);
}

export function summariseAttempt(
  events: readonly AttemptEvent[],
  reservations: ReadonlyMap<string, ReservationNow>,
  now: Date,
  timeZone: string,
): Attempt {
  const sorted = [...events].sort(byTime);
  const first = sorted[0]!;
  const has = (kind: AttemptEventKind) => sorted.some((event) => event.kind === kind);
  // The first wish, as the guest stated it; later searches are follow-ups.
  const wish = sorted.find((event) => event.kind === 'preference_selected');
  const firstQuery = sorted.find((event) => event.kind === 'availability_requested')?.queryId ?? null;
  // The first valid answer: to the first search, else (after a failed first search) to the next one.
  const answers = sorted.filter((event) => event.kind === 'availability_returned' && event.date && event.partySize);
  const firstAnswer = answers.find((event) => event.queryId === firstQuery) ?? answers[0] ?? null;
  let answer: Attempt['answer'] = null;
  if (firstAnswer) {
    const sameQueryWish = sorted.find(
      (event) => event.kind === 'preference_selected' && event.queryId === firstAnswer.queryId,
    );
    const stated = sameQueryWish ?? wish;
    const preference = stated?.preference ?? 'unknown';
    const desiredTime = preference === 'explicit' ? (stated?.desiredTime ?? null) : null;
    const offered = firstAnswer.offeredTimes ?? [];
    answer = {
      date: firstAnswer.date!,
      partySize: firstAnswer.partySize!,
      preference: desiredTime ? preference : preference === 'explicit' ? 'unknown' : preference,
      desiredTime,
      offered,
      outcome: outcomeOf(desiredTime ? preference : 'unknown', desiredTime, offered),
    };
  }
  // One booking per attempt: the first confirmation with a reservation id; repeats are ignored.
  const confirmation = sorted.find((event) => event.kind === 'booking_confirmed' && event.reservationId);
  const reservation = confirmation ? (reservations.get(confirmation.reservationId!) ?? null) : null;
  const madeAs = confirmation?.bookingStatus ?? null;
  // A request is a booking only once the restaurant accepts it; one that ends cancelled was declined.
  const accepted = reservation !== null && (reservation.status === 'confirmed' || reservation.status === 'no_show');
  const converted =
    reservation !== null && (madeAs === 'confirmed' ? true : madeAs === 'request' ? accepted : accepted);
  const pendingRequest = reservation !== null && reservation.status === 'request';
  const cancelled = converted && reservation!.status === 'cancelled';
  const declined = reservation !== null && !converted && !pendingRequest;
  const lastAt = sorted[sorted.length - 1]!.at;
  const quiet = now.getTime() - lastAt.getTime() >= MEASUREMENT.inactivityMinutes * 60_000;
  const closed = converted || declined || (!pendingRequest && quiet);
  const technicalError = sorted.some(isTechnical);
  const answeredAt = firstAnswer?.at.getTime() ?? Infinity;
  const followUpFailed = !converted && sorted.some((event) => isTechnical(event) && event.at.getTime() > answeredAt);
  const device = sorted.find((event) => event.device && event.device !== 'unknown')?.device ?? first.device ?? null;
  return {
    attemptId: first.attemptId,
    openedAt: first.at,
    openedOn: localDate(first.at, timeZone),
    lastAt,
    device,
    // Any step means the widget was open, also when the page's own "opened" step never arrived.
    opened: sorted.length > 0,
    searched: has('availability_requested'),
    answer,
    offerViewed: has('offer_viewed'),
    slotSelected: has('slot_selected'),
    formStarted: has('form_started'),
    submitted: has('booking_submitted'),
    signals: { calendar: has('calendar_opened'), weeks: has('week_browsed'), allTimes: has('all_times_opened') },
    tooLarge: (() => {
      const sizes = sorted
        .filter((event) => event.kind === 'party_too_large' && event.partySize)
        .map((e) => e.partySize!);
      return sizes.length ? Math.max(...sizes) : null;
    })(),
    tooLargeAt: (() => {
      const too = sorted.filter((event) => event.kind === 'party_too_large');
      return too.length ? too[too.length - 1]!.at.getTime() : null;
    })(),
    answers: answers.map((event) => ({
      at: event.at.getTime(),
      date: event.date!,
      partySize: event.partySize!,
      offered: event.offeredTimes?.length ?? 0,
      withheld: event.withheld,
    })),
    technicalError,
    followUpFailed,
    reservation,
    linkedWithoutReservation: confirmation !== undefined && reservation === null,
    converted,
    pendingRequest,
    cancelled,
    closed,
    bookedAs: converted && reservation ? bookedAsOf(answer, reservation) : null,
    guests: converted && reservation ? reservation.partySize : 0,
  };
}

export const ratio = (numerator: number, denominator: number): Ratio => ({
  numerator,
  denominator,
  share: denominator === 0 ? null : numerator / denominator,
});

/** ISO weekday (1 = Monday) of a calendar date; the date is a plain date, so no time zone applies. */
export const weekdayOf = (date: string) => ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

export function periodOf(time: string | null): AnalysisPeriod | null {
  if (!time) return null;
  const hour = Number(time.slice(0, 2));
  if (hour < 15) return 'lunch';
  if (hour < 17) return 'afternoon';
  if (hour < 22) return 'dinner';
  return 'late';
}

const halfHourOf = (time: string | null) =>
  time ? `${time.slice(0, 3)}${Number(time.slice(3, 5)) < 30 ? '00' : '30'}` : null;

function horizonOf(openedOn: string, date: string): 'same_day' | 'week' | 'month' | 'later' {
  const days = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${openedOn}T00:00:00Z`)) / 86_400_000;
  if (days < 1) return 'same_day';
  if (days < 7) return 'week';
  if (days < 28) return 'month';
  return 'later';
}

const REFUSED: ReadonlySet<AnswerOutcome> = new Set(['alternative_only', 'no_offer']);

const SETTING_REASONS = WITHHELD_REASONS.filter((reason) => reason !== 'full');

/**
 * What a closed attempt without a booking left on the table. `offered`: it saw times and left. Otherwise the reason
 * it got no time: above the online maximum, else the setting that hid the most times (a setting before `full`), else
 * `full`, else `no_times` (nothing left that day); `unknown` when the searches carry no reasons. Null: it booked, a
 * request waits or was declined, it is still open, or it never searched.
 */
export function missedOf(attempt: Attempt): { reason: MissedReason | 'offered'; guests: number } | null {
  if (!attempt.closed || attempt.converted || attempt.reservation || attempt.linkedWithoutReservation) return null;
  // The last thing the guest saw decides: the "too large" message, or the answer to the last search.
  const last = attempt.answers.at(-1);
  if (attempt.tooLarge !== null && (!last || attempt.tooLargeAt! > last.at)) {
    return { reason: 'online_max', guests: attempt.tooLarge };
  }
  if (!last) return null;
  if (last.offered > 0) return { reason: 'offered', guests: last.partySize };
  if (last.withheld === null) return { reason: 'unknown', guests: last.partySize };
  const count = (reason: WithheldReason) => last.withheld![reason] ?? 0;
  let best: WithheldReason | null = null;
  for (const reason of SETTING_REASONS) if (count(reason) > 0 && (!best || count(reason) > count(best))) best = reason;
  if (best) return { reason: best, guests: last.partySize };
  return { reason: count('full') > 0 ? 'full' : 'no_times', guests: last.partySize };
}

export interface AnalysisInput {
  locationId: string;
  timeZone: string;
  query: BookingAnalysisQuery;
  enabled: boolean;
  now: Date;
  /** Every event of every attempt that started in the period. */
  events: readonly AttemptEvent[];
  reservations: ReadonlyMap<string, ReservationNow>;
  /** Confirmed online widget bookings made in the period, from the reservations table: the independent count. */
  widgetBookingIds: readonly string[];
}

/** The filters on fields an attempt may not have: an attempt without the field is left out and counted. */
function passes(attempt: Attempt, query: BookingAnalysisQuery): 'in' | 'out' | 'unknown' {
  if (query.device) {
    if (!attempt.device || attempt.device === 'unknown') return 'unknown';
    if (attempt.device !== query.device) return 'out';
  }
  if (query.partySize !== undefined || query.weekday !== undefined || query.period !== undefined) {
    if (!attempt.answer) return 'unknown';
    if (query.partySize !== undefined && attempt.answer.partySize !== query.partySize) return 'out';
    if (query.weekday !== undefined && weekdayOf(attempt.answer.date) !== query.weekday) return 'out';
    if (query.period !== undefined) {
      const period = periodOf(attempt.answer.desiredTime);
      if (period === null) return 'unknown';
      if (period !== query.period) return 'out';
    }
  }
  return 'in';
}

export function analyse(input: AnalysisInput): BookingAnalysis {
  const groups = new Map<string, AttemptEvent[]>();
  for (const event of input.events) {
    const list = groups.get(event.attemptId);
    if (list) list.push(event);
    else groups.set(event.attemptId, [event]);
  }
  const all = [...groups.values()]
    .map((events) => summariseAttempt(events, input.reservations, input.now, input.timeZone))
    .filter((attempt) => attempt.openedOn >= input.query.from && attempt.openedOn <= input.query.to);
  let excludedUnknown = 0;
  const attempts = all.filter((attempt) => {
    const verdict = passes(attempt, input.query);
    if (verdict === 'unknown') excludedUnknown += 1;
    return verdict === 'in';
  });
  const count = (test: (attempt: Attempt) => boolean) => attempts.filter(test).length;

  // The main question: closed attempts of two whose explicit wish was answered, and was not offered.
  const two = attempts.filter(
    (attempt) =>
      attempt.closed && attempt.answer?.partySize === MEASUREMENT.partySize && attempt.answer.preference === 'explicit',
  );
  const refused = two.filter((attempt) => REFUSED.has(attempt.answer!.outcome));
  const offered = two.filter((attempt) => attempt.answer!.outcome === 'preference_available');
  const noConfirmation = refused.filter((attempt) => !attempt.converted);

  const comparison = new Map<
    string,
    { refused: Attempt[]; offered: Attempt[]; key: [number, AnalysisPeriod | null, string] }
  >();
  for (const attempt of [...refused, ...offered]) {
    const answer = attempt.answer!;
    const key: [number, AnalysisPeriod | null, string] = [
      weekdayOf(answer.date),
      periodOf(answer.desiredTime),
      horizonOf(attempt.openedOn, answer.date),
    ];
    const id = key.join('|');
    const group = comparison.get(id) ?? { refused: [], offered: [], key };
    (REFUSED.has(answer.outcome) ? group.refused : group.offered).push(attempt);
    comparison.set(id, group);
  }

  const pattern = new Map<
    string,
    { weekday: number; halfHour: string | null; attempts: number; refused: number; booked: number }
  >();
  for (const attempt of attempts) {
    if (!attempt.answer) continue;
    const weekday = weekdayOf(attempt.answer.date);
    const halfHour = halfHourOf(attempt.answer.desiredTime);
    const id = `${weekday}|${halfHour}`;
    const cell = pattern.get(id) ?? { weekday, halfHour, attempts: 0, refused: 0, booked: 0 };
    cell.attempts += 1;
    if (attempt.answer.preference === 'explicit' && REFUSED.has(attempt.answer.outcome)) cell.refused += 1;
    if (attempt.converted) cell.booked += 1;
    pattern.set(id, cell);
  }

  const linked = new Set(all.filter((attempt) => attempt.reservation).map((attempt) => attempt.reservation!.id));
  const linkedBookings = input.widgetBookingIds.filter((id) => linked.has(id)).length;
  const searched = count((attempt) => attempt.searched);
  const refusedOfTwoAll = all.filter(
    (attempt) =>
      attempt.closed &&
      attempt.answer?.partySize === MEASUREMENT.partySize &&
      attempt.answer.preference === 'explicit' &&
      REFUSED.has(attempt.answer.outcome),
  ).length;
  const days = new Set(all.map((attempt) => attempt.openedOn));
  const weekendDays = [...days].filter((day) => weekdayOf(day) >= 6).length;
  const times = input.events.map((event) => event.at.getTime());
  const linkShare = ratio(linkedBookings, input.widgetBookingIds.length).share;
  const notMeasured: string[] = [];
  const allKinds = new Set(input.events.map((event) => event.kind));
  for (const kind of ['widget_opened', 'offer_viewed', 'slot_selected', 'form_started', 'booking_submitted'] as const) {
    if (all.length > 0 && !allKinds.has(kind)) notMeasured.push(kind);
  }
  const preferenceMeasurable = all.some((attempt) => attempt.answer?.preference === 'explicit');
  if (all.length > 0 && !preferenceMeasurable) notMeasured.push('preference_selected');
  const confirmed = count((attempt) => attempt.converted);

  const missed = attempts
    .map(missedOf)
    .filter((verdict): verdict is NonNullable<ReturnType<typeof missedOf>> => verdict !== null);
  const group = (test: (reason: MissedReason | 'offered') => boolean) => {
    const inGroup = missed.filter((verdict) => test(verdict.reason));
    return { attempts: inGroup.length, guests: inGroup.reduce((sum, verdict) => sum + verdict.guests, 0) };
  };
  // The same day and party searched again (the stepper, fresh times, a refetch) counts once per attempt: its latest answer.
  const answersAll = attempts.flatMap((attempt) => [
    ...new Map(attempt.answers.map((answer) => [`${answer.date}|${answer.partySize}`, answer])).values(),
  ]);

  return {
    locationId: input.locationId,
    from: input.query.from,
    to: input.query.to,
    timeZone: input.timeZone,
    measureVersion: MEASUREMENT.version,
    status: !input.enabled && all.length === 0 ? 'off' : all.length === 0 ? 'ready' : 'measuring',
    excludedUnknown,
    headline: {
      partySize: MEASUREMENT.partySize,
      refused: refused.length,
      bookedAlternative: refused.filter((attempt) => attempt.converted).length,
      noConfirmation: noConfirmation.length,
      technicalFailure: noConfirmation.filter((attempt) => attempt.followUpFailed).length,
      noConfirmationShare: ratio(noConfirmation.length, refused.length),
      comparisonNoConfirmationShare: ratio(offered.filter((attempt) => !attempt.converted).length, offered.length),
      preferenceMeasurable,
    },
    funnel: {
      opened: count((attempt) => attempt.opened),
      searched,
      answered: count((attempt) => attempt.answer !== null),
      offerViewed: count((attempt) => attempt.offerViewed),
      slotSelected: count((attempt) => attempt.slotSelected),
      formStarted: count((attempt) => attempt.formStarted),
      submitted: count((attempt) => attempt.submitted),
      confirmed,
      guests: attempts.reduce((sum, attempt) => sum + attempt.guests, 0),
      technicalErrors: count((attempt) => attempt.technicalError),
      open: count((attempt) => !attempt.closed),
      pendingRequests: count((attempt) => attempt.pendingRequest),
      cancelled: count((attempt) => attempt.cancelled),
      signals: {
        calendar: count((attempt) => attempt.signals.calendar),
        weeks: count((attempt) => attempt.signals.weeks),
        allTimes: count((attempt) => attempt.signals.allTimes),
      },
      fromOpened: ratio(
        confirmed,
        count((attempt) => attempt.opened),
      ),
      fromSearched: ratio(
        count((attempt) => attempt.searched && attempt.converted),
        searched,
      ),
      notMeasured,
    },
    missed: {
      byReason: MISSED_REASONS.map((reason) => ({ reason, ...group((r) => r === reason) })),
      noTime: group((reason) => reason !== 'offered'),
      leftWithOffer: group((reason) => reason === 'offered'),
      withheld: WITHHELD_REASONS.map((reason) => ({
        reason,
        searches: answersAll.filter((answer) => (answer.withheld?.[reason] ?? 0) > 0).length,
        times: answersAll.reduce((sum, answer) => sum + (answer.withheld?.[reason] ?? 0), 0),
      })),
    },
    availability: {
      outcomes: (['preference_available', 'alternative_only', 'no_offer', 'unknown_with_offer'] as const).map(
        (outcome) => {
          const inOutcome = attempts.filter((attempt) => attempt.answer?.outcome === outcome);
          return {
            outcome,
            attempts: inOutcome.length,
            booked: inOutcome.filter((attempt) => attempt.converted).length,
          };
        },
      ),
      bookedAs: (['preference', 'other_party', 'other_date', 'other_time', 'unknown'] as const).map((as) => ({
        as,
        attempts: count((attempt) => attempt.bookedAs === as),
      })),
      comparison: [...comparison.values()]
        .map(({ refused: r, offered: o, key }) => {
          const refusedShare = ratio(r.filter((attempt) => !attempt.converted).length, r.length);
          const offeredShare = ratio(o.filter((attempt) => !attempt.converted).length, o.length);
          return {
            weekday: key[0],
            period: key[1],
            horizon: key[2] as 'same_day' | 'week' | 'month' | 'later',
            refused: refusedShare,
            offered: offeredShare,
            differencePoints:
              refusedShare.share === null || offeredShare.share === null
                ? null
                : Math.round((refusedShare.share - offeredShare.share) * 1000) / 10,
            small: r.length < MEASUREMENT.smallGroup || o.length < MEASUREMENT.smallGroup,
          };
        })
        .sort(
          (a, b) =>
            a.weekday - b.weekday ||
            String(a.period).localeCompare(String(b.period)) ||
            a.horizon.localeCompare(b.horizon),
        ),
      pattern: [...pattern.values()].sort(
        (a, b) => a.weekday - b.weekday || String(a.halfHour ?? '99').localeCompare(String(b.halfHour ?? '99')),
      ),
    },
    quality: {
      attempts: attempts.length,
      withExplicitPreference: ratio(
        count((attempt) => attempt.answer?.preference === 'explicit'),
        count((attempt) => attempt.answer !== null),
      ),
      linkedBookings: ratio(linkedBookings, input.widgetBookingIds.length),
      linkedWithoutReservation: count((attempt) => attempt.linkedWithoutReservation),
      missingPartySize: count((attempt) => attempt.searched && attempt.answer === null),
      missingDevice: count((attempt) => !attempt.device || attempt.device === 'unknown'),
      lastEventAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
      firstEventAt: times.length ? new Date(Math.min(...times)).toISOString() : null,
      review: [
        {
          check: 'days',
          value: days.size,
          target: MEASUREMENT.review.minDays,
          met: days.size >= MEASUREMENT.review.minDays,
        },
        {
          check: 'weekendDays',
          value: weekendDays,
          target: MEASUREMENT.review.minWeekendDays,
          met: weekendDays >= MEASUREMENT.review.minWeekendDays,
        },
        {
          check: 'searchedAttempts',
          value: all.filter((attempt) => attempt.searched && attempt.closed).length,
          target: MEASUREMENT.review.minSearchedAttempts,
          met:
            all.filter((attempt) => attempt.searched && attempt.closed).length >=
            MEASUREMENT.review.minSearchedAttempts,
        },
        {
          check: 'linkedShare',
          value: linkShare,
          target: MEASUREMENT.review.minLinkedShare,
          met: linkShare !== null && linkShare >= MEASUREMENT.review.minLinkedShare,
        },
        {
          check: 'refusedOfTwo',
          value: refusedOfTwoAll,
          target: MEASUREMENT.review.minRefusedOfTwo,
          met: refusedOfTwoAll >= MEASUREMENT.review.minRefusedOfTwo,
        },
      ],
    },
  };
}
