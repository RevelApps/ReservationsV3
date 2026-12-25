import { describe, expect, it } from 'vitest';
import type { DateException, WeekService } from '../services/service-rules';
import type { CapacityBooking, CapacityInput, CapacitySettings } from './capacity-rules';
import { arrivalBucket, zoneLimit, zoneLoad } from './capacity-rules';
import {
  type Candidate,
  ConstraintEngineError,
  type EngineTable,
  feasibleSet,
  validateSeat,
  validateZone,
  type World,
} from './constraint-engine';

// Block B12: the capacity rules inside the constraint engine. Translations of
// the zone parts of t_capaciteit and of t_dienstid; requests and holds count
// (decision B14, T11); overrides (CAP-007); the overbooking margin (CAP-004).

const D = '2026-09-22'; // a Tuesday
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

const settings = (extra: Partial<CapacitySettings> = {}): CapacitySettings => ({
  serviceCap: null,
  arrivalSlotMinutes: 15,
  arrivalMaxPerSlot: null,
  overbookingEnabled: false,
  arrivalWindows: [],
  ...extra,
});

/** t_capaciteit: zone Kamer with K1 (4); zone Serre with S1, S2 (2 each) and S1+S2 (4); turn time 15. */
function world(
  bookings: CapacityBooking[] = [],
  extra: Partial<World> = {},
  capacity: Partial<CapacitySettings> = {},
): World {
  const tuesday = service(2, '17:00', '23:00');
  return {
    zones: [
      { id: 'zk', onlineBookable: true, archived: false, sortOrder: 0, overbookPct: 0 },
      { id: 'zc', onlineBookable: true, archived: false, sortOrder: 1, overbookPct: 0 },
    ],
    tables: [table('tk', 'zk', 4), table('tc1', 'zc', 2), table('tc2', 'zc', 2)],
    combinations: [
      {
        id: 'cc',
        zoneId: 'zc',
        name: 'S1+S2',
        tableIds: ['tc1', 'tc2'],
        seats: 4,
        minParty: 1,
        onlineBookable: true,
        archived: false,
      },
    ],
    blocks: [],
    services: [tuesday, service(3, '17:00', '23:00')],
    exceptions: [],
    turnMinutes: 15,
    occupancies: bookings
      .filter((b) => b.seatId !== null)
      .map((b) => ({ reservationId: b.id, seatId: b.seatId!, startsAt: b.startsAt, endsAt: b.endsAt })),
    capacity: { settings: settings(capacity), bookings },
    ...extra,
  };
}

function booking(
  id: string,
  extra: Partial<CapacityBooking> & { time?: string; minutes?: number } = {},
): CapacityBooking {
  const date = extra.date ?? D;
  const time = extra.time ?? '19:00';
  const startsAt = at(date, time);
  const { minutes = 105, ...rest } = extra;
  return {
    id,
    partySize: 4,
    startsAt,
    endsAt: new Date(startsAt.getTime() + minutes * 60_000),
    zoneId: 'zk',
    seatId: null,
    serviceKey: `${D}|s2-17:00`,
    date,
    time,
    ...rest,
  };
}

function candidate(extra: Partial<Candidate> = {}): Candidate {
  const date = extra.date ?? D;
  const time = extra.time ?? '19:00';
  return {
    date,
    time,
    startsAt: at(date, time),
    durationMinutes: 105,
    partySize: 4,
    channel: 'counter',
    requiredAttributes: [],
    ...extra,
  };
}

describe('t_capaciteit, zone parts (translation)', () => {
  it('four guests without a table fill Kamer; then four on K1 are refused (zone-cap); online and counter alike', () => {
    const w = world([booking('a')]);
    expect(validateSeat(w, candidate(), 'tk').reasons).toEqual(['zone-cap']);
    expect(validateSeat(w, candidate({ channel: 'online' }), 'tk').reasons).toEqual(['zone-cap']);
  });

  it('reverse order: four on K1, then four without a table in Kamer are refused', () => {
    const w = world([booking('c', { seatId: 'tk' })]);
    expect(validateZone(w, candidate(), 'zk').reasons).toEqual(['zone-cap']);
  });

  it('giving an existing reservation without a table K1 uses nothing extra', () => {
    const w = world([booking('e')]);
    expect(validateSeat(w, candidate({ reservationId: 'e' }), 'tk').ok).toBe(true);
    // The load stays 4: the candidate is counted once.
    expect(zoneLoad(w, w.capacity!, candidate({ reservationId: 'e' }), 'zk')).toBe(0);
  });

  it('a party growing from 2 to 3 in a full zone is refused; moving to a busy time too', () => {
    const w = world([booking('f', { time: '21:30', partySize: 2 }), booking('g', { time: '21:30', partySize: 2 })]);
    expect(validateZone(w, candidate({ reservationId: 'f', time: '21:30', partySize: 3 }), 'zk').reasons).toEqual([
      'zone-cap',
    ]);
    expect(validateZone(w, candidate({ reservationId: 'f', time: '21:30', partySize: 2 }), 'zk').ok).toBe(true);
  });

  it('a combination, and a single table, in a zone full of guests without a table are refused', () => {
    const w = world([booking('h', { zoneId: 'zc' })]);
    expect(validateSeat(w, candidate(), 'cc').reasons).toEqual(['zone-cap']);
    expect(validateSeat(w, candidate({ partySize: 2 }), 'tc1').reasons).toEqual(['zone-cap']);
  });

  it('turn time counts in the zone: within it refused, after it allowed', () => {
    const w = world([booking('m1', { zoneId: 'zc', time: '18:00', minutes: 60 })]);
    expect(validateSeat(w, candidate({ time: '19:10', durationMinutes: 60 }), 'cc').reasons).toEqual(['zone-cap']);
    expect(validateSeat(w, candidate({ time: '19:15', durationMinutes: 60 }), 'cc').ok).toBe(true);
  });

  it('the load is the highest simultaneous number, not the sum of everything overlapping', () => {
    // Two parties of four one after the other in Kamer never sit together.
    const w = world([booking('x', { time: '17:00', minutes: 60 }), booking('y', { time: '20:30', minutes: 60 })]);
    expect(zoneLoad(w, w.capacity!, candidate({ time: '17:00', durationMinutes: 300 }), 'zk')).toBe(4);
  });

  it('overlap across midnight: Tuesday 23:30 keeps Kamer full on Wednesday 00:30', () => {
    const late = world([booking('n1', { time: '23:30', minutes: 120 })], {
      services: [service(2, '17:00', '01:00'), service(3, '17:00', '01:00')],
    });
    expect(
      validateSeat(late, candidate({ date: '2026-09-23', time: '00:30', durationMinutes: 60 }), 'tk').reasons,
    ).toEqual(['zone-cap']);
  });
});

describe('the overbooking margin (CAP-004; acceptance 9)', () => {
  const big = (pct: number, on: boolean, bookings: CapacityBooking[]) =>
    world(
      bookings,
      {
        zones: [
          { id: 'zk', onlineBookable: true, archived: false, sortOrder: 0, overbookPct: pct },
          { id: 'zc', onlineBookable: true, archived: false, sortOrder: 1, overbookPct: 0 },
        ],
        tables: [table('tk', 'zk', 10), table('tk2', 'zk', 10), table('tc1', 'zc', 2), table('tc2', 'zc', 2)],
      },
      { overbookingEnabled: on },
    );

  it('a booking without a table may exceed the zone’s seats by at most its margin when the switch is on', () => {
    const w = big(20, true, [booking('a', { partySize: 20 })]);
    expect(zoneLimit(w, w.capacity!, 'zk', false)).toBe(24);
    expect(validateZone(w, candidate({ partySize: 4 }), 'zk').ok).toBe(true);
    expect(validateZone(w, candidate({ partySize: 5 }), 'zk').reasons).toEqual(['zone-cap']);
  });

  it('a table is never overbooked: the margin is not for seated bookings', () => {
    const w = big(20, true, [booking('a', { partySize: 18 })]);
    expect(zoneLimit(w, w.capacity!, 'zk', true)).toBe(20);
    expect(validateSeat(w, candidate({ partySize: 3 }), 'tk').reasons).toEqual(['zone-cap']);
  });

  it('with the master switch off the margin does not apply; the margin is rounded down', () => {
    expect(zoneLimit(big(20, false, []), big(20, false, []).capacity!, 'zk', false)).toBe(20);
    const w = big(7, true, []);
    expect(zoneLimit(w, w.capacity!, 'zk', false)).toBe(21);
  });
});

describe('the service limit (CAP-001; t_dienstid translation; acceptance 4)', () => {
  const tuesday = (extra: Partial<WeekService> = {}) => service(2, '17:00', '23:00', extra);
  const online1721: DateException = {
    id: 'tst1',
    kind: 'amend',
    dateFrom: D,
    dateTo: D,
    online: true,
    counter: false,
    shifts: [{ serviceId: 's2-17:00', mode: 'override', from: '17:00', to: '21:00' }],
  };
  const w = (bookings: CapacityBooking[], limit: Partial<WeekService>, cap: number | null = null) =>
    world(
      bookings,
      {
        services: [tuesday(limit)],
        exceptions: [online1721],
        tables: [table('tk', 'zk', 40), table('tc1', 'zc', 2), table('tc2', 'zc', 2)],
      },
      { serviceCap: cap },
    );
  const twenty = [booking('r19', { partySize: 10 }), booking('r22', { time: '22:00', partySize: 10 })];

  it('both channels share one limit: an online booking in its window and a counter booking are both refused', () => {
    const shared = w(twenty, { capacity: { mode: 'inherit' } }, 20);
    expect(feasibleSet(shared, candidate({ channel: 'online', time: '20:00' })).candidateReasons).toEqual([
      'service-cap',
    ]);
    expect(
      validateZone(shared, candidate({ channel: 'counter', time: '22:30', durationMinutes: 60 }), 'zk')
        .candidateReasons,
    ).toEqual(['service-cap']);
  });

  it('own value, unlimited, and inherit with or without a location limit', () => {
    expect(feasibleSet(w(twenty, { capacity: { mode: 'own', value: 23 } }), candidate()).candidateReasons).toEqual([
      'service-cap',
    ]);
    expect(feasibleSet(w(twenty, { capacity: { mode: 'own', value: 24 } }), candidate()).candidateReasons).toEqual([]);
    expect(feasibleSet(w(twenty, { capacity: { mode: 'unlimited' } }, 20), candidate()).candidateReasons).toEqual([]);
    expect(feasibleSet(w(twenty, { capacity: { mode: 'inherit' } }, null), candidate()).candidateReasons).toEqual([]);
  });

  it('a guest from an earlier service blocks the table but does not count toward the next service', () => {
    const lunchKey = `${D}|s2-12:00`;
    const two = world(
      [booking('lunch', { time: '15:30', minutes: 150, partySize: 4, seatId: 'tk', serviceKey: lunchKey })],
      {
        services: [
          service(2, '12:00', '16:00', { capacity: { mode: 'own', value: 100 } }),
          tuesday({ capacity: { mode: 'own', value: 4 } }),
        ],
        tables: [table('tk', 'zk', 4), table('tk2', 'zk', 4), table('tc1', 'zc', 2), table('tc2', 'zc', 2)],
      },
    );
    const dinner = candidate({ time: '17:00', durationMinutes: 90 });
    // The dinner limit of 4 is not touched by the lunch guests.
    expect(feasibleSet(two, dinner).candidateReasons).toEqual([]);
    // Their table stays occupied until 18:00 plus the turn time.
    expect(validateSeat(two, dinner, 'tk').reasons).toEqual(['occupied']);
    expect(validateSeat(two, dinner, 'tk2').ok).toBe(true);
  });

  it('requests and live holds count like confirmed reservations (decision B14; T11)', () => {
    // The capacity service passes requests and live holds as bookings; the engine counts them all.
    const limited = w([booking('request', { partySize: 10 }), booking('hold', { partySize: 10 })], {
      capacity: { mode: 'own', value: 22 },
    });
    expect(feasibleSet(limited, candidate({ partySize: 3 })).candidateReasons).toEqual(['service-cap']);
    // Consuming its own hold does not count the hold twice.
    expect(feasibleSet(limited, candidate({ partySize: 10, holdId: 'hold' })).candidateReasons).toEqual([]);
  });
});

describe('arrival pacing (CAP-005)', () => {
  it('fixed slots anchored on the hour: 19:00, 19:05 and 19:10 share one quarter', () => {
    const s = settings({ arrivalMaxPerSlot: 14 });
    expect(arrivalBucket(s, D, '19:10')).toEqual({ from: 1140, to: 1154, max: 14 });
    const w = world(
      [booking('a', { time: '19:00', partySize: 6 }), booking('b', { time: '19:05', partySize: 6 })],
      {},
      {
        arrivalMaxPerSlot: 14,
      },
    );
    expect(feasibleSet(w, candidate({ time: '19:10', partySize: 3 })).candidateReasons).toEqual(['arrival-cap']);
    expect(feasibleSet(w, candidate({ time: '19:10', partySize: 2 })).candidateReasons).toEqual([]);
    expect(feasibleSet(w, candidate({ time: '19:15', partySize: 3 })).candidateReasons).toEqual([]);
  });

  it('an arrival window of that weekday replaces the slot inside it', () => {
    const w = world(
      [booking('a', { time: '19:00', partySize: 10 })],
      {},
      {
        arrivalMaxPerSlot: 100,
        arrivalWindows: [{ weekday: 2, from: '19:00', to: '19:29', maxGuests: 12 }],
      },
    );
    expect(feasibleSet(w, candidate({ time: '19:25', partySize: 3 })).candidateReasons).toEqual(['arrival-cap']);
    expect(feasibleSet(w, candidate({ time: '19:30', partySize: 3 })).candidateReasons).toEqual([]);
    // Another weekday has no window: only the slot.
    expect(arrivalBucket(w.capacity!.settings, '2026-09-23', '19:25')).toEqual({ from: 1155, to: 1169, max: 100 });
  });

  it('pacing off by default', () => {
    expect(arrivalBucket(settings(), D, '19:00')).toBeNull();
  });
});

describe('overrides (CAP-007; acceptance 10)', () => {
  const full = world(
    [booking('a', { partySize: 10 })],
    { services: [service(2, '17:00', '23:00', { capacity: { mode: 'own', value: 10 } })] },
    {
      arrivalMaxPerSlot: 10,
    },
  );

  it('outside-service, arrival-cap and service-cap can be waived; the waived codes are reported', () => {
    const waived = feasibleSet(full, candidate({ partySize: 2, overrides: ['service-cap', 'arrival-cap'] }));
    expect(waived.candidateReasons).toEqual([]);
    expect(waived.overridden).toEqual(['arrival-cap', 'service-cap']);
    const late = feasibleSet(full, candidate({ time: '23:30', partySize: 2, overrides: ['outside-service'] }));
    expect(late).toMatchObject({ candidateReasons: [], overridden: ['outside-service'] });
  });

  it('another table for a saved booking is not judged by the hour, the pacing or the service limit (DR-210)', () => {
    const late = { time: '23:30', partySize: 2, timeLimits: false };
    expect(feasibleSet(full, candidate({ partySize: 2, timeLimits: false }))).toMatchObject({
      candidateReasons: [],
      overridden: [],
    });
    expect(feasibleSet(full, candidate(late))).toMatchObject({ candidateReasons: [], overridden: [] });
    // The table itself is judged as always.
    const busy = world([booking('t', { seatId: 'tk' })]);
    expect(validateSeat(busy, candidate({ timeLimits: false }), 'tk').reasons).toEqual(['occupied', 'zone-cap']);
  });

  it('table and zone limits are never overridable', () => {
    expect(() => feasibleSet(full, candidate({ overrides: ['zone-cap' as never] }))).toThrow(ConstraintEngineError);
    const busy = world([booking('t', { seatId: 'tk' })]);
    expect(validateSeat(busy, candidate({ overrides: ['service-cap'] }), 'tk').reasons).toEqual([
      'occupied',
      'zone-cap',
    ]);
  });
});

describe('zones without a table (CAP-008)', () => {
  it('needs a live zone, open for the channel, with a seat the party fits at', () => {
    const w = world([], {
      zones: [
        { id: 'zk', onlineBookable: false, archived: false, sortOrder: 0, overbookPct: 0 },
        { id: 'zc', onlineBookable: true, archived: true, sortOrder: 1, overbookPct: 0 },
      ],
    });
    expect(validateZone(w, candidate({ channel: 'online', partySize: 2 }), 'zk').reasons).toEqual(['not-online']);
    expect(validateZone(w, candidate({ partySize: 2 }), 'zc').reasons).toEqual(['zone-archived']);
    expect(validateZone(w, candidate({ partySize: 5 }), 'zk').reasons).toEqual(['no-fitting-seat', 'zone-cap']);
    expect(validateZone(w, candidate({ partySize: 2 }), 'nope').reasons).toEqual(['unknown-zone']);
    expect(validateZone(w, candidate({ partySize: 4 }), 'zk').ok).toBe(true);
  });

  it('capacity input naming an unknown zone or seat is refused, not guessed', () => {
    const broken: CapacityInput = { settings: settings(), bookings: [booking('x', { zoneId: 'ghost' })] };
    expect(() => validateZone({ ...world(), capacity: broken }, candidate(), 'zk')).toThrow(ConstraintEngineError);
  });
});
