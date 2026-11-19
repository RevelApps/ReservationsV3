import { Inject, Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import type { FeasibleSeat, WalkInRequest } from '@guestit/contracts';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import type { AuditActor } from '../audit/audit-writer';
import { arrivalNow } from '../capacity/capacity-records';
import { CapacityService, type RankedSeat } from '../capacity/capacity.service';
import { loadReservationSettings } from '../reservations/reservation-records';
import { type CreatedReservation, ReservationsService } from '../reservations/reservations.service';
import { ScopedRepository } from '../tenancy/scoped-repository';

const WALK_IN_OPTIONS = 6;

export interface WalkInOptionsResult {
  date: string;
  time: string;
  durationMinutes: number;
  items: FeasibleSeat[];
  reasons: string[];
}

/**
 * Walk-ins (block B18; RES-008; register DR-71 d, interpretation 8): a guest
 * at the door is seated now. The arrival is the location's wall clock rounded
 * down to the arrival slot (as the waitlist), the stay follows the party
 * size, the source is `walkin`; the reservation and its final table go
 * through the reservation domain and the one assignment write path, with the
 * full capacity check under the lock. No name is needed.
 */
@Injectable()
export class WalkInsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(CapacityService) private readonly capacity: CapacityService,
    @Inject(ReservationsService) private readonly reservations: ReservationsService,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  /** The free seats now for a party, best first (at most six). Read only. */
  async options(scope: TenantContext, partySize: number): Promise<WalkInOptionsResult> {
    const location = locationOf(scope);
    const arrival = await this.inScope(scope, async (trx) => {
      await this.checkEnabled(trx, location);
      return arrivalNow(trx, location, this.clock.now());
    });
    const { timeZone: _zone, ...when } = arrival;
    const { set, candidate, ranked } = await this.capacity.feasible(scope, { ...when, partySize, channel: 'counter' });
    return {
      date: when.date,
      time: when.time,
      durationMinutes: candidate.durationMinutes,
      items: ranked.slice(0, WALK_IN_OPTIONS).map((seat, index) => toFeasibleSeat(seat, partySize, index)),
      reasons: set.candidateReasons,
    };
  }

  /** A walk-in, seated now; without a named seat the server chooses the best free one under the lock. */
  create(scope: TenantContext, body: WalkInRequest, actor: AuditActor): Promise<CreatedReservation> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.checkEnabled(trx, location);
      const { timeZone: _zone, ...when } = await arrivalNow(trx, location, this.clock.now());
      return this.reservations.createWithin(
        trx,
        scope,
        {
          ...when,
          partySize: body.partySize,
          channel: 'counter',
          source: 'walkin',
          ...(body.seat ? { seatId: body.seat.id } : { autoSeat: true }),
          seatedNow: true,
          ...(body.guest?.name
            ? { contact: { name: body.guest.name, ...(body.guest.phone ? { phone: body.guest.phone } : {}) } }
            : {}),
          ...(body.language ? { language: body.language } : {}),
          note: body.note ?? null,
          ...(body.override ? { override: body.override } : {}),
        },
        actor,
      );
    });
  }

  /**
   * A walk-in imported from the POS (block B35; DR-99 c, e), inside the
   * caller's transaction: the arrival is the event's time rounded down to the
   * arrival slot in the location's time zone; with a table it is seated
   * there (full capacity check under the lock), otherwise it waits in a
   * floor zone without a table for staff to seat. The request id makes a
   * repeated import return the same
   * reservation. The caller checks that walk-ins are on.
   */
  async importWithin(
    trx: Transaction<DB>,
    scope: TenantContext,
    input: { at: Date; partySize: number; requestId: string } & ({ seatId: string } | { zoneId: string }),
    actor: AuditActor,
  ): Promise<CreatedReservation> {
    const location = locationOf(scope);
    const { timeZone: _zone, ...when } = await arrivalNow(trx, location, input.at);
    return this.reservations.createWithin(
      trx,
      scope,
      {
        ...when,
        partySize: input.partySize,
        channel: 'counter',
        source: 'walkin',
        sourceDetail: 'pos',
        requestId: input.requestId,
        ...('seatId' in input ? { seatId: input.seatId, seatedNow: true } : { zoneId: input.zoneId }),
        note: null,
      },
      actor,
    );
  }

  private async checkEnabled(trx: Parameters<typeof loadReservationSettings>[0], location: string): Promise<void> {
    const settings = await loadReservationSettings(trx, location);
    if (!settings.walkinsEnabled) throw ApiError.validation([{ field: 'walkins', code: 'off' }]);
  }
}

/** One seat of the engine's ranking as the API shows it (feasible list and walk-in options). */
export function toFeasibleSeat(seat: RankedSeat, partySize: number, index: number): FeasibleSeat {
  return {
    type: seat.kind,
    id: seat.seatId,
    label: seat.name,
    zoneId: seat.zoneId,
    seats: seat.seats,
    spare: seat.seats - partySize,
    excluded: !seat.proposable,
    belowMinimum: seat.warnings.includes('below-minimum'),
    best: index === 0 && seat.proposable,
  };
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('walk-ins need a location scope');
  return scope.locationId;
}
