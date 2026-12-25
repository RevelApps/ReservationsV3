import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateWaitlistEntryRequest,
  PermissionKey,
  SeatChoice,
  UpdateWaitlistEntryRequest,
  WaitlistAnswerRequest,
  WaitlistConvertRequest,
  WaitlistOfferRequest,
  WaitlistPriority,
  WaitlistStatus,
  Locale,
} from '@guestit/contracts';
import { NotificationPlanner, toLocal } from '@guestit/backend';
import { type Selectable, sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB, WaitlistEntry as WaitlistRow } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { arrivalNow } from '../capacity/capacity-records';
import { CapacityService, type Override } from '../capacity/capacity.service';
import { normalisePhone } from '../guests/identity-keys';
import { loadReservationSettings, type Reservation } from '../reservations/reservation-records';
import { type CreatedReservation, ReservationsService } from '../reservations/reservations.service';
import { currentBusinessDate } from '../services/service-records';
import { wallClock } from '../services/service-rules';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';

/** A waitlist entry in the domain shape (block B17; RES-009). */
export interface WaitlistEntry {
  id: string;
  locationId: string;
  businessDate: string;
  name: string;
  phone: string | null;
  email: string | null;
  language: Locale;
  partySize: number;
  wantedTime: string | null;
  quotedMinutes: number | null;
  priority: WaitlistPriority;
  note: string | null;
  status: WaitlistStatus;
  offer: { seatId: string; offeredAt: Date; expiresAt: Date; expired: boolean } | null;
  reservationId: string | null;
  version: number;
  createdAt: Date;
  closedAt: Date | null;
}

export type WaitlistOutcome = 'seated' | 'moved' | 'lapsed' | 'declined' | 'expired' | 'booked';

export interface WaitlistResult {
  entry: WaitlistEntry;
  outcome: WaitlistOutcome;
  reservation: Reservation | null;
}

const OPEN: readonly WaitlistStatus[] = ['waiting', 'offered'];
const DEFAULT_WAIT_MINUTES = 30;

/**
 * The waitlist (block B17; RES-009; register DR-68), as the prototype's
 * addWait, offerWait, waitAnswer, waitToRes and dropWait — but every seat
 * comes from the one capacity check and every booking from the one
 * reservation write path, in the same transaction as the entry's change:
 *   - an offer asks the capacity check (under the lock, without writing) for
 *     the best free table now, or validates the one staff name, and records
 *     it with the answer deadline; nothing is sent to the guest (block B22);
 *   - an accepted offer books that table now with the guest seated; when it
 *     was taken meanwhile the server chooses another, otherwise the offer
 *     lapses and the guest stays on the list (prototype acc §21);
 *   - converting books a reservation at the wanted time.
 * Entries are never deleted. Audit records carry no name or phone.
 */
@Injectable()
export class WaitlistService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(CapacityService) private readonly capacity: CapacityService,
    @Inject(ReservationsService) private readonly reservations: ReservationsService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
    @Inject(NotificationPlanner) private readonly notifications: NotificationPlanner,
  ) {
    super(database);
  }

  /** The open entries of a business date: priority first, then who waits longest. */
  list(scope: TenantContext, businessDate: string): Promise<WaitlistEntry[]> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const rows = await trx
        .selectFrom('waitlist_entry')
        .selectAll()
        .select((eb) => eb.cast<string>('business_date', 'text').as('business_date_text'))
        .where('location_id', '=', location)
        .where('organisation_id', '=', scope.organisationId)
        .where('business_date', '=', businessDate as never)
        .where('status', 'in', OPEN as WaitlistStatus[])
        .orderBy((eb) => eb.case().when('priority', '=', 'high').then(0).else(1).end())
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      const now = this.clock.now();
      return rows.map((row) => toEntry(row, now));
    });
  }

  async add(scope: TenantContext, input: CreateWaitlistEntryRequest, actor: AuditActor): Promise<WaitlistEntry> {
    await this.authorise(scope, actor, 'reservation.create');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const settings = await loadReservationSettings(trx, location);
      if (!settings.waitlistEnabled) throw ApiError.validation([{ field: 'waitlist', code: 'off' }]);
      const zone = await timeZoneOf(trx, location);
      const now = this.clock.now();
      const businessDate = input.businessDate ?? (await currentBusinessDate(trx, location, zone, now));
      if (settings.waitlistMaxParties !== null) {
        await this.ensureRoom(trx, location, businessDate, settings.waitlistMaxParties);
      }
      const quoted = settings.waitlistQuotedMinutes;
      // Prototype addWait: the wanted time is now plus the quoted wait, or half an hour.
      const wantedTime =
        input.wantedTime ??
        wallClock(toLocal(now, zone).date, minutesOf(toLocal(now, zone).time) + (quoted ?? DEFAULT_WAIT_MINUTES)).time;
      const phone = input.phone ? await this.phone(trx, scope, input.phone) : null;
      const row = await trx
        .insertInto('waitlist_entry')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          business_date: businessDate as never,
          name: input.name.trim(),
          phone,
          email: input.email?.trim() || null,
          language: input.language ?? 'nl',
          party_size: input.partySize,
          wanted_time: wantedTime,
          quoted_minutes: quoted,
          priority: input.priority ?? 'normal',
          note: input.note?.trim() || null,
        })
        .returningAll()
        .returning((eb) => eb.cast<string>('business_date', 'text').as('business_date_text'))
        .executeTakeFirstOrThrow();
      const entry = toEntry(row, now);
      await this.record(trx, scope, actor, 'waitlist.create', entry.id, undefined, snapshot(entry));
      return entry;
    });
  }

  /**
   * ZC item 7: the waitlist limit — at most `max` open entries (waiting or
   * offered) on one business date. The lock makes two adds at once count in
   * turn (the count runs after the lock, so under READ COMMITTED it sees the
   * entry the other add committed); seated, booked and removed entries free
   * their place.
   */
  private async ensureRoom(trx: Transaction<DB>, location: string, businessDate: string, max: number): Promise<void> {
    // The key is built in SQL from the canonical uuid and date text: the same
    // location spelled in upper case (or a date written differently) must take
    // the same lock, or two adds could each see the last free place.
    await sql`SELECT pg_advisory_xact_lock(hashtext('waitlist:' || ${location}::uuid::text || ':' || ${businessDate}::date::text))`.execute(
      trx,
    );
    const { open } = await trx
      .selectFrom('waitlist_entry')
      .select((eb) => eb.fn.countAll<string>().as('open'))
      .where('location_id', '=', location)
      .where('business_date', '=', businessDate as never)
      .where('status', 'in', OPEN as WaitlistStatus[])
      .executeTakeFirstOrThrow();
    if (Number(open) >= max) {
      throw ApiError.conflict('WAITLIST_FULL', 'The waitlist of this date is full.');
    }
  }

  async update(
    scope: TenantContext,
    id: string,
    body: UpdateWaitlistEntryRequest,
    actor: AuditActor,
  ): Promise<WaitlistEntry> {
    await this.authorise(scope, actor, 'reservation.create');
    return this.inScope(scope, async (trx) => {
      const current = await this.locked(trx, scope, id, body.version);
      if (!OPEN.includes(current.status)) throw ApiError.invalidTransition('status', `entry-${current.status}`);
      const { patch } = body;
      const phone =
        patch.phone === undefined ? undefined : patch.phone === null ? null : await this.phone(trx, scope, patch.phone);
      const changed = Object.keys(patch).length > 0;
      if (!changed) return current;
      const row = await trx
        .updateTable('waitlist_entry')
        .set((eb) => ({
          ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
          ...(phone !== undefined ? { phone } : {}),
          ...(patch.email !== undefined ? { email: patch.email?.trim() || null } : {}),
          ...(patch.language !== undefined ? { language: patch.language } : {}),
          ...(patch.partySize !== undefined ? { party_size: patch.partySize } : {}),
          ...(patch.wantedTime !== undefined ? { wanted_time: patch.wantedTime } : {}),
          ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
          ...(patch.note !== undefined ? { note: patch.note?.trim() || null } : {}),
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', current.locationId)
        .where('id', '=', id)
        .returningAll()
        .returning((eb) => eb.cast<string>('business_date', 'text').as('business_date_text'))
        .executeTakeFirstOrThrow();
      const entry = toEntry(row, this.clock.now());
      await this.record(trx, scope, actor, 'waitlist.update', id, snapshot(current), snapshot(entry));
      return entry;
    });
  }

  /** Prototype offerWait: the best free table now, recorded with the answer deadline. */
  async offer(scope: TenantContext, id: string, body: WaitlistOfferRequest, actor: AuditActor): Promise<WaitlistEntry> {
    await this.authorise(scope, actor, 'reservation.create');
    await this.authorise(scope, actor, 'table.assign');
    if (body.seat?.type === 'zone') throw ApiError.validation([{ field: 'seat', code: 'table-required' }]);
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const current = await this.locked(trx, scope, id, body.version, true);
      if (!OPEN.includes(current.status)) throw ApiError.invalidTransition('status', `entry-${current.status}`);
      const settings = await loadReservationSettings(trx, location);
      if (!settings.waitlistEnabled) throw ApiError.validation([{ field: 'waitlist', code: 'off' }]);
      if (!current.phone) throw ApiError.validation([{ field: 'phone', code: 'required' }]);
      // DR-207: tables are put together for a booking, never for an offer that may lapse.
      if (body.seat?.type === 'tables') throw ApiError.validation([{ field: 'seat.type', code: 'not_for_offer' }]);
      const arrival = await this.now(trx, location);
      const checked = await this.capacity.lockAndCheck(
        trx,
        scope,
        {
          ...arrival,
          partySize: current.partySize,
          channel: 'counter',
          ...(body.seat ? { seatId: body.seat.id } : {}),
        },
        { autoSeat: !body.seat },
      );
      const seat = checked.seat!;
      const now = this.clock.now();
      const row = await trx
        .updateTable('waitlist_entry')
        .set((eb) => ({
          status: 'offered',
          offer_table_id: seat.kind === 'table' ? seat.seatId : null,
          offer_combination_id: seat.kind === 'combination' ? seat.seatId : null,
          offered_at: now,
          offer_expires_at: new Date(now.getTime() + settings.waitlistAnswerMinutes * 60_000),
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .returningAll()
        .returning((eb) => eb.cast<string>('business_date', 'text').as('business_date_text'))
        .executeTakeFirstOrThrow();
      const entry = toEntry(row, now);
      await this.record(trx, scope, actor, 'waitlist.offer', id, snapshot(current), snapshot(entry));
      await this.notifications.plan(
        trx,
        { organisationId: scope.organisationId, locationId: location },
        {
          kind: 'waitlist_offered',
          waitlistEntryId: id,
        },
        now,
      );
      return entry;
    });
  }

  /** Prototype waitAnswer. */
  async answer(
    scope: TenantContext,
    id: string,
    body: WaitlistAnswerRequest,
    actor: AuditActor,
  ): Promise<WaitlistResult> {
    await this.authorise(scope, actor, 'reservation.create');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const current = await this.locked(trx, scope, id, body.version, true);
      if (current.status !== 'offered' || !current.offer) throw ApiError.invalidTransition('status', 'no-offer');
      if (body.answer !== 'accepted') {
        const entry = await this.withdraw(trx, current);
        await this.record(trx, scope, actor, `waitlist.${body.answer}`, id, snapshot(current), snapshot(entry));
        return { entry, outcome: body.answer, reservation: null };
      }
      const arrival = await this.now(trx, location);
      const base = {
        ...arrival,
        partySize: current.partySize,
        channel: 'counter' as const,
        source: 'walkin' as const,
        sourceDetail: 'waitlist',
        contact: { name: current.name, phone: current.phone, email: current.email },
        language: current.language,
        seatedNow: true,
        ...(body.override ? { override: body.override as Override } : {}),
      };
      let reservation: CreatedReservation;
      let outcome: WaitlistOutcome = 'seated';
      try {
        reservation = await this.reservations.createWithin(
          trx,
          scope,
          { ...base, seatId: current.offer.seatId },
          actor,
        );
      } catch (error) {
        if (!isCapacityChanged(error)) throw error;
        // Between offer and answer the table was taken: look again (prototype acc §21).
        try {
          reservation = await this.reservations.createWithin(trx, scope, { ...base, autoSeat: true }, actor);
          outcome = 'moved';
        } catch (again) {
          if (!isCapacityChanged(again) && !isNoTable(again)) throw again;
          const entry = await this.withdraw(trx, current);
          await this.record(trx, scope, actor, 'waitlist.lapsed', id, snapshot(current), snapshot(entry));
          return { entry, outcome: 'lapsed', reservation: null };
        }
      }
      const entry = await this.close(trx, current, 'seated', reservation.id);
      await this.record(trx, scope, actor, 'waitlist.accepted', id, snapshot(current), {
        ...snapshot(entry),
        outcome,
      });
      return { entry, outcome, reservation };
    });
  }

  /** Prototype waitToRes: a reservation at the wanted time instead of waiting. */
  async convert(
    scope: TenantContext,
    id: string,
    body: WaitlistConvertRequest,
    actor: AuditActor,
  ): Promise<WaitlistResult> {
    await this.authorise(scope, actor, 'reservation.create');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const current = await this.locked(trx, scope, id, body.version, true);
      if (!OPEN.includes(current.status)) throw ApiError.invalidTransition('status', `entry-${current.status}`);
      const time = body.time ?? current.wantedTime ?? (await this.now(trx, location)).time;
      const reservation = await this.reservations.createWithin(
        trx,
        scope,
        {
          date: current.businessDate,
          time,
          ...(body.occurrence ? { occurrence: body.occurrence } : {}),
          partySize: current.partySize,
          channel: 'counter',
          source: 'manual',
          sourceDetail: 'waitlist',
          contact: { name: current.name, phone: current.phone, email: current.email },
          language: current.language,
          ...seatOf(body.seat),
          ...(body.override ? { override: body.override as Override } : {}),
        },
        actor,
      );
      const entry = await this.close(trx, current, 'booked', reservation.id);
      await this.record(trx, scope, actor, 'waitlist.converted', id, snapshot(current), snapshot(entry));
      return { entry, outcome: 'booked', reservation };
    });
  }

  /** Prototype dropWait; removing twice is one removal. */
  async remove(
    scope: TenantContext,
    id: string,
    version: number | undefined,
    actor: AuditActor,
  ): Promise<WaitlistEntry> {
    await this.authorise(scope, actor, 'reservation.create');
    return this.inScope(scope, async (trx) => {
      const current = await this.locked(trx, scope, id, version, true);
      if (current.status === 'removed') return current;
      if (!OPEN.includes(current.status)) throw ApiError.invalidTransition('status', `entry-${current.status}`);
      const entry = await this.close(trx, current, 'removed', null);
      await this.record(trx, scope, actor, 'waitlist.removed', id, snapshot(current), snapshot(entry));
      return entry;
    });
  }

  // ---- helpers ----

  /** The arrival "now" at the counter: the location's wall clock, down to its arrival slot. */
  private async now(
    trx: Transaction<DB>,
    location: string,
  ): Promise<{ date: string; time: string; occurrence?: 'first' | 'second' }> {
    const { timeZone: _zone, ...arrival } = await arrivalNow(trx, location, this.clock.now());
    return arrival;
  }

  private async withdraw(trx: Transaction<DB>, current: WaitlistEntry): Promise<WaitlistEntry> {
    const row = await trx
      .updateTable('waitlist_entry')
      .set((eb) => ({
        status: 'waiting',
        offer_table_id: null,
        offer_combination_id: null,
        offered_at: null,
        offer_expires_at: null,
        version: eb('version', '+', 1),
      }))
      .where('location_id', '=', current.locationId)
      .where('id', '=', current.id)
      .returningAll()
      .returning((eb) => eb.cast<string>('business_date', 'text').as('business_date_text'))
      .executeTakeFirstOrThrow();
    return toEntry(row, this.clock.now());
  }

  private async close(
    trx: Transaction<DB>,
    current: WaitlistEntry,
    status: 'seated' | 'booked' | 'removed',
    reservationId: string | null,
  ): Promise<WaitlistEntry> {
    const now = this.clock.now();
    const row = await trx
      .updateTable('waitlist_entry')
      .set((eb) => ({
        status,
        offer_table_id: null,
        offer_combination_id: null,
        offered_at: null,
        offer_expires_at: null,
        reservation_id: reservationId,
        closed_at: now,
        version: eb('version', '+', 1),
      }))
      .where('location_id', '=', current.locationId)
      .where('id', '=', current.id)
      .returningAll()
      .returning((eb) => eb.cast<string>('business_date', 'text').as('business_date_text'))
      .executeTakeFirstOrThrow();
    return toEntry(row, now);
  }

  /** Reads the entry FOR UPDATE; a given version must match (409 STALE_VERSION). */
  private async locked(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    version: number | undefined,
    optional = false,
  ): Promise<WaitlistEntry> {
    const row = await trx
      .selectFrom('waitlist_entry')
      .selectAll()
      .select((eb) => eb.cast<string>('business_date', 'text').as('business_date_text'))
      .where('location_id', '=', locationOf(scope))
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    if ((version !== undefined || !optional) && row.version !== version) {
      throw ApiError.conflict('STALE_VERSION', 'The entry was changed by someone else; reload and try again.');
    }
    return toEntry(row, this.clock.now());
  }

  /** E.164 in the organisation's country (the one phone rule, `identity-keys.ts`). */
  private async phone(trx: Transaction<DB>, scope: TenantContext, raw: string): Promise<string> {
    const organisation = await trx
      .selectFrom('organisation')
      .select('country')
      .where('id', '=', scope.organisationId)
      .executeTakeFirstOrThrow();
    const result = normalisePhone(raw, organisation.country);
    if (!result.ok) throw ApiError.validation([{ field: 'phone', code: 'invalid_phone' }]);
    return result.e164;
  }

  private async authorise(scope: TenantContext, actor: AuditActor, permission: PermissionKey): Promise<void> {
    if (actor.actorType === 'system') return;
    if (actor.actorType !== 'staff' || !actor.actorId) throw ApiError.forbidden();
    const decision = await this.permissions.decide(actor.actorId, permission, {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    if (decision === 'out_of_scope') throw ApiError.notFound();
    if (decision !== 'granted') throw ApiError.forbidden();
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    id: string,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action,
        entityType: 'waitlist_entry',
        entityId: id,
        before,
        after,
      },
      this.clock.now(),
    );
  }
}

type Row = Selectable<WaitlistRow> & { business_date_text: string };

function toEntry(row: Row, now: Date): WaitlistEntry {
  const seatId = row.offer_table_id ?? row.offer_combination_id;
  return {
    id: row.id,
    locationId: row.location_id,
    businessDate: row.business_date_text,
    name: row.name,
    phone: row.phone,
    email: row.email,
    language: row.language as Locale,
    partySize: row.party_size,
    wantedTime: row.wanted_time ? row.wanted_time.slice(0, 5) : null,
    quotedMinutes: row.quoted_minutes,
    priority: row.priority as WaitlistPriority,
    note: row.note,
    status: row.status as WaitlistStatus,
    offer:
      row.status === 'offered' && seatId && row.offered_at && row.offer_expires_at
        ? {
            seatId,
            offeredAt: row.offered_at,
            expiresAt: row.offer_expires_at,
            expired: row.offer_expires_at.getTime() <= now.getTime(),
          }
        : null,
    reservationId: row.reservation_id,
    version: row.version,
    createdAt: row.created_at,
    closedAt: row.closed_at,
  };
}

/** What the audit keeps: no name, phone or note text. */
function snapshot(entry: WaitlistEntry): Record<string, unknown> {
  return {
    businessDate: entry.businessDate,
    partySize: entry.partySize,
    wantedTime: entry.wantedTime,
    priority: entry.priority,
    status: entry.status,
    hasPhone: entry.phone !== null,
    hasEmail: entry.email !== null,
    language: entry.language,
    hasNote: entry.note !== null,
    offerSeatId: entry.offer?.seatId ?? null,
    offerExpiresAt: entry.offer?.expiresAt.toISOString() ?? null,
    reservationId: entry.reservationId,
  };
}

function seatOf(
  seat: SeatChoice | undefined,
): { seatId: string } | { seatTables: string[] } | { zoneId: string } | { autoSeat: true } {
  if (!seat) return { autoSeat: true };
  if (seat.type === 'tables') return { seatTables: seat.ids };
  return seat.type === 'zone' ? { zoneId: seat.id } : { seatId: seat.id };
}

async function timeZoneOf(trx: Transaction<DB>, location: string): Promise<string> {
  const row = await trx.selectFrom('location').select('timezone').where('id', '=', location).executeTakeFirstOrThrow();
  return row.timezone;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

const isCapacityChanged = (error: unknown) => error instanceof ApiError && error.code === 'CAPACITY_CHANGED';
const isNoTable = (error: unknown) =>
  error instanceof ApiError && (error.details ?? []).some((detail) => detail.code === 'no-table');

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('the waitlist needs a location scope');
  return scope.locationId;
}
