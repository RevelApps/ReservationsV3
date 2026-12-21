import { describe, expect, it } from 'vitest';
import { OpeningHours, OpeningHoursBlock, overlappingOpeningHours, UpdateLocationRequest } from './location.ts';

// DR-191 (2): opening hours shown to guests — several blocks a day, a block
// may run past midnight, no block overlaps another (within a day or across
// midnight).

const b = (weekday: number, opens: string, closes: string) => ({
  weekday,
  opens,
  closes,
  closesNextDay: closes <= opens,
});

describe('opening hours (DR-191 (2))', () => {
  it('takes several blocks a day, a block past midnight and a whole day', () => {
    const week = [b(5, '12:00', '15:00'), b(5, '18:00', '23:00'), b(5, '23:00', '04:00'), b(6, '00:00', '00:00')];
    // Friday 23:00–04:00 runs into Saturday's whole day: refused, the whole day starts at midnight.
    expect(overlappingOpeningHours(week)).toEqual([3]);
    expect(overlappingOpeningHours(week.slice(0, 3))).toEqual([]);
    expect(OpeningHours.safeParse(week.slice(0, 3)).success).toBe(true);
  });

  it('touching blocks do not overlap; overlapping ones on one day do', () => {
    expect(overlappingOpeningHours([b(1, '12:00', '15:00'), b(1, '15:00', '18:00')])).toEqual([]);
    expect(overlappingOpeningHours([b(1, '12:00', '16:00'), b(1, '15:00', '18:00')])).toEqual([1]);
    expect(overlappingOpeningHours([b(2, '10:00', '22:00'), b(2, '12:00', '14:00')])).toEqual([1]);
  });

  it('a block past midnight collides with the next day’s early block, Sunday night with Monday', () => {
    expect(overlappingOpeningHours([b(3, '22:00', '03:00'), b(4, '02:00', '10:00')])).toEqual([1]);
    expect(overlappingOpeningHours([b(3, '22:00', '03:00'), b(4, '03:00', '10:00')])).toEqual([]);
    expect(overlappingOpeningHours([b(7, '22:00', '02:00'), b(1, '01:00', '05:00')])).toEqual([1]);
  });

  it('refuses an overlap, a wrong next-day flag and more than five blocks a day with their codes', () => {
    const codes = (value: unknown) => {
      const result = OpeningHours.safeParse(value);
      return result.success ? [] : result.error.issues.map((issue) => issue.message);
    };
    expect(codes([b(1, '12:00', '16:00'), b(1, '15:00', '18:00')])).toEqual(['OPENING_HOURS_OVERLAP']);
    expect(
      OpeningHoursBlock.safeParse({ weekday: 1, opens: '22:00', closes: '02:00', closesNextDay: false }).success,
    ).toBe(false);
    const six = ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00'].map((t, i) =>
      b(1, t, ['09:00', '11:00', '13:00', '15:00', '17:00', '19:00'][i]!),
    );
    expect(codes(six)).toEqual(['OPENING_HOURS_TOO_MANY']);
    expect(OpeningHoursBlock.safeParse(b(8, '12:00', '13:00')).success).toBe(false);
    expect(OpeningHoursBlock.safeParse(b(1, '24:00', '13:00')).success).toBe(false);
  });

  it('is optional on update: left out keeps the stored week', () => {
    const body = {
      name: 'Zaak',
      slug: 'zaak',
      publicSlug: 'pub-zaak',
      timezone: 'Europe/Amsterdam',
      address: { town: 'Utrecht', country: 'NL' },
      version: 1,
    };
    expect(UpdateLocationRequest.parse(body).openingHours).toBeUndefined();
  });
});
