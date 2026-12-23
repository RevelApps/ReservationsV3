import { describe, expect, it } from 'vitest';
import type { CapacityBooking, CapacitySettings } from '../constraints/capacity-rules';
import type { EngineTable, World } from '../constraints/constraint-engine';
import { bookingWindowReasons, horizonEnd } from '../services/booking-window';
import type { DateException, StaySettings, WeekService } from '../services/service-rules';
import {
  arrivalTimes,
  type AvailabilityInput,
  daySlots,
  dayStatus,
  isOutside,
  partyRoute,
  withheldTimes,
  worldAround,
} from './availability-rules';

// Block B14: the availability rules over the one constraint engine. Day
// status as the prototype's `gDagStatus`; offered times as `gTimes` and
// `aankomstMinuten`; the stay shortened to fit as `stayFit`; the online
// booking window (lead, horizon); the request route (RES-014).

const D = '2026-09-22'; // a Tuesday
const NOW = new Date('2026-09-20T10:00:00.000Z');
const at = (date: string, time: string) => new Date(`${date}T${time}:00.000Z`);

const service = (weekday: number, start: string, end: string, extra: Partial<WeekService> = {}): WeekService => ({
  id: `s${weekday}-${start}`,
  weekday,
  name: 'Diner',
  startTime: start,
  endTime: end,
  capacity: { mode: 'inherit' },
  channels: { online: { mode: 'inherit' }, counter: { mode: 'inherit' } },
  sortOrder: 0,
  active: true,
  archived: false,
  ...extra,
});

const table = (id: string, zoneId: string, seats: number, extra: Partial<EngineTable> = {}): EngineTable => ({
  id,
  zoneId,
  label: id.toUpperCase(),
  seats,
  minParty: 1,
  onlineBookable: true,
  excluded: false,
  attributes: [],
  sortOrder: 0,
  archived: false,
  ...extra,
});

const capacity = (extra: Partial<CapacitySettings> = {}): CapacitySettings => ({
  serviceCap: null,
  arrivalSlotMinutes: 15,
  arrivalMaxPerSlot: null,
  overbookingEnabled: false,
  arrivalWindows: [],
  ...extra,
});

const stay: StaySettings = { defaultStayMinutes: 90, turnMinutes: 15, partySizeRules: [], customRules: [] };

/** Dinner 17:00–19:00 every Tuesday; zone A with T1 (4 seats); turn time 15. */
function world(bookings: CapacityBooking[] = [], extra: Partial<World> = {}): World {
  return {
    zones: [{ id: 'za', onlineBookable: true, archived: false, sortOrder: 0, overbookPct: 0 }],
    tables: [table('t1', 'za', 4)],
    combinations: [],
    blocks: [],
    services: [service(2, '17:00', '19:00')],
    exceptions: [],
    turnMinutes: 15,
    occupancies: bookings
      .filter((b) => b.seatId !== null)
      .map((b) => ({ reservationId: b.id, seatId: b.seatId!, startsAt: b.startsAt, endsAt: b.endsAt })),
    capacity: { settings: capacity(), bookings },
    ...extra,
  };
}

function input(extra: Partial<AvailabilityInput> = {}): AvailabilityInput {
  return {
    world: world(),
    stay,
    timeZone: 'UTC',
    now: NOW,
    channel: 'online',
    partySize: 2,
    settings: { onlineMaxParty: 10, groupRequestsEnabled: true, leadMinutes: 60, horizonDays: 90 },
    slotMinutes: 30,
    ...extra,
  };
}

const booking = (id: string, time: string, minutes: number, extra: Partial<CapacityBooking> = {}): CapacityBooking => ({
  id,
  partySize: 2,
  startsAt: at(D, time),
  endsAt: new Date(at(D, time).getTime() + minutes * 60_000),
  zoneId: 'za',
  seatId: 't1',
  serviceKey: `${D}|s2-17:00`,
  date: D,
  time,
  ...extra,
});

const times = (slots: { time: string }[]) => slots.map((slot) => slot.time);

describe('offered arrival times (prototype aankomstMinuten)', () => {
  it('steps through each open channel window from its first arrival, both ends included', () => {
    expect(arrivalTimes(D, [service(2, '17:00', '19:00')], [], 'online', 30)).toEqual([
      '17:00',
      '17:30',
      '18:00',
      '18:30',
      '19:00',
    ]);
  });

  it('a service past midnight offers its tail on the next calendar date', () => {
    const late = service(2, '22:00', '01:00');
    expect(arrivalTimes(D, [late], [], 'online', 60)).toEqual(['22:00', '23:00']);
    expect(arrivalTimes('2026-09-23', [late], [], 'online', 60)).toEqual(['00:00', '01:00']);
  });

  it('uses the channel window: an online window of its own, a closed counter, a closing exception', () => {
    const own = service(2, '17:00', '22:00', {
      channels: { online: { mode: 'own', from: '18:00', to: '19:00' }, counter: { mode: 'closed' } },
    });
    expect(arrivalTimes(D, [own], [], 'online', 30)).toEqual(['18:00', '18:30', '19:00']);
    expect(arrivalTimes(D, [own], [], 'counter', 30)).toEqual([]);
    const closing: DateException = {
      id: 'x',
      kind: 'close',
      dateFrom: D,
      dateTo: D,
      online: true,
      counter: false,
      shifts: [],
    };
    expect(arrivalTimes(D, [service(2, '17:00', '19:00')], [closing], 'online', 30)).toEqual([]);
    expect(arrivalTimes(D, [service(2, '17:00', '19:00')], [closing], 'counter', 60)).toEqual([
      '17:00',
      '18:00',
      '19:00',
    ]);
  });

  it('leaves out the arrival times a service closes online every week; the counter keeps them (ZC item 14)', () => {
    const dinner = service(2, '17:00', '19:00', { onlineClosedTimes: ['17:30', '18:30'] });
    expect(arrivalTimes(D, [dinner], [], 'online', 30)).toEqual(['17:00', '18:00', '19:00']);
    expect(arrivalTimes(D, [dinner], [], 'counter', 30)).toEqual(['17:00', '17:30', '18:00', '18:30', '19:00']);
    // Only that service's weekday: the same service shape on another day is not touched.
    expect(arrivalTimes('2026-09-23', [dinner], [], 'online', 30)).toEqual([]);
    // After midnight the closed time is the wall clock of the next calendar date.
    const late = service(2, '22:00', '01:00', { onlineClosedTimes: ['00:00'] });
    expect(arrivalTimes('2026-09-23', [late], [], 'online', 60)).toEqual(['01:00']);
    expect(arrivalTimes(D, [late], [], 'online', 60)).toEqual(['22:00', '23:00']);
    // Another open service at the same time still offers it.
    const bar = service(2, '18:00', '20:00', { id: 'bar' });
    expect(arrivalTimes(D, [dinner, bar], [], 'online', 30)).toContain('18:30');
    // The bookable times follow: the closed time is never offered online.
    const closedWorld = world([], { services: [dinner] });
    expect(times(daySlots(input({ world: closedWorld }), D))).not.toContain('17:30');
    expect(times(daySlots(input({ world: closedWorld, channel: 'counter' }), D))).toContain('17:30');
  });

  it('leaves out the times of a part-day closure (FEAT-024 P8, DR-161 s)', () => {
    const partDay: DateException = {
      id: 'p',
      kind: 'close',
      dateFrom: D,
      dateTo: D,
      online: true,
      counter: true,
      shifts: [],
      closedFrom: '17:30',
      closedTo: '18:30',
    };
    expect(arrivalTimes(D, [service(2, '17:00', '19:00')], [partDay], 'online', 30)).toEqual([
      '17:00',
      '18:30',
      '19:00',
    ]);
  });
});

describe('day status (prototype gDagStatus; register DR-65)', () => {
  it('bookable when the engine finds a seat at some time', () => {
    expect(dayStatus(input(), D)).toBe('bookable');
  });

  it('closed when no service is open for the channel that date', () => {
    expect(dayStatus(input(), '2026-09-21')).toBe('closed'); // a Monday
  });

  it('full when open but every time is taken for this party', () => {
    // T1 is held 16:00–19:30: every arrival 17:00–19:00 collides (turn time included).
    const all = input({ world: world([booking('r1', '16:00', 210)]) });
    expect(dayStatus(all, D)).toBe('full');
    expect(daySlots(all, D)).toEqual([]);
  });

  it('outside before the location’s today, and online after the horizon (prototype horizon 90)', () => {
    expect(dayStatus(input(), '2026-09-15')).toBe('outside');
    const last = horizonEnd({ leadMinutes: 60, horizonDays: 90 }, NOW, 'UTC');
    expect(last).toBe('2026-12-19');
    expect(isOutside(input(), last)).toBe(false);
    expect(isOutside(input(), '2026-12-20')).toBe(true);
    expect(isOutside(input({ channel: 'counter' }), '2027-06-01')).toBe(false);
  });

  it('a party the table does not fit is full, not closed (e2e_kalender: 16 guests)', () => {
    const route = { settings: { onlineMaxParty: 10, groupRequestsEnabled: false, leadMinutes: 60, horizonDays: 90 } };
    expect(dayStatus(input({ partySize: 6 }), D)).toBe('full');
    expect(dayStatus(input({ partySize: 16, ...route }), D)).toBe('full');
    expect(partyRoute(input({ partySize: 16, ...route }))).toBe('too-large');
  });
});

describe('bookable times (prototype gTimes)', () => {
  it('a booking takes its time and the times that collide with it, turn time included', () => {
    // r1 holds T1 18:00–19:30; plus 15 minutes turn time on both stays.
    const slots = daySlots(input({ world: world([booking('r1', '18:00', 90)]) }), D);
    expect(times(slots)).toEqual([]);
    const early = daySlots(input({ world: world([booking('r1', '19:00', 60)]) }), D);
    // 17:00 + 90 = 18:30, plus turn time 18:45 > 19:00? no: 18:45 ≤ 19:00 → free. 17:30 + 90 = 19:00 → collides.
    expect(times(early)).toEqual(['17:00']);
  });

  it('shortens the stay down to the rule’s minimum when that is what fits (prototype stayFit)', () => {
    const flexible: StaySettings = {
      defaultStayMinutes: 90,
      turnMinutes: 15,
      partySizeRules: [{ partySize: 2, minMinutes: 60, maxMinutes: 120 }],
      customRules: [],
    };
    const slots = daySlots(input({ stay: flexible, world: world([booking('r1', '19:00', 60)]) }), D);
    expect(slots.map((slot) => [slot.time, slot.durationMinutes, slot.shortened])).toEqual([
      ['17:00', 90, true],
      ['17:30', 60, true],
    ]);
  });

  it('a request (decision B14) and a live hold count as taken', () => {
    const request = booking('rq', '17:00', 120, { seatId: null, partySize: 4 });
    expect(daySlots(input({ world: world([request]) }), D)).toEqual([]);
    expect(daySlots(input({ world: world([booking('hold-1', '17:00', 120)]) }), D)).toEqual([]);
  });

  it('the service limit and arrival pacing hold, as in the write path', () => {
    const full = world([booking('r1', '17:00', 60, { seatId: null, partySize: 3 })]);
    full.capacity!.settings = capacity({ serviceCap: 4 });
    expect(daySlots(input({ world: full }), D)).toEqual([]);
  });

  it('online only: a table not online, below its minimum party, or excluded from suggestions is not offered', () => {
    const offline = world([], { tables: [table('t1', 'za', 4, { onlineBookable: false })] });
    expect(daySlots(input({ world: offline }), D)).toEqual([]);
    expect(daySlots(input({ world: offline, channel: 'counter' }), D).length).toBeGreaterThan(0);
    const minimum = world([], { tables: [table('t1', 'za', 4, { minParty: 3 })] });
    expect(daySlots(input({ world: minimum }), D)).toEqual([]);
    const excluded = world([], { tables: [table('t1', 'za', 4, { excluded: true })] });
    expect(daySlots(input({ world: excluded, channel: 'counter' }), D)).toEqual([]);
  });

  it('online, the lead time removes times too close to now; the counter is not limited', () => {
    const now = at(D, '16:30'); // 60 minutes lead: 17:30 is the first time
    expect(times(daySlots(input({ now }), D))).toEqual(['17:30', '18:00', '18:30', '19:00']);
    expect(times(daySlots(input({ now, channel: 'counter' }), D))[0]).toBe('17:00');
  });

  it('online above the maximum: request times with a zone that has room, no table needed (RES-014)', () => {
    const big = input({
      partySize: 12,
      settings: { onlineMaxParty: 10, groupRequestsEnabled: true, leadMinutes: 0, horizonDays: 90 },
      world: world([], { zones: [{ id: 'za', onlineBookable: true, archived: false, sortOrder: 0, overbookPct: 0 }] }),
    });
    // Zone A has 4 seats: twelve guests do not fit even as a request (zone capacity stays hard).
    expect(daySlots(big, D)).toEqual([]);
    const roomy = world([], { tables: [table('t1', 'za', 8), table('t2', 'za', 8)] });
    const slots = daySlots({ ...big, world: roomy }, D);
    expect(slots[0]).toMatchObject({ time: '17:00', route: 'request', shortened: false, durationMinutes: 90 });
  });

  it('a clock-change night: a time in the spring gap is not offered, a repeated time twice (ADR 0016)', () => {
    const night = service(6, '22:00', '04:00'); // Saturday night into Sunday, when the clocks change
    const amsterdam = (date: string, extra: Partial<AvailabilityInput> = {}) =>
      daySlots(
        input({
          timeZone: 'Europe/Amsterdam',
          channel: 'counter',
          slotMinutes: 30,
          world: world([], { services: [night], tables: [table('t1', 'za', 4), table('t2', 'za', 4)] }),
          stay: { defaultStayMinutes: 15, turnMinutes: 15, partySizeRules: [], customRules: [] },
          ...extra,
        }),
        date,
      );
    const spring = amsterdam('2027-03-28', { now: new Date('2027-03-01T00:00:00Z') });
    expect(times(spring)).not.toContain('02:30');
    const autumn = amsterdam('2026-10-25').filter((slot) => slot.time === '02:30');
    expect(autumn.map((slot) => slot.occurrence)).toEqual(['first', 'second']);
    expect(autumn.map((slot) => slot.startAt)).toEqual(['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z']);
  });
});

describe('the world around one date', () => {
  it('keeps only bookings from two days before to three days after, as the capacity check reads them', () => {
    const near = booking('near', '18:00', 60);
    const far = {
      ...booking('far', '18:00', 60),
      startsAt: at('2026-10-30', '18:00'),
      endsAt: at('2026-10-30', '19:00'),
    };
    const around = worldAround(world([near, far]), D, 'UTC');
    expect(around.capacity!.bookings.map((b) => b.id)).toEqual(['near']);
    expect(around.occupancies.map((o) => o.reservationId)).toEqual(['near']);
  });
});

describe('the online booking window (register DR-65)', () => {
  const window = { leadMinutes: 60, horizonDays: 90 };

  it('lead: less notice than the lead time; measured in absolute time', () => {
    expect(
      bookingWindowReasons(window, NOW, { date: '2026-09-20', startsAt: at('2026-09-20', '10:59') }, 'UTC'),
    ).toEqual(['lead']);
    expect(
      bookingWindowReasons(window, NOW, { date: '2026-09-20', startsAt: at('2026-09-20', '11:00') }, 'UTC'),
    ).toEqual([]);
  });

  it('horizon: the calendar date after today plus the horizon, in the location’s zone', () => {
    expect(
      bookingWindowReasons(window, NOW, { date: '2026-12-19', startsAt: at('2026-12-19', '19:00') }, 'UTC'),
    ).toEqual([]);
    expect(
      bookingWindowReasons(window, NOW, { date: '2026-12-20', startsAt: at('2026-12-20', '19:00') }, 'UTC'),
    ).toEqual(['horizon']);
    // 23:30 UTC on 19 December is already 20 December in Amsterdam: its today moves on.
    const late = new Date('2026-09-20T23:30:00.000Z');
    expect(horizonEnd(window, late, 'Europe/Amsterdam')).toBe('2026-12-20');
  });
});

describe('the reservation type asked for (FEAT-020)', () => {
  const SAT = '2026-09-26';
  // Dinner 17:00–22:00 on Tuesday and Saturday; the type: weekdays until 19:30, weekend until 20:00.
  const open = world([], { services: [service(2, '17:00', '22:00'), service(6, '17:00', '22:00')] });
  const typeRule = {
    zoneIds: [],
    days: [
      { weekday: 2, from: null, until: '19:30' },
      { weekday: 6, from: null, until: '20:00' },
    ],
  };

  it('19:45 is offered on Saturday and not on Tuesday (AC-2); without the type both offer it', () => {
    const typed = input({ world: open, slotMinutes: 15, typeRule });
    expect(times(daySlots(typed, D))).not.toContain('19:45');
    expect(times(daySlots(typed, D)).at(-1)).toBe('19:30');
    expect(times(daySlots(typed, SAT))).toContain('19:45');
    expect(times(daySlots(typed, SAT)).at(-1)).toBe('20:00');
    expect(times(daySlots(input({ world: open, slotMinutes: 15 }), D))).toContain('19:45');
  });

  it('a day the type is not offered on is closed for it, not full (AC-1)', () => {
    const weekend = { zoneIds: [], days: [{ weekday: 6, from: null, until: null }] };
    expect(dayStatus(input({ world: open, typeRule: weekend }), D)).toBe('closed');
    expect(dayStatus(input({ world: open, typeRule: weekend }), SAT)).toBe('bookable');
  });

  it('a zone the type may not use offers nothing from that zone', () => {
    expect(daySlots(input({ world: open, typeRule: { zoneIds: ['elsewhere'], days: [] } }), D)).toEqual([]);
  });
});

describe('a reservation type with a fixed stay (ZC item 8)', () => {
  const open = world([], { services: [service(2, '17:00', '22:00')] });

  it('every time is offered at the type’s stay and never shortened; without it the usual stay (90) applies', () => {
    const typed = daySlots(input({ world: open, slotMinutes: 15, typeDurationMinutes: 150 }), D);
    expect(typed.length).toBeGreaterThan(0);
    expect(typed.every((slot) => slot.durationMinutes === 150 && !slot.shortened)).toBe(true);
    const usual = daySlots(input({ world: open, slotMinutes: 15 }), D);
    expect(usual.every((slot) => slot.durationMinutes <= 90)).toBe(true);
  });
});

describe('why the online channel leaves times out (FEAT-039, for the booking analysis only)', () => {
  it('nothing is withheld when every time is offered, nor on a date already past', () => {
    expect(withheldTimes(input(), D)).toEqual({});
    expect(withheldTimes(input(), '2026-09-15')).toEqual({});
    expect(withheldTimes(input({ channel: 'counter' }), D)).toEqual({});
  });

  it('own settings: online closed times, the lead time, the online maximum, a limit, a table setting', () => {
    const dinner = service(2, '17:00', '19:00', { onlineClosedTimes: ['17:30', '18:30'] });
    expect(withheldTimes(input({ world: world([], { services: [dinner] }) }), D)).toEqual({ online_closed: 2 });
    expect(withheldTimes(input({ now: at(D, '16:30') }), D)).toEqual({ booking_window: 1 });
    const noRequests = { onlineMaxParty: 10, groupRequestsEnabled: false, leadMinutes: 60, horizonDays: 90 };
    const big = world([], { tables: [table('t1', 'za', 14)] });
    expect(withheldTimes(input({ world: big, partySize: 12, settings: noRequests }), D)).toEqual({ online_max: 5 });
    // No table fits twelve at all: that is not the online maximum keeping them out.
    expect(withheldTimes(input({ partySize: 12, settings: noRequests }), D)).toEqual({ full: 5 });
    const capped = world([booking('r1', '17:00', 60, { seatId: null, partySize: 3 })]);
    capped.capacity!.settings = capacity({ serviceCap: 4 });
    expect(withheldTimes(input({ world: capped }), D)).toEqual({ limit: 5 });
    const offline = world([], { tables: [table('t1', 'za', 4, { onlineBookable: false })] });
    expect(withheldTimes(input({ world: offline }), D)).toEqual({ table_rule: 5 });
    const excluded = world([], { tables: [table('t1', 'za', 4, { excluded: true })] });
    expect(withheldTimes(input({ world: excluded }), D)).toEqual({ table_rule: 5 });
  });

  it('really full: the only table is taken at every time; a time already past is not counted', () => {
    const taken = input({ world: world([booking('r1', '16:00', 210)]) });
    expect(withheldTimes(taken, D)).toEqual({ full: 5 });
    // At 18:10 only 18:30 and 19:00 are ahead; both within the lead time, but taken anyway: full, not the window.
    expect(withheldTimes({ ...taken, now: at(D, '18:10') }, D)).toEqual({ full: 2 });
  });

  it('a reservation type that is not offered at a time is its own rule', () => {
    const open = world([], { services: [service(2, '17:00', '22:00')] });
    const typeRule = { zoneIds: [], days: [{ weekday: 2, from: null, until: '19:30' }] };
    expect(withheldTimes(input({ world: open, slotMinutes: 15, typeRule }), D).type_rule).toBeGreaterThan(0);
  });

  it('the offered times never change: the answer to the guest is the same with or without the analysis', () => {
    const taken = input({ world: world([booking('r1', '17:00', 60)]) });
    const before = daySlots(taken, D);
    withheldTimes(taken, D);
    expect(daySlots(taken, D)).toEqual(before);
  });
});
