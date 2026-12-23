import { describe, expect, it } from 'vitest';
import type { EngineCombination, EngineTable, World } from '../constraints/constraint-engine';
import type { StaySettings, WeekService } from '../services/service-rules';
import type { AvailabilityInput } from '../availability/availability-rules';
import { type History, hindsightAdvice, minimumAdvice, settingsAdvice, signalAdvice } from './advice-rules';

// FEAT-037 (register DR-197): the watcher's advice from the booking engine itself.

const D = '2026-09-22'; // a Tuesday
const NOW = new Date('2026-09-20T10:00:00.000Z');

const service: WeekService = {
  id: 's2',
  weekday: 2,
  name: 'Diner',
  startTime: '17:00',
  endTime: '19:00',
  capacity: { mode: 'inherit' },
  channels: { online: { mode: 'inherit' }, counter: { mode: 'inherit' } },
  sortOrder: 0,
  active: true,
  archived: false,
};

const table = (id: string, seats: number, extra: Partial<EngineTable> = {}): EngineTable => ({
  id,
  zoneId: 'za',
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

const combination = (id: string, tableIds: string[], seats: number): EngineCombination => ({
  id,
  tableIds,
  zoneId: 'za',
  name: id.toUpperCase(),
  seats,
  minParty: 1,
  onlineBookable: true,
  archived: false,
});

const stay: StaySettings = { defaultStayMinutes: 90, turnMinutes: 0, partySizeRules: [], customRules: [] };

function world(extra: Partial<World> = {}): World {
  return {
    zones: [{ id: 'za', onlineBookable: true, archived: false, sortOrder: 0, overbookPct: 0 }],
    // T2 for two; T4 takes four but asks at least three.
    tables: [table('t2', 2), table('t4', 4, { minParty: 3 })],
    combinations: [],
    blocks: [],
    services: [service],
    exceptions: [],
    turnMinutes: 0,
    occupancies: [],
    ...extra,
  };
}

function input(w: World): AvailabilityInput {
  return {
    world: w,
    stay,
    timeZone: 'UTC',
    now: NOW,
    channel: 'online',
    partySize: 2,
    settings: { onlineMaxParty: 10, groupRequestsEnabled: true, leadMinutes: 60, horizonDays: 90 },
    slotMinutes: 30,
  };
}

/** T2 is taken the whole evening. */
const t2Taken = [
  {
    reservationId: 'r1',
    seatId: 't2',
    startsAt: new Date(`${D}T17:00:00.000Z`),
    endsAt: new Date(`${D}T21:00:00.000Z`),
  },
];

describe('minimumAdvice', () => {
  it('names the times and the free table when only its minimum refuses a pair', () => {
    const items = minimumAdvice(
      input(world({ occupancies: t2Taken })),
      [D],
      [2],
      new Map([[2, { requests: 9, rejected: 4 }]]),
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'minimum-blocks',
      partySize: 2,
      subjects: ['T4'],
      demand: { requests: 9, rejected: 4 },
    });
    expect(items[0]!.days[0]).toMatchObject({ date: D, tables: ['T4'] });
    expect(items[0]!.days[0]!.times[0]).toBe('17:00');
  });

  it('names only the closest fit, not a far larger table with a minimum', () => {
    const w = world({
      occupancies: t2Taken,
      tables: [table('t2', 2), table('t4', 4, { minParty: 3 }), table('t12', 12, { minParty: 10 })],
    });
    const items = minimumAdvice(input(w), [D], [2], new Map());
    expect(items[0]!.subjects).toEqual(['T4']);
    // FEAT-037 part 2: the one-click change lowers that table's minimum to the party, nothing else.
    expect(items[0]!.changes).toEqual([{ target: 'table', id: 't4', label: 'T4', field: 'minParty', from: 3, to: 2 }]);
  });

  it('gives no advice while a pair still finds a table', () => {
    expect(minimumAdvice(input(world()), [D], [2], new Map())).toEqual([]);
  });

  it('gives no advice for a party the minimum already allows', () => {
    expect(minimumAdvice(input(world({ occupancies: t2Taken })), [D], [3, 4], new Map())).toEqual([]);
  });

  it('skips a party that books as a request online', () => {
    const big = input(world({ occupancies: t2Taken }));
    big.settings = { ...big.settings, onlineMaxParty: 1 };
    expect(minimumAdvice(big, [D], [2], new Map())).toEqual([]);
  });
});

describe('settingsAdvice', () => {
  it('flags a combination that takes more guests than its tables seat', () => {
    const items = settingsAdvice(world({ combinations: [combination('k', ['t2', 't4'], 12)] }));
    expect(items).toEqual([
      expect.objectContaining({ kind: 'combination-seats', subjects: ['K'], maxParty: 12, seats: 6 }),
    ]);
    expect(items[0]!.changes).toEqual([
      { target: 'combination', id: 'k', label: 'K', field: 'seats', from: 12, to: 6 },
    ]);
  });

  it('accepts a combination within its seats', () => {
    expect(settingsAdvice(world({ combinations: [combination('k', ['t2', 't4'], 6)] }))).toEqual([]);
  });

  it('flags a very large table that a small party can book online, not one that is offline', () => {
    const items = settingsAdvice(
      world({ tables: [table('zaal', 100), table('feest', 100, { onlineBookable: false })] }),
    );
    expect(items).toEqual([expect.objectContaining({ kind: 'large-table-online', subjects: ['ZAAL'] })]);
    expect(items[0]!.changes).toEqual([
      { target: 'table', id: 'zaal', label: 'ZAAL', field: 'onlineBookable', from: true, to: false },
    ]);
  });
});

describe('signalAdvice (FEAT-037 part 3)', () => {
  const history = (extra: Partial<History> = {}): History => ({
    demand: new Map(),
    bookings: 0,
    usedTableIds: new Set(),
    weekdays: [],
    ...extra,
  });

  it('says nothing below the thresholds', () => {
    const quiet = history({
      demand: new Map([[2, { requests: 40, rejected: 4 }]]),
      bookings: 19,
      weekdays: [{ weekday: 5, noShows: 5, settled: 19 }],
    });
    expect(signalAdvice(world(), quiet, new Set())).toEqual([]);
  });

  it('names searches without any time, unless the minimum advice already covers that party', () => {
    const h = history({
      demand: new Map([
        [2, { requests: 40, rejected: 6 }],
        [6, { requests: 9, rejected: 5 }],
      ]),
    });
    const items = signalAdvice(world(), h, new Set([2]));
    expect(items).toEqual([expect.objectContaining({ kind: 'searches-without-time', partySize: 6, count: 5, of: 9 })]);
  });

  it('names live tables nobody used while the location was busy', () => {
    const items = signalAdvice(world(), history({ bookings: 30, usedTableIds: new Set(['t2']) }), new Set());
    expect(items).toEqual([expect.objectContaining({ kind: 'idle-tables', subjects: ['T4'], count: 1, of: 30 })]);
  });

  it('names a weekday with many no-shows among enough settled bookings', () => {
    const h = history({
      weekdays: [
        { weekday: 6, noShows: 3, settled: 25 },
        { weekday: 5, noShows: 1, settled: 40 },
      ],
    });
    expect(signalAdvice(world(), h, new Set())).toEqual([
      expect.objectContaining({ kind: 'no-shows', weekday: 6, count: 3, of: 25 }),
    ]);
  });
});

describe('hindsightAdvice (FEAT-039: looking back)', () => {
  // The service is over: the real clock is after the date, so the guest's question is replayed the day before.
  const after = (w: World): AvailabilityInput => ({ ...input(w), now: new Date(`${D}T23:00:00.000Z`) });
  const refused = [{ date: D, partySize: 2, attempts: 3, guests: 6 }];

  it('calls it missed when the table that refused the pair by its minimum stayed empty', () => {
    const items = hindsightAdvice(after(world({ occupancies: t2Taken })), refused, () => NOW);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'minimum-hindsight',
      partySize: 2,
      subjects: ['T4'],
      count: 6,
      of: 6,
      days: [{ date: D, verdict: 'missed', attempts: 3, guests: 6, tables: ['T4'] }],
      changes: [{ target: 'table', id: 't4', field: 'minParty', from: 3, to: 2 }],
    });
  });

  it('calls it a deliberate choice when that table filled up afterwards, and advises no change', () => {
    const t4Taken = { ...t2Taken[0]!, reservationId: 'r2', seatId: 't4' };
    const items = hindsightAdvice(after(world({ occupancies: [...t2Taken, t4Taken] })), refused, () => NOW);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'minimum-hindsight',
      subjects: [],
      count: 0,
      of: 6,
      days: [{ date: D, verdict: 'deliberate', attempts: 3, guests: 6, times: [], tables: [] }],
      changes: [],
    });
  });

  it('says nothing about a party that cannot book online at all', () => {
    expect(hindsightAdvice(after(world()), [{ date: D, partySize: 12, attempts: 1, guests: 12 }], () => NOW)).toEqual(
      [],
    );
  });
});
