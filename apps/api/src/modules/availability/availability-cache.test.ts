import { describe, expect, it } from 'vitest';
import { AvailabilityCache } from './availability-cache';

// Block B14: the cache answers only while the fingerprint is unchanged, and stays bounded.

describe('availability cache', () => {
  it('returns an entry only for the same fingerprint, and drops it once the fingerprint changed', () => {
    const cache = new AvailabilityCache();
    cache.set('k', 'v1', { slots: 1 });
    expect(cache.get('k', 'v1')).toEqual({ slots: 1 });
    expect(cache.get('k', 'v2')).toBeUndefined();
    expect(cache.get('k', 'v1')).toBeUndefined();
  });

  it('keeps at most its maximum, dropping the oldest first', () => {
    const cache = new AvailabilityCache();
    cache.maxEntries = 2;
    cache.set('a', 'f', 1);
    cache.set('b', 'f', 2);
    cache.set('c', 'f', 3);
    expect(cache.size).toBe(2);
    expect(cache.get('a', 'f')).toBeUndefined();
    expect(cache.get('c', 'f')).toBe(3);
  });
});
