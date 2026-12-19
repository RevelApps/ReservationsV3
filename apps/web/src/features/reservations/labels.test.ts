import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { bookingLabel } from './labels';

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
