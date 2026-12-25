import { describe, expect, it } from 'vitest';
import { floor as theFloor, K1, K2, reservation, S1, ZONE_KAMER } from '../../test/reservation-fixtures';
import { seatIndex } from './model';
import { fitOn } from './table-move';

// Moving a booking to another table (owner of De Koncurrent, 2026-12-24): what a table says before the drop.
const floor = theFloor();
const seats = seatIndex(floor);
const at = (id: number, seatId: string | null, extra: Parameters<typeof reservation>[1] = {}) =>
  reservation(id, { seatId, zoneId: ZONE_KAMER, partySize: 2, ...extra });
const fit = (r: ReturnType<typeof at>, tableId: string, rows: ReturnType<typeof at>[], turnMinutes = 0) =>
  fitOn(r, tableId, { rows, floor, seats, turnMinutes });
const later = (r: ReturnType<typeof at>, minutes: number) => ({
  ...r,
  startAt: new Date(Date.parse(r.startAt) + minutes * 60_000).toISOString(),
});

describe('fitOn', () => {
  it('knows its own table and a free one', () => {
    const a = at(1, K1);
    expect(fit(a, K1, [a]).kind).toBe('own');
    expect(fit(a, K2, [a]).kind).toBe('free');
  });

  it('refuses a party that is too large, with the number of seats', () => {
    const a = at(1, K1, { partySize: 4 });
    expect(fit(a, S1, [a])).toEqual({ kind: 'no', why: 'max', count: 2 });
  });

  it('refuses a party below the smallest the table takes', () => {
    const a = at(1, K1);
    const strict = { ...floor, tables: floor.tables.map((x) => (x.id === K2 ? { ...x, minParty: 3 } : x)) };
    expect(fitOn(a, K2, { rows: [a], floor: strict, seats, turnMinutes: 0 })).toEqual({
      kind: 'no',
      why: 'min',
      count: 3,
    });
  });

  it('offers a swap with the one booking there, not with two and not with a locked one', () => {
    const a = at(1, K1);
    const b = at(2, K2);
    expect(fit(a, K2, [a, b])).toEqual({ kind: 'swap', other: b });
    const c = later(at(3, K2), 30);
    expect(fit(a, K2, [a, b, c])).toEqual({ kind: 'no', why: 'taken' });
    const locked = { ...b, assignment: { ...b.assignment!, locked: true } };
    expect(fit(a, K2, [a, locked])).toEqual({ kind: 'no', why: 'taken' });
  });

  it('a booking without a table cannot swap, only take a free table', () => {
    const a = at(1, null);
    const b = at(2, K2);
    expect(fit(a, K2, [a, b])).toEqual({ kind: 'no', why: 'taken' });
    expect(fit(a, K1, [a, b]).kind).toBe('free');
  });

  it('offers no swap when the other would clash on the table it gets', () => {
    const a = at(1, K1);
    const after = later(at(3, K1), a.durationMinutes);
    const b = later(at(2, K2), 60);
    expect(fit(a, K2, [a, after, b])).toEqual({ kind: 'no', why: 'taken' });
  });

  it('counts the turn time, and leaves out who is gone or cancelled', () => {
    const a = at(1, K1);
    const next = later(at(2, K2), a.durationMinutes);
    expect(fit(a, K2, [a, next]).kind).toBe('free');
    expect(fit(a, K2, [a, next], 15).kind).toBe('swap');
    expect(fit(a, K2, [a, { ...at(3, K2), visitStatus: 'done' }]).kind).toBe('free');
    expect(fit(a, K2, [a, { ...at(3, K2), bookingStatus: 'cancelled' }]).kind).toBe('free');
  });

  it('lets who may overbook put a party on a table that is too small, never on a taken one (DR-207)', () => {
    const a = at(1, K1, { partySize: 4 });
    const on = (rows: ReturnType<typeof at>[]) => fitOn(a, S1, { rows, floor, seats, turnMinutes: 0, flexible: true });
    expect(on([a])).toEqual({ kind: 'small', count: 2 });
    expect(on([a, at(2, S1)])).toEqual({ kind: 'no', why: 'taken' });
    const strict = { ...floor, tables: floor.tables.map((x) => (x.id === K2 ? { ...x, minParty: 6 } : x)) };
    expect(fitOn(a, K2, { rows: [a], floor: strict, seats, turnMinutes: 0, flexible: true }).kind).toBe('free');
  });
});
