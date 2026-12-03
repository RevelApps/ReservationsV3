import { translated } from '@guestit/contracts';
import {
  rewardTotal,
  type ReservationExperience,
  type RewardBasis,
  type RewardKind,
  type ExperienceMode,
  type ExperienceStatus,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';
import type { Experience } from './experience-rules';

/**
 * Reading and writing Booking Experiences and their agreements (block B32;
 * FEAT-007 § 6.2; ADR 0008) for the modules that need them inside their own
 * transaction: the settings service, the offer service, the reservation
 * write path and the reservation reads. Usage against the caps is always
 * counted from the agreements, never stored.
 */

/** Live = an active agreement on a confirmed or requested reservation (P6; O10). */
const LIVE_BOOKING = ['confirmed', 'request'] as const;

function experienceRows(trx: Transaction<DB>, locationId: string) {
  return trx
    .selectFrom('booking_experience as e')
    .selectAll('e')
    .select([
      sql<string | null>`to_char(e.valid_from, 'YYYY-MM-DD')`.as('valid_from_text'),
      sql<string | null>`to_char(e.valid_until, 'YYYY-MM-DD')`.as('valid_until_text'),
      sql<string>`to_char(e.window_start, 'HH24:MI')`.as('window_start_text'),
      sql<string>`to_char(e.window_end, 'HH24:MI')`.as('window_end_text'),
      sql<string[]>`array(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(e.excluded_dates) d ORDER BY d)`.as(
        'excluded_text',
      ),
      sql<string[]>`array(SELECT to_char(t, 'HH24:MI') FROM unnest(e.fixed_times) t ORDER BY t)`.as('fixed_text'),
      sql<string>`e.reward_unit_cost::text`.as('cost_text'),
    ])
    .where('e.location_id', '=', locationId);
}

type ExperienceRow = Awaited<ReturnType<ReturnType<typeof experienceRows>['executeTakeFirstOrThrow']>>;

function toExperience(row: ExperienceRow): Experience {
  return {
    id: row.id,
    locationId: row.location_id,
    name: row.name,
    internalDescription: row.internal_description,
    guestTitle: row.guest_title,
    guestText: row.guest_text,
    status: row.status as ExperienceStatus,
    mode: row.mode as ExperienceMode,
    weekdays: [...row.weekdays].sort((a, b) => a - b),
    validFrom: row.valid_from_text,
    validUntil: row.valid_until_text,
    windowStart: row.window_start_text,
    windowEnd: row.window_end_text,
    excludedDates: row.excluded_text,
    serviceName: row.service_name,
    minParty: row.min_party,
    maxParty: row.max_party,
    fixedTimes: row.fixed_text,
    shiftEarlier: [...row.shift_earlier_min].sort((a, b) => a - b),
    shiftLater: [...row.shift_later_min].sort((a, b) => a - b),
    dailyCap: row.daily_cap,
    totalCap: row.total_cap,
    durationMinutes: row.duration_min,
    minLeadMinutes: row.min_lead_min,
    rewardKind: row.reward_kind as RewardKind,
    rewardLabel: row.reward_label,
    rewardBasis: row.reward_basis as RewardBasis,
    rewardQuantity: row.reward_quantity,
    rewardUnitCost: Number(row.cost_text).toFixed(2),
    guestConditions: row.guest_conditions,
    translations: (row.translations ?? {}) as Experience['translations'],
    version: row.version,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/** The location's experiences, oldest first (or only the active ones). */
export async function loadExperiences(
  trx: Transaction<DB>,
  locationId: string,
  options: { activeOnly?: boolean } = {},
): Promise<Experience[]> {
  let query = experienceRows(trx, locationId);
  if (options.activeOnly) query = query.where('e.status', '=', 'active');
  const rows = await query.orderBy('e.created_at').orderBy('e.id').execute();
  return rows.map(toExperience);
}

/** One experience of the location, or null. `forUpdate` takes the experience row lock (ADR 0008). */
export async function loadExperience(
  trx: Transaction<DB>,
  locationId: string,
  id: string,
  options: { forUpdate?: boolean } = {},
): Promise<Experience | null> {
  let query = experienceRows(trx, locationId).where('e.id', '=', id);
  if (options.forUpdate) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  return row ? toExperience(row) : null;
}

/**
 * Live agreements per experience: on `date` (the daily cap) and in total (the
 * campaign cap), leaving out `exceptReservation` (a reservation being
 * restored is not counted against itself). Every agreement ever made, too.
 */
export async function experienceUsage(
  trx: Transaction<DB>,
  locationId: string,
  date: string,
  options: { experienceIds?: string[]; exceptReservation?: string } = {},
): Promise<Map<string, { day: number; total: number; ever: number }>> {
  if (options.experienceIds && options.experienceIds.length === 0) return new Map();
  let query = trx
    .selectFrom('reservation_experience as x')
    .innerJoin('reservation as r', (join) =>
      join.onRef('r.id', '=', 'x.reservation_id').onRef('r.location_id', '=', 'x.location_id'),
    )
    .select([
      'x.experience_id',
      sql<number>`count(*) FILTER (WHERE x.status = 'active' AND r.booking_status IN ('confirmed', 'request')
        AND x.booked_date = ${date}::date)::int`.as('day'),
      sql<number>`count(*) FILTER (WHERE x.status = 'active' AND r.booking_status IN ('confirmed', 'request'))::int`.as(
        'total',
      ),
      sql<number>`count(*)::int`.as('ever'),
    ])
    .where('x.location_id', '=', locationId)
    .groupBy('x.experience_id');
  if (options.experienceIds) query = query.where('x.experience_id', 'in', options.experienceIds);
  if (options.exceptReservation) query = query.where('x.reservation_id', '!=', options.exceptReservation);
  const rows = await query.execute();
  return new Map(rows.map((row) => [row.experience_id, { day: row.day, total: row.total, ever: row.ever }]));
}

/** Whether the location shows Booking Experiences at all (P18; DR-95 d: on unless switched off). */
export async function experiencesEnabled(trx: Transaction<DB>, locationId: string): Promise<boolean> {
  const row = await trx
    .selectFrom('location_widget_settings')
    .select('booking_experiences_enabled')
    .where('location_id', '=', locationId)
    .executeTakeFirst();
  return row?.booking_experiences_enabled ?? true;
}

/** The frozen agreement (P2), written in the reservation's transaction. */
export async function insertAgreement(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  reservationId: string,
  experience: Experience,
  booked: { date: string; time: string; originalTime: string },
  language: string,
  now: Date,
): Promise<void> {
  await trx
    .insertInto('reservation_experience')
    .values({
      reservation_id: reservationId,
      organisation_id: scope.organisationId,
      location_id: scope.locationId,
      experience_id: experience.id,
      experience_name: experience.name,
      // FEAT-019: frozen in the language the guest booked in (else the stored text).
      guest_title: translated(experience.guestTitle, experience.translations, language, 'guestTitle'),
      booked_date: booked.date,
      booked_time: booked.time,
      original_time: booked.originalTime,
      reward_kind: experience.rewardKind,
      reward_label: translated(experience.rewardLabel, experience.translations, language, 'rewardLabel'),
      reward_basis: experience.rewardBasis,
      reward_quantity: experience.rewardQuantity,
      reward_unit_cost: experience.rewardUnitCost,
      guest_conditions:
        experience.guestConditions === null
          ? null
          : translated(experience.guestConditions, experience.translations, language, 'guestConditions'),
      committed_at: now,
    })
    .execute();
}

/**
 * The agreement of a reservation and its redemptions as one JSON value, for
 * the reservation reads (a scalar subquery, so FOR UPDATE still locks only
 * the reservation). Null without an agreement.
 */
export const agreementJson = sql<AgreementJson | null>`(SELECT jsonb_build_object(
    'experienceId', x.experience_id, 'experienceName', x.experience_name, 'guestTitle', x.guest_title,
    'bookedDate', to_char(x.booked_date, 'YYYY-MM-DD'), 'bookedTime', to_char(x.booked_time, 'HH24:MI'),
    'originalTime', to_char(x.original_time, 'HH24:MI'), 'rewardKind', x.reward_kind,
    'rewardLabel', x.reward_label, 'rewardBasis', x.reward_basis, 'rewardQuantity', x.reward_quantity,
    'rewardUnitCost', x.reward_unit_cost::text, 'guestConditions', x.guest_conditions,
    'committedAt', x.committed_at, 'status', x.status, 'droppedAt', x.dropped_at,
    'redemptions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', b.id, 'quantity', b.quantity, 'source', b.source, 'appliedBy', b.applied_by_user_id,
        'appliedAt', b.applied_at, 'status', b.status, 'reversedBy', b.reversed_by_user_id,
        'reversedAt', b.reversed_at, 'reversalReason', b.reversal_reason) ORDER BY b.applied_at, b.id)
      FROM benefit_redemption b WHERE b.reservation_id = x.reservation_id AND b.location_id = x.location_id), '[]'::jsonb))
  FROM reservation_experience x WHERE x.reservation_id = r.id AND x.location_id = r.location_id)`;

export type AgreementJson = Omit<ReservationExperience, 'total' | 'used' | 'open'>;

const iso = (value: string | null) => (value === null ? null : new Date(value).toISOString());

/** The agreement as the API shows it: the reward for the current party, never below what was used (B16). */
export function toAgreement(json: AgreementJson | null, partySize: number): ReservationExperience | null {
  if (!json) return null;
  const redemptions = json.redemptions.map((b) => ({
    ...b,
    appliedAt: iso(b.appliedAt)!,
    reversedAt: iso(b.reversedAt),
  }));
  const used = redemptions.filter((b) => b.status === 'applied').reduce((sum, b) => sum + b.quantity, 0);
  const total = rewardTotal({ basis: json.rewardBasis, quantity: json.rewardQuantity }, partySize, used);
  return {
    ...json,
    rewardUnitCost: Number(json.rewardUnitCost).toFixed(2),
    committedAt: iso(json.committedAt)!,
    droppedAt: iso(json.droppedAt),
    redemptions,
    total,
    used,
    open: json.status === 'active' ? total - used : 0,
  };
}

export const isLiveBooking = (status: string) => (LIVE_BOOKING as readonly string[]).includes(status);
