import {
  MAX_EXPERIENCE_ALTERNATIVES,
  type ExperienceMode,
  type ExperienceStatus,
  type ExperienceUnavailableReason,
  type RewardBasis,
  type RewardKind,
  type ExperienceTranslations,
} from '@guestit/contracts';
import { timeOf, weekdayOf } from '@guestit/backend';
import { arrivalLoad } from '../constraints/capacity-rules';
import type { Candidate, Seat, World } from '../constraints/constraint-engine';
import { occupiedTables } from '../floor/floor-rules';
import { serviceAt, type DateException, type WeekService } from '../services/service-rules';

/**
 * Booking Experience offer rules (block B32; FEAT-007 P3, P6, P9; prototype
 * `bxGeldtOp`, `bxKandidaten`, `bxExtraRonde`, `bxAanbod`). Pure: the offer
 * service and the authoritative check in the booking transaction share them.
 * Whether a time is bookable is never decided here — that is the one
 * availability check (`slotsAt`) and, when booking, the capacity check under
 * the lock (FEAT-007 § 6.3).
 */

export interface Experience {
  id: string;
  locationId: string;
  name: string;
  internalDescription: string | null;
  guestTitle: string;
  guestText: string;
  status: ExperienceStatus;
  mode: ExperienceMode;
  weekdays: number[];
  validFrom: string | null;
  validUntil: string | null;
  windowStart: string;
  windowEnd: string;
  excludedDates: string[];
  serviceName: string | null;
  minParty: number;
  maxParty: number;
  fixedTimes: string[];
  shiftEarlier: number[];
  shiftLater: number[];
  dailyCap: number;
  totalCap: number | null;
  durationMinutes: number | null;
  minLeadMinutes: number;
  rewardKind: RewardKind;
  rewardLabel: string;
  rewardBasis: RewardBasis;
  rewardQuantity: number;
  rewardUnitCost: string;
  guestConditions: string | null;
  /** FEAT-019 item 4. */
  translations: ExperienceTranslations;
  version: number;
  createdAt: string;
  updatedAt: string;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const MINUTE = 60_000;

/**
 * P3.1: the experience applies to this date and party — active, on the
 * weekday, inside the validity dates, not excluded, the party within its
 * range, and not a large-party request (a request is not a booking; O5).
 */
export function appliesOn(
  experience: Experience,
  date: string,
  partySize: number,
  groupRequest: boolean,
): Extract<ExperienceUnavailableReason, 'inactive' | 'not_valid'> | null {
  if (experience.status !== 'active') return 'inactive';
  if (groupRequest) return 'not_valid';
  if (experience.weekdays.length > 0 && !experience.weekdays.includes(weekdayOf(date))) return 'not_valid';
  if (experience.validFrom && date < experience.validFrom) return 'not_valid';
  if (experience.validUntil && date > experience.validUntil) return 'not_valid';
  if (experience.excludedDates.includes(date)) return 'not_valid';
  if (partySize < experience.minParty || partySize > experience.maxParty) return 'not_valid';
  return null;
}

/**
 * P3.3: the fixed times plus the chosen time shifted earlier or later — on
 * the chosen calendar date, inside the window, never the chosen time itself,
 * ascending. The slot grid is applied by the availability check.
 */
export function candidateTimes(experience: Experience, chosen: string): string[] {
  const chosenMinute = minutesOf(chosen);
  const minutes = new Set<number>(experience.fixedTimes.map(minutesOf));
  for (const shift of experience.shiftEarlier) minutes.add(chosenMinute - shift);
  for (const shift of experience.shiftLater) minutes.add(chosenMinute + shift);
  const from = minutesOf(experience.windowStart);
  const to = minutesOf(experience.windowEnd);
  return [...minutes]
    .filter((m) => m !== chosenMinute && m >= 0 && m < 1440 && m >= from && m <= to)
    .sort((a, b) => a - b)
    .map(timeOf);
}

/** P3.4: at least the minimum lead time ahead of now, in absolute time (across midnight too). */
export function leadTimeHolds(experience: Experience, startsAt: Date, now: Date): boolean {
  return startsAt.getTime() - now.getTime() >= experience.minLeadMinutes * MINUTE;
}

/** P3.4: inside a service of the experience's name, when it names one (lunch/dinner, S7). */
export function inNamedService(
  experience: Experience,
  date: string,
  time: string,
  services: WeekService[],
  exceptions: DateException[],
): boolean {
  if (!experience.serviceName) return true;
  const hit = serviceAt(date, time, services, exceptions, 'online');
  return hit !== null && hit.day.service.name.trim().toLowerCase() === experience.serviceName.trim().toLowerCase();
}

/** P6: the daily cap, or the campaign-wide cap when it has one, is full. */
export function capReached(experience: Experience, usage: { day: number; total: number }): boolean {
  return usage.day >= experience.dailyCap || (experience.totalCap !== null && usage.total >= experience.totalCap);
}

// ---- Smart Optimization (P9): a deterministic rule, never a prediction ----

export interface SmartContext {
  world: World;
  /** The standard stay of this party at the alternative (the stay rules). */
  standardStayMinutes: number;
  /** The seat the engine would give a booking at a moment, or null when none. */
  seatAt: (candidate: Candidate) => Seat | null;
}

/**
 * +2 when, after the guest leaves the table the engine would give at the
 * alternative (end + turn time), the room until that table's next booking or
 * the end of the service holds another standard stay — and the same is not
 * true at the chosen time; plus (a_chosen − a_alt) / a_chosen when fewer
 * guests arrive in the alternative's pacing bucket (CAP-005). Offered only
 * above zero.
 */
export function smartScore(context: SmartContext, chosen: Candidate, alternative: Candidate): number {
  let score = 0;
  const extraAlt = extraRound(context, alternative);
  const extraChosen = extraRound(context, chosen);
  if (extraAlt && !extraChosen) score += 2;
  const capacity = context.world.capacity;
  if (capacity) {
    const atChosen = arrivalLoad(capacity, chosen)?.load ?? 0;
    const atAlt = arrivalLoad(capacity, alternative)?.load ?? 0;
    if (atAlt < atChosen) score += (atChosen - atAlt) / Math.max(1, atChosen);
  }
  return score;
}

/** Room for another round on the table the engine would give (prototype `bxExtraRonde`). */
export function extraRound(context: SmartContext, candidate: Candidate): boolean {
  const { world } = context;
  const hit = serviceAt(candidate.date, candidate.time, world.services, world.exceptions, 'online');
  const seat = context.seatAt(candidate);
  if (!hit || !seat) return false;
  const free = candidate.startsAt.getTime() + (candidate.durationMinutes + world.turnMinutes) * MINUTE;
  // The service's end on the candidate's wall clock, as an instant offset from its arrival.
  const endOffsetMinutes = hit.day.to - (minutesOf(candidate.time) + (hit.businessDate < candidate.date ? 1440 : 0));
  const serviceEnd = candidate.startsAt.getTime() + endOffsetMinutes * MINUTE;
  const tables = new Set(seat.tableIds);
  const next = world.occupancies
    .filter(
      (o) => o.startsAt.getTime() >= free && occupiedTables(o.seatId, world.combinations).some((id) => tables.has(id)),
    )
    .reduce((first, o) => Math.min(first, o.startsAt.getTime()), Number.POSITIVE_INFINITY);
  const limit = Math.min(next, serviceEnd);
  return limit - free >= context.standardStayMinutes * MINUTE;
}

// ---- choosing what to show (P3.6, P3.7) ----

export interface Scored<T> {
  experienceId: string;
  time: string;
  score: number;
  value: T;
}

/** Manual ranking: the experience's fixed times before its shifts. */
export const manualScore = (experience: Experience, time: string) => (experience.fixedTimes.includes(time) ? 1 : 0.5);

/**
 * One experience per alternative time (the best-ranked), then best score,
 * then closest to the chosen time; at most two (P3.7; acceptance 11).
 */
export function pickOffers<T>(scored: Scored<T>[], chosen: string): Scored<T>[] {
  const best = new Map<string, Scored<T>>();
  for (const entry of scored) {
    const current = best.get(entry.time);
    if (
      !current ||
      entry.score > current.score ||
      (entry.score === current.score && entry.experienceId < current.experienceId)
    ) {
      best.set(entry.time, entry);
    }
  }
  const chosenMinute = minutesOf(chosen);
  return [...best.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        Math.abs(minutesOf(a.time) - chosenMinute) - Math.abs(minutesOf(b.time) - chosenMinute) ||
        minutesOf(a.time) - minutesOf(b.time),
    )
    .slice(0, MAX_EXPERIENCE_ALTERNATIVES);
}
