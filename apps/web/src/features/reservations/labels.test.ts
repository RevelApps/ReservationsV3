import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { bookingLabel, optionExpired, optionUntilFor } from './labels';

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

// ZC item 1: the status pill names a late cancellation; every other status keeps its own text.
const t = ((key: string) => key) as unknown as TFunction;

describe('bookingLabel', () => {
  it('names a late cancellation', () => {
    expect(bookingLabel(t, { bookingStatus: 'cancelled', cancelledLate: true })).toBe('res.booking.cancelledLate');
  });

  it('keeps the status text otherwise, also for an older answer without the flag', () => {
    expect(bookingLabel(t, { bookingStatus: 'cancelled', cancelledLate: false })).toBe('res.booking.cancelled');
    expect(bookingLabel(t, { bookingStatus: 'cancelled' })).toBe('res.booking.cancelled');
    expect(bookingLabel(t, { bookingStatus: 'confirmed', cancelledLate: true })).toBe('res.booking.confirmed');
  });
});
