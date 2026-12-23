import type { AvailabilitySlot, DayStatus, PartyRoute, WithheldReason } from '@guestit/contracts';
import { addDays, boundaryInstant, localDateAt, resolveLocal, timeOf, weekdayOf } from '@guestit/backend';
import {
  type Candidate,
  feasibleSet,
  isRequestZone,
  requestZoneOpen,
  type TypeRule,
  validateZone,
  type World,
} from '../constraints/constraint-engine';
import { type BookingWindow, bookingWindowReasons, horizonEnd } from '../services/booking-window';
import {
  type ChannelKey,
  type DateException,
  closedAt,
  servicesOfDay,
  type StaySettings,
  stayRule,
  type WeekService,
} from '../services/service-rules';

/**
 * Availability (block B14; CAP-006; decision T11; register DR-65; prototype
 * `gTimes`, `gDagStatus`, `aankomstMinuten`, `stayFit`). Pure functions over
 * the same world the capacity check uses: no rule is repeated here. A time is
 * bookable when the one constraint engine finds a seat for it with every live
 * booking — reservations, requests, live holds — counted. INDICATIVE: the
 * write path re-checks everything under the capacity lock.
 */

export interface AvailabilitySettings extends BookingWindow {
  onlineMaxParty: number;
  groupRequestsEnabled: boolean;
}

export interface AvailabilityInput {
  /** The world with `capacity` and every live booking of the range read. */
  world: World;
  stay: StaySettings;
  timeZone: string;
  now: Date;
  channel: ChannelKey;
  partySize: number;
  settings: AvailabilitySettings;
  /** The step of the offered times: the location's arrival slot (register DR-65). */
  slotMinutes: number;
  /** FEAT-020: the rules of the reservation type asked for; the engine applies them to every time. */
  typeRule?: TypeRule;
  /** ZC item 8: the fixed stay of the reservation type asked for; no shorter stay is offered. */
  typeDurationMinutes?: number;
}

/** How the party books: online above the maximum it is a request, or nothing when requests are off (RES-014). */
export function partyRoute(input: Pick<AvailabilityInput, 'channel' | 'partySize' | 'settings'>): PartyRoute {
  if (input.channel !== 'online' || input.partySize <= input.settings.onlineMaxParty) return 'book';
  return input.settings.groupRequestsEnabled ? 'request' : 'too-large';
}

/**
 * The arrival times a channel may book on one calendar date, ascending: each
 * open channel window of the date's services and of the previous day's
 * services past midnight, from its first arrival in steps (prototype
 * `aankomstMinuten`). Online, a service's weekly closed arrival times are left
 * out (ZC item 14); another open service at the same time still offers it.
 */
export function arrivalTimes(
  date: string,
  services: WeekService[],
  exceptions: DateException[],
  channel: ChannelKey,
  step: number,
): string[] {
  const minutes = new Set<number>();
  for (const [serviceDay, offset] of [
    [addDays(date, -1), -1440],
    [date, 0],
  ] as const) {
    for (const day of servicesOfDay(serviceDay, services, exceptions)) {
      const window = day.windows[channel];
      if (!window.open || window.from === null || window.to === null) continue;
      // ZC item 14: arrival times this service closes online every week (wall clock, also after midnight).
      const closedOnline = channel === 'online' ? new Set(day.service.onlineClosedTimes ?? []) : null;
      for (let at = window.from; at <= window.to; at += step) {
        const minute = at + offset;
        if (minute < 0 || minute >= 1440 || closedAt(date, minute, exceptions, channel)) continue;
        if (closedOnline?.has(timeOf(minute))) continue;
        minutes.add(minute);
      }
    }
  }
  return [...minutes].sort((a, b) => a - b).map(timeOf);
}

/**
 * Only the bookings, occupancies and blocks around one date: the same range
 * the capacity check reads under its lock (two days before to three after).
 */
export function worldAround(world: World, date: string, timeZone: string): World {
  const from = boundaryInstant(addDays(date, -2), '00:00', timeZone).getTime();
  const to = boundaryInstant(addDays(date, 3), '00:00', timeZone).getTime();
  const within = (start: Date) => start.getTime() >= from && start.getTime() < to;
  return {
    ...world,
    occupancies: world.occupancies.filter((occupancy) => within(occupancy.startsAt)),
    blocks: world.blocks.filter((block) => block.endsAt.getTime() > from && block.startsAt.getTime() < to),
    capacity: world.capacity && {
      settings: world.capacity.settings,
      bookings: world.capacity.bookings.filter((booking) => within(booking.startsAt)),
    },
  };
}

/** Before the location's today, or (online) after the horizon. */
export function isOutside(input: AvailabilityInput, date: string): boolean {
  if (date < localDateAt(input.now, input.timeZone)) return true;
  return input.channel === 'online' && date > horizonEnd(input.settings, input.now, input.timeZone);
}

/**
 * The bookable times of one calendar date. `first` stops at the first one
 * (the month view only needs to know there is one). The world must be the
 * one around the date (`worldAround`).
 */
export function daySlots(
  input: AvailabilityInput,
  date: string,
  options: { first?: boolean } = {},
): AvailabilitySlot[] {
  const route = partyRoute(input);
  if (route === 'too-large' || isOutside(input, date)) return [];
  const { world } = input;
  const slots: AvailabilitySlot[] = [];
  for (const time of arrivalTimes(date, world.services, world.exceptions, input.channel, input.slotMinutes)) {
    for (const reading of readings(date, time, input.timeZone)) {
      if (input.channel === 'online') {
        const reasons = bookingWindowReasons(input.settings, input.now, { date, startsAt: reading.at }, input.timeZone);
        if (reasons.length > 0) continue;
      }
      const slot =
        route === 'request' ? requestSlot(input, date, time, reading) : tableSlot(input, date, time, reading);
      if (!slot) continue;
      slots.push(slot);
      if (options.first) return slots;
    }
  }
  return slots;
}

/**
 * The bookable readings of one arrival time (block B32; FEAT-007 P3.5): the
 * very check `daySlots` makes for that time, with an optional fixed stay — a
 * Booking Experience's table duration (P8). A time off the channel's slot grid
 * has none. The world must be the one around the date (`worldAround`).
 */
export function slotsAt(
  input: AvailabilityInput,
  date: string,
  time: string,
  options: { durationMinutes?: number } = {},
): AvailabilitySlot[] {
  const route = partyRoute(input);
  if (route === 'too-large' || isOutside(input, date)) return [];
  const { world } = input;
  if (!arrivalTimes(date, world.services, world.exceptions, input.channel, input.slotMinutes).includes(time)) return [];
  const slots: AvailabilitySlot[] = [];
  for (const reading of readings(date, time, input.timeZone)) {
    if (input.channel === 'online') {
      const reasons = bookingWindowReasons(input.settings, input.now, { date, startsAt: reading.at }, input.timeZone);
      if (reasons.length > 0) continue;
    }
    const slot =
      route === 'request'
        ? requestSlot(input, date, time, reading)
        : tableSlot(input, date, time, reading, options.durationMinutes);
    if (slot) slots.push(slot);
  }
  return slots;
}

/** The day status (prototype `gDagStatus`): outside, closed, full or bookable. */
export function dayStatus(input: AvailabilityInput, date: string): DayStatus {
  if (isOutside(input, date)) return 'outside';
  // FEAT-020: a type not offered on this weekday makes the day closed for it, not full.
  const days = input.typeRule?.days ?? [];
  if (days.length > 0 && !days.some((day) => day.weekday === weekdayOf(date))) return 'closed';
  // DR-191 (K): so is a date outside the type's period.
  const from = input.typeRule?.validFrom;
  const until = input.typeRule?.validUntil;
  if ((from && date < from) || (until && date > until)) return 'closed';
  const { world } = input;
  if (arrivalTimes(date, world.services, world.exceptions, input.channel, input.slotMinutes).length === 0) {
    return 'closed';
  }
  return daySlots(input, date, { first: true }).length > 0 ? 'bookable' : 'full';
}

/**
 * FEAT-039 (DR-199): why the online channel leaves arrival times out on a date, for the booking analysis only.
 * Never part of an answer to a guest (DR-191: a guest never learns whether a request-zone table is free). Per
 * time of the online grid, and per time a service closes online every week: when no table would be free anyway,
 * the engine's own reason (a limit, a type rule, a table or zone setting, or full); when one would be, the online
 * setting that keeps it from the guest (closed online, the online maximum, the booking window). A time already
 * past is not withheld. It runs the same checks as `daySlots`, so no rule is repeated.
 */
export function withheldTimes(input: AvailabilityInput, date: string): Partial<Record<WithheldReason, number>> {
  const counts: Partial<Record<WithheldReason, number>> = {};
  const add = (reason: WithheldReason) => {
    counts[reason] = (counts[reason] ?? 0) + 1;
  };
  if (input.channel !== 'online' || date < localDateAt(input.now, input.timeZone)) return counts;
  const { world } = input;
  const open = arrivalTimes(date, world.services, world.exceptions, 'online', input.slotMinutes);
  const everyWeek = world.services.map((service) => ({ ...service, onlineClosedTimes: [] }));
  // A time closed online is judged as if it were open, so its own reason shows.
  const asOpen: AvailabilityInput = { ...input, world: { ...world, services: everyWeek } };
  const route = partyRoute(input);
  for (const time of arrivalTimes(date, everyWeek, world.exceptions, 'online', input.slotMinutes)) {
    const reading = readings(date, time, input.timeZone).find((r) => r.at.getTime() > input.now.getTime());
    if (!reading) continue;
    const window = bookingWindowReasons(input.settings, input.now, { date, startsAt: reading.at }, input.timeZone);
    const inWindow = !isOutside(input, date) && window.length === 0;
    // Without the online settings: would this time have a place for the party?
    const place =
      route === 'request' ? requestSlot(asOpen, date, time, reading) : tableSlot(asOpen, date, time, reading);
    if (open.includes(time) && inWindow && route !== 'too-large' && place) continue;
    if (!place) add(route === 'request' ? 'full' : seatReason(asOpen, date, time, reading));
    else if (!open.includes(time)) add('online_closed');
    else if (route === 'too-large') add('online_max');
    else add('booking_window');
  }
  return counts;
}

/** Seat reasons that are the restaurant's own setting, not a table in use. */
const SETTING_SEATS: ReadonlySet<string> = new Set([
  'not-online',
  'zone-cap',
  'type-zone',
  'service-zone',
  'below-minimum',
  'blocked',
]);

/** Why no table is offered at one time: a limit, a type rule, a table or zone setting, or no fitting table free. */
function seatReason(input: AvailabilityInput, date: string, time: string, reading: Reading): WithheldReason {
  const fixed = input.typeDurationMinutes;
  const rule = fixed ? { minMinutes: fixed, maxMinutes: fixed } : stayRule(input.stay, input.partySize, date, time);
  const set = feasibleSet(input.world, candidateAt(input, date, time, reading.at, rule.minMinutes));
  if (set.candidateReasons.some((reason) => reason === 'arrival-cap' || reason === 'service-cap')) return 'limit';
  if (set.candidateReasons.some((reason) => reason.startsWith('type-'))) return 'type_rule';
  if (set.candidateReasons.length > 0) return 'full';
  // A valid seat, but excluded from suggestions or in a request zone: a setting keeps it from the guest.
  if (set.feasible.length > 0) return 'table_rule';
  const settingOnly = set.discarded.some(
    (seat) => seat.reasons.length > 0 && seat.reasons.every((reason) => SETTING_SEATS.has(reason)),
  );
  return settingOnly ? 'table_rule' : 'full';
}

// ---- internals ----

interface Reading {
  at: Date;
  occurrence: 'first' | 'second' | null;
}

/** The instants of a wall-clock time: none in the spring gap, two in the autumn repeat (ADR 0016). */
function readings(date: string, time: string, timeZone: string): Reading[] {
  const resolution = resolveLocal(date, time, timeZone);
  if (resolution.kind === 'nonexistent') return [];
  if (resolution.kind === 'ok') return [{ at: resolution.instant, occurrence: null }];
  return resolution.options.map((option) => ({ at: option.instant, occurrence: option.occurrence }));
}

function candidateAt(input: AvailabilityInput, date: string, time: string, at: Date, minutes: number): Candidate {
  return {
    date,
    time,
    startsAt: at,
    durationMinutes: minutes,
    partySize: input.partySize,
    channel: input.channel,
    requiredAttributes: [],
    ...(input.typeRule ? { typeRule: input.typeRule } : {}),
  };
}

/**
 * A time with a table: the longest stay the rules allow, shortened down to
 * their minimum when that is what fits (prototype `stayFit`), with at least
 * one valid seat the system would propose (not an excluded table; DR-58).
 */
function tableSlot(
  input: AvailabilityInput,
  date: string,
  time: string,
  reading: Reading,
  fixedMinutes?: number,
): AvailabilitySlot | null {
  const fixed = fixedMinutes ?? input.typeDurationMinutes;
  const rule = fixed ? { minMinutes: fixed, maxMinutes: fixed } : stayRule(input.stay, input.partySize, date, time);
  for (let minutes = rule.maxMinutes; minutes >= rule.minMinutes; minutes -= input.slotMinutes) {
    const set = feasibleSet(input.world, candidateAt(input, date, time, reading.at, minutes));
    // The service limit and arrival pacing do not depend on the stay: no shorter stay helps.
    if (set.candidateReasons.length > 0) break;
    // DR-191 (B): online, a table in a request zone is never offered to book at once.
    const bookable = set.feasible.filter(
      (seat) => input.channel !== 'online' || !isRequestZone(input.world, seat.zoneId),
    );
    if (bookable.some((seat) => !seat.warnings.includes('excluded'))) {
      return slotOf(time, reading, minutes, minutes < rule.maxMinutes, 'book');
    }
  }
  // DR-191 (B): no table to book at once, but a request zone open for the party: the guest sees "request" only,
  // never whether a table there is free (an experience's fixed stay needs a table, so it never becomes a request).
  if (input.channel === 'online' && fixedMinutes === undefined) {
    const candidate = candidateAt(input, date, time, reading.at, rule.maxMinutes);
    if (input.world.zones.some((zone) => requestZoneOpen(input.world, candidate, zone.id))) {
      return slotOf(time, reading, rule.maxMinutes, false, 'request');
    }
  }
  return null;
}

/** A large-party request (RES-014): no table, but a zone open for the channel with room for it. */
function requestSlot(input: AvailabilityInput, date: string, time: string, reading: Reading): AvailabilitySlot | null {
  const minutes = input.typeDurationMinutes ?? stayRule(input.stay, input.partySize, date, time).maxMinutes;
  const candidate = { ...candidateAt(input, date, time, reading.at, minutes), groupRequest: true };
  const fits = input.world.zones.some((zone) => validateZone(input.world, candidate, zone.id).ok);
  return fits ? slotOf(time, reading, minutes, false, 'request') : null;
}

function slotOf(
  time: string,
  reading: Reading,
  minutes: number,
  shortened: boolean,
  route: 'book' | 'request',
): AvailabilitySlot {
  return {
    time,
    occurrence: reading.occurrence,
    startAt: reading.at.toISOString(),
    durationMinutes: minutes,
    shortened,
    route,
  };
}
