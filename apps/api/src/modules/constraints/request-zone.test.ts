import { describe, expect, it } from 'vitest';
import type { WeekService } from '../services/service-rules';
import { chooseSeat, onlineSeats, requestZoneFor } from '../capacity/capacity.service';
import {
  type Candidate,
  type EngineTable,
  feasibleSet,
  isRequestZone,
  requestZoneOpen,
  type World,
} from './constraint-engine';

// DR-191 (B): request zones. Online, a table in a request zone is never booked
// at once, held or chosen by the server; an online booking whose only possible
// zones are request zones arrives as a request there, without a table. Staff
// bookings are confirmed at once.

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

/** Kamer (K1: 4, instant) and the private room Zaal (Z1: 40, request). */
function world(): World {
  return {
    zones: [
      { id: 'zk', onlineBookable: true, archived: false, sortOrder: 0 },
      { id: 'zz', onlineBookable: true, archived: false, sortOrder: 1, bookingMode: 'request' },
    ],
    tables: [table('tk', 'zk', 4), table('tz', 'zz', 40)],
    combinations: [],
    blocks: [],
    services: [dinner],
    exceptions: [],
    turnMinutes: 15,
    occupancies: [],
  };
}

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

describe('request zones (DR-191 (B))', () => {
  it('online, the server never chooses a table in a request zone; staff may', () => {
    expect(isRequestZone(world(), 'zz')).toBe(true);
    expect(isRequestZone(world(), 'zk')).toBe(false);
    expect(chooseSeat(world(), candidate()).seatId).toBe('tk');
    expect(() => chooseSeat(world(), candidate({ partySize: 20 }))).toThrow();
    expect(chooseSeat(world(), candidate({ partySize: 20, channel: 'counter' })).seatId).toBe('tz');
    // Staff on the online channel: request zones do not apply to them.
    expect(chooseSeat(world(), candidate({ partySize: 20 }), { requestZones: false }).seatId).toBe('tz');
    const set = feasibleSet(world(), candidate({ partySize: 20 }));
    expect(onlineSeats(world(), candidate(), set.feasible)).toEqual([]);
  });

  it('online, the refusal is the same whether a request-zone table is free or taken (no occupancy leak)', () => {
    const refusal = (w: World) => {
      try {
        chooseSeat(w, candidate({ partySize: 20 }));
      } catch (error) {
        return { ...(JSON.parse(JSON.stringify(error)) as object), message: (error as Error).message };
      }
      return 'chosen';
    };
    const busy = world();
    busy.occupancies.push({ reservationId: 'other', seatId: 'tz', startsAt: at('18:30'), endsAt: at('21:00') });
    const free = refusal(world());
    expect(free).toMatchObject({ status: 422 });
    expect(refusal(busy)).toEqual(free);
    // Staff still learn that the table is taken.
    expect(() => chooseSeat(busy, candidate({ partySize: 20, channel: 'counter' }))).toThrow(
      expect.objectContaining({ status: 409 }),
    );
  });

  it('a request zone takes a request when the party fits a table there, whatever is booked already', () => {
    const busy = world();
    busy.occupancies.push({ reservationId: 'other', seatId: 'tz', startsAt: at('18:30'), endsAt: at('21:00') });
    // The table is taken, but a request says nothing about free tables: the team decides on confirming.
    expect(requestZoneOpen(busy, candidate({ partySize: 20 }), 'zz')).toBe(true);
    expect(requestZoneFor(busy, candidate({ partySize: 20 }))).toBe('zz');
    // Too large for every table in the zone, outside the service, or an instant zone: no request.
    expect(requestZoneOpen(world(), candidate({ partySize: 60 }), 'zz')).toBe(false);
    expect(requestZoneOpen(world(), candidate({ time: '23:30', startsAt: at('23:30') }), 'zz')).toBe(false);
    expect(requestZoneOpen(world(), candidate(), 'zk')).toBe(false);
  });
});
