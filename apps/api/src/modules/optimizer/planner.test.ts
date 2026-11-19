import { DEFAULT_WEIGHTS, type OptimizerWeights, type TableAttribute } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import type { CapacityBooking } from '../constraints/capacity-rules';
import { type EngineTable, type Occupancy, validateSeat, type World } from '../constraints/constraint-engine';
import type { WeekService } from '../services/service-rules';
import { OPTIMIZER_VERSION, OptimizerTimeout, plan, type PlannerInput, scorer } from './planner';
import { type PlanItem, PlanState, type ScoringContext } from './scoring';

// Block B19: the planner on golden datasets (each with the plan a person
// would make), reproducibility (acceptance 1), traceable scores (acceptance
// 3), the gain over first-fitting-table (OPT-003), the hard constraints it
// never crosses, and the time budget (acceptance 5).

const D = '2026-09-22'; // a Tuesday
const at = (time: string) => new Date(`${D}T${time}:00.000Z`);
const weights: OptimizerWeights = { ...DEFAULT_WEIGHTS };

const service = (weekday: number): WeekService => ({
  id: `s${weekday}`,
  weekday,
  name: 'Diner',
  startTime: '17:00',
  endTime: '23:00',
  capacity: { mode: 'unlimited' },
  channels: { online: { mode: 'inherit' }, counter: { mode: 'inherit' } },
  sortOrder: 0,
  active: true,
  archived: false,
});

const table = (id: string, seats: number, extra: Partial<EngineTable> = {}): EngineTable => ({
  id,
  zoneId: 'z',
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

interface Booked {
  id: string;
  time: string;
  party: number;
  minutes?: number;
  seat?: string | null;
  wanted?: TableAttribute[];
  required?: TableAttribute[];
}

function setup(tables: EngineTable[], bookings: Booked[], fixed: Booked[] = [], extra: Partial<World> = {}) {
  const toBooking = (b: Booked): CapacityBooking => ({
    id: b.id,
    partySize: b.party,
    startsAt: at(b.time),
    endsAt: new Date(at(b.time).getTime() + (b.minutes ?? 120) * 60_000),
    zoneId: 'z',
    seatId: b.seat ?? null,
    serviceKey: `${D}|s2`,
    date: D,
    time: b.time,
  });
  const occupancy = (b: Booked): Occupancy[] =>
    b.seat
      ? [
          {
            reservationId: b.id,
            seatId: b.seat,
            startsAt: at(b.time),
            endsAt: new Date(at(b.time).getTime() + (b.minutes ?? 120) * 60_000),
          },
        ]
      : [];
  const world: World = {
    zones: [{ id: 'z', onlineBookable: true, archived: false, sortOrder: 0 }],
    tables,
    combinations: [],
    blocks: [],
    services: [1, 2, 3, 4, 5, 6, 7].map(service),
    exceptions: [],
    turnMinutes: 15,
    occupancies: [...bookings, ...fixed].flatMap(occupancy),
    capacity: {
      settings: {
        serviceCap: null,
        arrivalSlotMinutes: 15,
        arrivalMaxPerSlot: null,
        overbookingEnabled: false,
        arrivalWindows: [],
      },
      bookings: [...bookings, ...fixed].map(toBooking),
    },
    ...extra,
  };
  const items: PlanItem[] = bookings.map((b, index) => ({
    reservationId: b.id,
    version: index + 1,
    assignmentId: b.seat ? `a-${b.id}` : null,
    currentSeatId: b.seat ?? null,
    zoneId: 'z',
    candidate: {
      reservationId: b.id,
      date: D,
      time: b.time,
      startsAt: at(b.time),
      durationMinutes: b.minutes ?? 120,
      partySize: b.party,
      channel: 'counter',
      requiredAttributes: b.required ?? [],
    },
    wanted: [...new Set([...(b.wanted ?? []), ...(b.required ?? [])])],
  }));
  const input: PlannerInput = {
    world,
    items,
    service: { from: at('17:00'), to: at('23:00') },
    shortestStayMinutes: 90,
    weights,
  };
  return input;
}

const seatsById = (result: ReturnType<typeof plan>) =>
  Object.fromEntries(result.items.map((item, index) => [item.reservationId, result.seats[index]]));

describe('golden datasets', () => {
  it('a party of two on the six-top moves to a free two-top', () => {
    const result = plan(setup([table('t6', 6), table('t2', 2)], [{ id: 'r1', time: '19:00', party: 2, seat: 't6' }]));
    expect(seatsById(result)).toEqual({ r1: 't2' });
    expect(result.score.total).toBeGreaterThan(result.current.total);
  });

  it('the only six-top is freed for a party of six without a table', () => {
    const result = plan(
      setup(
        [table('t6', 6), table('t2', 2)],
        [
          { id: 'r1', time: '19:00', party: 2, seat: 't6' },
          { id: 'r2', time: '19:30', party: 6, seat: null },
        ],
      ),
    );
    expect(seatsById(result)).toEqual({ r1: 't2', r2: 't6' });
    expect(result.unseated).toEqual([]);
  });

  it('two overlapping stays trade tables when that saves empty seat-hours', () => {
    const result = plan(
      setup(
        [table('t2', 2), table('t4', 4)],
        [
          { id: 'r1', time: '19:00', party: 2, minutes: 240, seat: 't4' },
          { id: 'r2', time: '19:30', party: 2, minutes: 60, seat: 't2' },
        ],
      ),
    );
    expect(seatsById(result)).toEqual({ r1: 't2', r2: 't4' });
  });

  it('a small gain never pays for a move: the move itself costs (moveCount)', () => {
    const result = plan(
      setup(
        [table('a', 2), table('w', 2, { attributes: ['window'] })],
        [{ id: 'r1', time: '19:00', party: 2, seat: 'a', wanted: ['window'] }],
      ),
    );
    // window wish 0.7 < one move 1.0
    expect(seatsById(result)).toEqual({ r1: 'a' });
  });

  it('a wheelchair guest never leaves the accessible tables, whatever the score', () => {
    const result = plan(
      setup(
        [table('acc', 6, { attributes: ['wheelchair'] }), table('t2', 2)],
        [{ id: 'r1', time: '19:00', party: 2, seat: 'acc', required: ['wheelchair'] }],
      ),
    );
    expect(seatsById(result)).toEqual({ r1: 'acc' });
  });

  it('a table marked "not proposed automatically" is never proposed', () => {
    const result = plan(
      setup([table('x', 2, { excluded: true }), table('y', 4)], [{ id: 'r1', time: '19:00', party: 2, seat: null }]),
    );
    expect(seatsById(result)).toEqual({ r1: 'y' });
  });

  it('a fixed booking (final or locked) is planned around, never moved', () => {
    const result = plan(
      setup(
        [table('t2', 2), table('t6', 6)],
        [{ id: 'r1', time: '19:00', party: 2, seat: 't6' }],
        [{ id: 'fixed', time: '19:00', party: 2, seat: 't2' }],
      ),
    );
    expect(seatsById(result)).toEqual({ r1: 't6' });
    expect(result.items.map((item) => item.reservationId)).toEqual(['r1']);
  });

  it('nothing valid: the reservation stays without a table, with the engine’s reasons', () => {
    const result = plan(setup([table('t2', 2)], [{ id: 'r1', time: '19:00', party: 6, seat: null }]));
    expect(result.seats).toEqual([null]);
    expect(result.unseated).toEqual([{ reservationId: 'r1', reasons: ['too-small'] }]);
  });
});

describe('better than first-fitting-table (OPT-003)', () => {
  it('first fit takes the first table; the plan honours the window wish and scores higher', () => {
    const result = plan(
      setup(
        [table('a', 2), table('w', 2, { attributes: ['window'], sortOrder: 1 })],
        [{ id: 'r1', time: '19:00', party: 2, seat: null, wanted: ['window'] }],
      ),
    );
    expect(seatsById(result)).toEqual({ r1: 'w' });
    expect(result.score.total).toBeGreaterThan(result.firstFit.total);
  });

  it('on busy generated evenings the plan scores higher than first fit and keeps every seated guest seated', () => {
    for (const seed of [3, 7, 29, 31]) {
      const result = plan(generated(seed));
      expect(result.score.total).toBeGreaterThan(result.firstFit.total);
      result.items.forEach((item, index) => {
        if (item.currentSeatId) expect(result.seats[index]).not.toBeNull();
      });
    }
  });
});

describe('reproducibility (acceptance 1)', () => {
  it('the same input gives exactly the same plan', () => {
    expect(plan(generated(11))).toEqual(plan(generated(11)));
  });

  it('the order in which the reservations arrive does not change the plan', () => {
    const input = generated(13);
    const shuffled = { ...input, items: [...input.items].reverse() };
    expect(seatsById(plan(shuffled))).toEqual(seatsById(plan(input)));
  });
});

describe('every planned seat is valid for the whole plan', () => {
  it('re-validated against all other planned reservations, each seat passes the constraint engine', () => {
    const input = generated(17);
    const result = plan(input);
    const occupancies = result.items.flatMap((item, index) =>
      result.seats[index]
        ? [
            {
              reservationId: item.reservationId,
              seatId: result.seats[index]!,
              startsAt: item.candidate.startsAt,
              endsAt: new Date(item.candidate.startsAt.getTime() + item.candidate.durationMinutes * 60_000),
            },
          ]
        : [],
    );
    const world: World = { ...input.world, occupancies };
    result.items.forEach((item, index) => {
      const seatId = result.seats[index];
      if (seatId) expect(validateSeat(world, item.candidate, seatId).ok).toBe(true);
    });
  });
});

describe('traceable scores (acceptance 3)', () => {
  it('the total is the sum of the weighted components; components of block B21 count 0', () => {
    const result = plan(generated(19));
    const sum = result.score.components.reduce((total, component) => total + component.contribution, 0);
    expect(result.score.total).toBeCloseTo(sum, 3);
    for (const component of result.score.components) {
      expect(component.contribution).toBeCloseTo(
        (component.direction === 'maximise' ? 1 : -1) * component.weight * component.value,
        3,
      );
    }
    for (const key of ['seatUtilization', 'turnEfficiency', 'walkInBuffer', 'serviceLoad']) {
      expect(result.score.components.find((component) => component.key === key)).toMatchObject({ value: 0, weight: 0 });
    }
  });
});

describe('the search caches (block B26)', () => {
  it('names its version: the search changed with block B26', () => {
    expect(OPTIMIZER_VERSION).toBe('b26.1');
  });

  it('on generated evenings no valid trade that improves the score is left: the caches skip nothing', () => {
    for (const seed of [3, 7, 11, 17, 29, 31, 37, 41]) {
      const input = generated(seed);
      const result = plan(input);
      const score = scorer(input);
      const planned = new Map(result.items.map((item, index) => [item.reservationId, result.seats[index] ?? null]));
      const base = score(planned).total;
      const turn = input.world.turnMinutes * 60_000;
      const span = (index: number) => {
        const { startsAt, durationMinutes } = result.items[index]!.candidate;
        return { from: startsAt.getTime(), to: startsAt.getTime() + durationMinutes * 60_000 + turn };
      };
      const sizes = new Map(input.world.tables.map((t) => [t.id, t.seats]));
      for (let i = 0; i < result.items.length; i++) {
        for (let j = i + 1; j < result.items.length; j++) {
          const si = result.seats[i];
          const sj = result.seats[j];
          if (!si || !sj || si === sj) continue;
          const a = span(i);
          const b = span(j);
          if (!(a.from < b.to && b.from < a.to)) continue;
          const [ri, rj] = [result.items[i]!, result.items[j]!];
          if (ri.candidate.partySize > sizes.get(sj)! || rj.candidate.partySize > sizes.get(si)!) continue;
          const traded = new Map(planned).set(ri.reservationId, sj).set(rj.reservationId, si);
          if (!(score(traded).total > base + 1e-6)) continue;
          const occupancies = result.items.flatMap((item) => {
            const seatId = traded.get(item.reservationId);
            return seatId
              ? [
                  {
                    reservationId: item.reservationId,
                    seatId,
                    startsAt: item.candidate.startsAt,
                    endsAt: new Date(item.candidate.startsAt.getTime() + item.candidate.durationMinutes * 60_000),
                  },
                ]
              : [];
          });
          const world: World = { ...input.world, occupancies };
          const valid = validateSeat(world, ri.candidate, sj).ok && validateSeat(world, rj.candidate, si).ok;
          expect(valid, `seed ${seed}: ${ri.reservationId} and ${rj.reservationId} should have traded`).toBe(false);
        }
      }
    }
  });

  it('a trial move leaves the state as it was; a kept move changes only its own tables and zones', () => {
    const seat = (seatId: string, zoneId: string, seats: number) => ({
      seatId,
      kind: 'table' as const,
      zoneId,
      name: seatId,
      tableIds: [seatId],
      seats,
      minParty: 1,
    });
    const tables = [table('a', 2), table('b', 4), table('c', 4, { zoneId: 'y' })];
    const context: ScoringContext = {
      seats: new Map([seat('a', 'z', 2), seat('b', 'z', 4), seat('c', 'y', 4)].map((s) => [s.seatId, s])),
      tables: new Map(tables.map((t) => [t.id, t])),
      window: { from: at('17:00').getTime(), to: at('23:30').getTime() },
      turnMs: 15 * 60_000,
      usableMs: 105 * 60_000,
      scarcity: new Map([
        ['a', 1],
        ['b', 0.5],
        ['c', 0.5],
      ]),
      fixedByTable: new Map(),
      weights,
    };
    const items = setup(tables, [
      { id: 'r1', time: '19:00', party: 2, seat: 'a' },
      { id: 'r2', time: '19:30', party: 2, seat: 'b' },
    ]).items;
    const state = new PlanState(context, items, ['a', 'b']);
    const snapshot = () => ({
      seats: [...state.seatOf],
      total: state.total,
      keys: ['a', 'b', 'c'].map((s) => state.versionKey(s)),
      zone: state.zoneVersion,
    });
    const before = snapshot();
    state.totalWith(0, 'c');
    state.totalWithSwap(0, 1);
    expect(snapshot()).toEqual(before);

    state.move(0, 'b'); // same zone: tables a and b change, the zones do not
    const sameZone = snapshot();
    expect(sameZone.keys[0]).not.toBe(before.keys[0]);
    expect(sameZone.keys[1]).not.toBe(before.keys[1]);
    expect(sameZone.keys[2]).toBe(before.keys[2]);
    expect(sameZone.zone).toBe(before.zone);
    state.move(1, 'c'); // another zone
    expect(state.zoneVersion).toBe(before.zone + 1);
  });
});

describe('the time budget (acceptance 5)', () => {
  it('a spent budget aborts with OptimizerTimeout instead of answering', () => {
    expect(() => plan({ ...generated(23), overBudget: () => true })).toThrow(OptimizerTimeout);
  });
});

/** A seeded evening: 16 tables of 2, 4 and 6, about 40 reservations, half without a table. */
function generated(seed: number): PlannerInput {
  let state = seed;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
  const sizes = [2, 2, 2, 2, 2, 2, 4, 4, 4, 4, 4, 4, 6, 6, 2, 4];
  const tables = sizes.map((seats, index) =>
    table(`t${String(index).padStart(2, '0')}`, seats, {
      sortOrder: index,
      attributes: index % 5 === 0 ? ['window'] : [],
    }),
  );
  const free = new Map<string, number>(tables.map((t) => [t.id, at('17:00').getTime()]));
  const bookings: Booked[] = [];
  for (let n = 0; n < 40; n++) {
    const minute = 17 * 60 + Math.floor(next() * 20) * 15;
    const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    const party = 1 + Math.floor(next() * 6);
    const minutes = 60 + Math.floor(next() * 5) * 15;
    const wanted: TableAttribute[] = next() < 0.2 ? ['window'] : [];
    const start = at(time).getTime();
    // A current seat that is valid now: any table big enough and free (with turn time), else none.
    const fitting = tables.filter((t) => t.seats >= party && free.get(t.id)! <= start);
    const seat = next() < 0.5 && fitting.length > 0 ? fitting[Math.floor(next() * fitting.length)]!.id : null;
    if (seat) free.set(seat, start + (minutes + 15) * 60_000);
    bookings.push({ id: `r${String(n).padStart(2, '0')}`, time, party, minutes, seat, wanted });
  }
  return setup(tables, bookings);
}
