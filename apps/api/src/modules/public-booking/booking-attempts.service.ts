import { randomUUID } from 'node:crypto';
import {
  ATTEMPT_DEVICE_HEADER,
  ATTEMPT_HEADER,
  ATTEMPT_QUERY_HEADER,
  AttemptDevice,
  AttemptEventRequest,
  type DayAvailability,
  type WithheldReason,
} from '@guestit/contracts';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Insertable } from 'kysely';
import { z } from 'zod';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { BookingAttemptEvent } from '../../database/db.generated';
import { AvailabilityService } from '../availability/availability.service';
import { MEASUREMENT } from '../reporting/booking-analysis-rules';
import { ScopedRepository } from '../tenancy/scoped-repository';
import type { PublicScope } from './public-scope';

/** The headers the widget sends with a search or a booking; anything malformed is simply not linked. */
export interface AttemptHeaders {
  attemptId: string | null;
  queryId: string | null;
  device: AttemptDevice;
}

const Id = z.uuid();
export function attemptHeaders(read: (name: string) => string | undefined): AttemptHeaders {
  const id = (name: string) => {
    const parsed = Id.safeParse(read(name));
    return parsed.success ? parsed.data : null;
  };
  const device = AttemptDevice.safeParse(read(ATTEMPT_DEVICE_HEADER));
  return {
    attemptId: id(ATTEMPT_HEADER),
    queryId: id(ATTEMPT_QUERY_HEADER),
    device: device.success ? device.data : 'unknown',
  };
}

/**
 * Which locations measure (FEAT-039, DR-199): `BOOKING_ANALYSIS_LOCATIONS` is empty (off, the default), `*`
 * (all) or a comma-separated list of location ids. Measuring is switched on per location for the pilot only.
 */
export function measuredLocations(env: Record<string, string | undefined>): (locationId: string) => boolean {
  const value = env.BOOKING_ANALYSIS_LOCATIONS?.trim() ?? '';
  if (value === '') return () => false;
  if (value === '*') return () => true;
  const ids = new Set(
    value
      .split(',')
      .map((id) => id.trim().toLowerCase())
      .filter(Boolean),
  );
  return (locationId) => ids.has(locationId.toLowerCase());
}

type Row = Insertable<BookingAttemptEvent>;

/**
 * Records the steps of a widget attempt (FEAT-039 § 3). Every write is its own small transaction after the
 * real work, and a failure is only logged: measuring never stops a search or a booking.
 */
@Injectable()
export class BookingAttemptsService extends ScopedRepository {
  private readonly logger = new Logger(BookingAttemptsService.name);
  /** Read on every call, so switching a location needs no restart of the measuring code. */
  readonly measures = (locationId: string) => measuredLocations(process.env)(locationId);

  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AvailabilityService) private readonly availability: AvailabilityService | null = null,
  ) {
    super(database);
  }

  /** Why the online channel left times out; null when that could not be worked out (never stops the search). */
  private async withheldOf(
    scope: PublicScope,
    query: { date: string; pax: number; type?: string | undefined },
  ): Promise<Partial<Record<WithheldReason, number>> | null> {
    if (!this.availability) return null;
    try {
      return await this.availability.withheld(scope, {
        date: query.date,
        pax: query.pax,
        channel: 'online',
        ...(query.type ? { type: query.type } : {}),
      });
    } catch (error) {
      this.logger.warn(`withheld times not recorded: ${error instanceof Error ? error.message : 'unknown'}`);
      return null;
    }
  }

  /** A step the widget reports. Not measured here: accepted and dropped, so the widget behaves the same. */
  async clientEvent(scope: PublicScope, body: z.output<typeof AttemptEventRequest>): Promise<void> {
    if (!this.measures(scope.locationId)) return;
    await this.write(scope, {
      event_id: body.eventId,
      attempt_id: body.attemptId,
      query_id: body.queryId,
      kind: body.kind,
      device: body.device,
      surface: body.surface,
      service_date: body.date,
      party_size: body.partySize,
      preference: body.preference,
      desired_time: body.desiredTime,
      offered_times: body.offeredTimes,
      chosen_time: body.chosenTime,
      error_code: body.errorCode,
    });
  }

  /** The server received a search for an attempt; `day` is its answer, or null when it failed. */
  async search(
    scope: PublicScope,
    headers: AttemptHeaders,
    query: { date: string; pax: number; type?: string | undefined },
    day: DayAvailability | null,
    errorCode?: string,
  ): Promise<void> {
    if (!headers.attemptId || !this.measures(scope.locationId)) return;
    const base = {
      attempt_id: headers.attemptId,
      query_id: headers.queryId,
      device: headers.device,
      service_date: query.date,
      party_size: query.pax,
    };
    await this.write(scope, { ...base, event_id: randomUUID(), kind: 'availability_requested' });
    if (day) {
      await this.write(scope, {
        ...base,
        event_id: randomUUID(),
        kind: 'availability_returned',
        offered_times: day.slots.map((slot) => slot.time),
        day_status: day.status,
        withheld: await this.withheldOf(scope, query),
      });
    } else {
      await this.write(scope, {
        ...base,
        event_id: randomUUID(),
        kind: 'technical_error',
        error_code: errorCode ?? 'availability',
      });
    }
  }

  /** The server made a booking for an attempt; a second confirmation of the same reservation is ignored. */
  async booked(
    scope: PublicScope,
    headers: AttemptHeaders,
    reservation: { id: string; bookingStatus: string; date: string; time: string; partySize: number },
  ): Promise<void> {
    if (!headers.attemptId || !this.measures(scope.locationId)) return;
    await this.write(scope, {
      event_id: randomUUID(),
      attempt_id: headers.attemptId,
      query_id: headers.queryId,
      kind: 'booking_confirmed',
      device: headers.device,
      service_date: reservation.date,
      party_size: reservation.partySize,
      chosen_time: reservation.time,
      reservation_id: reservation.id,
      booking_status: reservation.bookingStatus === 'request' ? 'request' : 'confirmed',
    });
  }

  /** The booking for an attempt failed on the server; only a safe code is kept. */
  async bookingFailed(scope: PublicScope, headers: AttemptHeaders, code: string): Promise<void> {
    if (!headers.attemptId || !this.measures(scope.locationId)) return;
    await this.write(scope, {
      event_id: randomUUID(),
      attempt_id: headers.attemptId,
      query_id: headers.queryId,
      kind: 'booking_failed',
      device: headers.device,
      error_code: safeCode(code),
    });
  }

  private async write(
    scope: PublicScope,
    row: Omit<Row, 'organisation_id' | 'location_id' | 'occurred_at' | 'measure_version'>,
  ): Promise<void> {
    try {
      await this.inScope(scope, (trx) =>
        trx
          .insertInto('booking_attempt_event')
          .values({
            ...row,
            organisation_id: scope.organisationId,
            location_id: scope.locationId,
            occurred_at: this.clock.now(),
            measure_version: MEASUREMENT.version,
          })
          .onConflict((conflict) => conflict.doNothing())
          .execute(),
      );
    } catch (error) {
      this.logger.warn(`booking attempt step not recorded: ${(error as Error).name}`);
    }
  }
}

/** An error code safe to keep: lower case, at most 40 characters of letters, digits, dot, dash, underscore. */
export function safeCode(code: string): string {
  const cleaned = code
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '_')
    .slice(0, 40);
  return cleaned === '' ? 'error' : cleaned;
}

export const ATTEMPT_HEADERS = [ATTEMPT_HEADER, ATTEMPT_QUERY_HEADER, ATTEMPT_DEVICE_HEADER];
