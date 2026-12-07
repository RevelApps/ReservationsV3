import { describe, expect, it } from 'vitest';
import type { CapacityBooking, CapacitySettings } from '../constraints/capacity-rules';
import type { Candidate, Seat, World } from '../constraints/constraint-engine';
import type { WeekService } from '../services/service-rules';
import {
  appliesOn,
  candidateTimes,
  capReached,
  type Experience,
  extraRound,
  inNamedService,
  leadTimeHolds,
  manualScore,
  pickOffers,
  smartScore,
} from './experience-rules';

// Block B32 (FEAT-007 P3, P6, P9): the offer rules, after the prototype's
// bxGeldtOp, bxKandidaten, bxExtraRonde and bxAanbod. Times are UTC here, so
// a wall-clock time and its instant read the same.

const D = '2026-09-22'; // a Tuesday
const at = (date: string, time: string) => new Date(`${date}T${time}:00.000Z`);

const experience = (extra: Partial<Experience> = {}): Experience => ({
  id: 'x1',
  locationId: 'l1',
  name: 'Vroege vogels',
  internalDescription: null,
  guestTitle: 'Kom iets eerder',
  guestText: '…',
  status: 'active',
  mode: 'manual',
  weekdays: [],
  validFrom: null,
  validUntil: null,
  windowStart: '17:00',
  windowEnd: '18:30',
  excludedDates: [],
  serviceName: null,
  minParty: 1,
  maxParty: 8,
  fixedTimes: [],
  shiftEarlier: [],
  shiftLater: [],
  dailyCap: 5,
  totalCap: null,
  durationMinutes: null,
  minLeadMinutes: 0,
  rewardKind: 'welcome_drink',
  rewardLabel: 'een welkomstdrankje',
  rewardBasis: 'per_person',
  rewardQuantity: 1,
  rewardUnitCost: '4.00',
  guestConditions: null,
  translations: {},
  version: 1,
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
  ...extra,
});

const dinner = (name = 'Diner'): WeekService => ({
  id: 's2',
  weekday: 2,
  name,
  startTime: '17:00',
  endTime: '22:00',
  capacity: { mode: 'inherit' },
  channels: { online: { mode: 'inherit' }, counter: { mode: 'inherit' } },
  sortOrder: 0,
  active: true,
  archived: false,
});

const settings = (extra: Partial<CapacitySettings> = {}): CapacitySettings => ({
  serviceCap: null,
  arrivalSlotMinutes: 15,
  arrivalMaxPerSlot: null,
  overbookingEnabled: false,
  arrivalWindows: [],
  ...extra,
});

const arrival = (id: string, time: string, partySize = 2): CapacityBooking => ({
  id,
  partySize,
  startsAt: at(D, time),
  endsAt: new Date(at(D, time).getTime() + 90 * 60_000),
  zoneId: 'za',
  seatId: null,
  serviceKey: `${D}|s2`,
  date: D,
  time,
});

/** Dinner 17:00–22:00; table T1; turn time 15. */
function world(extra: Partial<World> = {}): World {
  return {
    zones: [{ id: 'za', onlineBookable: true, archived: false, sortOrder: 0, overbookPct: 0 }],
    tables: [
      {
        id: 't1',
        zoneId: 'za',
        label: 'T1',
        seats: 4,
        minParty: 1,
        onlineBookable: true,
        excluded: false,
        attributes: [],
        sortOrder: 0,
        archived: false,
      },
    ],
    combinations: [],
    blocks: [],
    services: [dinner()],
    exceptions: [],
    turnMinutes: 15,
    occupancies: [],
    ...extra,
  };
}

const T1: Seat = { seatId: 't1', kind: 'table', zoneId: 'za', name: 'T1', tableIds: ['t1'], seats: 4, minParty: 1 };

const candidate = (time: string, minutes = 90): Candidate => ({
  date: D,
  time,
  startsAt: at(D, time),
  durationMinutes: minutes,
  partySize: 2,
  channel: 'online',
  requiredAttributes: [],
});

describe('where an experience applies (P3.1)', () => {
  it('active, on its weekday, inside its dates, not excluded, the party in range', () => {
    expect(appliesOn(experience(), D, 2, false)).toBeNull();
    expect(appliesOn(experience({ status: 'paused' }), D, 2, false)).toBe('inactive');
    expect(appliesOn(experience({ weekdays: [5, 6] }), D, 2, false)).toBe('not_valid');
    expect(appliesOn(experience({ weekdays: [2] }), D, 2, false)).toBeNull();
    expect(appliesOn(experience({ validFrom: '2026-09-23' }), D, 2, false)).toBe('not_valid');
    expect(appliesOn(experience({ validUntil: '2026-09-21' }), D, 2, false)).toBe('not_valid');
    expect(appliesOn(experience({ excludedDates: [D] }), D, 2, false)).toBe('not_valid');
    expect(appliesOn(experience({ minParty: 3 }), D, 2, false)).toBe('not_valid');
    expect(appliesOn(experience({ maxParty: 4 }), D, 5, false)).toBe('not_valid');
  });

  it('never to a large-party request (O5; acceptance 3)', () => {
    expect(appliesOn(experience(), D, 2, true)).toBe('not_valid');
  });
});

describe('the alternative times (P3.3)', () => {
  it('fixed times and shifts of the chosen time, inside the window, never the chosen time, ascending', () => {
    const x = experience({ fixedTimes: ['17:00', '18:00'], shiftEarlier: [30, 60], shiftLater: [30] });
    expect(candidateTimes(x, '18:00')).toEqual(['17:00', '17:30', '18:30']);
    expect(candidateTimes(x, '19:30')).toEqual(['17:00', '18:00', '18:30']);
  });

  it('nothing outside the window', () => {
    expect(candidateTimes(experience({ shiftLater: [60] }), '18:00')).toEqual([]);
  });
});

describe('the other checks (P3.4, P6)', () => {
  it('lead time in absolute minutes, also across midnight', () => {
    const x = experience({ minLeadMinutes: 120 });
    expect(leadTimeHolds(x, at('2026-09-23', '00:30'), at(D, '22:30'))).toBe(true);
    expect(leadTimeHolds(x, at('2026-09-23', '00:29'), at(D, '22:30'))).toBe(false);
  });

  it('inside a service of its name, whatever the case', () => {
    expect(inNamedService(experience({ serviceName: 'diner' }), D, '17:30', [dinner('Diner')], [])).toBe(true);
    expect(inNamedService(experience({ serviceName: 'Lunch' }), D, '17:30', [dinner('Diner')], [])).toBe(false);
    expect(inNamedService(experience(), D, '17:30', [dinner('Diner')], [])).toBe(true);
  });

  it('the daily cap, and the campaign cap when there is one', () => {
    expect(capReached(experience({ dailyCap: 2 }), { day: 1, total: 9 })).toBe(false);
    expect(capReached(experience({ dailyCap: 2 }), { day: 2, total: 2 })).toBe(true);
    expect(capReached(experience({ totalCap: 10 }), { day: 0, total: 10 })).toBe(true);
  });
});

describe('Smart Optimization (P9): a rule, never a prediction', () => {
  const context = (w: World) => ({ world: w, standardStayMinutes: 90, seatAt: () => T1 });

  it('an extra round: after the stay and the turn time the table holds another standard stay', () => {
    // 17:30 + 90 + 15 = 19:15; until 22:00 there are 165 minutes.
    expect(extraRound(context(world()), candidate('17:30'))).toBe(true);
    // 19:30 + 105 = 21:15; 45 minutes left.
    expect(extraRound(context(world()), candidate('19:30'))).toBe(false);
  });

  it('the next booking on that table ends the room, a combination containing it too', () => {
    const booked = world({
      combinations: [{ id: 'c1', zoneId: 'za', name: 'T1+T2', tableIds: ['t1', 't2'], seats: 8, minParty: 1 }] as never,
      occupancies: [{ reservationId: 'r1', seatId: 'c1', startsAt: at(D, '20:00'), endsAt: at(D, '21:30') }],
    });
    expect(extraRound(context(booked), candidate('17:30'))).toBe(false);
  });

  it('no seat, no round', () => {
    expect(extraRound({ ...context(world()), seatAt: () => null }, candidate('17:30'))).toBe(false);
  });

  it('+2 for a round the chosen time does not give, plus the spread of arrivals; zero means not offered', () => {
    expect(smartScore(context(world()), candidate('19:30'), candidate('17:30'))).toBe(2);
    expect(smartScore(context(world()), candidate('17:30'), candidate('17:00'))).toBe(0);
    const bookings = [arrival('a', '17:30'), arrival('b', '17:30'), arrival('c', '17:30'), arrival('d', '17:00')];
    const paced = world({ capacity: { settings: settings({ arrivalMaxPerSlot: 20 }), bookings } });
    // 6 guests arrive in the 17:30 bucket, 2 in the 17:00 one: (6 − 2) / 6.
    expect(smartScore(context(paced), candidate('17:30'), candidate('17:00'))).toBeCloseTo(4 / 6);
    // Without arrival pacing there are no buckets to spread over (CAP-005).
    const unpaced = world({ capacity: { settings: settings(), bookings } });
    expect(smartScore(context(unpaced), candidate('17:30'), candidate('17:00'))).toBe(0);
  });
});

describe('what the guest sees (P3.6, P3.7; acceptance 11)', () => {
  const entry = (experienceId: string, time: string, score: number) => ({ experienceId, time, score, value: time });

  it('one experience per time, then the best score, then the closest; at most two', () => {
    const picked = pickOffers(
      [entry('b', '17:30', 1), entry('a', '17:30', 1), entry('a', '18:00', 0.5), entry('a', '17:00', 1)],
      '18:30',
    );
    expect(picked.map((p) => [p.experienceId, p.time])).toEqual([
      ['a', '17:30'],
      ['a', '17:00'],
    ]);
  });

  it('manual ranking puts fixed times before shifts', () => {
    const x = experience({ fixedTimes: ['17:30'], shiftEarlier: [60] });
    expect(manualScore(x, '17:30')).toBeGreaterThan(manualScore(x, '17:00'));
  });
});
