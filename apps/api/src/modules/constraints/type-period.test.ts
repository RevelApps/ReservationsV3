import { describe, expect, it } from 'vitest';
import { typeReasons, type TypeRule } from './constraint-engine';

// DR-191 (K): the type's period in the one engine. Dates are the arrival's
// local date (YYYY-MM-DD), both ends inclusive; null or absent = no limit.

const rule = (period: Partial<TypeRule> = {}): TypeRule => ({ zoneIds: [], days: [], ...period });

describe('typeReasons with a period (DR-191 K)', () => {
  it('accepts both boundary days and refuses the day before and after', () => {
    const christmas = rule({ validFrom: '2026-12-25', validUntil: '2026-12-26' });
    expect(typeReasons(christmas, '2026-12-25', '19:00')).toEqual([]);
    expect(typeReasons(christmas, '2026-12-26', '19:00')).toEqual([]);
    expect(typeReasons(christmas, '2026-12-24', '19:00')).toEqual(['type-period']);
    expect(typeReasons(christmas, '2026-12-27', '19:00')).toEqual(['type-period']);
  });

  it('a period open on one side limits only the other side', () => {
    expect(typeReasons(rule({ validFrom: '2026-12-01', validUntil: null }), '2027-06-01', '19:00')).toEqual([]);
    expect(typeReasons(rule({ validFrom: '2026-12-01' }), '2026-11-30', '19:00')).toEqual(['type-period']);
    expect(typeReasons(rule({ validUntil: '2026-12-31' }), '2027-01-01', '19:00')).toEqual(['type-period']);
  });

  it('the day summer time ends counts as one local date, late arrivals included', () => {
    const dst = rule({ validFrom: '2026-10-25', validUntil: '2026-10-25' });
    for (const time of ['00:30', '02:30', '03:00', '23:59']) {
      expect(typeReasons(dst, '2026-10-25', time)).toEqual([]);
    }
    expect(typeReasons(dst, '2026-10-26', '00:30')).toEqual(['type-period']);
  });

  it('without a period the rule behaves as before', () => {
    expect(typeReasons(rule(), '2026-12-24', '19:00')).toEqual([]);
    const weekend = rule({ days: [{ weekday: 6, from: null, until: null }] });
    // 2026-12-24 is a Thursday.
    expect(typeReasons(weekend, '2026-12-24', '19:00')).toEqual(['type-day']);
    expect(typeReasons({ ...weekend, validFrom: null, validUntil: null }, '2026-12-24', '19:00')).toEqual(['type-day']);
  });
});
