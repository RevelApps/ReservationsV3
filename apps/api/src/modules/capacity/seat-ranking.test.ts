import { describe, expect, it } from 'vitest';
import type { FeasibleSeat } from '../constraints/constraint-engine';
import { stateFor } from '../assignments/assignment.service';
import { rankSeats } from './capacity.service';

// Block B18: the placement rule exists once (prototype suggestSeats) and is
// shared by the server's own choice (block B15 chooseSeat), the staff list of
// valid seats and the walk-in options. A table "not proposed automatically"
// (DR-58) is listed for staff but never first.

const seat = (name: string, seats: number, extra: Partial<FeasibleSeat> = {}): FeasibleSeat => ({
  seatId: name,
  kind: 'table',
  zoneId: 'z',
  name,
  tableIds: [name],
  seats,
  minParty: 1,
  warnings: [],
  ...extra,
});

describe('rankSeats', () => {
  it('fewest spare seats, a table before a combination, no minimum warning first, then the engine order', () => {
    const ranked = rankSeats(
      [
        seat('K1', 4),
        seat('S1+S2', 4, { kind: 'combination' }),
        seat('B1', 2, { warnings: ['below-minimum'] }),
        seat('S1', 2),
        seat('S2', 2),
      ],
      2,
    );
    expect(ranked.map((s) => s.name)).toEqual(['S1', 'S2', 'B1', 'K1', 'S1+S2']);
    expect(ranked.every((s) => s.proposable)).toBe(true);
  });

  it('a table excluded from suggestions comes after every proposable seat, however well it fits', () => {
    const ranked = rankSeats([seat('K1', 4), seat('X1', 2, { warnings: ['excluded'] })], 2);
    expect(ranked.map((s) => [s.name, s.proposable])).toEqual([
      ['K1', true],
      ['X1', false],
    ]);
  });

  it('nothing feasible is an empty ranking', () => {
    expect(rankSeats([], 4)).toEqual([]);
  });
});

describe('provisional or final (DR-71 a)', () => {
  it('only a table the server chose is provisional', () => {
    expect(stateFor('engine')).toBe('provisional');
    for (const origin of ['staff', 'optimizer', 'import', 'pos'] as const) expect(stateFor(origin)).toBe('final');
  });
});
