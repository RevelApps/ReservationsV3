import { describe, expect, it } from 'vitest';
import type { ReportRow } from './report-rules';
import { guestsByTime, todayFigures } from './today-rules';

// FEAT-014 item 4, FEAT-017 (DR-154): the Today figures and guests through the day.

const row = (over: Partial<ReportRow>): ReportRow => ({
  businessDate: '2026-12-03',
  localDate: '2026-12-03',
  localTime: '18:00',
  // 18:00 in Amsterdam (UTC+1 in December).
  startAt: new Date('2026-12-03T17:00:00Z'),
  partySize: 2,
  durationMinutes: 90,
  bookingStatus: 'confirmed',
  visitStatus: 'expected',
  seatedAt: null,
  leftAt: null,
  source: 'phone',
  guestId: null,
  tableIds: [],
  ...over,
});

describe('todayFigures', () => {
  it('counts live reservations and their guests, and no-shows apart; cancellations not at all', () => {
    const rows = [
      row({ partySize: 4 }),
      row({ bookingStatus: 'request', partySize: 2 }),
      row({ bookingStatus: 'cancelled', partySize: 6 }),
      row({ bookingStatus: 'no_show', partySize: 3 }),
      row({ businessDate: '2026-11-26', partySize: 8 }),
    ];
    expect(todayFigures(rows, '2026-12-03', 0.5)).toEqual({ reservations: 2, guests: 6, occupancy: 0.5, noShows: 1 });
  });

  it('is null for a day without any reservation, so the comparison is hidden (AC-4)', () => {
    expect(todayFigures([row({})], '2026-11-26', null)).toBeNull();
  });
});

describe('guestsByTime', () => {
  it('lists guests at the table every half hour on the wall clock, from the first arrival to the last departure', () => {
    const rows = [
      row({ partySize: 2 }),
      row({ startAt: new Date('2026-12-03T17:30:00Z'), localTime: '18:30', partySize: 4, durationMinutes: 60 }),
      row({ bookingStatus: 'cancelled', partySize: 10 }),
    ];
    expect(guestsByTime(rows, '2026-12-03', 'Europe/Amsterdam')).toEqual([
      { time: '18:00', guests: 2 },
      { time: '18:30', guests: 6 },
      { time: '19:00', guests: 6 },
    ]);
  });

  it('is empty without live reservations', () => {
    expect(guestsByTime([row({ bookingStatus: 'cancelled' })], '2026-12-03', 'Europe/Amsterdam')).toEqual([]);
  });
});
