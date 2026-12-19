import { describe, expect, it } from 'vitest';
import { optionExpired, optionUntilFor } from './labels';

// ZC item 2: a week of option, never past the arrival; expired once the moment has passed.
const now = Date.parse('2026-09-20T10:00:00.000Z');

describe('option helpers', () => {
  it('a week from now, or the arrival when that comes first', () => {
    expect(optionUntilFor({ startAt: '2026-10-20T17:00:00.000Z' }, now)).toBe('2026-09-27T10:00:00.000Z');
    expect(optionUntilFor({ startAt: '2026-09-22T17:00:00.000Z' }, now)).toBe('2026-09-22T17:00:00.000Z');
  });

  it('expired only once the moment has passed', () => {
    expect(optionExpired({ optionUntil: null }, now)).toBe(false);
    expect(optionExpired({ optionUntil: undefined }, now)).toBe(false);
    expect(optionExpired({ optionUntil: '2026-09-20T10:00:01.000Z' }, now)).toBe(false);
    expect(optionExpired({ optionUntil: '2026-09-20T10:00:00.000Z' }, now)).toBe(true);
  });
});
