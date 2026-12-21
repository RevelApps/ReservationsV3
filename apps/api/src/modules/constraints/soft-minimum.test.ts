import { describe, expect, it } from 'vitest';
import type { WeekService } from '../services/service-rules';
import type { CapacitySettings } from './capacity-rules';
import {
  type Candidate,
  type EngineTable,
  feasibleSet,
  type Occupancy,
  validateSeat,
  type World,
} from './constraint-engine';

// DR-198 (FEAT-038): the soft online minimum. A pair may take a four-top with a
// minimum of three online only when no two-top is free, never a table that
// leaves more empty seats than allowed, and staff bookings are unchanged.

const D = '2026-09-22';
const at = (time: string) => new Date(`${D}T${time}:00.000Z`);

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

const table = (id: string, seats: number, minParty = 1, extra: Partial<EngineTable> = {}): EngineTable => ({
  id,
  zoneId: 'z',
  label: id.toUpperCase(),
  seats,
  minParty,
  onlineBookable: true,
  excluded: false,
  attributes: [],
  sortOrder: 0,
  archived: false,
  ...extra,
});

const settings = (softMinimumExtraSeats: number | null): CapacitySettings => ({
  serviceCap: null,
  arrivalSlotMinutes: 15,
  arrivalMaxPerSlot: null,
  overbookingEnabled: false,
  arrivalWindows: [],
  softMinimumExtraSeats,
});

const taken = (seatId: string): Occupancy => ({
  reservationId: `r-${seatId}`,
  seatId,
  startsAt: at('18:30'),
  endsAt: at('20:30'),
});

function world(soft: number | null, occupancies: Occupancy[] = [], tables?: EngineTable[]): World {
  return {
    zones: [{ id: 'z', onlineBookable: true, archived: false, sortOrder: 0 }],
    tables: tables ?? [table('t2', 2), table('t4', 4, 3), table('t12', 12, 10)],
    combinations: [],
    blocks: [],
    services: [1, 2, 3, 4, 5, 6, 7].map(service),
    exceptions: [],
    turnMinutes: 15,
    occupancies,
    capacity: { settings: settings(soft), bookings: [] },
  } as World;
}

const pair = (channel: Candidate['channel'] = 'online'): Candidate => ({
  date: D,
  time: '19:00',
  startsAt: at('19:00'),
  durationMinutes: 105,
  partySize: 2,
  channel,
  requiredAttributes: [],
});

const ids = (w: World, c: Candidate) => feasibleSet(w, c).feasible.map((seat) => seat.seatId);

describe('soft online minimum (DR-198)', () => {
  it('is off by default: online, a minimum stays hard', () => {
    expect(ids(world(null, [taken('t2')]), pair())).toEqual([]);
    expect(validateSeat(world(null, [taken('t2')]), pair(), 't4').reasons).toContain('below-minimum');
  });

  it('keeps the four-top closed while a two-top is free', () => {
    expect(ids(world(2), pair())).toEqual(['t2']);
    expect(validateSeat(world(2), pair(), 't4').reasons).toContain('below-minimum');
  });

  it('opens the four-top once the two-tops are gone, with a warning', () => {
    const w = world(2, [taken('t2')]);
    expect(ids(w, pair())).toEqual(['t4']);
    const verdict = validateSeat(w, pair(), 't4');
    expect(verdict.ok).toBe(true);
    expect(verdict.warnings).toContain('below-minimum');
  });

  it('never gives a small party a table that leaves more seats empty than allowed', () => {
    const w = world(2, [taken('t2'), taken('t4')]);
    expect(ids(w, pair())).toEqual([]);
    expect(validateSeat(w, pair(), 't12').reasons).toContain('below-minimum');
  });

  it('counts only free two-tops: a blocked or offline one does not keep the four-top closed', () => {
    const w = world(2, [], [table('t2', 2, 1, { onlineBookable: false }), table('t4', 4, 3)]);
    expect(ids(w, pair())).toEqual(['t4']);
  });

  it('leaves staff bookings as they were: below the minimum is a warning, as before', () => {
    const w = world(null);
    expect(validateSeat(w, pair('counter'), 't4').ok).toBe(true);
    expect(validateSeat(w, pair('counter'), 't4').warnings).toContain('below-minimum');
  });
});
