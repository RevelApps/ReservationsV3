import { HttpStatus } from '@nestjs/common';
import type { ExperienceChoice, ExperienceUnavailableReason } from '@guestit/contracts';
import type { Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import type { DB } from '../../database/db.generated';
import type { DateException, WeekService } from '../services/service-rules';
import {
  experiencesEnabled,
  experienceUsage,
  insertAgreement,
  loadExperience,
  type AgreementJson,
} from './experience-records';
import {
  appliesOn,
  candidateTimes,
  capReached,
  type Experience,
  inNamedService,
  leadTimeHolds,
} from './experience-rules';

/**
 * The authoritative Booking Experience check (block B32; FEAT-007 P5; ADR
 * 0008). Runs inside the booking transaction AFTER the capacity check has
 * taken its locks and accepted the seat: it locks the experience row, repeats
 * the offer rule for that one experience and time, counts the live
 * agreements for the booked date and in total, and writes the frozen
 * agreement — or refuses with 409 EXPERIENCE_UNAVAILABLE, and the whole
 * booking rolls back. Lock order: capacity rows, then the experience.
 */

export function experienceUnavailable(reason: ExperienceUnavailableReason): ApiError {
  return new ApiError(
    HttpStatus.CONFLICT,
    'conflict',
    'EXPERIENCE_UNAVAILABLE',
    'This Booking Experience offer is no longer available; nothing was booked.',
    [{ field: 'experience', code: reason }],
  );
}

/** A Booking Experience the body names must be one of the location's (422 `unknown` otherwise; never 404 on a booking). */
export function unknownExperience(): ApiError {
  return ApiError.validation([{ field: 'experience.id', code: 'unknown' }]);
}

/**
 * Reads the experience a guest chose, without a lock: the booking page needs
 * its table duration before the capacity check (P8). The decision is
 * `commitExperience`'s, under the lock.
 */
export async function chosenExperience(
  trx: Transaction<DB>,
  locationId: string,
  experienceId: string,
): Promise<Experience> {
  const experience = await loadExperience(trx, locationId, experienceId);
  if (!experience) throw unknownExperience();
  return experience;
}

export interface CommitInput {
  choice: ExperienceChoice;
  reservationId: string;
  /** The checked booking: its calendar date and time, party, start and stay. */
  date: string;
  time: string;
  partySize: number;
  /** FEAT-019: the reservation's language; the agreement keeps the texts in it. */
  language: string;
  groupRequest: boolean;
  startsAt: Date;
  durationMinutes: number;
  services: WeekService[];
  exceptions: DateException[];
}

export async function commitExperience(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  input: CommitInput,
  now: Date,
): Promise<Experience> {
  const experience = await loadExperience(trx, scope.locationId, input.choice.id, { forUpdate: true });
  if (!experience) throw unknownExperience();
  if (!(await experiencesEnabled(trx, scope.locationId))) throw experienceUnavailable('inactive');
  const applies = appliesOn(experience, input.date, input.partySize, input.groupRequest);
  if (applies) throw experienceUnavailable(applies);
  if (!candidateTimes(experience, input.choice.originalTime).includes(input.time)) {
    throw experienceUnavailable('time_mismatch');
  }
  if (experience.durationMinutes !== null && experience.durationMinutes !== input.durationMinutes) {
    throw experienceUnavailable('time_mismatch');
  }
  if (!inNamedService(experience, input.date, input.time, input.services, input.exceptions)) {
    throw experienceUnavailable('not_valid');
  }
  if (!leadTimeHolds(experience, input.startsAt, now)) throw experienceUnavailable('lead_time');
  const usage = (await experienceUsage(trx, scope.locationId, input.date, { experienceIds: [experience.id] })).get(
    experience.id,
  ) ?? { day: 0, total: 0, ever: 0 };
  if (capReached(experience, usage)) throw experienceUnavailable('cap_reached');
  await insertAgreement(
    trx,
    scope,
    input.reservationId,
    experience,
    { date: input.date, time: input.time, originalTime: input.choice.originalTime },
    input.language,
    now,
  );
  return experience;
}

/**
 * A cancelled or no-show reservation with a live agreement made live again
 * (ADR 0008): after the capacity lock, the experience row is locked and the
 * caps are counted without this reservation. The agreement was made already,
 * so a paused experience does not stop it; a full cap does
 * (409 EXPERIENCE_UNAVAILABLE `cap_reached`).
 */
export async function recheckRestoredAgreement(
  trx: Transaction<DB>,
  locationId: string,
  reservationId: string,
  agreement: Pick<AgreementJson, 'experienceId' | 'bookedDate' | 'status'>,
): Promise<void> {
  if (agreement.status !== 'active') return;
  const experience = await loadExperience(trx, locationId, agreement.experienceId, { forUpdate: true });
  if (!experience) return;
  const usage = (
    await experienceUsage(trx, locationId, agreement.bookedDate, {
      experienceIds: [experience.id],
      exceptReservation: reservationId,
    })
  ).get(experience.id) ?? { day: 0, total: 0, ever: 0 };
  if (capReached(experience, usage)) throw experienceUnavailable('cap_reached');
}
