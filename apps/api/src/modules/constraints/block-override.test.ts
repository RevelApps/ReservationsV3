import { describe, expect, it } from 'vitest';
import type { WeekService } from '../services/service-rules';
import { chooseSeat, rankSeats } from '../capacity/capacity.service';
import { type Candidate, type EngineTable, feasibleSet, validateSeat, type World } from './constraint-engine';

// DR-191 (T): a blocked table is never free online, never chosen by the
// server or the optimizer (whose candidates carry no overrides), and staff
// may still seat a guest there with the `blocked` override (a warning).

const D = '2026-09-23';
const at = (time: string) => new Date(`${D}T${time}:00.000Z`);

const dinner: WeekService = {
  id: 'dinner',
  weekday: 3,
  name: 'Diner',
  startTime: '17:00',
  endTime: '22:00',
  capacity: { mode: 'unlimited' },
  channels: { online: { mode: 'inherit' }, counter: { mode: 'inherit' } },
  sortOrder: 0,
  active: true,
  archived: false,
};

const table = (id: string, seats: number, sortOrder: number): EngineTable => ({
  id,
  zoneId: 'zk',
  label: id.toUpperCase(),
  seats,
  minParty: 1,
  onlineBookable: true,
  excluded: false,
  attributes: [],
  sortOrder,
  archived: false,
});

/** T1 (the best fit) is blocked all evening; T2 is free. */
const world = (): World => ({
  zones: [{ id: 'zk', onlineBookable: true, archived: false, sortOrder: 0 }],
  tables: [table('t1', 2, 0), table('t2', 4, 1)],
  combinations: [],
  blocks: [{ tableId: 't1', startsAt: at('17:00'), endsAt: at('23:00') }],
  services: [dinner],
  exceptions: [],
  turnMinutes: 15,
  occupancies: [],
});

const candidate = (extra: Partial<Candidate> = {}): Candidate => ({
  date: D,
  time: '19:00',
  startsAt: at('19:00'),
  durationMinutes: 90,
  partySize: 2,
  channel: 'online',
  requiredAttributes: [],
  ...extra,
});

describe('table blocks (DR-191 (T))', () => {
  it('a blocked table is not free online and the server (or the optimizer) never chooses it', () => {
    const set = feasibleSet(world(), candidate());
    expect(set.feasible.map((s) => s.seatId)).toEqual(['t2']);
    expect(set.discarded.find((s) => s.seatId === 't1')?.reasons).toContain('blocked');
    expect(chooseSeat(world(), candidate()).seatId).toBe('t2');
    expect(chooseSeat(world(), candidate({ channel: 'counter' })).seatId).toBe('t2');
  });

  it('staff may seat a guest at a blocked table with the override; it is a warning, never proposed', () => {
    const plain = validateSeat(world(), candidate({ channel: 'counter' }), 't1');
    expect(plain.ok).toBe(false);
    expect(plain.reasons).toContain('blocked');
    const staff = validateSeat(world(), candidate({ channel: 'counter', overrides: ['blocked'] }), 't1');
    expect(staff.ok).toBe(true);
    expect(staff.warnings).toContain('blocked');
    expect(staff.overridden).toContain('blocked');
    const ranked = rankSeats(
      feasibleSet(world(), candidate({ channel: 'counter', overrides: ['blocked'] })).feasible,
      2,
    );
    expect(ranked.find((s) => s.seatId === 't1')?.proposable).toBe(false);
  });

  it('online, the override changes nothing', () => {
    const online = validateSeat(world(), candidate({ overrides: ['blocked'] }), 't1');
    expect(online.ok).toBe(false);
    expect(online.reasons).toContain('blocked');
  });
});
