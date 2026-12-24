import type { FeasibleSeat } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { DUO, floor, K1, K2, reservation, S1, S2, ZONE_KAMER, ZONE_SERRE } from '../../test/reservation-fixtures';
import { seatIndex } from '../reservations/model';
import { periodRange, sortWorkList, tableStates } from './model';
import { suggestion } from './queries';

// Block B18: the pure rules of the work list and the floor overview
// (prototype twLijst, twVoorstel, SCR.floor / tableState).

describe('work list periods and sorting', () => {
  it('today, tomorrow and the next 7 days (today included) as business-date ranges', () => {
    expect(periodRange('today', '2026-10-25')).toEqual({ from: '2026-10-25', to: '2026-10-25' });
    expect(periodRange('tomorrow', '2026-10-25')).toEqual({ from: '2026-10-26', to: '2026-10-26' });
    expect(periodRange('week', '2026-10-28')).toEqual({ from: '2026-10-28', to: '2026-11-03' });
  });

  it('sorts by arrival, by zone then arrival, or by party size (largest first) then arrival', () => {
    const rows = [
      reservation(1, { time: '20:00', partySize: 2, zoneId: ZONE_SERRE }),
      reservation(2, { time: '18:00', partySize: 6, zoneId: ZONE_KAMER }),
      reservation(3, { time: '19:00', partySize: 6, zoneId: ZONE_SERRE }),
    ];
    const zone = (id: string) => (id === ZONE_KAMER ? 'Kamer' : 'Serre');
    const ids = (sort: 'arrival' | 'zone' | 'party') => sortWorkList(rows, sort, zone, 'nl').map((r) => r.id);
    expect(ids('arrival')).toEqual([rows[1]!.id, rows[2]!.id, rows[0]!.id]);
    expect(ids('zone')).toEqual([rows[1]!.id, rows[2]!.id, rows[0]!.id]);
    expect(ids('party')).toEqual([rows[1]!.id, rows[2]!.id, rows[0]!.id]);
    expect(sortWorkList(rows, 'zone', (id) => (id === ZONE_KAMER ? 'Zaal' : 'Achter'), 'nl').map((r) => r.id)).toEqual([
      rows[2]!.id,
      rows[0]!.id,
      rows[1]!.id,
    ]);
  });
});

describe('the one-click suggestion', () => {
  const seat = (id: string, zoneId: string, extra: Partial<FeasibleSeat> = {}): FeasibleSeat => ({
    type: 'table',
    id,
    label: id,
    zoneId,
    seats: 2,
    spare: 0,
    excluded: false,
    belowMinimum: false,
    best: false,
    ...extra,
  });

  it("the best seat in the booking's own zone, else the best anywhere; never one not proposed automatically", () => {
    const items = [seat(K1, ZONE_KAMER, { best: true }), seat(S1, ZONE_SERRE), seat(S2, ZONE_SERRE)];
    expect(suggestion(items, ZONE_SERRE)?.id).toBe(S1);
    expect(suggestion(items, ZONE_KAMER)?.id).toBe(K1);
    expect(suggestion([seat(S1, ZONE_SERRE, { excluded: true }), seat(K1, ZONE_KAMER)], ZONE_SERRE)?.id).toBe(K1);
    expect(suggestion([seat(S1, ZONE_SERRE, { excluded: true })], ZONE_SERRE)).toBeNull();
    expect(suggestion([], ZONE_SERRE)).toBeNull();
  });
});

describe('the floor overview per table', () => {
  const plan = floor();
  const seats = seatIndex(plan);
  const at = (time: string) => Date.parse(`2026-09-22T${time}:00+02:00`);

  it('a party at the table occupies it — every table of a combination — and the next booking follows', () => {
    const rows = [
      reservation(1, { time: '18:00', seatId: DUO, visitStatus: 'seated' }),
      reservation(2, { time: '20:30', seatId: S1 }),
      reservation(3, { time: '19:00', seatId: K1, bookingStatus: 'cancelled' }),
    ];
    const serre = tableStates(plan, ZONE_SERRE, rows, seats, at('19:00'));
    expect(serre.map((s) => [s.table.label, s.current?.id ?? null, s.next?.id ?? null, s.minutesToNext])).toEqual([
      ['S1', rows[0]!.id, rows[1]!.id, 90],
      ['S2', rows[0]!.id, null, null],
    ]);
    const kamer = tableStates(plan, ZONE_KAMER, rows, seats, at('19:00'));
    expect(kamer.map((s) => [s.table.label, s.current, s.next])).toEqual([
      ['K1', null, null],
      ['K2', null, null],
    ]);
  });

  it('a booking that has not arrived yet holds its table until its planned end; a request holds its table too', () => {
    const rows = [
      reservation(1, { time: '18:30', seatId: K2 }),
      reservation(2, { time: '18:45', seatId: K1, bookingStatus: 'request' }),
    ];
    const [k1, k2] = tableStates(plan, ZONE_KAMER, rows, seats, at('19:00'));
    expect(k1).toMatchObject({ current: null, expected: { id: rows[1]!.id } });
    expect(k2).toMatchObject({ current: null, expected: { id: rows[0]!.id }, next: null });
    expect(tableStates(plan, ZONE_KAMER, rows, seats, at('18:00'))[1]).toMatchObject({
      expected: null,
      next: { id: rows[0]!.id },
      minutesToNext: 30,
    });
    expect(tableStates(plan, ZONE_KAMER, rows, seats, at('20:30'))[1]).toMatchObject({ expected: null, next: null });
  });

  it('at a later hour, who sits there now holds the table only until the planned end', () => {
    const rows = [reservation(1, { time: '18:00', seatId: K1, visitStatus: 'seated' })];
    expect(tableStates(plan, ZONE_KAMER, rows, seats, at('22:00'))[0]!.current?.id).toBe(rows[0]!.id);
    expect(tableStates(plan, ZONE_KAMER, rows, seats, at('22:00'), false)[0]!.current).toBeNull();
  });

  it('a table blocked now carries its block; before or after it does not (DR-191 (T))', () => {
    const blocked = {
      ...plan,
      blocks: [
        {
          id: '0192f0a0-0000-7000-8000-000000009901',
          locationId: plan.locationId,
          tableId: K1,
          startsAt: new Date(at('18:00')).toISOString(),
          endsAt: new Date(at('20:00')).toISOString(),
          localFrom: { date: plan.date, time: '18:00' },
          localUntil: { date: plan.date, time: '20:00' },
          reason: 'maintenance' as const,
          note: null,
          createdBy: null,
          version: 1,
          createdAt: '2026-09-20T10:00:00.000Z',
          updatedAt: '2026-09-20T10:00:00.000Z',
        },
      ],
    };
    const [k1, k2] = tableStates(blocked, ZONE_KAMER, [], seats, at('19:00'));
    expect(k1!.block?.reason).toBe('maintenance');
    expect(k2!.block).toBeNull();
    expect(tableStates(blocked, ZONE_KAMER, [], seats, at('20:00'))[0]!.block).toBeNull();
    expect(tableStates(blocked, ZONE_KAMER, [], seats, at('17:59'))[0]!.block).toBeNull();
  });

  it('nothing without a floor', () => {
    expect(tableStates(undefined, ZONE_KAMER, [], seats, at('19:00'))).toEqual([]);
  });
});
