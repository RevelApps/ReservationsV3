import { Injectable } from '@nestjs/common';
import type { DecisionTrigger, OptimizerWeights } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import type { DecisionAnalysis } from '../optimizer/explanation';
import { latestPredictions } from '../predictions/prediction-records';

export interface AssignmentSeat {
  kind: 'table' | 'combination';
  id: string;
  /** The physical tables it holds: the table itself, or every table of the combination. */
  tableIds: string[];
}

export interface NewAssignment {
  reservationId: string;
  seat: AssignmentSeat;
  startsAt: Date;
  endsAt: Date;
  turnMinutes: number;
  origin: 'staff' | 'engine' | 'optimizer' | 'import' | 'pos';
  createdBy: string | null;
  /**
   * Block B19: an applied optimizer plan names itself (origin `optimizer`
   * only) and sets the state — provisional before the cutoff, final after it
   * (register DR-85). Other callers leave both out and get `stateFor`.
   */
  plan?: { id: string; optimizerVersion: string; state: 'provisional' | 'final' };
  /**
   * Block B20 (register DR-86 b): every table write records its decision in
   * the decision log, in the same transaction — required, so no write path can
   * skip it.
   */
  decision: AssignmentDecision;
}

/** What the decision log keeps of one table write (OPT-008, OPT-009). */
export interface AssignmentDecision {
  trigger: DecisionTrigger;
  actorType: 'staff' | 'guest' | 'system' | 'import';
  seatLabel: string;
  analysis: DecisionAnalysis;
  weights: OptimizerWeights;
  overrideReason?: string | null;
  at: Date;
}

/** The active assignment of a reservation, as the screens see it (block B18). */
export interface ActiveAssignment {
  id: string;
  reservationId: string;
  state: 'provisional' | 'final';
  locked: boolean;
  origin: NewAssignment['origin'];
}

/**
 * Block B18 (register DR-71 a): a table the server chose for an online
 * booking is provisional; every other origin is final. Only `engine` is
 * provisional by default; an applied optimizer plan passes its own state (block B19).
 */
export const stateFor = (origin: NewAssignment['origin']): 'provisional' | 'final' =>
  origin === 'engine' ? 'provisional' : 'final';

/**
 * The assignment service (block B12; ADR 0004): the only code that writes
 * `table_assignment` and `table_occupancy` (a static test checks it). It runs
 * inside the caller's capacity transaction, after the capacity check. The
 * exclusion constraint on `table_occupancy` is the last word on double
 * occupancy (CAP-003): a race loses with SQLSTATE 23P01, which the capacity
 * service turns into 409 CAPACITY_CHANGED. Nothing here moves a confirmed
 * assignment by itself (decision B11). Block B18 adds the state and the lock
 * (register DR-71): provisional or final, finalised when the guest arrives,
 * locked and unlocked by staff — written here and nowhere else.
 */
@Injectable()
export class AssignmentService {
  /**
   * The active assignment by its id; with `forUpdate` (the default) its row is
   * locked until the transaction ends. Read it unlocked first when the
   * reservation row must be locked before it (lock order: reservation, then
   * assignment — as a move does; block B26, DR-111 i).
   */
  async active(
    trx: Transaction<DB>,
    scope: TenantContext & { locationId: string },
    assignmentId: string,
    options: { forUpdate?: boolean } = {},
  ): Promise<ActiveAssignment | null> {
    const row = await trx
      .selectFrom('table_assignment')
      .select(['id', 'reservation_id', 'state', 'locked', 'origin'])
      .where('location_id', '=', scope.locationId)
      .where('id', '=', assignmentId)
      .where('active', '=', true)
      .$if(options.forUpdate !== false, (qb) => qb.forUpdate())
      .executeTakeFirst();
    return row
      ? {
          id: row.id,
          reservationId: row.reservation_id,
          state: row.state as ActiveAssignment['state'],
          locked: row.locked,
          origin: row.origin as ActiveAssignment['origin'],
        }
      : null;
  }

  /**
   * The guest arrived (DR-71 interpretation 2): a provisional assignment
   * becomes final in place — the same row, no new history row.
   */
  async finalise(
    trx: Transaction<DB>,
    scope: TenantContext & { locationId: string },
    reservationId: string,
  ): Promise<void> {
    await trx
      .updateTable('table_assignment')
      .set({ state: 'final' })
      .where('location_id', '=', scope.locationId)
      .where('reservation_id', '=', reservationId)
      .where('active', '=', true)
      .where('state', '=', 'provisional')
      .execute();
  }

  /** Locks (final, locked) or unlocks (stays final) one active assignment (DR-71 b). */
  async setLock(
    trx: Transaction<DB>,
    scope: TenantContext & { locationId: string },
    assignmentId: string,
    lock: { by: string | null; at: Date } | null,
  ): Promise<void> {
    await trx
      .updateTable('table_assignment')
      .set(
        lock
          ? { locked: true, state: 'final', locked_by: lock.by, locked_at: lock.at }
          : { locked: false, locked_by: null, locked_at: null },
      )
      .where('location_id', '=', scope.locationId)
      .where('id', '=', assignmentId)
      .where('active', '=', true)
      .execute();
  }

  async assign(
    trx: Transaction<DB>,
    scope: TenantContext & { locationId: string },
    input: NewAssignment,
  ): Promise<string> {
    const row = await trx
      .insertInto('table_assignment')
      .values({
        organisation_id: scope.organisationId,
        location_id: scope.locationId,
        reservation_id: input.reservationId,
        table_id: input.seat.kind === 'table' ? input.seat.id : null,
        combination_id: input.seat.kind === 'combination' ? input.seat.id : null,
        state: input.plan?.state ?? stateFor(input.origin),
        origin: input.origin,
        plan_id: input.plan?.id ?? null,
        optimizer_version: input.plan?.optimizerVersion ?? null,
        starts_at: input.startsAt,
        ends_at: input.endsAt,
        turn_minutes: input.turnMinutes,
        created_by: input.createdBy,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.recordDecision(trx, scope, input, row.id);
    const occupiedUntil = new Date(input.endsAt.getTime() + input.turnMinutes * 60_000);
    await trx
      .insertInto('table_occupancy')
      .values(
        input.seat.tableIds.map((tableId) => ({
          assignment_id: row.id,
          table_id: tableId,
          organisation_id: scope.organisationId,
          location_id: scope.locationId,
          occupied: sql<string>`tstzrange(${input.startsAt}::timestamptz, ${occupiedUntil}::timestamptz, '[)')`,
        })),
      )
      .execute();
    return row.id;
  }

  /** The decision log entry of one table write (block B20; DR-86 b). No personal data. */
  private async recordDecision(
    trx: Transaction<DB>,
    scope: TenantContext & { locationId: string },
    input: NewAssignment,
    assignmentId: string,
  ): Promise<void> {
    const { decision } = input;
    const reservation = await trx
      .selectFrom('reservation')
      .select('version')
      .where('location_id', '=', scope.locationId)
      .where('id', '=', input.reservationId)
      .executeTakeFirstOrThrow();
    const firstChoice = decision.analysis.firstChoice;
    // The stay predicted for this reservation when it was booked or last changed (block B21b; DR-89).
    const predicted = await latestPredictions(trx, scope.locationId, input.reservationId);
    await trx
      .insertInto('optimizer_decision')
      .values({
        organisation_id: scope.organisationId,
        location_id: scope.locationId,
        occurred_at: decision.at,
        kind: 'assignment',
        trigger: decision.trigger,
        origin: input.origin,
        reservation_id: input.reservationId,
        reservation_version: reservation.version,
        assignment_id: assignmentId,
        seat_json: JSON.stringify({ type: input.seat.kind, id: input.seat.id, label: decision.seatLabel }),
        plan_id: input.plan?.id ?? null,
        optimizer_version: input.plan?.optimizerVersion ?? null,
        candidates_json: JSON.stringify(decision.analysis.candidates),
        constraints_json: JSON.stringify(decision.analysis.constraints),
        scores_json: JSON.stringify({ weights: decision.weights, chosen: decision.analysis.chosenScore }),
        predicted_duration_min: predicted.durationMinutes,
        prediction_ids: predicted.ids,
        staff_override: input.origin === 'staff' && firstChoice !== null && firstChoice !== input.seat.id,
        override_reason: decision.overrideReason ?? null,
        actor_type: decision.actorType,
        actor_id: input.createdBy,
      })
      .execute();
  }

  /** Ends the active assignment of a reservation (history stays) and frees its tables in the same transaction. */
  async release(
    trx: Transaction<DB>,
    scope: TenantContext & { locationId: string },
    reservationId: string,
    now: Date,
  ): Promise<void> {
    const ended = await trx
      .updateTable('table_assignment')
      .set({ active: false, deactivated_at: now })
      .where('location_id', '=', scope.locationId)
      .where('reservation_id', '=', reservationId)
      .where('active', '=', true)
      .returning('id')
      .execute();
    if (ended.length === 0) return;
    await trx
      .deleteFrom('table_occupancy')
      .where('location_id', '=', scope.locationId)
      .where(
        'assignment_id',
        'in',
        ended.map((row) => row.id),
      )
      .execute();
  }

  /**
   * The guests left (visit status done, RES-006): the tables are free from
   * `leftAt` plus the assignment's turn time, never later than planned.
   */
  async endStay(
    trx: Transaction<DB>,
    scope: TenantContext & { locationId: string },
    reservationId: string,
    leftAt: Date,
  ): Promise<void> {
    await sql`
      UPDATE table_occupancy o
         SET occupied = tstzrange(
               lower(o.occupied),
               least(upper(o.occupied),
                     greatest(${leftAt}::timestamptz, lower(o.occupied) + interval '1 minute')
                       + make_interval(mins => a.turn_minutes)),
               '[)')
        FROM table_assignment a
       WHERE a.id = o.assignment_id
         AND a.location_id = ${scope.locationId}
         AND a.reservation_id = ${reservationId}
         AND a.active`.execute(trx);
  }

  /**
   * A visit that was done is reopened: its tables are held for the full
   * planned stay again. When another reservation took a table meanwhile the
   * exclusion constraint refuses (23P01; acceptance 6 of block B13).
   */
  async restoreStay(
    trx: Transaction<DB>,
    scope: TenantContext & { locationId: string },
    reservationId: string,
  ): Promise<void> {
    await sql`
      UPDATE table_occupancy o
         SET occupied = tstzrange(a.starts_at, a.ends_at + make_interval(mins => a.turn_minutes), '[)')
        FROM table_assignment a
       WHERE a.id = o.assignment_id
         AND a.location_id = ${scope.locationId}
         AND a.reservation_id = ${reservationId}
         AND a.active`.execute(trx);
  }
}
