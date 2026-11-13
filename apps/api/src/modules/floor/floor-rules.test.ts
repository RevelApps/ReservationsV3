import { describe, expect, it } from 'vitest';
import { hardAttributes, isBlocked, isSeatBlocked, meetsRequirements, occupiedTables } from './floor-rules';

// Block B10 acceptance 3 and 4 at the rules every later block reads.
const combos = [{ id: 'c1', tableIds: ['t1', 't2', 't3'] }];
const at = (iso: string) => new Date(iso);

describe('occupied tables (CAP-003; acceptance 3)', () => {
  it('a combination occupies all of its tables, a table only itself', () => {
    expect(occupiedTables('c1', combos)).toEqual(['t1', 't2', 't3']);
    expect(occupiedTables('t4', combos)).toEqual(['t4']);
  });
});

describe('table blocks (OPT-012; acceptance 4)', () => {
  const blocks = [{ tableId: 't2', startsAt: at('2026-09-22T15:00:00Z'), endsAt: at('2026-09-22T18:00:00Z') }];

  it('a block covers [start, end): touching periods are free', () => {
    expect(isBlocked('t2', at('2026-09-22T17:00:00Z'), at('2026-09-22T19:00:00Z'), blocks)).toBe(true);
    expect(isBlocked('t2', at('2026-09-22T18:00:00Z'), at('2026-09-22T19:00:00Z'), blocks)).toBe(false);
    expect(isBlocked('t2', at('2026-09-22T13:00:00Z'), at('2026-09-22T15:00:00Z'), blocks)).toBe(false);
    expect(isBlocked('t1', at('2026-09-22T16:00:00Z'), at('2026-09-22T17:00:00Z'), blocks)).toBe(false);
  });

  it('a combination is blocked when one of its tables is', () => {
    expect(isSeatBlocked('c1', at('2026-09-22T16:00:00Z'), at('2026-09-22T17:00:00Z'), combos, blocks)).toBe(true);
    expect(isSeatBlocked('t1', at('2026-09-22T16:00:00Z'), at('2026-09-22T17:00:00Z'), combos, blocks)).toBe(false);
  });
});

describe('table attributes (TABLE-009)', () => {
  it('wheelchair is a hard requirement; window and quiet are preferences', () => {
    expect(hardAttributes(['window', 'wheelchair', 'quiet'])).toEqual(['wheelchair']);
    expect(meetsRequirements(['window'], ['wheelchair'])).toBe(false);
    expect(meetsRequirements(['wheelchair'], ['wheelchair', 'window'])).toBe(true);
    expect(meetsRequirements([], ['window', 'quiet'])).toBe(true);
  });
});
