import type { AdviceChange, AdviceDay, AdviceItem } from '@guestit/contracts';
import type { EngineCombination, EngineTable, World } from '../constraints/constraint-engine';
import { type AvailabilityInput, daySlots, partyRoute, worldAround } from '../availability/availability-rules';

/**
 * The watcher's rules (FEAT-037; register DR-197). Pure. The advice comes from
 * the same engine the widget asks: the online times of a party are computed
 * as they are, and again with every minimum lowered to the party. Times that
 * only the second answer has are refused by a minimum alone; the free tables
 * that are big enough and refuse the party by their minimum are named.
 */

/** A table this big that small parties can book online is advice of its own. */
export const LARGE_TABLE_SEATS = 20;
/** Small enough to be advice at a large table. */
export const SMALL_PARTY = 4;

/**
 * Signals need enough data to mean something (FEAT-037 part 3). One place, so a
 * pilot can tune them; below a threshold the watcher says nothing.
 */
export const SIGNALS = {
  /** Searches of one party size that found no time that whole day, over the demand period. */
  minRejected: 5,
  /** Bookings in the period before a table that stood empty is worth naming. */
  minBookingsForIdle: 20,
  /** Settled bookings on one weekday before its no-show share is judged. */
  minSettled: 20,
  /** A no-show share at or above this is advice. */
  noShowShare: 0.08,
} as const;

export interface Demand {
  requests: number;
  rejected: number;
}

const live = (world: World) => {
  const zones = new Map(world.zones.map((zone) => [zone.id, zone]));
  const open = (zoneId: string) => {
    const zone = zones.get(zoneId);
    return zone !== undefined && !zone.archived && zone.onlineBookable;
  };
  return {
    tables: world.tables.filter((t) => !t.archived && !t.excluded && t.onlineBookable && open(t.zoneId)),
    combinations: world.combinations.filter((c) => !c.archived && c.onlineBookable && open(c.zoneId)),
  };
};

/** Advice from the settings alone: combinations that promise more than their seats, large tables for two. */
export function settingsAdvice(world: World): AdviceItem[] {
  const items: AdviceItem[] = [];
  const seatsOf = new Map(world.tables.map((t) => [t.id, t.seats]));
  for (const combination of world.combinations.filter((c) => !c.archived)) {
    const seats = combination.tableIds.reduce((sum, id) => sum + (seatsOf.get(id) ?? 0), 0);
    if (seats > 0 && combination.seats > seats) {
      items.push(
        item('combination-seats', {
          subjects: [combination.name],
          maxParty: combination.seats,
          seats,
          changes: [change('combination', combination.id, combination.name, 'seats', combination.seats, seats)],
        }),
      );
    }
  }
  const large = live(world)
    .tables.filter((t) => t.seats >= LARGE_TABLE_SEATS && t.minParty <= SMALL_PARTY)
    .sort(bySort);
  if (large.length > 0) {
    items.push(
      item('large-table-online', {
        subjects: large.map((t) => t.label),
        changes: large.map((t) => change('table', t.id, t.label, 'onlineBookable', true, false)),
      }),
    );
  }
  return items;
}

export interface History {
  /** Searches per party size over the demand period. */
  demand: Map<number, Demand>;
  /** Bookings over the idle period, and the tables any of them used (directly or in a combination). */
  bookings: number;
  usedTableIds: Set<string>;
  /** Per ISO weekday over the no-show period: no-shows and settled bookings (arrived or no-show). */
  weekdays: { weekday: number; noShows: number; settled: number }[];
}

/** Signals from what happened: searches without any time, tables nobody used, weekdays with many no-shows. */
export function signalAdvice(world: World, history: History, alreadyAdvised: Set<number>): AdviceItem[] {
  const items: AdviceItem[] = [];
  for (const [partySize, d] of [...history.demand].sort((a, b) => a[0] - b[0])) {
    // A party size the minimum advice already covers is not repeated.
    if (d.rejected < SIGNALS.minRejected || alreadyAdvised.has(partySize)) continue;
    items.push(item('searches-without-time', { partySize, count: d.rejected, of: d.requests, demand: d }));
  }
  if (history.bookings >= SIGNALS.minBookingsForIdle) {
    const idle = live(world)
      .tables.filter((t) => !history.usedTableIds.has(t.id))
      .sort(bySort);
    if (idle.length > 0) {
      items.push(item('idle-tables', { subjects: idle.map((t) => t.label), count: idle.length, of: history.bookings }));
    }
  }
  for (const day of [...history.weekdays].sort((a, b) => a.weekday - b.weekday)) {
    if (day.settled < SIGNALS.minSettled || day.noShows / day.settled < SIGNALS.noShowShare) continue;
    items.push(item('no-shows', { weekday: day.weekday, count: day.noShows, of: day.settled }));
  }
  return items;
}

/**
 * Per party size, the dates on which online times are missing only because of
 * a minimum. `input` is loaded for the whole period (its party size is
 * replaced); `dates` are the dates to look at.
 */
export function minimumAdvice(
  input: AvailabilityInput,
  dates: string[],
  partySizes: number[],
  demand: Map<number, Demand>,
): AdviceItem[] {
  const items: AdviceItem[] = [];
  for (const partySize of partySizes) {
    const party = { ...input, partySize };
    if (party.channel !== 'online' || partyRoute(party) !== 'book') continue;
    const days: AdviceDay[] = [];
    const blockers = new Map<string, Blocker>();
    for (const date of dates) {
      const found = minimumDay(party, date);
      if (!found) continue;
      days.push(found.day);
      for (const blocker of found.blockers) blockers.set(blocker.id, blocker);
    }
    if (days.length === 0) continue;
    const subjects = [...new Set(days.flatMap((d) => d.tables))];
    const changes = [...blockers.values()].map((b) =>
      change(b.target, b.id, b.label, 'minParty', b.minParty, partySize),
    );
    items.push(item('minimum-blocks', { partySize, days, subjects, demand: demand.get(partySize) ?? null, changes }));
  }
  return items;
}

interface Blocker {
  target: 'table' | 'combination';
  id: string;
  label: string;
  minParty: number;
}

function minimumDay(input: AvailabilityInput, date: string): { day: AdviceDay; blockers: Blocker[] } | null {
  const world = worldAround(input.world, date, input.timeZone);
  const real = daySlots({ ...input, world }, date);
  const lower = <T extends EngineTable | EngineCombination>(seat: T): T =>
    seat.minParty > input.partySize ? { ...seat, minParty: input.partySize } : seat;
  const relaxed: World = { ...world, tables: world.tables.map(lower), combinations: world.combinations.map(lower) };
  const offered = new Set(real.map((slot) => slot.startAt));
  const missing = daySlots({ ...input, world: relaxed }, date).filter((slot) => !offered.has(slot.startAt));
  if (missing.length === 0) return null;
  const first = missing[0]!;
  const from = Date.parse(first.startAt);
  const to = from + (first.durationMinutes + world.turnMinutes) * 60_000;
  const membersOf = new Map(world.combinations.map((c) => [c.id, c.tableIds]));
  const busy = new Set<string>();
  for (const occupancy of world.occupancies) {
    const start = occupancy.startsAt.getTime();
    const end = occupancy.endsAt.getTime() + world.turnMinutes * 60_000;
    if (start >= to || end <= from) continue;
    for (const id of membersOf.get(occupancy.seatId) ?? [occupancy.seatId]) busy.add(id);
  }
  const { tables, combinations } = live(world);
  // Only the closest fit is advice: lowering the minimum of a table for twelve does not help a pair.
  const free = tables.filter((t) => !busy.has(t.id) && t.seats >= input.partySize && t.minParty > input.partySize);
  const closest = Math.min(...free.map((t) => t.seats));
  const blockers: Blocker[] =
    free.length > 0
      ? free
          .filter((t) => t.seats === closest)
          .sort(bySort)
          .map((t) => ({ target: 'table', id: t.id, label: t.label, minParty: t.minParty }))
      : combinations
          .filter(
            (c) =>
              c.seats >= input.partySize && c.minParty > input.partySize && c.tableIds.every((id) => !busy.has(id)),
          )
          .map((c) => ({ target: 'combination', id: c.id, label: c.name, minParty: c.minParty }));
  return {
    day: { date, times: missing.map((slot) => slot.time), tables: blockers.map((b) => b.label) },
    blockers,
  };
}

/** One past date and party size on which widget attempts got no time by a table rule and booked nothing. */
export interface Refused {
  date: string;
  partySize: number;
  attempts: number;
  guests: number;
}

/**
 * Looking back (FEAT-039; product owner, 22 Dec 2026): refusing a party only counts as missed when the
 * tables that refused it by their minimum then stayed empty. If they filled up, the minimum was a sound
 * choice and there is nothing to advise. Each past date is computed again with the bookings as they ended
 * up, as if the guest asked at `before(date)`: when a minimum still keeps times from the party, those
 * tables stood empty (missed); when it does not, they filled or the minimum was not the cause (deliberate).
 * A date of today or later is not judged here: `minimumAdvice` shows it as still open.
 */
export function hindsightAdvice(
  input: AvailabilityInput,
  refused: Refused[],
  before: (date: string) => Date,
): AdviceItem[] {
  const items: AdviceItem[] = [];
  const sizes = [...new Set(refused.map((row) => row.partySize))].sort((a, b) => a - b);
  for (const partySize of sizes) {
    const party = { ...input, partySize };
    if (party.channel !== 'online' || partyRoute(party) !== 'book') continue;
    const rows = refused.filter((row) => row.partySize === partySize).sort((a, b) => a.date.localeCompare(b.date));
    const days: AdviceDay[] = [];
    const blockers = new Map<string, Blocker>();
    let missedGuests = 0;
    let allGuests = 0;
    for (const row of rows) {
      allGuests += row.guests;
      const found = minimumDay({ ...party, now: before(row.date) }, row.date);
      if (!found) {
        days.push({
          date: row.date,
          times: [],
          tables: [],
          verdict: 'deliberate',
          attempts: row.attempts,
          guests: row.guests,
        });
        continue;
      }
      missedGuests += row.guests;
      days.push({ ...found.day, verdict: 'missed', attempts: row.attempts, guests: row.guests });
      for (const blocker of found.blockers) blockers.set(blocker.id, blocker);
    }
    if (days.length === 0) continue;
    const missed = days.filter((day) => day.verdict === 'missed');
    const subjects = [...new Set(missed.flatMap((day) => day.tables))];
    const changes = [...blockers.values()].map((b) =>
      change(b.target, b.id, b.label, 'minParty', b.minParty, partySize),
    );
    items.push(item('minimum-hindsight', { partySize, days, subjects, count: missedGuests, of: allGuests, changes }));
  }
  // The hardest advice first: guests missed while tables stood empty.
  return items.sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
}

const bySort = (a: EngineTable, b: EngineTable) => a.label.localeCompare(b.label, 'nl', { numeric: true });

function change(
  target: AdviceChange['target'],
  id: string,
  label: string,
  field: AdviceChange['field'],
  from: number | boolean,
  to: number | boolean,
): AdviceChange {
  return { target, id, label, field, from, to };
}

function item(kind: AdviceItem['kind'], extra: Partial<AdviceItem>): AdviceItem {
  return {
    kind,
    partySize: null,
    days: [],
    subjects: [],
    maxParty: null,
    seats: null,
    demand: null,
    weekday: null,
    count: null,
    of: null,
    changes: [],
    ...extra,
  };
}
