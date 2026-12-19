import { Inject, Injectable } from '@nestjs/common';
import type { TableAttribute } from '@guestit/contracts';
import { addDays, boundaryInstant, isTimeZone, type Occurrence } from '@guestit/backend';
import type { Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { loadBlocks, loadCombinations, loadTables, loadZones } from '../floor/floor.repository';
import { resolveArrival } from '../services/local-arrival';
import {
  loadExceptions,
  loadServices,
  loadSettings,
  toDateException,
  toStaySettings,
  toWeekService,
} from '../services/service-records';
import { type ChannelKey, stayFor } from '../services/service-rules';
import { ScopedRepository } from '../tenancy/scoped-repository';
import {
  type Candidate,
  type FeasibleSet,
  feasibleSet,
  type Occupancy,
  type SeatVerdict,
  validateSeat,
  type World,
} from './constraint-engine';

/** A reservation to seat, as callers (blocks B12, B13, B18, B20) describe it. */
export interface SeatingRequest {
  reservationId?: string;
  /** The arrival on the location's wall clock (ADR 0016). */
  date: string;
  time: string;
  occurrence?: Occurrence;
  partySize: number;
  channel: ChannelKey;
  /** Default: the stay the location's rules assign (SVC-007). */
  durationMinutes?: number;
  requiredAttributes?: TableAttribute[];
}

export interface LoadedWorld {
  timeZone: string;
  world: World;
  stay: ReturnType<typeof toStaySettings>;
}

/**
 * Reads what the constraint engine needs for one location and business date
 * — the floor (block B10), the services, exceptions and stay settings (block
 * B09) — in the caller's scope, and runs the engine (block B11). Internal:
 * `POST /…/assignments/feasible` exposes it in block B18. Existing occupancy
 * is passed in; block B12 reads it from `table_assignment`. Nothing here
 * writes; if loading or the engine fails, the caller gets the error and no
 * set, so nothing is assigned (acceptance 4).
 */
@Injectable()
export class ConstraintsService extends ScopedRepository {
  constructor(@Inject(DATABASE) database: Database | null) {
    super(database);
  }

  /** The engine's input around one local date (the evening before and the night after included). */
  load(scope: TenantContext, date: string, occupancies: Occupancy[] = []): Promise<LoadedWorld> {
    return this.inScope(scope, (trx) => loadWorld(trx, scope, date, occupancies));
  }

  /** The feasible set of one reservation. */
  async feasibleSet(
    scope: TenantContext,
    request: SeatingRequest,
    occupancies: Occupancy[] = [],
  ): Promise<FeasibleSet> {
    const loaded = await this.load(scope, request.date, occupancies);
    return feasibleSet(loaded.world, candidateOf(loaded, request));
  }

  /** The feasible sets of many reservations of one date (a whole service), read once. */
  async feasibleSets(
    scope: TenantContext,
    date: string,
    requests: SeatingRequest[],
    occupancies: Occupancy[] = [],
  ): Promise<FeasibleSet[]> {
    const loaded = await this.load(scope, date, occupancies);
    return requests.map((request) => feasibleSet(loaded.world, candidateOf(loaded, request)));
  }

  /** Is one seat valid for the reservation — the same answer as the feasible set (acceptance 1). */
  async validate(
    scope: TenantContext,
    request: SeatingRequest,
    seatId: string,
    occupancies: Occupancy[] = [],
  ): Promise<SeatVerdict> {
    const loaded = await this.load(scope, request.date, occupancies);
    return validateSeat(loaded.world, candidateOf(loaded, request), seatId);
  }
}

/** A request on the location's wall clock as the engine's candidate; refuses non-existent or ambiguous times. */
export function candidateOf(loaded: LoadedWorld, request: SeatingRequest): Candidate {
  const arrival = resolveArrival(request, loaded.timeZone, loaded.world.services, loaded.world.exceptions);
  return {
    reservationId: request.reservationId,
    date: request.date,
    time: request.time,
    startsAt: arrival.at,
    durationMinutes: request.durationMinutes ?? stayFor(loaded.stay, request.partySize, request.date, request.time),
    partySize: request.partySize,
    channel: request.channel,
    requiredAttributes: request.requiredAttributes ?? [],
  };
}

/** Reads the engine's input inside the caller's transaction (the capacity service reads it under its lock). */
/** A zone as the engine reads it. */
function engineZone(zone: Awaited<ReturnType<typeof loadZones>>[number]): World['zones'][number] {
  return {
    id: zone.id,
    onlineBookable: zone.onlineBookable,
    archived: zone.archived,
    sortOrder: zone.sortOrder,
    overbookPct: zone.overbookPct,
    bookingMode: zone.bookingMode,
  };
}

/**
 * The engine's zones of a location, archived ones too, as `loadWorld` reads
 * them: read again once the capacity lock is held (DR-191 (B), review round 4).
 */
export async function loadEngineZones(trx: Transaction<DB>, locationId: string): Promise<World['zones']> {
  return (await loadZones(trx, locationId, { includeArchived: true })).map(engineZone);
}

export function loadWorld(
  trx: Transaction<DB>,
  scope: TenantContext,
  date: string,
  occupancies: Occupancy[],
): Promise<LoadedWorld> {
  return loadWorldRange(trx, scope, date, date, occupancies);
}

/**
 * The engine's input for the local dates first…last, the evening before and
 * the night after included (block B14: the availability of a whole month is
 * read once).
 */
export async function loadWorldRange(
  trx: Transaction<DB>,
  scope: TenantContext,
  first: string,
  last: string,
  occupancies: Occupancy[],
): Promise<LoadedWorld> {
  if (!scope.locationId) throw new Error('constraints need a location scope');
  const locationId = scope.locationId;
  const location = await trx
    .selectFrom('location')
    .select('timezone')
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', locationId)
    .executeTakeFirst();
  if (!location) throw ApiError.notFound();
  if (!isTimeZone(location.timezone)) throw new Error('location has an unknown time zone');
  const timeZone = location.timezone;
  const [zones, tables, combinations, blocks, services, exceptions, settings] = await Promise.all([
    loadZones(trx, locationId, { includeArchived: true }),
    loadTables(trx, locationId, { includeArchived: true }),
    loadCombinations(trx, locationId, { includeArchived: true }),
    loadBlocks(trx, locationId, timeZone, {
      from: boundaryInstant(addDays(first, -1), '00:00', timeZone),
      to: boundaryInstant(addDays(last, 2), '00:00', timeZone),
    }),
    loadServices(trx, locationId, { includeArchived: true }),
    loadExceptions(trx, locationId, { from: addDays(first, -1), to: addDays(last, 1), includeArchived: false }),
    loadSettings(trx, locationId),
  ]);
  return {
    timeZone,
    stay: toStaySettings(settings),
    world: {
      zones: zones.map(engineZone),
      tables: tables.map((table) => ({
        id: table.id,
        zoneId: table.zoneId,
        label: table.label,
        seats: table.seats,
        minParty: table.minParty,
        onlineBookable: table.onlineBookable,
        excluded: table.excluded,
        attributes: table.attributes,
        sortOrder: table.sortOrder,
        archived: table.archived,
      })),
      combinations: combinations.map((combination) => ({
        id: combination.id,
        zoneId: combination.zoneId,
        name: combination.name,
        tableIds: combination.tableIds,
        seats: combination.seats,
        minParty: combination.minParty,
        onlineBookable: combination.onlineBookable,
        archived: combination.archived,
      })),
      blocks: blocks.map((block) => ({
        tableId: block.tableId,
        startsAt: new Date(block.startsAt),
        endsAt: new Date(block.endsAt),
      })),
      services: services.map(toWeekService),
      exceptions: exceptions.map(toDateException),
      turnMinutes: settings.turnMinutes,
      occupancies,
    },
  };
}
