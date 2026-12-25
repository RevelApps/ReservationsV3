import { describe, expect, it } from 'vitest';
import { rankSeats } from '../capacity/capacity.service';
import type { WeekService } from '../services/service-rules';
import { type Candidate, type EngineTable, feasibleSet, validateSeat, type World } from './constraint-engine';

// DR-207: staff may seat a party on purpose at a table that is too small. It is never proposed and never
// free online; a table in use stays refused; what staff chose survives a later change that does not grow it.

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
const table = (id: string, seats: number, extra: Partial<EngineTable> = {}): EngineTable => ({
  id,
  zoneId: 'zk',
  label: id,
  seats,
  minParty: 1,
  onlineBookable: true,
  excluded: false,
  attributes: [],
  sortOrder: 0,
  archived: false,
  ...extra,
});
const world = (extra: Partial<World> = {}): World => ({
  zones: [{ id: 'zk', onlineBookable: true, archived: false, sortOrder: 0 }],
  tables: [table('205', 12), table('206', 6, { onlineBookable: false })],
  combinations: [],
  blocks: [],
  services: [dinner],
  exceptions: [],
  turnMinutes: 15,
  occupancies: [],
  ...extra,
});
const candidate = (extra: Partial<Candidate> = {}): Candidate => ({
  date: D,
  time: '19:00',
  startsAt: at('19:00'),
  durationMinutes: 90,
  partySize: 18,
  channel: 'counter',
  requiredAttributes: [],
  ...extra,
});

describe('a table staff choose on purpose (DR-207)', () => {
  it('is refused without the override and accepted with it, as an override and a warning', () => {
    expect(validateSeat(world(), candidate(), '205').reasons).toEqual(['too-small']);
    const chosen = validateSeat(world(), candidate({ overrides: ['too-small'] }), '205');
    expect(chosen).toMatchObject({ ok: true, reasons: [], overridden: ['too-small'] });
    expect(chosen.warnings).toContain('too-small');
  });

  it('also takes a guest’s own online booking, at a table guests cannot book online', () => {
    const online = candidate({ channel: 'online' });
    expect(validateSeat(world(), online, '206').reasons).toEqual(['not-online', 'too-small']);
    expect(validateSeat(world(), { ...online, overrides: ['too-small'] }, '206').ok).toBe(true);
  });

  it('records no override when the table simply fits', () => {
    const fits = validateSeat(world(), candidate({ partySize: 10, overrides: ['too-small'] }), '205');
    expect(fits).toMatchObject({ ok: true, overridden: [] });
  });

  it('never takes a table in use', () => {
    const busy = world({
      occupancies: [{ reservationId: 'o1', seatId: '205', startsAt: at('18:00'), endsAt: at('20:00') }],
    });
    expect(validateSeat(busy, candidate({ overrides: ['too-small'] }), '205').reasons).toEqual(['occupied']);
  });

  it('is never proposed by the server', () => {
    const set = feasibleSet(world(), candidate({ overrides: ['too-small'] }));
    expect(rankSeats(set.feasible, 18).every((seat) => !seat.proposable)).toBe(true);
  });

  it('stays with the party while it does not grow, and is asked again when it does', () => {
    const keepSeat = { seatId: '205', partySize: 18 };
    expect(validateSeat(world(), candidate({ keepSeat }), '205')).toMatchObject({ ok: true, overridden: [] });
    expect(validateSeat(world(), candidate({ keepSeat, partySize: 19 }), '205').reasons).toEqual(['too-small']);
    expect(validateSeat(world(), candidate({ keepSeat }), '206').reasons).toEqual(['too-small']);
  });
});
