import { describe, expect, it } from 'vitest';
import { serviceAt, type WeekService } from '../services/service-rules';
import {
  type Candidate,
  ConstraintEngineError,
  type EngineCombination,
  type EngineTable,
  feasibleSet,
  type Occupancy,
  seatsOf,
  typeReasons,
  validateSeat,
  validateZone,
  type World,
} from './constraint-engine';

// Block B11: the constraint engine. Translations of the table parts of the
// prototype tests t_capaciteit and tregr (zone and service capacity follow in
// block B12, register DR-58), the rules one by one, and the property test of
// acceptance 1 over generated situations.

const D = '2026-09-22'; // a Tuesday
const at = (date: string, time: string) => new Date(`${date}T${time}:00.000Z`);

function service(weekday: number, start = '17:00', end = '23:00', id = `s${weekday}`): WeekService {
  return {
    id,
    weekday,
    name: 'Diner',
    startTime: start,
    endTime: end,
    capacity: { mode: 'unlimited' },
    channels: { online: { mode: 'inherit' }, counter: { mode: 'inherit' } },
    sortOrder: 0,
    active: true,
    archived: false,
  };
}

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

const combo = (
  id: string,
  zoneId: string,
  tableIds: string[],
  seats: number,
  extra: Partial<EngineCombination> = {},
) => ({
  id,
  zoneId,
  name: id.toUpperCase(),
  tableIds,
  seats,
  minParty: 1,
  onlineBookable: true,
  archived: false,
  ...extra,
});

/** The t_capaciteit floor: zone Kamer with K1 (4), zone Serre with S1, S2 (2 each) and S1+S2 (4). */
function world(extra: Partial<World> = {}): World {
  return {
    zones: [
      { id: 'zk', onlineBookable: true, archived: false, sortOrder: 0 },
      { id: 'zc', onlineBookable: true, archived: false, sortOrder: 1 },
    ],
    tables: [table('tk', 'zk', 4), table('tc1', 'zc', 2), table('tc2', 'zc', 2)],
    combinations: [combo('cc', 'zc', ['tc1', 'tc2'], 4)],
    blocks: [],
    services: [1, 2, 3, 4, 5, 6, 7].map((weekday) => service(weekday)),
    exceptions: [],
    turnMinutes: 15,
    occupancies: [],
    ...extra,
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

const occupancy = (reservationId: string, seatId: string, date: string, time: string, minutes: number): Occupancy => ({
  reservationId,
  seatId,
  startsAt: at(date, time),
  endsAt: new Date(at(date, time).getTime() + minutes * 60_000),
});

const ids = (w: World, c: Candidate) => feasibleSet(w, c).feasible.map((seat) => seat.seatId);
const reasonsOf = (w: World, c: Candidate, seatId: string) => validateSeat(w, c, seatId).reasons;

describe('t_capaciteit, table parts (translation)', () => {
  it('a booked table is not valid for an overlapping reservation; after cancelling it is again', () => {
    const booked = world({ occupancies: [occupancy('r1', 'tk', D, '19:00', 105)] });
    expect(reasonsOf(booked, candidate(), 'tk')).toEqual(['occupied']);
    // Cancelling removes the occupancy (block B12 does it in the same transaction).
    expect(ids(world(), candidate())).toContain('tk');
  });

  it('re-validating an existing reservation ignores its own occupancy (giving a table costs nothing extra)', () => {
    const own = world({ occupancies: [occupancy('r1', 'tk', D, '19:00', 105)] });
    expect(validateSeat(own, candidate({ reservationId: 'r1' }), 'tk').ok).toBe(true);
    expect(validateSeat(own, candidate({ reservationId: 'r2' }), 'tk').ok).toBe(false);
  });

  it('moving to a time at which the table is taken is refused', () => {
    const w = world({ occupancies: [occupancy('r1', 'tk', D, '19:00', 105)] });
    expect(reasonsOf(w, candidate({ reservationId: 'r2', time: '19:30', partySize: 3 }), 'tk')).toContain('occupied');
  });

  it('a combination blocks its tables, and a table blocks every combination it is part of', () => {
    const viaCombo = world({ occupancies: [occupancy('r1', 'cc', D, '19:00', 105)] });
    expect(reasonsOf(viaCombo, candidate({ partySize: 2 }), 'tc1')).toEqual(['occupied']);
    expect(reasonsOf(viaCombo, candidate({ partySize: 2 }), 'tc2')).toEqual(['occupied']);
    const viaTable = world({ occupancies: [occupancy('r1', 'tc2', D, '19:00', 105)] });
    expect(reasonsOf(viaTable, candidate(), 'cc')).toEqual(['occupied']);
    expect(ids(viaTable, candidate({ partySize: 2 }))).toEqual(['tk', 'tc1']);
  });

  it('turn time: within the turn time after a stay the table is taken, from its end it is free', () => {
    const w = world({ occupancies: [occupancy('r1', 'cc', D, '18:00', 60)] });
    expect(reasonsOf(w, candidate({ time: '19:10', durationMinutes: 60 }), 'cc')).toEqual(['occupied']);
    expect(validateSeat(w, candidate({ time: '19:15', durationMinutes: 60 }), 'cc').ok).toBe(true);
    // The turn time also belongs to the candidate's own end.
    // 16:50 + 60 minutes + 15 turn = 18:05 > 18:00; 17:00 + 45 + 15 = 18:00 touches only.
    expect(reasonsOf(w, candidate({ time: '16:50', durationMinutes: 60 }), 'cc')).toEqual(['occupied']);
    expect(validateSeat(w, candidate({ time: '17:00', durationMinutes: 45 }), 'cc').ok).toBe(true);
  });

  it('overlap across midnight: Tuesday 23:30 keeps the table for Wednesday 00:30', () => {
    const late = world({
      services: [1, 2, 3, 4, 5, 6, 7].map((weekday) => service(weekday, '17:00', '01:00')),
      occupancies: [occupancy('r1', 'tk', D, '23:30', 120)],
    });
    const wednesday = candidate({ date: '2026-09-23', time: '00:30', durationMinutes: 60 });
    expect(validateSeat(late, wednesday, 'tk').candidateReasons).toEqual([]);
    expect(reasonsOf(late, wednesday, 'tk')).toEqual(['occupied']);
  });

  it('opening hours per channel: an online-only amendment closes 19:00 online, not at the counter', () => {
    const w = world({
      exceptions: [
        {
          id: 'xk',
          kind: 'amend',
          dateFrom: D,
          dateTo: D,
          online: true,
          counter: false,
          shifts: [{ serviceId: 's2', mode: 'override', from: '20:00', to: '21:00' }],
        },
      ],
    });
    const online = feasibleSet(w, candidate({ channel: 'online', partySize: 2 }));
    expect(online.candidateReasons).toEqual(['outside-service']);
    expect(online.feasible).toEqual([]);
    expect(feasibleSet(w, candidate({ channel: 'counter', partySize: 2 })).feasible.length).toBeGreaterThan(0);
    expect(feasibleSet(w, candidate({ channel: 'online', partySize: 2, time: '20:00' })).candidateReasons).toEqual([]);
  });
});

describe('tregr, table parts (translation)', () => {
  it('a physical table is never double: every overlapping start on a booked table is refused', () => {
    const w = world({ occupancies: [occupancy('r1', 'tk', D, '19:00', 90)] });
    // 60-minute stays collide with 19:00–20:30 plus 15 turn from 17:50 to 20:40.
    for (let minute = 17 * 60 + 50; minute < 20 * 60 + 45; minute += 5) {
      const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
      expect(validateSeat(w, candidate({ time, durationMinutes: 60, partySize: 2 }), 'tk').ok, time).toBe(false);
    }
    expect(validateSeat(w, candidate({ time: '17:45', durationMinutes: 60, partySize: 2 }), 'tk').ok).toBe(true);
    expect(validateSeat(w, candidate({ time: '20:45', durationMinutes: 60, partySize: 2 }), 'tk').ok).toBe(true);
  });

  it('a cancelled or no-show reservation holds nothing (it is not an occupancy)', () => {
    expect(validateSeat(world(), candidate(), 'tk').ok).toBe(true);
  });

  it('a closed date for online keeps the counter open (online and offline separate)', () => {
    const w = world({
      exceptions: [{ id: 'rx', kind: 'close', dateFrom: D, dateTo: D, online: true, counter: false, shifts: [] }],
    });
    expect(feasibleSet(w, candidate({ channel: 'online' })).candidateReasons).toEqual(['outside-service']);
    expect(feasibleSet(w, candidate({ channel: 'counter' })).candidateReasons).toEqual([]);
  });
});

describe('the hard constraints one by one', () => {
  it('capacity: more guests than seats is never valid; the maximum holds for staff too', () => {
    expect(reasonsOf(world(), candidate({ partySize: 5 }), 'tk')).toEqual(['too-small']);
    expect(ids(world(), candidate({ partySize: 3 }))).toEqual(['tk', 'cc']);
  });

  it('minimum party: refused online, a warning for staff (DR-58)', () => {
    const w = world({ tables: [table('tk', 'zk', 6, { minParty: 5 }), table('tc1', 'zc', 2), table('tc2', 'zc', 2)] });
    expect(reasonsOf(w, candidate({ partySize: 2, channel: 'online' }), 'tk')).toEqual(['below-minimum']);
    const staff = validateSeat(w, candidate({ partySize: 2, channel: 'counter' }), 'tk');
    expect(staff).toMatchObject({ ok: true, warnings: ['below-minimum'] });
  });

  it('archived tables, combinations with an archived member and archived zones are never valid (acceptance 2)', () => {
    const w = world({
      zones: [
        { id: 'zk', onlineBookable: true, archived: true, sortOrder: 0 },
        { id: 'zc', onlineBookable: true, archived: false, sortOrder: 1 },
      ],
      tables: [table('tk', 'zk', 4), table('tc1', 'zc', 2, { archived: true }), table('tc2', 'zc', 2)],
    });
    expect(reasonsOf(w, candidate({ partySize: 2 }), 'tk')).toEqual(['zone-archived']);
    expect(reasonsOf(w, candidate({ partySize: 2 }), 'tc1')).toEqual(['archived']);
    expect(reasonsOf(w, candidate({ partySize: 2 }), 'cc')).toEqual(['archived']);
    expect(ids(w, candidate({ partySize: 2 }))).toEqual(['tc2']);
  });

  it('blocks: a table blocked during part of the stay is not valid, nor any combination with it (acceptance 2)', () => {
    const w = world({ blocks: [{ tableId: 'tc1', startsAt: at(D, '20:00'), endsAt: at(D, '22:00') }] });
    const evening = candidate({ partySize: 2, time: '19:00', durationMinutes: 90 });
    expect(reasonsOf(w, evening, 'tc1')).toEqual(['blocked']);
    expect(reasonsOf(w, evening, 'cc')).toEqual(['blocked']);
    // A stay ending exactly when the block starts is fine; the block covers [start, end).
    expect(validateSeat(w, candidate({ partySize: 2, time: '18:00', durationMinutes: 120 }), 'tc1').ok).toBe(true);
  });

  it('accessibility: a reservation requiring a wheelchair place only gets tables that all have it (acceptance 3)', () => {
    const w = world({
      tables: [
        table('tk', 'zk', 4, { attributes: ['wheelchair'] }),
        table('tc1', 'zc', 2, { attributes: ['wheelchair'] }),
        table('tc2', 'zc', 2, { attributes: ['window'] }),
      ],
    });
    const needs = candidate({ partySize: 2, requiredAttributes: ['wheelchair'] });
    expect(ids(w, needs)).toEqual(['tk', 'tc1']);
    expect(reasonsOf(w, needs, 'cc')).toEqual(['attribute-missing']);
    // Preferences (window, quiet) never restrict validity; they are for the score.
    expect(ids(w, candidate({ partySize: 2, requiredAttributes: ['window'] }))).toEqual(['tk', 'tc1', 'tc2', 'cc']);
  });

  it('online: the seat, its zone and every table of a combination must be online bookable', () => {
    const w = world({
      zones: [
        { id: 'zk', onlineBookable: false, archived: false, sortOrder: 0 },
        { id: 'zc', onlineBookable: true, archived: false, sortOrder: 1 },
      ],
      tables: [table('tk', 'zk', 4), table('tc1', 'zc', 2), table('tc2', 'zc', 2, { onlineBookable: false })],
    });
    const online = candidate({ partySize: 2, channel: 'online' });
    expect(reasonsOf(w, online, 'tk')).toEqual(['not-online']);
    expect(reasonsOf(w, online, 'cc')).toEqual(['not-online']);
    expect(ids(w, online)).toEqual(['tc1']);
    expect(ids(w, candidate({ partySize: 2, channel: 'counter' }))).toEqual(['tk', 'tc1', 'tc2', 'cc']);
  });

  it('combinations: tables are only joined through defined combinations (DR-58)', () => {
    // Two free 2-tops in zone Kamer without a combination never seat four.
    const w = world({
      tables: [table('tk', 'zk', 2), table('tk2', 'zk', 2), table('tc1', 'zc', 2), table('tc2', 'zc', 2)],
    });
    expect(ids(w, candidate({ partySize: 4 }))).toEqual(['cc']);
  });

  it('excluded tables stay valid but are flagged, so suggestions can skip them (DR-58)', () => {
    const w = world({
      tables: [table('tk', 'zk', 4, { excluded: true }), table('tc1', 'zc', 2), table('tc2', 'zc', 2)],
    });
    const set = feasibleSet(w, candidate({ partySize: 2 }));
    expect(set.feasible.find((seat) => seat.seatId === 'tk')?.warnings).toEqual(['excluded']);
  });

  it('every discarded seat keeps all its reasons', () => {
    const w = world({
      tables: [table('tk', 'zk', 4, { archived: true }), table('tc1', 'zc', 2), table('tc2', 'zc', 2)],
      occupancies: [occupancy('r1', 'tk', D, '19:00', 60)],
    });
    expect(feasibleSet(w, candidate({ partySize: 6, requiredAttributes: ['wheelchair'] })).discarded[0]).toMatchObject({
      seatId: 'tk',
      reasons: ['archived', 'too-small', 'attribute-missing', 'occupied'],
    });
  });

  it('an unknown seat is refused by validation', () => {
    expect(validateSeat(world(), candidate(), 'nope')).toMatchObject({ ok: false, reasons: ['unknown-seat'] });
  });
});

describe('the reservation type rules (FEAT-020; DR-139)', () => {
  // D is a Tuesday (2); 2026-09-26 is a Saturday (6).
  const SAT = '2026-09-26';
  const weekend = {
    zoneIds: [],
    days: [
      { weekday: 6, from: null, until: '20:00' },
      { weekday: 7, from: null, until: '20:00' },
    ],
  };
  const kitchen = {
    zoneIds: [],
    days: [1, 2, 3, 4, 5]
      .map((weekday) => ({ weekday, from: null, until: '19:30' }))
      .concat([6, 7].map((weekday) => ({ weekday, from: null, until: '20:00' }))),
  };

  it('a type limited to Saturday and Sunday is refused on a Tuesday for every seat, and allowed on Saturday (AC-1)', () => {
    const tuesday = feasibleSet(world(), candidate({ typeRule: weekend }));
    expect(tuesday.feasible).toEqual([]);
    expect(tuesday.candidateReasons).toEqual(['type-day']);
    expect(feasibleSet(world(), candidate({ date: SAT, typeRule: weekend })).feasible.length).toBeGreaterThan(0);
  });

  it('weekday until 19:30, weekend until 20:00: 19:45 only on Saturday (AC-2); both ends inclusive', () => {
    expect(typeReasons(kitchen, D, '19:45')).toEqual(['type-time']);
    expect(typeReasons(kitchen, SAT, '19:45')).toEqual([]);
    expect(typeReasons(kitchen, D, '19:30')).toEqual([]);
    expect(typeReasons({ zoneIds: [], days: [{ weekday: 2, from: '18:00', until: null }] }, D, '17:45')).toEqual([
      'type-time',
    ]);
    expect(typeReasons({ zoneIds: [], days: [] }, D, '03:00')).toEqual([]);
  });

  it('a type limited to a zone never gets a seat elsewhere; choosing one is refused with the zone rule (AC-3)', () => {
    const rule = { zoneIds: ['zc'], days: [] };
    const set = feasibleSet(world(), candidate({ typeRule: rule }));
    expect(set.feasible.every((seat) => seat.zoneId === 'zc')).toBe(true);
    expect(set.discarded.find((seat) => seat.seatId === 'tk')?.reasons).toEqual(['type-zone']);
    expect(validateSeat(world(), candidate({ typeRule: rule }), 'tk').reasons).toEqual(['type-zone']);
    expect(validateZone(world(), candidate({ typeRule: rule }), 'zk').reasons).toEqual(['type-zone']);
    expect(validateZone(world(), candidate({ typeRule: rule }), 'zc').ok).toBe(true);
  });

  it('staff may override each rule; the verdict names what was waived (AC-4)', () => {
    const rule = { zoneIds: ['zc'], days: [{ weekday: 6, from: null, until: null }] };
    const refused = validateSeat(world(), candidate({ typeRule: rule }), 'tk');
    expect(refused.candidateReasons).toEqual(['type-day']);
    const waived = validateSeat(world(), candidate({ typeRule: rule, overrides: ['type-day', 'type-zone'] }), 'tk');
    expect(waived.ok).toBe(true);
    expect(waived.overridden).toEqual(['type-day', 'type-zone']);
    // In an allowed zone the zone override waives nothing, so nothing is recorded for it.
    expect(
      validateSeat(world(), candidate({ typeRule: rule, overrides: ['type-day', 'type-zone'] }), 'tc1').overridden,
    ).toEqual(['type-day']);
  });

  it('without a type, or with a type without rules, nothing changes', () => {
    const plain = feasibleSet(world(), candidate());
    expect(feasibleSet(world(), candidate({ typeRule: { zoneIds: [], days: [] } }))).toEqual(plain);
  });

  it('a weekday outside 1–7 is refused instead of guessed', () => {
    expect(() =>
      feasibleSet(world(), candidate({ typeRule: { zoneIds: [], days: [{ weekday: 0, from: null, until: null }] } })),
    ).toThrow(ConstraintEngineError);
  });
});

describe('failure leaves nothing to assign (acceptance 4)', () => {
  it('input that contradicts itself throws instead of answering', () => {
    const broken: [string, Partial<World>, Partial<Candidate>][] = [
      ['unknown member', { combinations: [combo('cc', 'zc', ['tc1', 'ghost'], 4)] }, {}],
      ['spanning zones', { combinations: [combo('cc', 'zc', ['tc1', 'tk'], 4)] }, {}],
      ['unknown zone', { tables: [table('tk', 'nowhere', 4), table('tc1', 'zc', 2), table('tc2', 'zc', 2)] }, {}],
      ['unknown occupied seat', { occupancies: [occupancy('r1', 'ghost', D, '19:00', 60)] }, {}],
      ['zero party', {}, { partySize: 0 }],
      ['zero duration', {}, { durationMinutes: 0 }],
      ['invalid instant', {}, { startsAt: new Date('nonsense') }],
    ];
    for (const [name, w, c] of broken) {
      expect(() => feasibleSet(world(w), candidate(c)), name).toThrow(ConstraintEngineError);
      expect(() => validateSeat(world(w), candidate(c), 'tk'), name).toThrow(ConstraintEngineError);
    }
  });
});

describe('the floor plan is checked once per set of arrays (block B26)', () => {
  it('a broken floor plan is refused even after a valid one with the same tables was checked', () => {
    const valid = world();
    expect(ids(valid, candidate())).toContain('tk');
    const spanning = { ...valid, combinations: [combo('cc', 'zc', ['tc1', 'tk'], 4)] };
    expect(() => feasibleSet(spanning, candidate())).toThrow(ConstraintEngineError);
    const unknownZone = { ...valid, zones: valid.zones.filter((zone) => zone.id !== 'zk') };
    expect(() => validateSeat(unknownZone, candidate(), 'tk')).toThrow(ConstraintEngineError);
    // Bookings and occupancies are checked on every call, whatever the floor plan.
    const ghost = { ...valid, occupancies: [occupancy('r1', 'ghost', D, '19:00', 60)] };
    expect(() => feasibleSet(ghost, candidate())).toThrow(ConstraintEngineError);
    expect(ids(valid, candidate())).toContain('tk');
  });

  it('over generated situations a world with fresh arrays gets exactly the same answers', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const { world: w, candidates } = generate(seed);
      for (const c of candidates) {
        const cached = feasibleSet(w, c);
        const fresh = feasibleSet(
          { ...w, zones: [...w.zones], tables: [...w.tables], combinations: [...w.combinations] },
          c,
        );
        expect(fresh, `seed ${seed}`).toEqual(cached);
      }
    }
  });
});

// ---- acceptance 1: engine and validation agree, over generated situations ----

/** A small seeded generator (mulberry32), so a failure can be replayed from its seed. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = state;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)]!;
  const chance = (p: number) => next() < p;
  return { int, pick, chance };
}

const hhmm = (minute: number) =>
  `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

function generate(seed: number): { world: World; candidates: Candidate[] } {
  const r = random(seed);
  const zones = Array.from({ length: r.int(1, 3) }, (_, i) => ({
    id: `z${i}`,
    onlineBookable: r.chance(0.8),
    archived: r.chance(0.1),
    sortOrder: r.int(0, 3),
  }));
  const tables: EngineTable[] = [];
  for (const zone of zones) {
    for (let i = 0; i < r.int(1, 6); i += 1) {
      const seats = r.int(1, 8);
      tables.push(
        table(`${zone.id}t${i}`, zone.id, seats, {
          minParty: r.chance(0.3) ? r.int(1, seats) : 1,
          onlineBookable: r.chance(0.85),
          excluded: r.chance(0.15),
          archived: r.chance(0.1),
          attributes: (['window', 'wheelchair', 'quiet'] as const).filter(() => r.chance(0.35)),
          sortOrder: r.int(0, 5),
        }),
      );
    }
  }
  const combinations: EngineCombination[] = [];
  for (const zone of zones) {
    const own = tables.filter((t) => t.zoneId === zone.id);
    if (own.length < 2) continue;
    for (let i = 0; i < r.int(0, 3); i += 1) {
      const members = [...new Set(Array.from({ length: r.int(2, Math.min(4, own.length)) }, () => r.pick(own).id))];
      if (members.length < 2) continue;
      const seats = r.int(2, 16);
      combinations.push(
        combo(`${zone.id}c${i}`, zone.id, members, seats, {
          minParty: r.chance(0.3) ? r.int(1, seats) : 1,
          onlineBookable: r.chance(0.85),
          archived: r.chance(0.1),
        }),
      );
    }
  }
  const seatIds = [...tables.map((t) => t.id), ...combinations.map((c) => c.id)];
  const minute = () => r.int(16 * 60, 24 * 60 + 30);
  const instant = (m: number) => new Date(at(D, '00:00').getTime() + m * 60_000);
  const blocks = Array.from({ length: r.int(0, 3) }, () => {
    const start = minute();
    return { tableId: r.pick(tables).id, startsAt: instant(start), endsAt: instant(start + r.int(15, 240)) };
  });
  const occupancies = Array.from({ length: r.int(0, 8) }, (_, i) => {
    const start = minute();
    return {
      reservationId: `r${i}`,
      seatId: r.pick(seatIds),
      startsAt: instant(start),
      endsAt: instant(start + r.int(30, 180)),
    };
  });
  const generated: World = {
    zones,
    tables,
    combinations,
    blocks,
    services: [1, 2, 3, 4, 5, 6, 7].map((weekday) => service(weekday, '17:00', r.pick(['22:00', '23:30', '01:00']))),
    exceptions: r.chance(0.2)
      ? [{ id: 'x', kind: 'close', dateFrom: D, dateTo: D, online: true, counter: r.chance(0.3), shifts: [] }]
      : [],
    turnMinutes: r.pick([0, 10, 15, 30]),
    occupancies,
  };
  const candidates = Array.from({ length: 6 }, () => {
    const start = minute();
    return {
      reservationId: r.chance(0.3) ? `r${r.int(0, 8)}` : undefined,
      date: start >= 1440 ? '2026-09-23' : D,
      time: hhmm(start),
      startsAt: instant(start),
      durationMinutes: r.int(30, 180),
      partySize: r.int(1, 10),
      channel: r.pick(['online', 'counter'] as const),
      requiredAttributes: (['window', 'wheelchair', 'quiet'] as const).filter(() => r.chance(0.25)),
    };
  });
  return { world: generated, candidates };
}

/**
 * An independent statement of the hard rules, written from the definitions,
 * to check the engine against more than itself.
 */
function oracle(w: World, c: Candidate, seatId: string): boolean {
  const combination = w.combinations.find((x) => x.id === seatId);
  const tableIds = combination ? combination.tableIds : [seatId];
  const members = tableIds.map((id) => w.tables.find((t) => t.id === id)!);
  const zone = w.zones.find((z) => z.id === (combination?.zoneId ?? members[0]!.zoneId))!;
  const seats = combination?.seats ?? members[0]!.seats;
  const minParty = combination?.minParty ?? members[0]!.minParty;
  const start = c.startsAt.getTime();
  const end = start + c.durationMinutes * 60_000;
  const turn = w.turnMinutes * 60_000;
  if (!serviceAt(c.date, c.time, w.services, w.exceptions, c.channel)) return false;
  if (zone.archived || combination?.archived || members.some((t) => t.archived)) return false;
  if (c.channel === 'online') {
    if (!zone.onlineBookable || combination?.onlineBookable === false || members.some((t) => !t.onlineBookable))
      return false;
    if (c.partySize < minParty) return false;
  }
  if (c.partySize > seats) return false;
  if (c.requiredAttributes.includes('wheelchair') && members.some((t) => !t.attributes.includes('wheelchair')))
    return false;
  for (const block of w.blocks) {
    if (tableIds.includes(block.tableId) && block.startsAt.getTime() < end && start < block.endsAt.getTime())
      return false;
  }
  for (const o of w.occupancies) {
    if (c.reservationId !== undefined && o.reservationId === c.reservationId) continue;
    const held = w.combinations.find((x) => x.id === o.seatId)?.tableIds ?? [o.seatId];
    if (!held.some((id) => tableIds.includes(id))) continue;
    if (start < o.endsAt.getTime() + turn && o.startsAt.getTime() < end + turn) return false;
  }
  return true;
}

describe('engine and validation agree (acceptance 1, property-based)', () => {
  const RUNS = 400;

  it(`over ${RUNS} generated situations: a seat is in the feasible set exactly when validation accepts it`, () => {
    let checked = 0;
    let feasibleSeen = 0;
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const { world: w, candidates } = generate(seed);
      for (const c of candidates) {
        const set = feasibleSet(w, c);
        const inSet = new Set(set.feasible.map((seat) => seat.seatId));
        feasibleSeen += inSet.size;
        // Every seat is either feasible or discarded, once.
        expect(set.feasible.length + set.discarded.length, `seed ${seed}`).toBe(seatsOf(w).length);
        for (const seat of seatsOf(w)) {
          const verdict = validateSeat(w, c, seat.seatId);
          expect(verdict.ok, `seed ${seed} seat ${seat.seatId}`).toBe(inSet.has(seat.seatId));
          expect(oracle(w, c, seat.seatId), `oracle seed ${seed} seat ${seat.seatId}`).toBe(verdict.ok);
          checked += 1;
        }
        // Acceptance 2 and 3 as properties.
        for (const seat of set.feasible) {
          const members = seat.tableIds.map((id) => w.tables.find((t) => t.id === id)!);
          expect(members.some((t) => t.archived)).toBe(false);
          expect(
            w.blocks.some(
              (b) =>
                seat.tableIds.includes(b.tableId) &&
                b.startsAt.getTime() < c.startsAt.getTime() + c.durationMinutes * 60_000 &&
                c.startsAt.getTime() < b.endsAt.getTime(),
            ),
          ).toBe(false);
          if (c.requiredAttributes.includes('wheelchair')) {
            expect(members.every((t) => t.attributes.includes('wheelchair'))).toBe(true);
          }
        }
      }
    }
    // The generator must produce both outcomes, or the property proves nothing.
    expect(checked).toBeGreaterThan(5_000);
    expect(feasibleSeen).toBeGreaterThan(500);
  });

  it('is deterministic: the same input gives the same set in the same order', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const { world: w, candidates } = generate(seed);
      for (const c of candidates) expect(feasibleSet(w, c)).toEqual(feasibleSet(structuredClone(w), { ...c }));
    }
  });
});

// ZC item 6 (Codex): a time proposal for a party with a table requirement needs a table it may actually take.
describe('validateZone for a time proposal with a table requirement (ZC item 6, Codex)', () => {
  const accessible = (extra: Partial<EngineTable> = {}) =>
    world({
      tables: [table('tk', 'zk', 6, { attributes: ['wheelchair'], ...extra }), table('tc1', 'zc', 2)],
      combinations: [],
    });
  const wheelchair = (extra: Partial<Candidate> = {}) =>
    candidate({ channel: 'online', partySize: 4, requiredAttributes: ['wheelchair'], ...extra });

  it('an online party below the accessible table’s minimum does not fit there', () => {
    const w = accessible({ minParty: 6 });
    expect(validateZone(w, wheelchair(), 'zk', { requiredAttributes: true }).reasons).toEqual(['no-fitting-seat']);
    // Staff may seat below the minimum (a warning, DR-58), and the party of six fits online.
    expect(validateZone(w, wheelchair({ channel: 'counter' }), 'zk', { requiredAttributes: true }).ok).toBe(true);
    expect(validateZone(w, wheelchair({ partySize: 6 }), 'zk', { requiredAttributes: true }).ok).toBe(true);
  });

  it('without the option the zone check is unchanged', () => {
    expect(validateZone(accessible({ minParty: 6 }), wheelchair(), 'zk').ok).toBe(true);
  });
});
