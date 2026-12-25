import type { FloorPlan } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { textOn } from '../reservations/block-colour';
import { bandColour, chairsOf, drawTables } from './plan-drawing';

// FEAT-041 (DR-208): where a table of the till's board comes on the screen, and its size.

const table = (tableId: string, left: number, top: number, extra: Partial<FloorPlan['tables'][number]> = {}) => ({
  tableId,
  left,
  top,
  width: 100,
  height: 100,
  shape: 'square' as const,
  turned: false,
  ...extra,
});
const plan = (tables: FloorPlan['tables']): FloorPlan => ({
  id: 'p',
  name: 'Zaal',
  sortOrder: 0,
  backgroundColour: null,
  tables,
  objects: [],
});
const FULL = { width: 1410, height: 950 };
const seats = new Map([
  ['a', 2],
  ['b', 2],
  ['long', 8],
]);

describe('drawTables', () => {
  it('puts the middle of the box of the till in the same place of the room', () => {
    const [a] = drawTables(plan([table('a', 655, 425)]), seats, FULL);
    expect([a!.left, a!.top]).toEqual([705, 475]);
    const [half] = drawTables(plan([table('a', 655, 425)]), seats, { width: 705, height: 475 });
    expect([half!.left, half!.top]).toEqual([353, 238]);
  });

  it('keeps a table at the edge whole inside the room', () => {
    const drawn = drawTables(plan([table('a', -60, -60), table('b', 1400, 940)]), seats, FULL);
    for (const x of drawn) {
      expect(x.left - x.width / 2).toBeGreaterThanOrEqual(-1);
      expect(x.top - x.height / 2).toBeGreaterThanOrEqual(-1);
      expect(x.left + x.width / 2).toBeLessThanOrEqual(FULL.width + 1);
      // Below it hangs the time of who comes next.
      expect(x.top + x.height / 2).toBeLessThanOrEqual(FULL.height - 23);
    }
  });

  it('makes tables as large as the room allows, smaller when they stand close', () => {
    const apart = drawTables(plan([table('a', 200, 200), table('b', 900, 200)]), seats, FULL);
    const close = drawTables(plan([table('a', 200, 200), table('b', 290, 200)]), seats, FULL);
    expect(close[0]!.width).toBeLessThan(apart[0]!.width);
    expect(close[1]!.left - close[0]!.left).toBeGreaterThan(close[0]!.width);
  });

  it('lets a crowded corner shrink only the tables that stand there', () => {
    const drawn = drawTables(plan([table('a', 200, 200), table('b', 290, 200), table('long', 900, 600)]), seats, FULL);
    const alone = drawTables(plan([table('long', 900, 600)]), seats, FULL);
    expect(drawn[2]!.width).toBe(alone[0]!.width);
  });

  it('turns a long table, and scales one the venue made larger', () => {
    const [lies] = drawTables(plan([table('long', 600, 400)]), seats, FULL);
    const [stands] = drawTables(plan([table('long', 600, 400, { turned: true })]), seats, FULL);
    expect([stands!.width, stands!.height]).toEqual([lies!.height, lies!.width]);
    const [large] = drawTables(plan([table('long', 600, 400, { width: 150 })]), seats, FULL);
    expect(large!.width / lies!.width).toBeCloseTo(1.5, 1);
  });

  it('draws nothing before the size of the room is known', () => {
    expect(drawTables(plan([table('a', 0, 0)]), seats, { width: 0, height: 0 })).toEqual([]);
  });
});

describe('bandColour', () => {
  it('keeps a colour white text reads well on, and darkens the others', () => {
    expect(bandColour('#631bb7')).toBe('#631bb7');
    // An odd value must never keep the screen busy: every step is darker, and black ends it.
    for (const light of ['#1e7fb8', '#b87b1e', '#ffffff', '#91911e', '#fff', '', 'red', '#ffffff80', '#zzffzz'])
      expect(textOn(bandColour(light))).toBe('#FFFFFF');
  });
});

describe('chairsOf', () => {
  it('gives every seat a chair, on two sides or around', () => {
    expect(chairsOf(5, false, true).filter((c) => c.y === 0)).toHaveLength(3);
    expect(chairsOf(5, false, true).filter((c) => c.y === 100)).toHaveLength(2);
    expect(chairsOf(2, false, false).map((c) => c.x)).toEqual([0, 100]);
    expect(chairsOf(6, true, true)).toHaveLength(6);
  });
});
