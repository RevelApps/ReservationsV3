import { describe, expect, it } from 'vitest';
import { FIRST_TIMES, halfHourTimes, representativeTimes } from './BookingFlow';
import { weekLabel } from './DateRow';

// Block B37 widget redesign: the first screen shows a spread of times and a week row.
const quarter = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => {
    const minutes = from * 60 + i * 15;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  });

describe('representativeTimes', () => {
  it('keeps a short list whole', () => {
    const list = quarter(18, 5);
    expect(representativeTimes(list, null)).toEqual(list);
  });

  it('picks at most eight times, evenly spread, first and last included, in order', () => {
    const list = quarter(17, 19); // 17:00 … 21:30
    const shown = representativeTimes(list, null);
    expect(shown).toHaveLength(FIRST_TIMES);
    expect(shown[0]).toBe('17:00');
    expect(shown.at(-1)).toBe('21:30');
    expect([...shown].sort()).toEqual(shown);
    expect(new Set(shown).size).toBe(shown.length);
  });

  it("keeps the guest's own time in view, in place of the nearest pick", () => {
    const list = quarter(17, 19);
    const plain = representativeTimes(list, null);
    const missing = list.find((time) => !plain.includes(time))!;
    const shown = representativeTimes(list, missing);
    expect(shown).toHaveLength(FIRST_TIMES);
    expect(shown).toContain(missing);
    expect([...shown].sort()).toEqual(shown);
    // Only one pick changed.
    expect(shown.filter((time) => !plain.includes(time))).toEqual([missing]);
  });

  it('ignores a kept time that is no longer offered', () => {
    const list = quarter(17, 19);
    expect(representativeTimes(list, '23:59')).toEqual(representativeTimes(list, null));
  });
});

describe('halfHourTimes', () => {
  const slots = (times: string[], route = 'book') => times.map((time) => ({ time, occurrence: null, route }));

  it('shows whole and half hours only', () => {
    expect(halfHourTimes(slots(quarter(11, 9)), null).map((s) => s.time)).toEqual([
      '11:00',
      '11:30',
      '12:00',
      '12:30',
      '13:00',
    ]);
  });

  it('takes the next free time when the half hour itself is full', () => {
    expect(halfHourTimes(slots(['12:15', '12:30', '13:45']), null).map((s) => s.time)).toEqual([
      '12:15',
      '12:30',
      '13:45',
    ]);
  });

  it("keeps the guest's own time, and prefers a time to book over a request", () => {
    const list = slots(['12:00', '12:15', '12:30']);
    expect(halfHourTimes(list, list[1]!).map((s) => s.time)).toEqual(['12:15', '12:30']);
    expect(halfHourTimes([...slots(['12:00'], 'request'), ...slots(['12:15'])], null).map((s) => s.time)).toEqual([
      '12:15',
    ]);
  });
});

describe('weekLabel', () => {
  it('names one month with its year when the week stays inside it', () => {
    expect(weekLabel('2026-12-07', '2026-12-13', 'nl')).toBe('december 2026');
    expect(weekLabel('2026-12-07', '2026-12-13', 'en')).toBe('December 2026');
  });

  it('names both months and the year once across a month', () => {
    const label = weekLabel('2026-11-30', '2026-12-06', 'nl');
    expect(label).toMatch(/^nov.* – dec.* 2026$/);
    expect(label.match(/2026/g)).toHaveLength(1);
  });

  it('names both years across a new year', () => {
    const label = weekLabel('2026-12-28', '2027-01-03', 'en');
    expect(label).toContain('2026');
    expect(label).toContain('2027');
  });
});
