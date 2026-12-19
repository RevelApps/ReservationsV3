import { describe, expect, it } from 'vitest';
import type { WeekService } from '../services/service-rules';
import {
  type Candidate,
  type EngineTable,
  feasibleSet,
  validateSeat,
  validateZone,
  type World,
} from './constraint-engine';

// DR-191 (A): the zones of a service. No zones linked = every zone; with
// zones linked, the engine offers only those for an arrival that belongs to
// the service — availability, holds, the server's choice, the optimizer and
// staff moves all ask it. Staff may override (`service-zone`); the zone a
// booking already sits in is never taken from it (no silent move).

const D = '2026-09-22'; // a Tuesday
const at = (date: string, time: string) => new Date(`${date}T${time}:00.000Z`);

function service(weekday: number, start: string, end: string, id: string, zoneIds?: string[]): WeekService {
  return {
    id,
    weekday,
    name: id,
    startTime: start,
    endTime: end,
    capacity: { mode: 'unlimited' },
    channels: { online: { mode: 'inherit' }, counter: { mode: 'inherit' } },
    sortOrder: 0,
    active: true,
    archived: false,
    ...(zoneIds ? { zoneIds } : {}),
  };
}

const table = (id: string, zoneId: string, seats: number): EngineTable => ({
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
});

/** Zone Kamer (K1, 4 seats) and zone Serre (S1, 4 seats); dinner on Tuesday linked to Serre only. */
function world(services: WeekService[] = [service(2, '17:00', '22:00', 'dinner', ['zs'])]): World {
  return {
    zones: [
      { id: 'zk', onlineBookable: true, archived: false, sortOrder: 0 },
      { id: 'zs', onlineBookable: true, archived: false, sortOrder: 1 },
    ],
    tables: [table('tk', 'zk', 4), table('ts', 'zs', 4)],
    combinations: [],
    blocks: [],
    services,
    exceptions: [],
    turnMinutes: 15,
    occupancies: [],
  };
}

function candidate(extra: Partial<Candidate> = {}): Candidate {
  const time = extra.time ?? '19:00';
  return {
    date: D,
    time,
    startsAt: at(D, time),
    durationMinutes: 90,
    partySize: 2,
    channel: 'online',
    requiredAttributes: [],
    ...extra,
  };
}

describe('the zones of a service (DR-191 (A))', () => {
  it('an archived service never sets the zones; the live service that replaced it does (review round 3)', () => {
    // 16:00–22:00 with Kamer, archived and replaced by 17:00–22:00 with Serre: by priority the archived one
    // (earlier start) would win at 19:00.
    const archived = { ...service(2, '16:00', '22:00', 'old', ['zk']), archived: true };
    const replaced = world([archived, service(2, '17:00', '22:00', 'new', ['zs'])]);
    expect(feasibleSet(replaced, candidate()).feasible.map((seat) => seat.seatId)).toEqual(['ts']);
    expect(validateZone(replaced, candidate(), 'zk').reasons).toEqual(['service-zone']);
    // Only the archived service at that time: no zones, so every zone.
    const alone = world([archived]);
    for (const zone of ['zk', 'zs']) {
      expect(validateZone(alone, candidate({ channel: 'counter' }), zone).reasons).not.toContain('service-zone');
    }
  });

  it('a zone linked to the service is offered; another zone is not, online or by staff', () => {
    const set = feasibleSet(world(), candidate());
    expect(set.feasible.map((seat) => seat.seatId)).toEqual(['ts']);
    expect(set.discarded.find((seat) => seat.seatId === 'tk')?.reasons).toEqual(['service-zone']);
    expect(validateSeat(world(), candidate({ channel: 'counter' }), 'tk').reasons).toEqual(['service-zone']);
    expect(validateZone(world(), candidate(), 'zk').reasons).toEqual(['service-zone']);
    expect(validateZone(world(), candidate(), 'zs').ok).toBe(true);
  });

  it('no zones linked means every zone, as before', () => {
    const open = world([service(2, '17:00', '22:00', 'dinner')]);
    expect(feasibleSet(open, candidate()).feasible.map((seat) => seat.seatId)).toEqual(['tk', 'ts']);
    const empty = world([service(2, '17:00', '22:00', 'dinner', [])]);
    expect(feasibleSet(empty, candidate()).feasible.map((seat) => seat.seatId)).toEqual(['tk', 'ts']);
  });

  it('a zone linked only to one service is not offered in another', () => {
    // Lunch seats Kamer only, dinner Serre only.
    const both = world([service(2, '12:00', '15:00', 'lunch', ['zk']), service(2, '17:00', '22:00', 'dinner', ['zs'])]);
    expect(feasibleSet(both, candidate({ time: '13:00' })).feasible.map((seat) => seat.seatId)).toEqual(['tk']);
    expect(feasibleSet(both, candidate({ time: '19:00' })).feasible.map((seat) => seat.seatId)).toEqual(['ts']);
  });

  it('when two services overlap, the arrival follows the one the capacity check records', () => {
    // Dinner 17:00–22:00 (Serre) and a late service 21:30–01:00 (Kamer) overlap at 21:45.
    const overlap = world([
      service(2, '17:00', '22:00', 'dinner', ['zs']),
      service(2, '21:30', '01:00', 'late', ['zk']),
    ]);
    const seats = feasibleSet(overlap, candidate({ time: '21:45', channel: 'counter' })).feasible.map((s) => s.seatId);
    expect(seats).toHaveLength(1);
    // After dinner's last arrival only the late service remains.
    expect(
      feasibleSet(overlap, candidate({ time: '22:30', channel: 'counter' })).feasible.map((s) => s.seatId),
    ).toEqual(['tk']);
  });

  it('staff may override; the verdict names it, and only where it waived something', () => {
    const waived = validateSeat(world(), candidate({ channel: 'counter', overrides: ['service-zone'] }), 'tk');
    expect(waived).toMatchObject({ ok: true, overridden: ['service-zone'] });
    const inside = validateSeat(world(), candidate({ channel: 'counter', overrides: ['service-zone'] }), 'ts');
    expect(inside).toMatchObject({ ok: true, overridden: [] });
    expect(
      validateZone(world(), candidate({ channel: 'counter', overrides: ['service-zone'] }), 'zk').overridden,
    ).toEqual(['service-zone']);
  });

  it('an existing booking keeps its zone: a change that moves nothing, or the optimizer, never pushes it out', () => {
    expect(validateSeat(world(), candidate({ serviceZones: false }), 'tk').ok).toBe(true);
    const kept = feasibleSet(world(), candidate({ reservationId: 'r1', keepZoneId: 'zk' }));
    expect(kept.feasible.map((seat) => seat.seatId)).toEqual(['tk', 'ts']);
    // Another unlinked zone stays refused for it.
    const third = world();
    third.zones.push({ id: 'zx', onlineBookable: true, archived: false, sortOrder: 2 });
    third.tables.push(table('tx', 'zx', 4));
    expect(
      feasibleSet(third, candidate({ reservationId: 'r1', keepZoneId: 'zk' })).feasible.map((s) => s.seatId),
    ).toEqual(['tk', 'ts']);
  });
});
