import type { DayAvailability } from '@guestit/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { attemptHeaders, BookingAttemptsService, measuredLocations, safeCode } from './booking-attempts.service';

const LOC = '11111111-1111-4111-8111-111111111111';
const ATTEMPT = '22222222-2222-4222-8222-222222222222';
const clock = { now: () => new Date('2027-01-13T18:00:00Z') } as never;
const saved = process.env.BOOKING_ANALYSIS_LOCATIONS;

afterEach(() => {
  if (saved === undefined) delete process.env.BOOKING_ANALYSIS_LOCATIONS;
  else process.env.BOOKING_ANALYSIS_LOCATIONS = saved;
});

describe('booking attempts (FEAT-039 § 3)', () => {
  it('measures nothing unless switched on for the location', () => {
    expect(measuredLocations({})(LOC)).toBe(false);
    expect(measuredLocations({ BOOKING_ANALYSIS_LOCATIONS: '' })(LOC)).toBe(false);
    expect(measuredLocations({ BOOKING_ANALYSIS_LOCATIONS: '*' })(LOC)).toBe(true);
    expect(measuredLocations({ BOOKING_ANALYSIS_LOCATIONS: ` ${LOC.toUpperCase()} , x` })(LOC)).toBe(true);
    expect(measuredLocations({ BOOKING_ANALYSIS_LOCATIONS: '33333333-3333-4333-8333-333333333333' })(LOC)).toBe(false);
  });

  it('reads the attempt headers, and ignores anything malformed', () => {
    const headers = {
      'X-Booking-Attempt': ATTEMPT,
      'X-Booking-Query': 'not-a-uuid',
      'X-Booking-Device': 'phone',
    } as Record<string, string>;
    expect(attemptHeaders((name) => headers[name])).toEqual({ attemptId: ATTEMPT, queryId: null, device: 'unknown' });
    expect(attemptHeaders(() => undefined)).toEqual({ attemptId: null, queryId: null, device: 'unknown' });
  });

  it('keeps only a safe error code, never a message', () => {
    expect(safeCode('RESERVATION_SLOT_TAKEN')).toBe('reservation_slot_taken');
    expect(safeCode('Ünknown error: guest@example.com!')).toMatch(/^[a-z0-9_.-]{1,40}$/);
    expect(safeCode('')).toBe('error');
  });

  it('never throws when the measurement store fails: the search and the booking go on', async () => {
    process.env.BOOKING_ANALYSIS_LOCATIONS = '*';
    // No database at all: every write fails inside the service.
    const service = new BookingAttemptsService(null, clock);
    const scope = { organisationId: '44444444-4444-4444-8444-444444444444', locationId: LOC };
    const headers = { attemptId: ATTEMPT, queryId: null, device: 'mobile' as const };
    const day = { status: 'bookable', slots: [{ time: '19:00' }] } as unknown as DayAvailability;
    await expect(service.search(scope, headers, { date: '2027-01-13', pax: 2 }, day)).resolves.toBeUndefined();
    await expect(
      service.search(scope, headers, { date: '2027-01-13', pax: 2 }, null, 'server'),
    ).resolves.toBeUndefined();
    await expect(
      service.booked(scope, headers, {
        id: ATTEMPT,
        bookingStatus: 'confirmed',
        date: '2027-01-13',
        time: '19:00',
        partySize: 2,
      }),
    ).resolves.toBeUndefined();
    await expect(service.bookingFailed(scope, headers, 'X')).resolves.toBeUndefined();
  });
});
