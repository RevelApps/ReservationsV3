import { describe, expect, it } from 'vitest';
import {
  addDays,
  boundaryInstant,
  daysBetween,
  isLocalDate,
  isTimeZone,
  localDateAt,
  minutesOf,
  offsetMinutesAt,
  possibleInstants,
  resolveLocal,
  timeOf,
  toLocal,
  weekdayOf,
} from './time.ts';

// Block B09; ADR 0016. 2026: summer time in Europe/Amsterdam starts on
// Sunday 29 March (02:00 → 03:00) and ends on Sunday 25 October (03:00 → 02:00).
const AMS = 'Europe/Amsterdam';

describe('plain dates and times (zone-free)', () => {
  it('validates dates, adds days across months, years and leap days', () => {
    expect(isLocalDate('2026-02-29')).toBe(false);
    expect(isLocalDate('2028-02-29')).toBe(true);
    expect(isLocalDate('2026-13-01')).toBe(false);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
  });

  it('knows the ISO weekday (1 = Monday, 7 = Sunday)', () => {
    expect(weekdayOf('2026-09-26')).toBe(6);
    expect(weekdayOf('2026-09-27')).toBe(7);
    expect(weekdayOf('2026-09-28')).toBe(1);
  });

  it('converts HH:MM and minutes', () => {
    expect(minutesOf('00:30')).toBe(30);
    expect(minutesOf('23:59')).toBe(1439);
    expect(timeOf(1440 + 90)).toBe('01:30');
    expect(() => minutesOf('24:00')).toThrow(RangeError);
    expect(() => minutesOf('7:00')).toThrow(RangeError);
  });
});

describe('local time in a zone (ADR 0016)', () => {
  it('an ordinary time has exactly one instant', () => {
    const winter = resolveLocal('2026-01-15', '19:00', AMS);
    expect(winter).toEqual({ kind: 'ok', instant: new Date('2026-01-15T18:00:00Z'), offsetMinutes: 60 });
    const summer = resolveLocal('2026-07-15', '19:00', AMS);
    expect(summer).toEqual({ kind: 'ok', instant: new Date('2026-07-15T17:00:00Z'), offsetMinutes: 120 });
  });

  it('02:30 on the last Sunday of March does not exist in Amsterdam (acceptance 5)', () => {
    expect(resolveLocal('2026-03-29', '02:30', AMS)).toEqual({ kind: 'nonexistent' });
    expect(resolveLocal('2026-03-29', '02:30', AMS, 'first')).toEqual({ kind: 'nonexistent' });
    expect(possibleInstants('2026-03-29', '02:00', AMS)).toEqual([]);
    // Either side of the gap is fine.
    expect(resolveLocal('2026-03-29', '01:59', AMS)).toMatchObject({ kind: 'ok', offsetMinutes: 60 });
    expect(resolveLocal('2026-03-29', '03:00', AMS)).toMatchObject({
      kind: 'ok',
      instant: new Date('2026-03-29T01:00:00Z'),
      offsetMinutes: 120,
    });
  });

  it('02:30 on the last Sunday of October occurs twice: refused without a choice, both options one hour apart (acceptance 6)', () => {
    const ambiguous = resolveLocal('2026-10-25', '02:30', AMS);
    expect(ambiguous).toEqual({
      kind: 'ambiguous',
      options: [
        { occurrence: 'first', instant: new Date('2026-10-25T00:30:00Z'), offsetMinutes: 120 },
        { occurrence: 'second', instant: new Date('2026-10-25T01:30:00Z'), offsetMinutes: 60 },
      ],
    });
    const first = resolveLocal('2026-10-25', '02:30', AMS, 'first');
    const second = resolveLocal('2026-10-25', '02:30', AMS, 'second');
    expect(first.kind === 'ok' && second.kind === 'ok').toBe(true);
    if (first.kind === 'ok' && second.kind === 'ok') {
      expect(second.instant.getTime() - first.instant.getTime()).toBe(3_600_000);
      // Both read back as the same wall clock, on the same date.
      expect(toLocal(first.instant, AMS)).toEqual({ date: '2026-10-25', time: '02:30', offsetMinutes: 120 });
      expect(toLocal(second.instant, AMS)).toEqual({ date: '2026-10-25', time: '02:30', offsetMinutes: 60 });
    }
    // 03:00 is after the repeat: once.
    expect(resolveLocal('2026-10-25', '03:00', AMS)).toMatchObject({ kind: 'ok', offsetMinutes: 60 });
  });

  it('works for other zones, including the southern hemisphere and zones without summer time', () => {
    // New York 2026: spring 8 March, autumn 1 November.
    expect(resolveLocal('2026-03-08', '02:30', 'America/New_York')).toEqual({ kind: 'nonexistent' });
    expect(resolveLocal('2026-11-01', '01:30', 'America/New_York').kind).toBe('ambiguous');
    // Sydney: summer time ends on Sunday 5 April 2026 (03:00 → 02:00).
    expect(resolveLocal('2026-04-05', '02:30', 'Australia/Sydney').kind).toBe('ambiguous');
    expect(resolveLocal('2026-03-29', '02:30', 'Asia/Tokyo')).toEqual({
      kind: 'ok',
      instant: new Date('2026-03-28T17:30:00Z'),
      offsetMinutes: 540,
    });
    expect(offsetMinutesAt(new Date('2026-06-01T00:00:00Z'), 'Asia/Kolkata')).toBe(330);
  });

  it('the same instant shows each location’s own local time (acceptance 7)', () => {
    const instant = new Date('2026-09-26T17:00:00Z');
    expect(toLocal(instant, AMS)).toMatchObject({ date: '2026-09-26', time: '19:00' });
    expect(toLocal(instant, 'Europe/London')).toMatchObject({ date: '2026-09-26', time: '18:00' });
    expect(toLocal(instant, 'America/New_York')).toMatchObject({ date: '2026-09-26', time: '13:00' });
    expect(localDateAt(new Date('2026-09-26T23:30:00Z'), AMS)).toBe('2026-09-27');
  });

  it('a configured boundary in the gap moves past it; a repeated one takes its first occurrence', () => {
    expect(boundaryInstant('2026-03-29', '02:30', AMS)).toEqual(new Date('2026-03-29T01:30:00Z'));
    expect(boundaryInstant('2026-10-25', '02:30', AMS)).toEqual(new Date('2026-10-25T00:30:00Z'));
  });

  it('knows which zone names exist', () => {
    expect(isTimeZone(AMS)).toBe(true);
    expect(isTimeZone('Mars/Olympus_Mons')).toBe(false);
  });
});
