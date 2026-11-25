import { describe, expect, it } from 'vitest';
import {
  addDays,
  businessDate,
  formatBusinessDate,
  formatBusinessDateShort,
  formatMoney,
  formatTime,
  isBusinessDate,
} from './format';

describe('dates and amounts (block B16; ADR 0016)', () => {
  it('takes the business date in the location’s zone, not the browser’s', () => {
    const lateEvening = new Date('2026-11-13T23:30:00Z');
    expect(businessDate(lateEvening, 'Europe/Amsterdam')).toBe('2026-11-14');
    expect(businessDate(lateEvening, 'America/New_York')).toBe('2026-11-13');
  });

  it('adds days across month ends and DST changes', () => {
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('accepts only real calendar dates', () => {
    expect(isBusinessDate('2026-02-28')).toBe(true);
    expect(isBusinessDate('2026-02-30')).toBe(false);
    expect(isBusinessDate('19-09-2026')).toBe(false);
    expect(isBusinessDate(null)).toBe(false);
  });

  it('formats in Dutch and English', () => {
    expect(formatBusinessDate('2026-09-19', 'nl')).toBe('zaterdag 19 september 2026');
    expect(formatBusinessDate('2026-09-19', 'en')).toBe('Saturday, 19 September 2026');
    expect(formatBusinessDateShort('2026-11-26', 'nl', '2026-11-25')).toBe('do 26 nov');
    expect(formatBusinessDateShort('2027-01-02', 'nl', '2026-11-25')).toBe('za 2 jan 2027');
    expect(formatBusinessDateShort('2026-11-26', 'en', '2026-11-25')).toMatch(/^Thu,? 26 Nov$/);
    expect(formatTime('2026-09-19T18:30:00Z', 'nl', 'Europe/Amsterdam')).toBe('20:30');
    expect(formatMoney(1250, 'EUR', 'nl').replace(/\s/g, ' ')).toBe('€ 12,50');
    expect(formatMoney(1250, 'EUR', 'en')).toBe('€12.50');
  });
});
