import { type Occurrence, resolveLocal } from '@guestit/backend';
import { ApiError } from '../../common/api-error';
import { type Classification, type ChannelKey, type DateException, serviceAt, type WeekService } from './service-rules';

/**
 * A requested arrival — a local date and wall-clock time at a location — as
 * ADR 0016 demands (block B09; acceptance 5, 6). The one entry point for every
 * write that takes a local time (reservations in block B13, walk-ins, public
 * booking): a time that does not exist is refused with
 * `422 nonexistent-local-time`; a time that occurs twice needs `occurrence`,
 * otherwise `422 ambiguous-local-time` lists both readings. The business date
 * comes from the service the arrival belongs to, so both readings of an
 * autumn 02:30 inside a service that runs past 03:00 share it.
 */
export interface Arrival {
  /** The UTC instant of the arrival. */
  at: Date;
  offsetMinutes: number;
  /** The calendar date and time as requested. */
  date: string;
  time: string;
  businessDate: string;
  /** The service it belongs to (any channel), or null outside every service. */
  service: Classification | null;
}

export function resolveArrival(
  request: { date: string; time: string; occurrence?: Occurrence },
  zone: string,
  services: WeekService[],
  exceptions: DateException[],
  options: { field?: string; channel?: ChannelKey } = {},
): Arrival {
  const field = options.field ?? 'time';
  const resolution = resolveLocal(request.date, request.time, zone, request.occurrence);
  if (resolution.kind === 'nonexistent') throw ApiError.nonexistentLocalTime(field);
  if (resolution.kind === 'ambiguous') {
    throw ApiError.ambiguousLocalTime(
      field,
      resolution.options.map((option) => ({
        occurrence: option.occurrence,
        at: option.instant.toISOString(),
        offsetMinutes: option.offsetMinutes,
      })),
    );
  }
  const service = serviceAt(request.date, request.time, services, exceptions, options.channel);
  return {
    at: resolution.instant,
    offsetMinutes: resolution.offsetMinutes,
    date: request.date,
    time: request.time,
    businessDate: service?.businessDate ?? request.date,
    service,
  };
}
