import { describe, expect, it } from 'vitest';
import { ApiError } from '../../common/api-error';
import { resolveArrival } from './local-arrival';
import type { WeekService } from './service-rules';

// Block B09 acceptance 5 and 6 (ADR 0016), at the one entry point every
// write with a local time uses (reservations arrive in block B13).
const AMS = 'Europe/Amsterdam';
const night = (weekday: number, startTime: string, endTime: string): WeekService => ({
  id: `00000000-0000-7000-8000-00000000000${weekday}`,
  weekday,
  name: 'Nacht',
  startTime,
  endTime,
  capacity: { mode: 'inherit' },
  channels: { online: { mode: 'inherit' }, counter: { mode: 'inherit' } },
  sortOrder: 0,
  active: true,
  archived: false,
});
// Saturday 24 October 2026 22:00 until Sunday 04:00: runs past 03:00 on the autumn night.
const autumn = night(6, '22:00', '04:00');

function refusal(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('a requested arrival in the location’s zone', () => {
  it('02:30 on the last Sunday of March is refused as non-existent (acceptance 5)', () => {
    const error = refusal(() => resolveArrival({ date: '2026-03-29', time: '02:30' }, AMS, [], []));
    expect([error.status, error.code]).toEqual([422, 'nonexistent-local-time']);
    expect(error.details).toEqual([{ field: 'time', code: 'nonexistent-local-time' }]);
    // A chosen occurrence does not make it exist.
    expect(
      refusal(() => resolveArrival({ date: '2026-03-29', time: '02:30', occurrence: 'first' }, AMS, [], [])).code,
    ).toBe('nonexistent-local-time');
  });

  it('02:30 on the last Sunday of October needs an occurrence; both readings an hour apart, same business date (acceptance 6)', () => {
    const error = refusal(() => resolveArrival({ date: '2026-10-25', time: '02:30' }, AMS, [autumn], []));
    expect([error.status, error.code]).toEqual([422, 'ambiguous-local-time']);
    expect(error.options).toEqual([
      { occurrence: 'first', at: '2026-10-25T00:30:00.000Z', offsetMinutes: 120 },
      { occurrence: 'second', at: '2026-10-25T01:30:00.000Z', offsetMinutes: 60 },
    ]);
    const first = resolveArrival({ date: '2026-10-25', time: '02:30', occurrence: 'first' }, AMS, [autumn], []);
    const second = resolveArrival({ date: '2026-10-25', time: '02:30', occurrence: 'second' }, AMS, [autumn], []);
    expect(second.at.getTime() - first.at.getTime()).toBe(3_600_000);
    expect(first.businessDate).toBe('2026-10-24');
    expect(second.businessDate).toBe('2026-10-24');
    expect(first.service?.day.service.id).toBe(autumn.id);
  });

  it('an ordinary time resolves directly, with its service and business date', () => {
    const arrival = resolveArrival({ date: '2026-10-24', time: '23:00' }, AMS, [autumn], []);
    expect(arrival).toMatchObject({
      at: new Date('2026-10-24T21:00:00.000Z'),
      offsetMinutes: 120,
      businessDate: '2026-10-24',
    });
    const outside = resolveArrival({ date: '2026-10-24', time: '12:00' }, AMS, [autumn], []);
    expect(outside).toMatchObject({ businessDate: '2026-10-24', service: null });
  });

  it('names the field it was given', () => {
    expect(
      refusal(() => resolveArrival({ date: '2026-03-29', time: '02:15' }, AMS, [], [], { field: 'startTime' })).details,
    ).toEqual([{ field: 'startTime', code: 'nonexistent-local-time' }]);
  });
});
