import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  POS_EVENT_LIST_LIMIT,
  POS_SIGNATURE_TOLERANCE_SECONDS,
  PosWalkInEvent,
  type PosEvent,
  type PosEventReason,
  type PosEventResult,
  type PosEventStatus,
  posEventTiming,
  posTableKey,
} from '@guestit/contracts';
import { sql, type Selectable, type Transaction } from 'kysely';
import { ApiError } from '../../../common/api-error';
import { Clock } from '../../../common/clock';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import type { DB, PosEvent as PosEventTable } from '../../../database/db.generated';
import type { TenantContext } from '../../../database/tenant-context';
import { WalkInsService } from '../../assignment-workflow/walk-ins.service';
import { AuditWriter, SYSTEM_ACTOR } from '../../audit/audit-writer';
import { loadReservationSettings } from '../../reservations/reservation-records';
import { ScopedRepository } from '../../tenancy/scoped-repository';
import {
  openSecret,
  POS_WALKINS,
  posAvailable,
  posSignature,
  posUnavailable,
  type PosWalkInsSetup,
  signatureMatches,
} from './pos-walkins.config';

/** A delivery still `processing` after this long is taken over by the next one (a crashed attempt). */
const STALE_PROCESSING_MS = 60_000;

export interface SignedDelivery {
  connectionId: string;
  timestamp: string | undefined;
  signature: string | undefined;
  rawBody: string;
  body: unknown;
}

interface IntakeConnection {
  id: string;
  organisation_id: string;
  location_id: string;
  provider: string;
  status: string;
  secret_ciphertext: string | null;
}

type EventRow = Selectable<PosEventTable>;

interface Outcome {
  status: Exclude<PosEventStatus, 'processing'>;
  reason: PosEventReason | null;
  code?: string | null;
  issues?: { field: string; code: string }[];
  reservationId?: string | null;
  seatLabel?: string | null;
}

/**
 * The POS walk-in intake (block B35; POS-001; FEAT-008 v2.0; registers
 * DR-03, DR-99). A connected POS posts one walk-in per request, signed with
 * its connection's secret. The event is authenticated, recorded once per
 * (connection, event id) and turned into at most one local walk-in through
 * the walk-in service — the reservation domain and the one assignment write
 * path. A repeated delivery returns the first result. Nothing is ever sent
 * to the POS.
 *
 * Processing runs in the request: the reservation domain lives in the api.
 * Each attempt (seated, then unassigned) is its own transaction that also
 * records the outcome, so a reservation and its event row commit together.
 */
@Injectable()
export class PosEventsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(POS_WALKINS) private readonly setup: PosWalkInsSetup,
    @Inject(WalkInsService) private readonly walkIns: WalkInsService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  async receive(delivery: SignedDelivery): Promise<PosEventResult> {
    const setup = this.setup;
    if (!posAvailable(setup)) throw posUnavailable();
    const connection = await this.connection(delivery.connectionId);
    const scope: TenantContext = { organisationId: connection.organisation_id, locationId: connection.location_id };
    const failure = this.authenticate(setup.key, connection, delivery);
    if (failure) {
      await this.inScope(scope, (trx) =>
        this.audit.tenant(
          trx,
          {
            organisationId: scope.organisationId,
            locationId: connection.location_id,
            ...SYSTEM_ACTOR,
            action: 'integration.pos_event_rejected',
            entityType: 'pos_connection',
            entityId: connection.id,
            after: { reason: failure },
          },
          this.clock.now(),
        ),
      );
      throw new ApiError(
        HttpStatus.UNAUTHORIZED,
        'auth',
        'POS_SIGNATURE_INVALID',
        'The event signature is missing, expired or wrong.',
      );
    }
    // The simulated provider sends the normalised model; a real provider's mapper goes here (DR-03).
    const eventId = eventIdOf(delivery.body);
    if (eventId === null) throw ApiError.validation([{ field: 'eventId', code: 'invalid' }]);
    const parsed = PosWalkInEvent.safeParse(delivery.body);
    const claimed = await this.claim(scope, connection, eventId, parsed.success ? parsed.data : null);
    if (claimed.kind === 'done') return resultOf(claimed.row);
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 20).map((issue) => ({
        field: issue.path.map(String).join('.') || 'event',
        code: issue.code === 'invalid_format' || issue.code === 'custom' ? 'format' : issue.code,
      }));
      return this.finish(scope, claimed.row.id, { status: 'rejected', reason: 'invalid', issues });
    }
    return this.process(scope, connection, claimed.row, parsed.data);
  }

  /** The location's last events, newest first (integration.manage). */
  list(scope: TenantContext): Promise<PosEvent[]> {
    const location = scope.locationId;
    if (!location) throw ApiError.notFound();
    return this.inScope(scope, async (trx) => {
      const found = await trx
        .selectFrom('location')
        .select('id')
        .where(this.organisationFilter('location', scope))
        .where('id', '=', location)
        .executeTakeFirst();
      if (!found) throw ApiError.notFound();
      const rows = await trx
        .selectFrom('pos_event as e')
        .innerJoin('pos_connection as c', 'c.id', 'e.connection_id')
        .selectAll('e')
        .select('c.provider')
        .where('e.organisation_id', '=', scope.organisationId)
        .where('e.location_id', '=', location)
        .orderBy('e.received_at', 'desc')
        .orderBy('e.id', 'desc')
        .limit(POS_EVENT_LIST_LIMIT)
        .execute();
      return rows.map(eventOf);
    });
  }

  /** The connection behind the URL: unknown, not active (no secret) or removed is `404`. */
  private async connection(id: string): Promise<IntakeConnection> {
    const { rows } = await sql<IntakeConnection>`
      SELECT * FROM app_pos_connection_for_intake(${id}::uuid)
    `.execute(this.db);
    const row = rows[0];
    if (!row || row.status !== 'active' || !row.secret_ciphertext) throw ApiError.notFound();
    return row;
  }

  /** null when the signature is valid, else why not (never the values). */
  private authenticate(
    key: Buffer,
    connection: IntakeConnection,
    delivery: SignedDelivery,
  ): 'missing' | 'expired' | 'mismatch' | 'secret' | null {
    if (!delivery.timestamp || !delivery.signature || !/^\d{1,12}$/.test(delivery.timestamp)) return 'missing';
    const age = Math.abs(this.clock.now().getTime() / 1000 - Number(delivery.timestamp));
    if (age > POS_SIGNATURE_TOLERANCE_SECONDS) return 'expired';
    const secret = openSecret(key, connection.id, connection.secret_ciphertext!);
    if (secret === null) return 'secret';
    const expected = posSignature(secret, delivery.timestamp, delivery.rawBody);
    return signatureMatches(expected, delivery.signature) ? null : 'mismatch';
  }

  /** Records the event once; a repeat gets the stored result, or takes over a stale attempt. */
  private claim(
    scope: TenantContext,
    connection: IntakeConnection,
    eventId: string,
    event: PosWalkInEvent | null,
  ): Promise<{ kind: 'done' | 'process'; row: EventRow }> {
    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      await trx.updateTable('pos_connection').set({ last_event_at: now }).where('id', '=', connection.id).execute();
      const inserted = await trx
        .insertInto('pos_event')
        .values({
          organisation_id: connection.organisation_id,
          location_id: connection.location_id,
          connection_id: connection.id,
          external_event_id: eventId,
          occurred_at: event ? new Date(event.occurredAt) : null,
          party_size: event?.partySize ?? null,
          table_ref: event?.tableRef ?? null,
          received_at: now,
        })
        .onConflict((oc) => oc.columns(['connection_id', 'external_event_id']).doNothing())
        .returningAll()
        .executeTakeFirst();
      if (inserted) return { kind: 'process', row: inserted };
      const existing = await trx
        .selectFrom('pos_event')
        .selectAll()
        .where('connection_id', '=', connection.id)
        .where('external_event_id', '=', eventId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (existing.status !== 'processing') return { kind: 'done', row: existing };
      if (now.getTime() - new Date(existing.updated_at).getTime() < STALE_PROCESSING_MS) {
        throw ApiError.conflict('POS_EVENT_IN_PROGRESS', 'This event is being processed; send it again shortly.');
      }
      const taken = await trx
        .updateTable('pos_event')
        .set({ updated_at: now })
        .where('id', '=', existing.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      return { kind: 'process', row: taken };
    });
  }

  private async process(
    scope: TenantContext,
    connection: IntakeConnection,
    row: EventRow,
    event: PosWalkInEvent,
  ): Promise<PosEventResult> {
    const timing = posEventTiming(new Date(event.occurredAt), this.clock.now());
    if (timing !== 'ok') return this.finish(scope, row.id, { status: 'rejected', reason: timing });
    const { enabled, table, zones } = await this.inScope(scope, async (trx) => ({
      enabled: (await loadReservationSettings(trx, connection.location_id)).walkinsEnabled,
      table: event.tableRef ? await this.tableNamed(trx, connection.location_id, event.tableRef) : null,
      zones: await this.zonesInOrder(trx, connection.location_id),
    }));
    if (!enabled) return this.finish(scope, row.id, { status: 'rejected', reason: 'walkins_off' });
    const input = {
      at: new Date(event.occurredAt),
      partySize: event.partySize,
      requestId: `pos:${connection.id}:${event.eventId}`,
    };
    // 1. On the named table, if it is free (the capacity check under the lock decides).
    if (table) {
      const seated = await this.attempt(scope, row.id, async (trx) => {
        const created = await this.walkIns.importWithin(trx, scope, { ...input, seatId: table.id }, SYSTEM_ACTOR);
        return { status: 'seated', reason: null, reservationId: created.id, seatLabel: table.label };
      });
      if (seated.ok) return seated.result;
    }
    // 2. Unassigned — in a floor zone without a table, for staff to seat; another party is never moved
    //    (DR-99 c). The named table's zone first, then the zones in the restaurant's order.
    const reason: PosEventReason = !event.tableRef ? 'no_table' : table ? 'table_taken' : 'table_unknown';
    const order = table ? [table.zoneId, ...zones.filter((zone) => zone !== table.zoneId)] : zones;
    let code = 'no-zone';
    for (const zoneId of order) {
      const unassigned = await this.attempt(scope, row.id, async (trx) => {
        const created = await this.walkIns.importWithin(trx, scope, { ...input, zoneId }, SYSTEM_ACTOR);
        return { status: 'unassigned', reason, reservationId: created.id };
      });
      if (unassigned.ok) return unassigned.result;
      code = unassigned.code;
    }
    // 3. Refused: nothing created; staff enter it by hand (DR-99 d).
    return this.finish(scope, row.id, { status: 'refused', reason: 'capacity', code });
  }

  /** One attempt in its own transaction, recording the outcome with it; a refusal (ApiError) rolls back. */
  private async attempt(
    scope: TenantContext,
    id: string,
    work: (trx: Transaction<DB>) => Promise<Outcome>,
  ): Promise<{ ok: true; result: PosEventResult } | { ok: false; code: string }> {
    try {
      const result = await this.inScope(scope, async (trx) => this.record(trx, id, await work(trx)));
      return { ok: true, result };
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) return { ok: false, code: error.code };
      throw error;
    }
  }

  private finish(scope: TenantContext, id: string, outcome: Outcome): Promise<PosEventResult> {
    return this.inScope(scope, (trx) => this.record(trx, id, outcome));
  }

  private async record(trx: Transaction<DB>, id: string, outcome: Outcome): Promise<PosEventResult> {
    const row = await trx
      .updateTable('pos_event')
      .set({
        status: outcome.status,
        reason: outcome.reason,
        code: outcome.code ?? null,
        issues: JSON.stringify(outcome.issues ?? []),
        reservation_id: outcome.reservationId ?? null,
        seat_label: outcome.seatLabel ?? null,
        processed_at: this.clock.now(),
      })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
    return resultOf(row);
  }

  /** The location's zones in the restaurant's order (as the floor shows them). */
  private async zonesInOrder(trx: Transaction<DB>, locationId: string): Promise<string[]> {
    const rows = await trx
      .selectFrom('zone')
      .select('id')
      .where('location_id', '=', locationId)
      .where('archived_at', 'is', null)
      .orderBy('sort_order')
      .orderBy('id')
      .execute();
    return rows.map((row) => row.id);
  }

  /** The location's table with this name (case and spaces ignored); none, or more than one, is unknown. */
  private async tableNamed(
    trx: Transaction<DB>,
    locationId: string,
    name: string,
  ): Promise<{ id: string; label: string; zoneId: string } | null> {
    const rows = await trx
      .selectFrom('floor_table')
      .select(['id', 'label', 'zone_id as zoneId'])
      .where('location_id', '=', locationId)
      .where('archived_at', 'is', null)
      .execute();
    const key = posTableKey(name);
    const matches = rows.filter((row) => posTableKey(row.label) === key);
    return matches.length === 1 ? matches[0]! : null;
  }
}

function eventIdOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const value = (body as { eventId?: unknown }).eventId;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= 100 ? trimmed : null;
}

const iso = (value: Date | string) => new Date(value).toISOString();

function resultOf(row: EventRow): PosEventResult {
  return {
    eventId: row.external_event_id,
    status: row.status as PosEventStatus,
    reason: (row.reason as PosEventReason | null) ?? null,
    code: row.code,
    reservationId: row.reservation_id,
  };
}

function eventOf(row: EventRow & { provider: string }): PosEvent {
  return {
    id: row.id,
    connectionId: row.connection_id,
    provider: row.provider,
    eventId: row.external_event_id,
    occurredAt: row.occurred_at ? iso(row.occurred_at) : null,
    receivedAt: iso(row.received_at),
    partySize: row.party_size,
    tableRef: row.table_ref,
    status: row.status as PosEventStatus,
    reason: (row.reason as PosEventReason | null) ?? null,
    code: row.code,
    issues: Array.isArray(row.issues) ? (row.issues as { field: string; code: string }[]) : [],
    reservationId: row.reservation_id,
    seatLabel: row.seat_label,
  };
}
