import { describe, expect, it } from 'vitest';
import { guestIdChunks } from './dry-run.ts';
import type { RecordFacts, RowPlan } from './plan.ts';

// DR-194 (k), Codex delta on ba10e467, point 4: the dry run's persist reads the guests it points at in chunks, as
// its other guest lookups do (INSERT_CHUNK).
const record = (guestId: string | null, candidates: string[]) => ({
  facts: {
    group: { outcome: 'conflict', guestId: null, signals: [], candidates: candidates.map((id) => ({ guestId: id })) },
  } as unknown as RecordFacts,
  plan: { plan: { guest: { guestId, mergeGuestId: null } } } as unknown as RowPlan,
});

describe('the guests a dry run points at, in chunks', () => {
  it('more ids than a chunk: every id once, sorted, in chunks of at most 500', () => {
    const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
    const records = Array.from({ length: 1201 }, (_, n) => record(id(n), [id(n), id((n + 1) % 1201)]));
    const chunks = guestIdChunks(records);
    expect(chunks.map((c) => c.length)).toEqual([500, 500, 201]);
    const all = chunks.flat();
    expect(new Set(all).size).toBe(1201);
    expect(all).toEqual([...all].sort());
  });

  it('a smaller chunk size and no guests', () => {
    expect(guestIdChunks([record('b', []), record('a', ['c'])], 2)).toEqual([['a', 'b'], ['c']]);
    expect(guestIdChunks([record(null, [])])).toEqual([]);
  });
});
