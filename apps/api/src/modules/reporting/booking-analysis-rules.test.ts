import { describe, expect, it } from 'vitest';
import {
  analyse,
  type AnalysisInput,
  type AttemptEvent,
  localDate,
  MEASUREMENT,
  type ReservationNow,
} from './booking-analysis-rules';

/**
 * FEAT-039 § 5: the brief's proof with eight closed attempts, A to H, and the edge cases around it.
 * Every attempt starts on Wednesday 13 January 2027 at 19:00 local time; "now" is a day later.
 */
const DATE = '2027-01-13';
const START = Date.parse('2027-01-13T18:00:00Z');
let clock = 0;
const at = () => new Date(START + (clock += 1_000));
const RES = {
  B: 'b0000000-0000-4000-8000-000000000001',
  C: 'c0000000-0000-4000-8000-000000000001',
  D: 'd0000000-0000-4000-8000-000000000001',
};

function event(attemptId: string, kind: AttemptEvent['kind'], extra: Partial<AttemptEvent> = {}): AttemptEvent {
  return {
    attemptId,
    queryId: null,
    kind,
    at: at(),
    device: 'mobile',
    date: null,
    partySize: null,
    preference: null,
    desiredTime: null,
    offeredTimes: null,
    dayStatus: null,
    withheld: null,
    chosenTime: null,
    errorCode: null,
    reservationId: null,
    bookingStatus: null,
    ...extra,
  };
}

/** Open, state a wish for two at `wish`, search, and get `offered` back. */
function search(attempt: string, query: string, wish: string | null, offered: string[] | 'error'): AttemptEvent[] {
  const list = [
    event(attempt, 'preference_selected', {
      queryId: query,
      date: DATE,
      partySize: 2,
      preference: wish ? 'explicit' : 'unknown',
      desiredTime: wish,
    }),
    event(attempt, 'availability_requested', { queryId: query, date: DATE, partySize: 2 }),
  ];
  if (offered === 'error')
    list.push(event(attempt, 'technical_error', { queryId: query, errorCode: 'availability.500' }));
  else
    list.push(
      event(attempt, 'availability_returned', {
        queryId: query,
        date: DATE,
        partySize: 2,
        offeredTimes: offered,
        dayStatus: offered.length ? 'bookable' : 'full',
      }),
    );
  return list;
}

function book(attempt: string, time: string, reservationId: string): AttemptEvent[] {
  return [
    event(attempt, 'offer_viewed'),
    event(attempt, 'slot_selected', { chosenTime: time }),
    event(attempt, 'form_started'),
    event(attempt, 'booking_submitted'),
    event(attempt, 'booking_confirmed', { reservationId, bookingStatus: 'confirmed' }),
  ];
}

function scenario(): AttemptEvent[] {
  clock = 0;
  return [
    event('a', 'widget_opened'),
    // B: books the wish and receives the same confirmation twice.
    event('b', 'widget_opened'),
    ...search('b', 'qb', '19:00', ['18:30', '19:00']),
    ...book('b', '19:00', RES.B),
    event('b', 'booking_confirmed', { reservationId: RES.B, bookingStatus: 'confirmed' }),
    // C: books the wish.
    event('c', 'widget_opened'),
    ...search('c', 'qc', '19:00', ['19:00']),
    ...book('c', '19:00', RES.C),
    // D: only an alternative, and books it.
    event('d', 'widget_opened'),
    ...search('d', 'qd', '19:00', ['20:30']),
    ...book('d', '20:30', RES.D),
    // E: no offer, repeats the same search and stops.
    event('e', 'widget_opened'),
    ...search('e', 'qe1', '19:00', []),
    ...search('e', 'qe2', '19:00', []),
    // F: sees the wish and stops before the form.
    event('f', 'widget_opened'),
    ...search('f', 'qf', '19:00', ['19:00']),
    event('f', 'offer_viewed'),
    // G: chooses the wish, starts the form and stops.
    event('g', 'widget_opened'),
    ...search('g', 'qg', '19:00', ['19:00']),
    event('g', 'offer_viewed'),
    event('g', 'slot_selected', { chosenTime: '19:00' }),
    event('g', 'form_started'),
    // H: a technical error without a valid answer.
    event('h', 'widget_opened'),
    ...search('h', 'qh', '19:00', 'error'),
  ];
}

const reservation = (
  id: string,
  time: string,
  status: ReservationNow['status'] = 'confirmed',
  partySize = 2,
  date = DATE,
) => [id, { id, status, date, time, partySize }] as const;

function input(events: AttemptEvent[], extra: Partial<AnalysisInput> = {}): AnalysisInput {
  return {
    locationId: '00000000-0000-4000-8000-00000000000a',
    timeZone: 'Europe/Amsterdam',
    query: { from: DATE, to: DATE },
    enabled: true,
    now: new Date(START + 86_400_000),
    events,
    reservations: new Map([
      reservation(RES.B, '19:00:00'),
      reservation(RES.C, '19:00:00'),
      reservation(RES.D, '20:30:00'),
    ]),
    widgetBookingIds: [RES.B, RES.C, RES.D],
    ...extra,
  };
}

describe('booking analysis: the eight attempts of the brief (FEAT-039 § 5)', () => {
  const result = analyse(input(scenario()));

  it('counts each step once per attempt', () => {
    expect(result.status).toBe('measuring');
    expect(result.funnel).toMatchObject({
      opened: 8,
      searched: 7,
      answered: 6,
      formStarted: 4,
      confirmed: 3,
      guests: 6,
      technicalErrors: 1,
      open: 0,
    });
    expect(result.funnel.fromOpened).toEqual({ numerator: 3, denominator: 8, share: 0.375 });
    expect(result.funnel.fromSearched.numerator).toBe(3);
    expect(result.funnel.fromSearched.denominator).toBe(7);
    expect(result.funnel.fromSearched.share).toBeCloseTo(0.4286, 4);
  });

  it('splits the first valid answers: 4 wish offered, 1 alternative only, 1 no offer', () => {
    const outcome = Object.fromEntries(result.availability.outcomes.map((o) => [o.outcome, o]));
    expect(outcome.preference_available).toEqual({ outcome: 'preference_available', attempts: 4, booked: 2 });
    expect(outcome.alternative_only).toEqual({ outcome: 'alternative_only', attempts: 1, booked: 1 });
    expect(outcome.no_offer).toEqual({ outcome: 'no_offer', attempts: 1, booked: 0 });
    expect(outcome.unknown_with_offer!.attempts).toBe(0);
  });

  it('answers the main question: of 2 refused wishes, 1 ended without a confirmation (50 %)', () => {
    expect(result.headline).toMatchObject({ refused: 2, bookedAlternative: 1, noConfirmation: 1, technicalFailure: 0 });
    expect(result.headline.noConfirmationShare).toEqual({ numerator: 1, denominator: 2, share: 0.5 });
    expect(result.headline.comparisonNoConfirmationShare).toEqual({ numerator: 2, denominator: 4, share: 0.5 });
    expect(result.headline.preferenceMeasurable).toBe(true);
  });

  it('links each confirmed widget booking to exactly one attempt, the double confirmation once', () => {
    expect(result.quality.linkedBookings).toEqual({ numerator: 3, denominator: 3, share: 1 });
    expect(result.quality.linkedWithoutReservation).toBe(0);
    const as = Object.fromEntries(result.availability.bookedAs.map((b) => [b.as, b.attempts]));
    expect(as).toMatchObject({ preference: 2, other_time: 1 });
  });

  it('gives the same answer when every event arrives twice and out of order', () => {
    const events = scenario();
    const again = analyse(input([...events].reverse().concat(events)));
    expect(again).toEqual(result);
  });
});

describe('booking analysis: edge cases', () => {
  it('is "ready for the baseline" with empty figures when nothing was measured, and never invents numbers', () => {
    const empty = analyse(input([], { widgetBookingIds: [] }));
    expect(empty.status).toBe('ready');
    expect(empty.headline.noConfirmationShare).toEqual({ numerator: 0, denominator: 0, share: null });
    expect(empty.funnel.fromOpened.share).toBeNull();
    expect(empty.quality.linkedBookings.share).toBeNull();
    expect(analyse(input([], { enabled: false, widgetBookingIds: [] })).status).toBe('off');
  });

  it('without a stated wish: no refusals, "unknown with offer", and the wish is reported as not measurable', () => {
    clock = 0;
    const events = [event('x', 'widget_opened'), ...search('x', 'qx', null, ['19:00']), ...search('y', 'qy', null, [])];
    const result = analyse(input(events, { widgetBookingIds: [] }));
    const outcome = Object.fromEntries(result.availability.outcomes.map((o) => [o.outcome, o.attempts]));
    expect(outcome).toMatchObject({ unknown_with_offer: 1, no_offer: 1, preference_available: 0, alternative_only: 0 });
    expect(result.headline.refused).toBe(0);
    expect(result.headline.preferenceMeasurable).toBe(false);
    expect(result.funnel.notMeasured).toContain('preference_selected');
  });

  it('a request counts once the restaurant accepts it, later; a declined one never; an open one stays open', () => {
    clock = 0;
    const id = 'e0000000-0000-4000-8000-000000000001';
    const events = [
      event('r', 'widget_opened'),
      ...search('r', 'qr', '19:00', ['19:00']),
      event('r', 'booking_confirmed', { reservationId: id, bookingStatus: 'request' }),
    ];
    const open = analyse(
      input(events, { reservations: new Map([reservation(id, '19:00:00', 'request')]), widgetBookingIds: [] }),
    );
    expect(open.funnel).toMatchObject({ confirmed: 0, pendingRequests: 1, open: 1 });
    const accepted = analyse(
      input(events, { reservations: new Map([reservation(id, '19:00:00', 'confirmed')]), widgetBookingIds: [id] }),
    );
    expect(accepted.funnel).toMatchObject({ confirmed: 1, pendingRequests: 0, open: 0 });
    const declined = analyse(
      input(events, { reservations: new Map([reservation(id, '19:00:00', 'cancelled')]), widgetBookingIds: [] }),
    );
    expect(declined.funnel).toMatchObject({ confirmed: 0, cancelled: 0, open: 0 });
  });

  it('a cancellation keeps the conversion and shows apart', () => {
    const result = analyse(
      input(scenario(), {
        reservations: new Map([
          reservation(RES.B, '19:00:00', 'cancelled'),
          reservation(RES.C, '19:00:00'),
          reservation(RES.D, '20:30:00'),
        ]),
      }),
    );
    expect(result.funnel).toMatchObject({ confirmed: 3, cancelled: 1 });
  });

  it('booked otherwise: a changed party first, then another date, then another time', () => {
    clock = 0;
    const id1 = 'f0000000-0000-4000-8000-000000000001';
    const id2 = 'f0000000-0000-4000-8000-000000000002';
    const events = [
      ...search('p', 'qp', '19:00', ['20:00']),
      event('p', 'booking_confirmed', { reservationId: id1, bookingStatus: 'confirmed' }),
      ...search('q', 'qq', '19:00', ['20:00']),
      event('q', 'booking_confirmed', { reservationId: id2, bookingStatus: 'confirmed' }),
    ];
    const result = analyse(
      input(events, {
        reservations: new Map([
          reservation(id1, '20:00:00', 'confirmed', 3, '2027-01-14'),
          reservation(id2, '19:00:00', 'confirmed', 2, '2027-01-14'),
        ]),
        widgetBookingIds: [id1, id2],
      }),
    );
    const as = Object.fromEntries(result.availability.bookedAs.map((b) => [b.as, b.attempts]));
    expect(as).toMatchObject({ other_party: 1, other_date: 1, other_time: 0 });
  });

  it('a filter on a field an attempt lacks leaves it out visibly, not silently', () => {
    const result = analyse(input(scenario(), { query: { from: DATE, to: DATE, partySize: 2 } }));
    expect(result.excludedUnknown).toBe(2); // A never searched; H got no valid answer.
    expect(result.funnel.opened).toBe(6);
  });

  it('an attempt still active is open and outside the main question until it is quiet for 30 minutes', () => {
    clock = 0;
    const events = [...search('o', 'qo', '19:00', ['20:00'])];
    const soon = analyse(input(events, { now: new Date(START + 10 * 60_000), widgetBookingIds: [] }));
    expect(soon.funnel.open).toBe(1);
    expect(soon.headline.refused).toBe(0);
    const later = analyse(
      input(events, { now: new Date(START + (MEASUREMENT.inactivityMinutes + 1) * 60_000), widgetBookingIds: [] }),
    );
    expect(later.headline.refused).toBe(1);
  });

  it('going back to change the date: the first answer decides the outcome, the booking is "another date"', () => {
    clock = 0;
    const id = 'a1000000-0000-4000-8000-000000000001';
    const next = '2027-01-14';
    const events = [
      event('k', 'widget_opened'),
      ...search('k', 'qk1', '19:00', ['21:00']),
      event('k', 'preference_selected', {
        queryId: 'qk2',
        date: next,
        partySize: 2,
        preference: 'explicit',
        desiredTime: '19:00',
      }),
      event('k', 'availability_requested', { queryId: 'qk2', date: next, partySize: 2 }),
      event('k', 'availability_returned', {
        queryId: 'qk2',
        date: next,
        partySize: 2,
        offeredTimes: ['19:00'],
        dayStatus: 'bookable',
      }),
      event('k', 'booking_confirmed', { reservationId: id, bookingStatus: 'confirmed' }),
    ];
    const result = analyse(
      input(events, {
        reservations: new Map([reservation(id, '19:00:00', 'confirmed', 2, next)]),
        widgetBookingIds: [id],
      }),
    );
    const outcome = Object.fromEntries(result.availability.outcomes.map((o) => [o.outcome, o.attempts]));
    expect(outcome).toMatchObject({ alternative_only: 1, preference_available: 0 });
    const as = Object.fromEntries(result.availability.bookedAs.map((b) => [b.as, b.attempts]));
    expect(as).toMatchObject({ other_date: 1, preference: 0 });
    expect(result.funnel).toMatchObject({ opened: 1, searched: 1, confirmed: 1 });
  });

  it('a wish that comes free later in the same attempt: still refused at first, booked as wished', () => {
    clock = 0;
    const id = 'a2000000-0000-4000-8000-000000000001';
    const events = [
      event('l', 'widget_opened'),
      ...search('l', 'ql1', '19:00', ['20:30']),
      ...search('l', 'ql2', '19:00', ['19:00', '20:30']),
      event('l', 'booking_confirmed', { reservationId: id, bookingStatus: 'confirmed' }),
    ];
    const result = analyse(
      input(events, { reservations: new Map([reservation(id, '19:00:00')]), widgetBookingIds: [id] }),
    );
    const outcome = Object.fromEntries(result.availability.outcomes.map((o) => [o.outcome, o.attempts]));
    expect(outcome).toMatchObject({ alternative_only: 1, preference_available: 0 });
    const as = Object.fromEntries(result.availability.bookedAs.map((b) => [b.as, b.attempts]));
    expect(as).toMatchObject({ preference: 1 });
  });

  it('counts the attempts that looked further: the month calendar, other weeks, all times', () => {
    clock = 0;
    const events = [
      event('w', 'widget_opened'),
      event('w', 'week_browsed'),
      event('w', 'week_browsed'),
      event('w', 'calendar_opened'),
      event('x', 'widget_opened'),
      event('x', 'all_times_opened'),
      event('y', 'widget_opened'),
    ];
    const result = analyse(input(events, { widgetBookingIds: [] }));
    expect(result.funnel.signals).toEqual({ calendar: 1, weeks: 1, allTimes: 1 });
  });

  it('what is left on the table: per reason the attempts and guests without a time, and the times withheld', () => {
    clock = 0;
    const answer = (id: string, offered: string[], withheld: AttemptEvent['withheld'], partySize = 2) => [
      event(id, 'widget_opened'),
      event(id, 'availability_requested', { queryId: `q-${id}`, date: DATE, partySize }),
      event(id, 'availability_returned', {
        queryId: `q-${id}`,
        date: DATE,
        partySize,
        offeredTimes: offered,
        withheld,
      }),
    ];
    const events = [
      // A setting hid 3 times and 5 were taken: the setting is what kept the guest out.
      ...answer('m1', [], { limit: 3, full: 5 }),
      ...answer('m2', [], { full: 4 }, 4),
      ...answer('m3', ['19:00'], { booking_window: 2 }),
      ...answer('m4', [], {}),
      ...answer('m5', [], null),
      event('m6', 'widget_opened'),
      event('m6', 'party_too_large', { partySize: 13 }),
      event('m6', 'party_too_large', { partySize: 14 }),
    ];
    const { missed } = analyse(input(events, { widgetBookingIds: [] }));
    const row = (reason: string) => missed.byReason.find((r) => r.reason === reason)!;
    expect(row('limit')).toEqual({ reason: 'limit', attempts: 1, guests: 2 });
    expect(row('full')).toEqual({ reason: 'full', attempts: 1, guests: 4 });
    expect(row('online_max')).toEqual({ reason: 'online_max', attempts: 1, guests: 14 });
    expect(row('no_times')).toEqual({ reason: 'no_times', attempts: 1, guests: 2 });
    expect(row('unknown')).toEqual({ reason: 'unknown', attempts: 1, guests: 2 });
    expect(missed.noTime).toEqual({ attempts: 5, guests: 24 });
    expect(missed.leftWithOffer).toEqual({ attempts: 1, guests: 2 });
    const withheld = (reason: string) => missed.withheld.find((r) => r.reason === reason)!;
    expect(withheld('full')).toEqual({ reason: 'full', searches: 2, times: 9 });
    expect(withheld('booking_window')).toEqual({ reason: 'booking_window', searches: 1, times: 2 });
  });

  it('the last thing the guest saw decides, and a day searched again counts once', () => {
    clock = 0;
    const answer = (
      id: string,
      q: string,
      partySize: number,
      offered: string[],
      withheld: AttemptEvent['withheld'],
    ) => [
      event(id, 'availability_requested', { queryId: q, date: DATE, partySize }),
      event(id, 'availability_returned', { queryId: q, date: DATE, partySize, offeredTimes: offered, withheld }),
    ];
    const events = [
      // Saw times for 10, then pressed + to 13: the "too large" message is the last thing seen.
      event('t1', 'widget_opened'),
      ...answer('t1', 'a', 10, ['19:00'], {}),
      event('t1', 'party_too_large', { partySize: 13 }),
      // The same full day and party searched three times: once in the withheld times.
      event('t2', 'widget_opened'),
      ...answer('t2', 'b', 2, [], { full: 4 }),
      ...answer('t2', 'c', 2, [], { full: 4 }),
      ...answer('t2', 'd', 2, [], { full: 4 }),
    ];
    const { missed } = analyse(input(events, { widgetBookingIds: [] }));
    expect(missed.byReason.find((r) => r.reason === 'online_max')).toEqual({
      reason: 'online_max',
      attempts: 1,
      guests: 13,
    });
    expect(missed.leftWithOffer.attempts).toBe(0);
    expect(missed.withheld.find((r) => r.reason === 'full')).toEqual({ reason: 'full', searches: 1, times: 4 });
  });

  it('a booked, still open or never searched attempt is not left on the table', () => {
    clock = 0;
    const events = [event('n1', 'widget_opened'), event('n1', 'week_browsed')];
    const { missed } = analyse(input(events, { widgetBookingIds: [] }));
    expect(missed.noTime.attempts).toBe(0);
    expect(missed.leftWithOffer.attempts).toBe(0);
  });

  it('a refused booking is the normal flow; only a server or network failure is technical', () => {
    clock = 0;
    const refused = [
      event('r', 'widget_opened'),
      ...search('r', 'qr', null, ['19:00']),
      event('r', 'booking_failed', { errorCode: 'reservation_slot_taken' }),
      event('r', 'booking_failed', { errorCode: 'captcha_required' }),
    ];
    const failed = [
      event('f', 'widget_opened'),
      ...search('f', 'qf', null, ['19:00']),
      event('f', 'booking_failed', { errorCode: 'server' }),
    ];
    const lost = [
      event('n', 'widget_opened'),
      ...search('n', 'qn', null, ['19:00']),
      event('n', 'technical_error', { errorCode: 'network' }),
    ];
    const result = analyse(input([...refused, ...failed, ...lost], { widgetBookingIds: [] }));
    expect(result.funnel.technicalErrors).toBe(2);
  });

  it('an attempt that searched counts as opened, also when its own "opened" step never arrived', () => {
    clock = 0;
    const result = analyse(input([...search('s', 'qs', null, ['19:00'])], { widgetBookingIds: [] }));
    expect(result.funnel.opened).toBe(1);
    expect(result.funnel.searched).toBe(1);
    expect(result.funnel.fromOpened.denominator).toBe(1);
  });

  it('puts an attempt on its local opening date across summer and winter time', () => {
    // 28 March 2027: clocks go forward in Amsterdam at 02:00; 31 October 2027 back at 03:00.
    expect(localDate(new Date('2027-03-27T23:30:00Z'), 'Europe/Amsterdam')).toBe('2027-03-28');
    expect(localDate(new Date('2027-03-28T22:30:00Z'), 'Europe/Amsterdam')).toBe('2027-03-29');
    expect(localDate(new Date('2027-10-30T22:30:00Z'), 'Europe/Amsterdam')).toBe('2027-10-31');
    expect(localDate(new Date('2027-10-31T22:30:00Z'), 'Europe/Amsterdam')).toBe('2027-10-31');
  });
});
