import { Inject, Injectable } from '@nestjs/common';
import {
  changedInvoiceFields,
  filledInvoiceFields,
  normaliseInvoiceDetails,
  type DecisionTrigger,
  type ExperienceChoice,
  type ExperienceDecision,
  type FeasibleDraftList,
  type InvoiceDetailsInput,
  type CreateAgreementRequest,
  type PermissionKey,
  type ReservationAgreement,
  type TableAttribute,
} from '@guestit/contracts';
import { NO_RESERVATION_TYPE } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { AssignmentService } from '../assignments/assignment.service';
import { type AuditActor, AuditWriter, GUEST_ACTOR } from '../audit/audit-writer';
import {
  type CapacityRequest,
  CapacityService,
  type Checked,
  type Override,
  type RankedSeat,
} from '../capacity/capacity.service';
import { type CandidateReason, type DiscardedSeat, isRequestZone } from '../constraints/constraint-engine';
import { OVERRIDABLE, type OverridableCode } from '../constraints/capacity-rules';
import { FloorRepository } from '../floor/floor.repository';
import { type BookingContact, GuestLinker, type LinkOutcome } from '../guests/guest-linker';
import { isGuestBlocked } from '../guests/guest-records';
import { loadExceptions, loadServices, toDateException, toWeekService } from '../services/service-records';
import {
  addDays,
  localDateAt,
  type NotificationIntent,
  NotificationPlanner,
  syncDecisionOutcome,
  toLocal,
} from '@guestit/backend';
import { serviceAt } from '../services/service-rules';
import { analyse } from '../optimizer/explanation';
import { effectiveConfig } from '../optimizer/optimizer-config.service';
import { checkOffer } from '../settings/offer-records';
import { checkReservationType } from '../reservation-types/reservation-type-records';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import {
  checkDetails,
  type DepositInput,
  depositColumns,
  guestCancelDeadline,
  keptGuestCancelUntil,
  type Language,
  lastSeat,
  loadReservation,
  loadReservations,
  loadReservationSettings,
  noShowFeeFor,
  occurrenceOf,
  type Reservation,
  type ReservationSettings,
  type Source,
} from './reservation-records';
import {
  type BookingCommand,
  bookingTransition,
  type VisitStatus,
  visitMoments,
  visitTransition,
} from './reservation-transitions';
import { saveInvoiceDetails } from './invoice-records';
import { commitExperience, experienceUnavailable, recheckRestoredAgreement } from '../experiences/experience-gate';
import { PredictionService, type RecordInput } from '../predictions/predictions.service';

export interface CreateReservationInput extends CapacityRequest {
  /** Default `confirmed`; an online party above the online maximum always becomes a request (RES-014). */
  bookingStatus?: 'confirmed' | 'request';
  /** Block B19: attributes the guest would like (the optimizer's guestPreference); never a restriction. */
  preferredAttributes?: TableAttribute[];
  source: Source;
  sourceDetail?: string;
  /** Idempotency (PRODUCT-DECISIONS §8): the same request id returns the same reservation. */
  requestId?: string;
  holdId?: string;
  override?: Override;
  /** DR-207: tables put together (instead of `seatId`). */
  seatTables?: string[];
  guestId?: string;
  /** The booker's contact: matched to a guest profile, or a profile is created (block B15; GUEST-001). */
  contact?: BookingContact;
  /** Where marketing consent given with the booking comes from (default: staff). */
  consentSource?: 'staff' | 'booking';
  language?: Language;
  occasion?: string;
  note?: string | null;
  tags?: string[];
  /** One of the location's active types (block B29; FEAT-003); checked in reservation-type-records.ts. */
  reservationTypeId?: string | null;
  /**
   * The booking page (block B29; FEAT-003 § 7): a type switched off after the
   * guest chose it is still accepted for this booking.
   */
  allowInactiveType?: boolean;
  /** An offer that applies to the booking (block B22a; SET-004): checked in offer-records.ts. */
  offerId?: string | null;
  deposit?: DepositInput;
  /** Block B31 (FEAT-006): optional invoice details; staff only (never from the booking page). */
  invoiceDetails?: InvoiceDetailsInput | null;
  /**
   * Block B32 (FEAT-007 P5; ADR 0008): the Booking Experience a guest took on
   * the booking page (never staff: O3). Checked under the experience row lock
   * after the capacity check; the agreement is written in this transaction.
   */
  experience?: ExperienceChoice;
  /** The SHA-256 of a new manage-link token (public booking, block B15): valid until the planned end. */
  manageTokenHash?: Buffer;
  /** The server chooses the seat or zone under the capacity lock (public booking, block B15). */
  autoSeat?: boolean;
  /**
   * FEAT-023 (DR-160 d), with `autoSeat`: when no table may be proposed, the
   * booking is kept without a table in the first zone that accepts it
   * (staff quick panel), instead of being refused.
   */
  autoSeatOrZone?: boolean;
  /**
   * The guest is at the table already (block B17: an accepted waitlist offer):
   * the visit starts as seated, arrived and seated now. Needs a confirmed
   * booking at a table.
   */
  seatedNow?: boolean;
  /**
   * DR-191 (NM): false = transferred from another system; nothing is planned
   * for the guest at creation (no confirmation, request_received or reminder).
   */
  notifyGuest?: boolean;
}

/**
 * The reservations of one business date (block B15), or of the business
 * dates `from`–`to` (block B18, the work list); `serviceId` narrows one
 * business date to one service.
 */
export interface ReservationListQuery {
  businessDate?: string;
  from?: string;
  to?: string;
  serviceId?: string;
  status?: Reservation['bookingStatus'];
  zone?: string;
  q?: string;
  unassigned?: boolean;
  /** Block B29 (FEAT-003 C11): one type, or `none` for the reservations without a type. */
  type?: string;
  /** Block B31 (FEAT-006 P5): only with (true) or only without (false) invoice details. */
  invoice?: boolean;
}

/** A change (RES-003). `version` is the one last read; anything left out stays. */
export interface UpdateReservationInput {
  version: number;
  date?: string;
  time?: string;
  occurrence?: CapacityRequest['occurrence'];
  partySize?: number;
  durationMinutes?: number;
  /** A table or combination; null takes the table away (the reservation keeps a zone). */
  seatId?: string | null;
  /** DR-207: tables put together; their combination is found or made in the same transaction. */
  seatTables?: string[];
  /** Without a table in this zone. */
  zoneId?: string;
  requiredAttributes?: TableAttribute[];
  /** Block B19: attributes the guest would like (the optimizer's guestPreference); never a restriction. */
  preferredAttributes?: TableAttribute[];
  override?: Override;
  guestId?: string | null;
  /** The contact on the reservation; null removes it (block B15). */
  contact?: Omit<BookingContact, 'marketingConsent'> | null;
  language?: Language;
  occasion?: string | null;
  note?: string | null;
  tags?: string[];
  /** A type, or null for none (block B29); audited as `reservation.type_changed`. */
  reservationTypeId?: string | null;
  /** An offer, or null to remove it (block B22a). */
  offerId?: string | null;
  sourceDetail?: string | null;
  deposit?: DepositInput;
  /** Block B31: the whole set replaces the stored one; null or no value removes it. */
  invoiceDetails?: InvoiceDetailsInput | null;
  /** Block B32 (FEAT-007 O2): keep or drop a live Booking Experience when the change moves the date or time. */
  experienceDecision?: ExperienceDecision;
}

export interface StatusOptions {
  /** When given, a stale version is refused with 409 STALE_VERSION. */
  version?: number;
}

interface ReleaseOptions extends StatusOptions {
  /** FEAT-024 P5 ("Delete"): also hide the cancelled reservation from the day lists. */
  hide?: boolean;
}

/** ZC item 1: the guest's own cancellation; `late` marks one after the free-cancellation deadline. */
export interface GuestCancelOptions extends StatusOptions {
  late?: boolean;
  /**
   * ZC item 1 (Codex): decides "late" (true) or refuses (throws) under the reservation's row lock,
   * from the reservation as locked, so a change made in the meantime (a reschedule) counts.
   */
  decideLate?: (trx: Transaction<DB>, locked: Reservation) => Promise<boolean>;
}

export interface ConfirmRequestInput extends StatusOptions {
  seatId?: string;
  seatTables?: string[];
  zoneId?: string;
  override?: Override;
}

export type CreatedReservation = Reservation & {
  overridden: OverridableCode[];
  /** How the contact was linked (block B15): `given` when the caller named the guest. */
  guestLink?: LinkOutcome | 'given';
};

const MINUTE = 60_000;

/**
 * Block B25 (DR-103 c): an imported booking already exists in the old
 * system, so the service time and the arrival and service limits are not
 * applied; the table's own occupancy, blocks, fit and the zone limits are.
 */
// DR-191 (T): `blocked` is overridable for staff only; an import never lands on a blocked table.
// DR-207: nor at a table that is too small: only staff choose that, one booking at a time.
const IMPORT_WAIVED = OVERRIDABLE.filter((code) => code !== 'blocked' && code !== 'too-small');

/** One reservation of an import commit (block B25). */
export interface ImportReservationInput {
  importJobId: string;
  /** The local date and time as the file gave them, with the occurrence chosen for a double hour. */
  date: string;
  time: string;
  occurrence: 'first' | 'second' | null;
  startsAt: Date;
  businessDate: string;
  durationMinutes: number;
  partySize: number;
  status: 'confirmed' | 'request' | 'cancelled' | 'no_show';
  /** Before the location's current business date. */
  history: boolean;
  /** The named table (future bookings only); null without one. */
  seatId: string | null;
  /** The named area's zone. */
  zoneId: string | null;
  guestId: string | null;
  contact: BookingContact | null;
  language: Language;
  note: string | null;
  tags: string[];
  cancelledAt: Date | null;
  /** FEAT-040: a type of the location, or none. */
  reservationTypeId?: string | null;
}
const REQUEST_ID_KEY = 'reservation_location_request_id_key';

/**
 * The reservation domain (block B13; RES-001, RES-003..007, RES-014;
 * decisions B3, B13, B14, B19; registers DR-60, DR-62). Every write runs in
 * one transaction: permission for the action (enforced here, not only in a
 * route), the capacity lock and full check for anything that touches
 * capacity, the table through the assignment service, and one audit event
 * that carries the correlation id. A refused change leaves the reservation
 * exactly as it was. The reservation API follows in block B15.
 */
@Injectable()
export class ReservationsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(CapacityService) private readonly capacity: CapacityService,
    @Inject(AssignmentService) private readonly assignments: AssignmentService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
    @Inject(GuestLinker) private readonly guests: GuestLinker,
    @Inject(NotificationPlanner) private readonly notifications: NotificationPlanner,
    @Inject(PredictionService) private readonly predictions: PredictionService,
    @Inject(FloorRepository) private readonly floor: FloorRepository,
  ) {
    super(database);
  }

  /** The guest messages a change causes, in its transaction (block B22b; DR-74). */
  private notify(trx: Transaction<DB>, scope: TenantContext, intent: NotificationIntent): Promise<void> {
    return this.notifications.plan(trx, withLocation(scope), intent, this.clock.now());
  }

  /** The reservations of one business date or a range of them, by arrival (blocks B15, B18). At most 1,000. */
  list(scope: TenantContext, query: ReservationListQuery): Promise<Reservation[]> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      let select = trx
        .selectFrom('reservation as r')
        .select('r.id')
        .where('r.location_id', '=', location)
        // FEAT-024 P5: a deleted (cancelled and hidden) reservation is left out of the day lists.
        .where('r.hidden_at', 'is', null);
      select =
        query.businessDate !== undefined
          ? select.where('r.business_date', '=', query.businessDate as never)
          : select
              .where('r.business_date', '>=', query.from as never)
              .where('r.business_date', '<=', query.to as never);
      if (query.status) select = select.where('r.booking_status', '=', query.status);
      if (query.zone) select = select.where('r.zone_id', '=', query.zone);
      if (query.invoice !== undefined) {
        const wanted = query.invoice;
        select = select.where((eb) => {
          const filled = eb.exists(
            eb
              .selectFrom('reservation_invoice_details as i')
              .select('i.reservation_id')
              .whereRef('i.reservation_id', '=', 'r.id'),
          );
          return wanted ? filled : eb.not(filled);
        });
      }
      if (query.type === NO_RESERVATION_TYPE) select = select.where('r.reservation_type_id', 'is', null);
      else if (query.type) select = select.where('r.reservation_type_id', '=', query.type);
      if (query.unassigned) {
        select = select
          .where('r.booking_status', 'in', ['confirmed', 'request'])
          .where(({ not, exists, selectFrom }) =>
            not(
              exists(
                selectFrom('table_assignment as a')
                  .select('a.id')
                  .whereRef('a.reservation_id', '=', 'r.id')
                  .where('a.active', '=', true),
              ),
            ),
          );
      }
      if (query.q) {
        const text = likeEscape(query.q.trim().toLowerCase());
        const digits = /^[+\d\s().-]+$/.test(query.q) ? query.q.replace(/\D/g, '') : '';
        select = select.where((eb) =>
          eb.or([
            eb(sql<string>`lower(r.guest_name)`, 'like', `%${text}%`),
            eb(sql<string>`lower(r.guest_email::text)`, 'like', `${text}%`),
            ...(digits.length >= 3 ? [eb('r.guest_phone', 'like', `%${digits}%`)] : []),
            // Block B31 (FEAT-006 P5): the invoice name and description.
            eb.exists(
              eb
                .selectFrom('reservation_invoice_details as i')
                .select('i.reservation_id')
                .whereRef('i.reservation_id', '=', 'r.id')
                .where((inner) =>
                  inner.or([
                    inner(sql<string>`lower(i.name)`, 'like', `%${text}%`),
                    inner(sql<string>`lower(i.description)`, 'like', `%${text}%`),
                  ]),
                ),
            ),
          ]),
        );
      }
      const rows = await select.orderBy('r.start_at').orderBy('r.id').limit(1000).execute();
      const found = await loadReservations(
        trx,
        location,
        rows.map((row) => row.id),
      );
      if (query.serviceId === undefined || query.businessDate === undefined) return found;
      // One service (block B18): the arrivals it holds, after midnight included (prototype `dienstOp`).
      const [services, exceptions] = await Promise.all([
        loadServices(trx, location, { includeArchived: true }),
        loadExceptions(trx, location, {
          from: query.businessDate,
          to: addDays(query.businessDate, 1),
          includeArchived: false,
        }),
      ]);
      const week = services.map(toWeekService);
      const dated = exceptions.map(toDateException);
      return found.filter((r) => serviceAt(r.date, r.time, week, dated)?.day.service.id === query.serviceId);
    });
  }

  // ---- table assignment (block B18; TABLE-004..007; register DR-71) ----

  /**
   * The seats the engine accepts for one reservation at its own time, party,
   * stay and channel — the same request a seat change sends, so every seat
   * listed is one the change accepts (acceptance 4). Read only.
   */
  async feasible(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
  ): Promise<{ ranked: RankedSeat[]; reasons: CandidateReason[]; partySize: number }> {
    await this.authorise(scope, actor, 'table.assign');
    const current = await this.get(scope, id);
    if (current.bookingStatus === 'cancelled' || current.bookingStatus === 'no_show') {
      throw ApiError.invalidTransition('bookingStatus', `${current.bookingStatus}->assigned`);
    }
    if (current.visitStatus === 'done') throw ApiError.invalidTransition('visitStatus', 'visit-done');
    const { seatId: _seat, zoneId: _zone, ...request } = this.requestFor(current, { version: current.version });
    // FEAT-020: the seats offered respect the type's zones; its day and time rules judge moves, not this list.
    // DR-191 (A, review round 2): every seat listed is a seat change, so the service's zones apply too.
    const { set, ranked } = await this.capacity.feasible(
      scope,
      { ...request, typeRules: { days: false, zones: true }, serviceZones: true },
      { reservationId: id },
    );
    return { ranked, reasons: set.candidateReasons, partySize: current.partySize };
  }

  /**
   * FEAT-023 (register DR-160 d): the seats for a new staff booking before it
   * is saved, best first, with the stay it gets — the quick panel's
   * "Automatic" and its table list. Read only; the save checks again under
   * the lock. The type's zones limit the list; its days and times are judged
   * on save, as for a move. With `anySize` (DR-207, DR-210) it is the list of
   * tables this person may put together: every free table whatever its size,
   * and why the others are not free. The limits of the time never empty it;
   * the save judges those. For a saved booking its own type and table
   * requirements count, as they do on save.
   */
  async feasibleDraft(
    scope: TenantContext,
    draft: {
      date: string;
      time: string;
      occurrence?: 'first' | 'second';
      partySize: number;
      durationMinutes?: number;
      reservationTypeId?: string | null;
      /** DR-207: the booking the tables are for (its own tables count as free). */
      reservationId?: string;
      /** DR-207: every free table, also one too small for the party, for staff who put tables together. */
      anySize?: boolean;
    },
    actor: AuditActor,
  ): Promise<{
    ranked: RankedSeat[];
    reasons: CandidateReason[];
    partySize: number;
    durationMinutes: number;
    unavailable?: UnavailableTable[];
  }> {
    await this.authorise(scope, actor, 'table.assign');
    const own =
      draft.anySize && draft.reservationId
        ? await this.inScope(scope, (trx) => loadReservation(trx, locationOf(scope), draft.reservationId!))
        : undefined;
    const { set, ranked, candidate } = await this.capacity.feasible(
      scope,
      {
        date: draft.date,
        time: draft.time,
        ...(draft.occurrence ? { occurrence: draft.occurrence } : {}),
        partySize: draft.partySize,
        channel: 'counter',
        ...(draft.durationMinutes !== undefined ? { durationMinutes: draft.durationMinutes } : {}),
        reservationTypeId:
          (draft.reservationTypeId === undefined ? own?.reservationTypeId : draft.reservationTypeId) ?? null,
        ...(own ? { requiredAttributes: own.requiredAttributes } : {}),
        typeRules: { days: false, zones: true },
      },
      {
        ...(draft.reservationId ? { reservationId: draft.reservationId } : {}),
        ...(draft.anySize ? { overrides: await this.waivedForTables(scope, actor, draft.reservationId) } : {}),
      },
    );
    return {
      ranked,
      reasons: set.candidateReasons,
      partySize: draft.partySize,
      durationMinutes: candidate.durationMinutes,
      ...(draft.anySize ? { unavailable: unavailableTables(set.discarded) } : {}),
    };
  }

  /**
   * DR-210: what the list of tables to put together leaves to the save: the
   * table's size and the limits of the time. A saved booking may also go to a
   * zone its type or service does not allow when the actor may waive that
   * (`reservation.overbook`), so the list is what this person can save.
   */
  private async waivedForTables(
    scope: TenantContext,
    actor: AuditActor,
    reservationId: string | undefined,
  ): Promise<OverridableCode[]> {
    const waived: OverridableCode[] = ['too-small', 'outside-service', 'arrival-cap', 'service-cap'];
    if (!reservationId || !actor.actorId) return waived;
    const decision = await this.permissions.decide(actor.actorId, 'reservation.overbook', {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    return decision === 'granted' ? [...waived, 'type-zone', 'service-zone'] : waived;
  }

  /**
   * Locks or unlocks the active assignment (DR-71 b; `table.lock`, audited).
   * Locked is final; a locked table is not moved until it is unlocked.
   * `version` is the reservation's: the lock is part of what staff see.
   */
  async setAssignmentLock(
    scope: TenantContext,
    assignmentId: string,
    lock: boolean,
    actor: AuditActor,
    options: { version: number },
  ): Promise<Reservation> {
    await this.authorise(scope, actor, 'table.lock');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      // Lock order as in a move: the reservation row first, then the assignment
      // (block B26, DR-111 i: the opposite order deadlocked against a move).
      const found = await this.assignments.active(trx, withLocation(scope), assignmentId, { forUpdate: false });
      if (!found) throw ApiError.notFound();
      const before = await this.locked(trx, scope, found.reservationId, options.version);
      const assignment = await this.assignments.active(trx, withLocation(scope), assignmentId);
      if (!assignment) throw ApiError.notFound();
      if (before.bookingStatus === 'cancelled' || before.bookingStatus === 'no_show') {
        throw ApiError.invalidTransition('bookingStatus', `${before.bookingStatus}->${lock ? 'locked' : 'unlocked'}`);
      }
      if (assignment.locked === lock) return before;
      const now = this.clock.now();
      await this.assignments.setLock(
        trx,
        withLocation(scope),
        assignmentId,
        lock ? { by: actor.actorId, at: now } : null,
      );
      await trx
        .updateTable('reservation')
        .set((eb) => ({ version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', assignment.reservationId)
        .execute();
      const after = (await loadReservation(trx, location, assignment.reservationId))!;
      await this.record(
        trx,
        scope,
        actor,
        lock ? 'reservation.lock' : 'reservation.unlock',
        assignment.reservationId,
        { assignmentId, seatId: before.seatId, state: assignment.state, locked: assignment.locked },
        { assignmentId, seatId: after.seatId, state: after.assignment!.state, locked: after.assignment!.locked },
      );
      return after;
    });
  }

  get(scope: TenantContext, id: string): Promise<Reservation> {
    return this.inScope(scope, async (trx) => {
      const found = await loadReservation(trx, locationOf(scope), id);
      if (!found) throw ApiError.notFound();
      return found;
    });
  }

  /**
   * FEAT-024 P5: the reminder line (prototype `herinneringVoor`): whether a
   * reminder is planned or sent (from the message log), and else why not —
   * booked `daysAhead` days ahead against the threshold. ZC item 4: `dueAt` is
   * the stored moment of the e-mail reminder (the location's lead when it was
   * planned), never an assumed 24 hours.
   */
  reminder(
    scope: TenantContext,
    id: string,
  ): Promise<{
    planned: boolean;
    sms: boolean;
    daysAhead: number;
    minDays: number;
    enabled: boolean;
    dueAt: string | null;
  }> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const found = await loadReservation(trx, location, id);
      if (!found) throw ApiError.notFound();
      const settings = await loadReservationSettings(trx, location);
      const rows = await trx
        .selectFrom('notification')
        .select(['channel', 'status', 'due_at'])
        .where('location_id', '=', location)
        .where('reservation_id', '=', id)
        .where('template', '=', 'reminder')
        .where('status', 'in', ['queued', 'sent'])
        .orderBy('due_at', 'desc')
        .execute();
      // The e-mail reminder still to go comes first, else the one already sent.
      const email =
        rows.find((row) => row.channel === 'email' && row.status === 'queued') ??
        rows.find((row) => row.channel === 'email');
      const booked = localDateAt(new Date(found.createdAt), found.timeZone);
      const daysAhead = Math.round((Date.parse(found.businessDate) - Date.parse(booked)) / 86_400_000);
      return {
        planned: rows.some((row) => row.channel === 'email'),
        sms: rows.some((row) => row.channel === 'sms'),
        daysAhead,
        minDays: settings.reminderMinDays,
        enabled: settings.reminderEnabled,
        dueAt: email ? new Date(email.due_at).toISOString() : null,
      };
    });
  }

  // ---- create (RES-001, RES-014) ----

  async create(scope: TenantContext, input: CreateReservationInput, actor: AuditActor): Promise<CreatedReservation> {
    await this.authoriseCreate(scope, input, actor);
    // Advisory baselines read before the capacity lock is taken (block B21b); never fails the booking.
    await this.predictions.warm(scope);
    try {
      return await this.inScope(scope, (trx) => this.createIn(trx, scope, input, actor));
    } catch (error) {
      // Two identical requests at once: the second finds the first (PRODUCT-DECISIONS §8).
      if (input.requestId && isUniqueViolation(error, REQUEST_ID_KEY)) {
        return this.inScope(scope, async (trx) => {
          const existing = await this.byRequestId(trx, scope, input.requestId!);
          return { ...existing!, overridden: [] };
        });
      }
      throw error;
    }
  }

  /**
   * Creates inside the caller's transaction (block B17: the waitlist books and
   * closes its entry atomically). The same checks as `create`; the caller runs
   * the transaction in this tenant's scope.
   */
  async createWithin(
    trx: Transaction<DB>,
    scope: TenantContext,
    input: CreateReservationInput,
    actor: AuditActor,
  ): Promise<CreatedReservation> {
    await this.authoriseCreate(scope, input, actor);
    return this.createIn(trx, scope, input, actor);
  }

  private async authoriseCreate(scope: TenantContext, input: CreateReservationInput, actor: AuditActor): Promise<void> {
    await this.authorise(scope, actor, 'reservation.create');
    if (input.seatId !== undefined || input.seatTables || input.autoSeat) {
      await this.authorise(scope, actor, 'table.assign');
    }
    if (input.override) await this.capacity.authoriseOverride(scope, input.override, actor);
    checkDetails(input);
    if (input.seatedNow && (input.bookingStatus === 'request' || input.zoneId !== undefined)) {
      throw ApiError.validation([{ field: 'seatedNow', code: 'needs-confirmed-table' }]);
    }
  }

  private async createIn(
    trx: Transaction<DB>,
    scope: TenantContext,
    given: CreateReservationInput,
    actor: AuditActor,
  ): Promise<CreatedReservation> {
    const location = locationOf(scope);
    if (given.requestId) {
      const existing = await this.byRequestId(trx, scope, given.requestId);
      if (existing) return { ...existing, overridden: [] };
    }
    const input = await this.withJoinedTables(trx, scope, given, actor);
    if (input.guestId) await this.checkGuest(trx, scope, input.guestId);
    const contact = input.contact ? await this.guests.normalise(trx, scope.organisationId, input.contact) : null;
    const settings = await loadReservationSettings(trx, location);
    if (input.reservationTypeId) {
      await checkReservationType(trx, location, input.reservationTypeId, {
        allowInactive: input.allowInactiveType === true,
      });
    }
    if (input.offerId) {
      await checkOffer(trx, scope.organisationId, location, input.offerId, {
        date: input.date,
        time: input.time,
        partySize: input.partySize,
        channel: input.channel === 'online' ? 'online' : 'counter',
      });
    }
    const { bookingStatus, groupRequest } = this.statusFor(input, settings);
    // DR-191 (B): request zones apply to a guest's own online booking only (as BG below); staff approve
    // requests themselves, so their bookings are never turned into one, whatever the channel.
    const guestOnline = input.channel === 'online' && actor.actorType === 'guest';
    let checked: Checked;
    try {
      checked = await this.capacity.lockAndCheck(trx, scope, input, {
        holdId: input.holdId,
        overrides: input.override?.codes,
        groupRequest,
        bookingWindow: input.channel === 'online' ? settings : undefined,
        autoSeat: input.autoSeat,
        autoSeatOrZone: input.autoSeatOrZone,
        // DR-191 (B): online, without a hold, a booking whose only possible zones are request zones becomes a request.
        requestZones: guestOnline && input.autoSeat === true && !input.holdId && !groupRequest,
        notGuest: actor.actorType !== 'guest',
      });
    } catch (error) {
      // The same request committed while this one waited for the capacity lock: it is that reservation.
      const existing = input.requestId ? await this.byRequestId(trx, scope, input.requestId) : null;
      if (existing) return { ...existing, overridden: [] };
      // Block B32 (FEAT-007 P5): the offer's time is gone — the guest goes back to their own time.
      if (input.experience && error instanceof ApiError && (error.status === 409 || error.status === 422)) {
        throw experienceUnavailable(error.details?.some((d) => d.code === 'lead') ? 'lead_time' : 'capacity');
      }
      throw error;
    }
    if (input.holdId) await this.capacity.claimHold(trx, scope, input.holdId);
    // DR-191 (B): a guest's table in a zone that is in request mode now — a hold taken before staff switched
    // the zone (the mode read under the capacity lock) — is not booked at once either.
    const seatInRequestZone =
      guestOnline && checked.seat !== null && isRequestZone(checked.loaded.world, checked.seat.zoneId);
    // DR-191 (B): placed in a request zone, the booking arrives as a request without a table.
    const requestZoned = checked.requestZone === true || seatInRequestZone;
    const checkedStatus = requestZoned ? 'request' : bookingStatus;
    const now = this.clock.now();
    let guestId = input.guestId ?? null;
    let guestLink: CreatedReservation['guestLink'] = input.guestId ? 'given' : 'none';
    if (!input.guestId && input.contact) {
      const linked = await this.guests.link(trx, scope.organisationId, input.contact, {
        language: input.language ?? 'nl',
        actor,
        now,
        consentSource: input.consentSource ?? 'staff',
      });
      guestId = linked.guestId;
      guestLink = linked.outcome;
    }
    // DR-191 (BG): a guest's own online booking (booking page, Google link, gift card) by a blocked guest is
    // stored as a request without a table. The capacity check above ran as for anyone, so the guest meets the
    // same refusals; the seat it chose (or the hold's) is simply not taken. Staff bookings are unchanged.
    const blockedGuest =
      input.channel === 'online' &&
      actor.actorType === 'guest' &&
      guestId !== null &&
      (await isGuestBlocked(trx, scope.organisationId, guestId));
    const status = blockedGuest ? 'request' : checkedStatus;
    const plannedEnd = new Date(checked.candidate.startsAt.getTime() + checked.candidate.durationMinutes * MINUTE);
    const row = await trx
      .insertInto('reservation')
      .values({
        organisation_id: scope.organisationId,
        location_id: location,
        start_at: checked.candidate.startsAt,
        business_date: checked.businessDate as never,
        time_zone: checked.loaded.timeZone,
        duration_min: checked.candidate.durationMinutes,
        party_size: checked.candidate.partySize,
        zone_id: checked.zoneId,
        booking_status: status,
        channel: input.channel,
        source: input.source,
        source_detail: input.sourceDetail ?? null,
        request_id: input.requestId ?? null,
        guest_id: guestId,
        guest_name: contact?.name ?? null,
        guest_salutation: contact?.salutation ?? null,
        guest_first_name: contact?.firstName ?? null,
        guest_last_name: contact?.lastName ?? null,
        guest_company_name: contact?.companyName ?? null,
        guest_email: contact?.email ?? null,
        guest_phone: contact?.phone ?? null,
        language: input.language ?? 'nl',
        occasion: input.occasion?.trim() ?? null,
        note: input.note?.trim() || null,
        tags: [...new Set(input.tags ?? [])],
        // Stored so every later re-validation, an optimizer plan included, keeps them (block B19).
        required_attributes: [...new Set(input.requiredAttributes ?? [])],
        preferred_attributes: [...new Set(input.preferredAttributes ?? [])],
        offer_id: input.offerId ?? null,
        reservation_type_id: input.reservationTypeId ?? null,
        manage_token_hash: input.manageTokenHash ?? null,
        manage_token_expires_at: input.manageTokenHash ? plannedEnd : null,
        ...depositColumns(input.deposit ?? { status: 'none' }),
        transferred: input.notifyGuest === false,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    // Block B32 (ADR 0008): the experience row lock after the capacity locks, then the frozen agreement.
    const experience = input.experience
      ? await commitExperience(
          trx,
          withLocation(scope),
          {
            choice: input.experience,
            reservationId: row.id,
            date: input.date,
            time: input.time,
            partySize: checked.candidate.partySize,
            language: input.language ?? 'nl',
            groupRequest: groupRequest || requestZoned,
            startsAt: checked.candidate.startsAt,
            durationMinutes: checked.candidate.durationMinutes,
            services: checked.loaded.world.services,
            exceptions: checked.loaded.world.exceptions,
          },
          now,
        )
      : null;
    // The advisory stay, no-show and cancellation prediction, before the table so the decision log has it (B21b).
    await this.predictions.record(trx, scope, predictionInput(row.id, checked, input.date, input.time), now);
    if (checked.seat && !blockedGuest && !seatInRequestZone) {
      await this.seat(
        trx,
        scope,
        row.id,
        checked,
        actor,
        input.source === 'walkin' ? 'walk_in' : 'booking',
        input.override,
      );
    }
    if (input.seatedNow) {
      if (!checked.seat || bookingStatus !== 'confirmed') {
        throw ApiError.validation([{ field: 'seatedNow', code: 'needs-confirmed-table' }]);
      }
      await trx
        .updateTable('reservation')
        .set({ visit_status: 'seated', arrived_at: now, seated_at: now })
        .where('location_id', '=', location)
        .where('id', '=', row.id)
        .execute();
      await syncDecisionOutcome(trx, location, [row.id]);
    }
    if (input.holdId) await this.capacity.consumeHold(trx, scope, input.holdId, row.id);
    const invoice = normaliseInvoiceDetails(input.invoiceDetails);
    if (invoice) {
      await saveInvoiceDetails(trx, withLocation(scope), row.id, invoice, staffId(actor), now);
    }
    const created = (await loadReservation(trx, location, row.id))!;
    await this.record(trx, scope, actor, 'reservation.create', row.id, undefined, snapshot(created));
    if (blockedGuest) {
      // DR-191 (BG): what the check would have given, and that the blocked guest's booking became a request.
      await this.record(
        trx,
        scope,
        actor,
        'reservation.blocked_guest_request',
        row.id,
        { bookingStatus: checkedStatus, seatId: checked.seat?.seatId ?? null },
        { bookingStatus: 'request', seatId: null, guestId },
      );
    }
    if (invoice) await this.recordInvoice(trx, scope, actor, row.id, [], filledInvoiceFields(invoice));
    if (experience) {
      // P11: the guest's own time before, the booked time and the experience after.
      await this.record(
        trx,
        scope,
        actor,
        'reservation.experience_attached',
        row.id,
        { time: input.experience!.originalTime },
        { time: input.time, experienceId: experience.id, experienceName: experience.name },
      );
    }
    await this.recordOverride(trx, scope, actor, row.id, checked, input.override);
    // DR-191 (NM): a transferred booking plans nothing for the guest now; the resend stays available.
    if (input.notifyGuest !== false) await this.notify(trx, scope, { kind: 'created', reservationId: row.id });
    return { ...created, overridden: checked.overridden, guestLink };
  }

  // ---- import mode (block B25; register DR-103 c) ----

  /**
   * One reservation of an import commit, inside the commit's transaction
   * (DR-103 c). The same tenancy, data checks and audit as `create`, and the
   * table goes through the same capacity check and the one assignment write
   * path — but the booking already exists in the old system, so the service
   * time, arrival and service limits are waived (the overridable codes), it
   * keeps the status it had (history as it was: a confirmed visit in the past
   * is done), and nothing is sent or planned (DR-103 b): no notification, no
   * reminder, no prediction. A table the check refuses (taken, blocked, too
   * small, the zone full) returns `clash`, and the caller follows the dry
   * run's occupancy choice. Without a table the reservation is placed in the
   * zone of the named area, or the location's first zone.
   */
  async importWithin(
    trx: Transaction<DB>,
    scope: TenantContext,
    input: ImportReservationInput,
    actor: AuditActor,
  ): Promise<{ id: string; version: number } | { clash: true }> {
    const location = locationOf(scope);
    if (input.guestId) await this.checkGuest(trx, scope, input.guestId);
    if (input.reservationTypeId) {
      // Switched off since the dry run: still the type staff chose for the list.
      await checkReservationType(trx, location, input.reservationTypeId, { allowInactive: true });
    }
    const contact = input.contact ? await this.guests.normalise(trx, scope.organisationId, input.contact) : null;
    const status = input.status;
    const placeTable = input.seatId !== null && !input.history && (status === 'confirmed' || status === 'request');
    let checked: Checked | null = null;
    if (placeTable) {
      try {
        checked = await this.capacity.lockAndCheck(
          trx,
          scope,
          {
            date: input.date,
            time: input.time,
            occurrence: input.occurrence ?? undefined,
            partySize: input.partySize,
            channel: 'counter',
            durationMinutes: input.durationMinutes,
            seatId: input.seatId!,
            // DR-191 (A): an imported booking keeps the table it names, whatever the service's zones.
            serviceZones: false,
          },
          { overrides: [...IMPORT_WAIVED] },
        );
      } catch (error) {
        if (error instanceof ApiError && (error.status === 409 || error.status === 422)) return { clash: true };
        throw error;
      }
    } else {
      await this.capacity.lockStay(trx, scope, input.startsAt, input.durationMinutes);
    }
    const zoneId = checked?.zoneId ?? input.zoneId ?? (await this.firstZone(trx, location));
    const timeZone = await this.capacity.zoneOf(trx, scope);
    const startsAt = input.startsAt;
    const endsAt = new Date(startsAt.getTime() + input.durationMinutes * MINUTE);
    // History keeps what happened: a confirmed visit in the past was done (DR-103 c).
    const done = input.history && status === 'confirmed';
    const row = await trx
      .insertInto('reservation')
      .values({
        organisation_id: scope.organisationId,
        location_id: location,
        start_at: startsAt,
        business_date: input.businessDate as never,
        time_zone: timeZone,
        duration_min: input.durationMinutes,
        party_size: input.partySize,
        zone_id: zoneId,
        booking_status: status,
        visit_status: done ? 'done' : 'expected',
        arrived_at: done ? startsAt : null,
        seated_at: done ? startsAt : null,
        left_at: done ? endsAt : null,
        cancelled_at: status === 'cancelled' ? (input.cancelledAt ?? startsAt) : null,
        no_show_at: status === 'no_show' ? startsAt : null,
        channel: 'counter',
        source: 'import',
        source_detail: null,
        guest_id: input.guestId,
        guest_name: contact?.name ?? null,
        guest_salutation: contact?.salutation ?? null,
        guest_first_name: contact?.firstName ?? null,
        guest_last_name: contact?.lastName ?? null,
        guest_company_name: contact?.companyName ?? null,
        guest_email: contact?.email ?? null,
        guest_phone: contact?.phone ?? null,
        language: input.language,
        note: input.note?.trim() || null,
        tags: [...new Set(input.tags)],
        reservation_type_id: input.reservationTypeId ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (checked?.seat) await this.seat(trx, scope, row.id, checked, actor, 'booking', null, 'import');
    const created = (await loadReservation(trx, location, row.id))!;
    await this.record(trx, scope, actor, 'reservation.imported', row.id, undefined, {
      ...snapshot(created),
      importJobId: input.importJobId,
    });
    return { id: row.id, version: created.version };
  }

  /**
   * The rollback of one imported reservation (block B25; ADR 0006): only
   * while it is exactly as the import left it (`version`), otherwise it is
   * skipped and reported. It is cancelled whatever its status, its visit
   * cleared and its table given free, in the caller's transaction; nothing
   * is sent (DR-103 b). An imported reservation already cancelled stays so.
   */
  async voidImported(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    version: number,
    actor: AuditActor,
    importJobId: string,
  ): Promise<'reverted' | 'skipped' | 'unchanged'> {
    const location = locationOf(scope);
    const current = await loadReservation(trx, location, id);
    if (!current || current.version !== version || current.source !== 'import') return 'skipped';
    await this.capacity.lockStay(trx, scope, new Date(current.startAt), current.durationMinutes);
    const before = await trx
      .selectFrom('reservation')
      .select(['version', 'booking_status', 'visit_status'])
      .where('location_id', '=', location)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (before.version !== version) return 'skipped';
    if (before.booking_status === 'cancelled' && before.visit_status === 'expected' && !current.seatId) {
      await this.record(
        trx,
        scope,
        actor,
        'reservation.import_voided',
        id,
        { bookingStatus: 'cancelled' },
        {
          bookingStatus: 'cancelled',
          importJobId,
        },
      );
      return 'unchanged';
    }
    const now = this.clock.now();
    await trx
      .updateTable('reservation')
      .set((eb) => ({
        booking_status: 'cancelled',
        visit_status: 'expected',
        arrived_at: null,
        seated_at: null,
        left_at: null,
        no_show_at: null,
        no_show_fee: null,
        no_show_fee_currency: null,
        cancelled_at: before.booking_status === 'cancelled' ? eb.ref('cancelled_at') : now,
        version: eb('version', '+', 1),
      }))
      .where('location_id', '=', location)
      .where('id', '=', id)
      .where('version', '=', version)
      .execute();
    await this.assignments.release(trx, withLocation(scope), id, now);
    await syncDecisionOutcome(trx, location, [id]);
    await this.record(
      trx,
      scope,
      actor,
      'reservation.import_voided',
      id,
      { bookingStatus: before.booking_status, visitStatus: before.visit_status, seatId: current.seatId },
      { bookingStatus: 'cancelled', importJobId },
    );
    return 'reverted';
  }

  /** The location's first zone: where an imported reservation without a table or area waits for one. */
  private async firstZone(trx: Transaction<DB>, location: string): Promise<string> {
    const zone = await trx
      .selectFrom('zone')
      .select('id')
      .where('location_id', '=', location)
      .where('archived_at', 'is', null)
      .orderBy('sort_order')
      .orderBy('id')
      .limit(1)
      .executeTakeFirst();
    if (!zone) throw ApiError.conflict('NO_ZONE', 'The location has no zone to place the reservation in.');
    return zone.id;
  }

  /** RES-014: an online party above the online maximum arrives as a request without a table. */
  private statusFor(
    input: CreateReservationInput,
    settings: ReservationSettings,
  ): { bookingStatus: 'confirmed' | 'request'; groupRequest: boolean } {
    const requested = input.bookingStatus ?? 'confirmed';
    if (input.channel !== 'online' || input.partySize <= settings.onlineMaxParty) {
      return { bookingStatus: requested, groupRequest: false };
    }
    if (!settings.groupRequestsEnabled) throw ApiError.validation([{ field: 'partySize', code: 'maxpax' }]);
    if (input.seatId !== undefined) {
      throw ApiError.validation([{ field: 'seatId', code: 'group-request-without-table' }]);
    }
    return { bookingStatus: 'request', groupRequest: true };
  }

  // ---- change (RES-003) ----

  /**
   * FEAT-022 (DR-147, DR-159): the guest moves their own booking — date, time
   * and party size only — through the same change as staff, checked like a new
   * online booking: the booking window, the online party limit, the type's
   * rules, and a table the engine chooses (the old one may not fit). The
   * public route decides whom (manage token) and when (cancellation window).
   */
  guestChange(
    scope: TenantContext,
    id: string,
    change: Pick<UpdateReservationInput, 'version' | 'date' | 'time' | 'occurrence' | 'partySize'>,
  ): Promise<CreatedReservation> {
    const { version, date, time, occurrence, partySize } = change;
    return this.update(scope, id, { version, date, time, occurrence, partySize }, GUEST_ACTOR, { guest: true });
  }

  async update(
    scope: TenantContext,
    id: string,
    given: UpdateReservationInput,
    actor: AuditActor,
    options: { guest?: boolean } = {},
  ): Promise<CreatedReservation> {
    // A guest changes only through guestChange (date, time, party size).
    const guest = options.guest === true && actor.actorType === 'guest';
    if (!guest) await this.authorise(scope, actor, 'reservation.modify');
    checkDetails(given);
    const location = locationOf(scope);
    const current = await this.get(scope, id);
    // A stale version is refused before anything is checked (block B15, acceptance 3).
    if (current.version !== given.version) {
      throw ApiError.conflict('STALE_VERSION', 'The reservation was changed by someone else; reload and try again.');
    }
    if (guest && !guestMayChange(current)) throw changeNotAllowed();
    const decision = experienceDecisionFor(current, given);
    const seatNamed = given.seatTables !== undefined || this.seatChange(current, given);
    if (seatNamed) await this.authorise(scope, actor, 'table.assign');
    if (given.override) await this.capacity.authoriseOverride(scope, given.override, actor);
    // A locked table fixes the stay: unlock before moving it (block B18; DR-71 b, interpretation 3).
    if ((capacityFieldsChange(current, given) || seatNamed) && current.assignment?.locked) throw assignmentLocked();
    return this.inScope(scope, async (trx) => {
      const patch = await this.withJoinedTables(trx, scope, given, actor);
      const seatChanges = this.seatChange(current, patch);
      const touchesCapacity = capacityFieldsChange(current, patch) || seatChanges;
      let checked: Checked | null = null;
      let arrival = { date: '', time: '' };
      if (touchesCapacity) {
        if (current.visitStatus === 'done') throw ApiError.invalidTransition('visitStatus', 'visit-done');
        const request = this.requestFor(current, patch, guest);
        arrival = { date: request.date, time: request.time };
        const settings = await loadReservationSettings(trx, location);
        const groupRequest =
          current.bookingStatus === 'request' &&
          current.channel === 'online' &&
          request.seatId === undefined &&
          request.partySize > settings.onlineMaxParty &&
          settings.groupRequestsEnabled;
        checked = await this.capacity.lockAndCheck(trx, scope, request, {
          reservationId: id,
          overrides: patch.override?.codes,
          groupRequest,
          // FEAT-022: a guest's move is a new online booking for the engine: its window, its table choice.
          ...(guest ? { bookingWindow: settings, autoSeat: true } : {}),
        });
      }
      const before = await this.locked(trx, scope, id, patch.version);
      if (before.bookingStatus === 'cancelled' || before.bookingStatus === 'no_show') {
        throw ApiError.invalidTransition('bookingStatus', `${before.bookingStatus}->changed`);
      }
      if (touchesCapacity && before.assignment?.locked) throw assignmentLocked();
      if (guest && !guestMayChange(before)) throw changeNotAllowed();
      // Block B32: the agreement may have changed while this request waited for the locks.
      if (decision && experienceDecisionFor(before, patch) !== decision) throw staleReservation();
      // The offer is checked when the change gives one, or moves a booking that keeps one (block B22a).
      const offerId = patch.offerId !== undefined ? patch.offerId : before.offerId;
      if (offerId && (patch.offerId !== undefined || touchesCapacity)) {
        const request = this.requestFor(before, patch);
        await checkOffer(trx, scope.organisationId, location, offerId, {
          date: request.date,
          time: request.time,
          partySize: request.partySize,
          channel: before.channel === 'online' ? 'online' : 'counter',
        });
      }
      // A new type must be an active one of the location; keeping the current one needs no check (block B29).
      const typeChanges = patch.reservationTypeId !== undefined && patch.reservationTypeId !== before.reservationTypeId;
      let typeOverridden: OverridableCode[] = [];
      if (typeChanges && patch.reservationTypeId) {
        await checkReservationType(trx, location, patch.reservationTypeId, { allowInactive: false });
        // FEAT-020: a new type with the time and seat unchanged meets its rules here; a move met them in the check.
        if (!touchesCapacity) {
          typeOverridden = await this.capacity.checkTypeRules(
            trx,
            location,
            patch.reservationTypeId,
            { date: before.date, time: before.time, zoneId: before.zoneId },
            patch.override?.codes,
          );
        }
      }
      if (patch.guestId) await this.checkGuest(trx, scope, patch.guestId);
      const contact =
        patch.contact === undefined || patch.contact === null
          ? patch.contact
          : await this.guests.normalise(trx, scope.organisationId, patch.contact);
      const now = this.clock.now();
      // ZC item 3 (Codex): a guest's move after the free-cancellation deadline keeps that deadline, so the
      // new arrival does not reopen free cancellation online (the change window may be the shorter one).
      let keptCancelUntil: Date | null = null;
      if (guest && checked) {
        const deadline = guestCancelDeadline(
          before.startAt,
          (await loadReservationSettings(trx, location)).cancelHours,
          await keptGuestCancelUntil(trx, location, id),
        );
        if (now.getTime() > deadline.getTime()) keptCancelUntil = deadline;
      }
      await trx
        .updateTable('reservation')
        .set((eb) => ({
          version: eb('version', '+', 1),
          ...(keptCancelUntil ? { guest_cancel_until: keptCancelUntil } : {}),
          // ZC item 3: a staff move of the arrival is an agreement with the guest; free cancellation follows the
          // normal rule again. A staff edit that keeps the arrival (party, table, zone) keeps the deadline (Codex).
          ...(checked && !guest && movesArrival(before, checked) ? { guest_cancel_until: null } : {}),
          ...(checked
            ? {
                start_at: checked.candidate.startsAt,
                option_until: optionNoLaterThan(checked.candidate.startsAt),
                business_date: checked.businessDate as never,
                duration_min: checked.candidate.durationMinutes,
                party_size: checked.candidate.partySize,
                zone_id: checked.zoneId,
                // The manage link follows the planned end of the visit.
                manage_token_expires_at: sql<Date | null>`CASE WHEN manage_token_hash IS NULL THEN NULL ELSE ${plannedEnd(
                  checked,
                )}::timestamptz END`,
              }
            : {}),
          ...(patch.guestId !== undefined ? { guest_id: patch.guestId } : {}),
          ...(contact !== undefined
            ? {
                guest_name: contact?.name ?? null,
                guest_salutation: contact?.salutation ?? null,
                guest_first_name: contact?.firstName ?? null,
                guest_last_name: contact?.lastName ?? null,
                guest_company_name: contact?.companyName ?? null,
                guest_email: contact?.email ?? null,
                guest_phone: contact?.phone ?? null,
              }
            : {}),
          ...(patch.note !== undefined ? { note: patch.note?.trim() || null } : {}),
          ...(patch.tags !== undefined ? { tags: [...new Set(patch.tags)] } : {}),
          ...(patch.requiredAttributes !== undefined
            ? { required_attributes: [...new Set(patch.requiredAttributes)] }
            : {}),
          ...(patch.preferredAttributes !== undefined
            ? { preferred_attributes: [...new Set(patch.preferredAttributes)] }
            : {}),
          ...(patch.language !== undefined ? { language: patch.language } : {}),
          ...(patch.occasion !== undefined ? { occasion: patch.occasion?.trim() ?? null } : {}),
          ...(patch.sourceDetail !== undefined ? { source_detail: patch.sourceDetail } : {}),
          ...(patch.offerId !== undefined ? { offer_id: patch.offerId } : {}),
          ...(typeChanges ? { reservation_type_id: patch.reservationTypeId } : {}),
          ...(patch.deposit !== undefined ? depositColumns(patch.deposit) : {}),
        }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      // Invoice details (block B31): the whole set replaces the stored one, in this transaction and version.
      const invoice = patch.invoiceDetails === undefined ? undefined : normaliseInvoiceDetails(patch.invoiceDetails);
      const invoiceFields = invoice === undefined ? [] : changedInvoiceFields(before.invoiceDetails, invoice);
      if (invoice !== undefined && invoiceFields.length > 0) {
        await saveInvoiceDetails(trx, withLocation(scope), id, invoice, staffId(actor), now);
      }
      // Block B32 (FEAT-007 O2): staff decided the reward does not survive the move.
      if (decision === 'drop') {
        await trx
          .updateTable('reservation_experience')
          .set({ status: 'dropped', dropped_at: now, dropped_by: staffId(actor) })
          .where('location_id', '=', location)
          .where('reservation_id', '=', id)
          .execute();
      }
      if (checked) {
        // FEAT-022: the links of earlier messages follow the planned end too (they open the change and cancel).
        await trx
          .updateTable('reservation_manage_token')
          .set({ expires_at: plannedEnd(checked) })
          .where('location_id', '=', location)
          .where('reservation_id', '=', id)
          .execute();
        // A new party size or arrival gets a new advisory prediction (block B21b); otherwise none is recorded.
        await this.predictions.record(trx, scope, predictionInput(id, checked, arrival.date, arrival.time), now);
        // The table moves only through the assignment service, in this transaction (acceptance 4).
        await this.assignments.release(trx, withLocation(scope), id, now);
        if (checked.seat) await this.seat(trx, scope, id, checked, actor, 'manual', patch.override);
      }
      const after = (await loadReservation(trx, location, id))!;
      // A type change has its own audit entry with the old and new type (FEAT-003 P7); the rest is one update.
      const { reservationTypeId: _beforeType, ...beforeRest } = snapshot(before);
      const { reservationTypeId: _afterType, ...afterRest } = snapshot(after);
      const changes = diff(beforeRest, afterRest);
      const ownEntries = typeChanges || invoiceFields.length > 0;
      if (!ownEntries || Object.keys(changes.after).length > 0) {
        await this.record(trx, scope, actor, 'reservation.update', id, changes.before, changes.after);
      }
      if (invoiceFields.length > 0) {
        await this.recordInvoice(
          trx,
          scope,
          actor,
          id,
          invoiceFields.filter((field) => before.invoiceDetails?.[field] != null),
          invoiceFields.filter((field) => after.invoiceDetails?.[field] != null),
        );
      }
      if (typeChanges) {
        await this.record(
          trx,
          scope,
          actor,
          'reservation.type_changed',
          id,
          { reservationTypeId: before.reservationTypeId },
          { reservationTypeId: after.reservationTypeId },
        );
      }
      if (decision) {
        // Acceptance 5: the staff choice after the warning, with the moment agreed and the new one.
        await this.record(
          trx,
          scope,
          actor,
          decision === 'drop' ? 'reservation.experience_dropped' : 'reservation.experience_kept',
          id,
          { date: before.date, time: before.time, bookedTime: before.experience!.bookedTime },
          { date: after.date, time: after.time, status: after.experience!.status },
        );
      }
      if (checked) await this.recordOverride(trx, scope, actor, id, checked, patch.override);
      if (typeOverridden.length > 0) {
        await this.recordOverride(trx, scope, actor, id, { overridden: typeOverridden }, patch.override);
      }
      // FEAT-019 item 7: a staff move tells the guest ("change"); otherwise only the reminder follows.
      // FEAT-022: the guest's own change is confirmed with the change e-mail too (also for a new party size).
      if (guest && (after.startAt !== before.startAt || after.partySize !== before.partySize)) {
        await this.notify(trx, scope, { kind: 'changed', reservationId: id });
      } else if (after.startAt !== before.startAt) {
        await this.notify(trx, scope, { kind: actor.actorType === 'staff' ? 'changed' : 'moved', reservationId: id });
      }
      return { ...after, overridden: [...(checked?.overridden ?? []), ...typeOverridden] };
    });
  }

  /**
   * FEAT-024 P2 (prototype `wisselDoe`): dropping a booking on a table that
   * another booking holds swaps the two, atomically. In one transaction both
   * are locked and version-checked; the other booking's table is freed, the
   * moved booking is checked by the capacity engine on that table (at its new
   * time, when given) and seated there, then the other booking is checked and
   * seated on the moved booking's old table at its own time. Any refusal rolls
   * the whole swap back. Tables move only through the assignment service; each
   * booking gets its own `reservation.update` audit entry with `swappedWith`.
   */
  async swap(
    scope: TenantContext,
    id: string,
    move: { version: number; date?: string; time?: string; otherId: string; otherVersion: number },
    actor: AuditActor,
  ): Promise<{ moved: Reservation; other: Reservation }> {
    await this.authorise(scope, actor, 'reservation.modify');
    await this.authorise(scope, actor, 'table.assign');
    if (move.otherId === id) throw ApiError.validation([{ field: 'otherId', code: 'same' }]);
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      // Lock in id order so two opposite swaps cannot deadlock.
      const [first, second] = [id, move.otherId].sort();
      const rows = new Map<string, Reservation>();
      for (const key of [first!, second!])
        rows.set(key, await this.locked(trx, scope, key, key === id ? move.version : move.otherVersion));
      const a = rows.get(id)!;
      const b = rows.get(move.otherId)!;
      for (const r of [a, b]) {
        if (r.bookingStatus === 'cancelled' || r.bookingStatus === 'no_show')
          throw ApiError.invalidTransition('bookingStatus', `${r.bookingStatus}->changed`);
        if (r.visitStatus === 'done') throw ApiError.invalidTransition('visitStatus', 'visit-done');
        if (r.assignment?.locked) throw assignmentLocked();
      }
      if (!a.seatId || !b.seatId) throw ApiError.validation([{ field: 'otherId', code: 'no_table' }]);
      const now = this.clock.now();
      // Free the other booking's table, so the moved one can take it.
      await this.assignments.release(trx, withLocation(scope), b.id, now);
      const checkedA = await this.capacity.lockAndCheck(
        trx,
        scope,
        this.requestFor(a, { version: a.version, seatId: b.seatId, date: move.date, time: move.time }),
        { reservationId: a.id },
      );
      await this.writeStay(trx, location, a, checkedA);
      await this.assignments.release(trx, withLocation(scope), a.id, now);
      if (checkedA.seat) await this.seat(trx, scope, a.id, checkedA, actor, 'manual');
      const checkedB = await this.capacity.lockAndCheck(
        trx,
        scope,
        this.requestFor(b, { version: b.version, seatId: a.seatId }),
        { reservationId: b.id },
      );
      await this.writeStay(trx, location, b, checkedB);
      if (checkedB.seat) await this.seat(trx, scope, b.id, checkedB, actor, 'manual');
      const moved = (await loadReservation(trx, location, a.id))!;
      const other = (await loadReservation(trx, location, b.id))!;
      for (const [before, after, partner] of [
        [a, moved, b.id],
        [b, other, a.id],
      ] as const) {
        const changes = diff(snapshot(before), snapshot(after));
        await this.record(trx, scope, actor, 'reservation.update', after.id, changes.before, {
          ...changes.after,
          swappedWith: partner,
        });
        if (after.startAt !== before.startAt)
          await this.notify(trx, scope, { kind: 'changed', reservationId: after.id });
      }
      return { moved, other };
    });
  }

  /**
   * The checked stay of a move (swap): time, day, length, party, zone and the version. A new arrival is
   * an agreement with the guest, so it clears the deadline kept at a late guest move (ZC item 3, Codex).
   */
  private async writeStay(
    trx: Transaction<DB>,
    location: string,
    before: Reservation,
    checked: Checked,
  ): Promise<void> {
    const id = before.id;
    await trx
      .updateTable('reservation')
      .set((eb) => ({
        version: eb('version', '+', 1),
        ...(movesArrival(before, checked) ? { guest_cancel_until: null } : {}),
        start_at: checked.candidate.startsAt,
        option_until: optionNoLaterThan(checked.candidate.startsAt),
        business_date: checked.businessDate as never,
        duration_min: checked.candidate.durationMinutes,
        party_size: checked.candidate.partySize,
        zone_id: checked.zoneId,
        manage_token_expires_at: sql<Date | null>`CASE WHEN manage_token_hash IS NULL THEN NULL ELSE ${plannedEnd(
          checked,
        )}::timestamptz END`,
      }))
      .where('location_id', '=', location)
      .where('id', '=', id)
      .execute();
    await trx
      .updateTable('reservation_manage_token')
      .set({ expires_at: plannedEnd(checked) })
      .where('location_id', '=', location)
      .where('reservation_id', '=', id)
      .execute();
  }

  /**
   * Whether the change moves the seat or the zone. A zone without a table
   * arrives as `seatId: null` with the zone; for a reservation without a
   * table that is still a move when the zone differs (DR-191 review round 2:
   * it needs `table.assign` and meets the zone rules of the type and the
   * service).
   */
  /**
   * DR-207: tables staff put together become one combination, found or made in
   * this transaction and kept: a refused booking leaves none behind. DR-210:
   * who may give a booking a table may also make one of several.
   */
  private async withJoinedTables<T extends { seatId?: string | null; seatTables?: string[] }>(
    trx: Transaction<DB>,
    scope: TenantContext,
    input: T,
    actor: AuditActor,
  ): Promise<T> {
    if (!input.seatTables) return input;
    const seatId = await this.floor.joinTables(trx, scope, input.seatTables, actor, () =>
      this.authorise(scope, actor, 'table.assign'),
    );
    return { ...input, seatId };
  }

  private seatChange(current: Reservation, patch: UpdateReservationInput): boolean {
    if (patch.seatId) return patch.seatId !== current.seatId;
    if (patch.seatId === null && current.seatId !== null) return true;
    return patch.zoneId !== undefined && (current.seatId !== null || patch.zoneId !== current.zoneId);
  }

  private requestFor(current: Reservation, patch: UpdateReservationInput, guest = false): CapacityRequest {
    const keepsTime = patch.date === undefined && patch.time === undefined;
    const date = patch.date ?? current.date;
    const time = patch.time ?? current.time;
    const seat =
      patch.seatId !== undefined
        ? patch.seatId === null
          ? { zoneId: patch.zoneId ?? current.zoneId }
          : { seatId: patch.seatId }
        : patch.zoneId !== undefined
          ? { zoneId: patch.zoneId }
          : current.seatId
            ? { seatId: current.seatId }
            : { zoneId: current.zoneId };
    // DR-207: a table staff gave on purpose keeps the party while it does not grow.
    const kept = 'seatId' in seat && seat.seatId === current.seatId;
    // DR-210: so does the zone in which a party larger than every table waits for its tables.
    const waits = 'zoneId' in seat && current.seatId === null && seat.zoneId === current.zoneId;
    const typeChanges = patch.reservationTypeId !== undefined && patch.reservationTypeId !== current.reservationTypeId;
    const moves = date !== current.date || time !== current.time || patch.occurrence !== undefined;
    const keepsStay =
      (patch.partySize ?? current.partySize) === current.partySize &&
      // Without a length of its own, a change that names the party gets the usual stay for it.
      (patch.durationMinutes ?? (patch.partySize === undefined ? current.durationMinutes : null)) ===
        current.durationMinutes;
    return {
      date,
      time,
      occurrence:
        patch.occurrence ?? (keepsTime ? occurrenceOf(new Date(current.startAt), current.timeZone) : undefined),
      // FEAT-020: the type after the change; its rules apply to what the change moves (CapacityRequest.typeRules).
      reservationTypeId: patch.reservationTypeId !== undefined ? patch.reservationTypeId : current.reservationTypeId,
      typeRules: { days: typeChanges || moves, zones: typeChanges || this.seatChange(current, patch) },
      // DR-191 (A): the service's zones apply when the change moves the seat, the zone or the arrival.
      serviceZones: guest || moves || this.seatChange(current, patch),
      // DR-210: another table alone brings no guest more, so the limits of the time are not judged again.
      ...(!guest && !moves && !typeChanges && keepsStay ? { timeLimits: false } : {}),
      partySize: patch.partySize ?? current.partySize,
      durationMinutes: patch.durationMinutes ?? (patch.partySize === undefined ? current.durationMinutes : undefined),
      channel: current.channel,
      // The stored requirement holds for every move unless the change replaces it (block B19).
      requiredAttributes: patch.requiredAttributes ?? current.requiredAttributes,
      // FEAT-022: for a guest the engine chooses the table, and the type's days and zones apply as for a booking.
      ...(guest ? { typeRules: { days: true, zones: true } } : seat),
      ...(!guest && kept ? { keepSeat: { seatId: current.seatId!, partySize: current.partySize } } : {}),
      ...(!guest && waits ? { keepZone: { zoneId: current.zoneId, partySize: current.partySize } } : {}),
    };
  }

  // ---- FEAT-013: relocation when a zone is removed (register DR-137, DR-153) ----

  /**
   * Moves one upcoming reservation out of a removed zone, in the caller's
   * transaction (the zone and its tables are already archived, so the engine
   * never picks them). With a table it gets the engine's best table elsewhere
   * (`chooseSeat`: capacity, overlaps, attributes and the type's zone rule);
   * without one, or when none fits, it keeps its time and party size and goes
   * to "To assign" in `fallbackZoneId`. `seatId` asks for one seat (the undo):
   * when it is no longer free nothing changes and null is returned. The
   * reservation's time, day and service limits are not checked again — the
   * time does not change — and a locked table is relocated too (DR-137). The
   * table moves only through the assignment service; one audit entry
   * `reservation.relocated` per reservation (FEAT-016 shows it).
   */
  async relocate(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    target: { seatId: string; zoneId: string } | { fallbackZoneId: string; autoSeat: boolean },
    actor: AuditActor,
    basis: 'zone_removed' | 'zone_restored',
    /** The undo: the table was locked before the removal and is locked again. */
    relock = false,
  ): Promise<{ seatId: string | null; zoneId: string } | null> {
    const location = locationOf(scope);
    const now = this.clock.now();
    const before = (await loadReservation(trx, location, id))!;
    const request: CapacityRequest = {
      date: before.date,
      time: before.time,
      occurrence: occurrenceOf(new Date(before.startAt), before.timeZone),
      partySize: before.partySize,
      durationMinutes: before.durationMinutes,
      channel: before.channel,
      requiredAttributes: before.requiredAttributes,
      reservationTypeId: before.reservationTypeId,
      typeRules: { days: false, zones: true },
    };
    // The arrival stays as it is: only the seat is checked again (never the type's zone rule away).
    const overrides: OverridableCode[] = [
      'outside-service',
      'arrival-cap',
      'service-cap',
      'type-day',
      'type-time',
      'type-period',
    ];
    let checked: Checked | null = null;
    try {
      if ('seatId' in target) {
        checked = await this.capacity.lockAndCheck(
          trx,
          scope,
          {
            ...request,
            seatId: target.seatId,
            // DR-207: the undo gives back the table it had, also one staff chose on purpose.
            keepSeat: { seatId: target.seatId, partySize: before.partySize },
          },
          { reservationId: id, overrides },
        );
      } else if (target.autoSeat) {
        checked = await this.capacity.lockAndCheck(trx, scope, request, {
          reservationId: id,
          overrides,
          autoSeat: true,
        });
      }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      checked = null;
    }
    if ('seatId' in target && !checked) return null;
    await this.assignments.release(trx, withLocation(scope), id, now);
    if (checked?.seat) await this.seat(trx, scope, id, checked, actor, 'manual', null);
    if (relock && checked?.seat) {
      const assignment = await trx
        .selectFrom('table_assignment')
        .select('id')
        .where('location_id', '=', location)
        .where('reservation_id', '=', id)
        .where('active', '=', true)
        .executeTakeFirst();
      if (assignment)
        await this.assignments.setLock(trx, withLocation(scope), assignment.id, { by: actor.actorId, at: now });
    }
    const zoneId = checked?.seat?.zoneId ?? ('seatId' in target ? target.zoneId : target.fallbackZoneId);
    await trx
      .updateTable('reservation')
      .set((eb) => ({ zone_id: zoneId, version: eb('version', '+', 1) }))
      .where('location_id', '=', location)
      .where('id', '=', id)
      .execute();
    const after = { seatId: checked?.seat?.seatId ?? null, zoneId };
    await this.record(
      trx,
      scope,
      actor,
      'reservation.relocated',
      id,
      { seatId: before.seatId, zoneId: before.zoneId, ...(before.assignment?.locked ? { locked: true } : {}) },
      { ...after, basis },
    );
    return after;
  }

  // ---- booking status (RES-004, RES-005, RES-014) ----

  /** Cancelling frees service, zone and table capacity at once; twice is one audit record (RES-004). */
  async cancel(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    options: GuestCancelOptions = {},
  ): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.cancel');
    return this.release(scope, id, actor, 'cancel', options);
  }

  /**
   * FEAT-024 P5 (register DR-161 e): "Delete" cancels a live reservation as
   * Cancel does (capacity freed, the guest told) and hides it from the day
   * lists, in one transaction. An already cancelled or no-show reservation is
   * only hidden. Nothing is deleted: the reservation, its history and its
   * audit records stay; audited as `reservation.hidden`.
   */
  async remove(scope: TenantContext, id: string, actor: AuditActor, options: StatusOptions = {}): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.cancel');
    return this.release(scope, id, actor, 'cancel', { ...options, hide: true });
  }

  /**
   * FEAT-024 P5: the confirmation (or "request received") queued once more by
   * staff, through the one notification path; audited as
   * `reservation.confirmation_resent`. Only a live, expected reservation with an
   * e-mail address or phone number.
   */
  async resendConfirmation(scope: TenantContext, id: string, actor: AuditActor): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.modify');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const current = await loadReservation(trx, location, id);
      if (!current) throw ApiError.notFound();
      const live =
        (current.bookingStatus === 'confirmed' || current.bookingStatus === 'request') &&
        current.visitStatus === 'expected';
      if (!live) throw ApiError.invalidTransition('bookingStatus', 'not-live');
      if (!current.guest?.email && !current.guest?.phone)
        throw ApiError.validation([{ field: 'guest', code: 'no-contact' }]);
      await this.record(trx, scope, actor, 'reservation.confirmation_resent', id, undefined, {
        bookingStatus: current.bookingStatus,
      });
      await this.notify(trx, scope, { kind: 'resend_confirmation', reservationId: id });
      return current;
    });
  }

  /**
   * ZC item 2 (Zenchef "option"): a live, expected reservation held under option
   * until a moment after now and no later than its arrival; `until: null` lifts
   * it. Capacity and the table do not change. An option that runs out is shown
   * as expired; nothing cancels it by itself. Audited reservation.option_set /
   * reservation.option_cleared.
   */
  async setOption(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    input: { until: Date | null; version: number },
  ): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.modify');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.locked(trx, scope, id, input.version);
      const live =
        (before.bookingStatus === 'confirmed' || before.bookingStatus === 'request') &&
        before.visitStatus === 'expected';
      if (!live) throw ApiError.invalidTransition('bookingStatus', 'not-live');
      if (input.until !== null) {
        if (input.until.getTime() <= this.clock.now().getTime()) {
          throw ApiError.validation([{ field: 'until', code: 'option_in_past' }]);
        }
        if (input.until.getTime() > new Date(before.startAt).getTime()) {
          throw ApiError.validation([{ field: 'until', code: 'option_after_arrival' }]);
        }
      }
      const until = input.until === null ? null : input.until.toISOString();
      if (until === before.optionUntil) return before;
      await trx
        .updateTable('reservation')
        .set((eb) => ({ option_until: input.until, version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      const after = (await loadReservation(trx, location, id))!;
      await this.record(
        trx,
        scope,
        actor,
        input.until === null ? 'reservation.option_cleared' : 'reservation.option_set',
        id,
        { optionUntil: before.optionUntil },
        { optionUntil: after.optionUntil },
      );
      return after;
    });
  }

  /** A no-show frees the table and records the fee per guest × party size; nothing is charged (RES-005). */
  async markNoShow(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    options: StatusOptions = {},
  ): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.cancel');
    return this.release(scope, id, actor, 'no_show', options);
  }

  private release(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    command: 'cancel' | 'no_show',
    options: ReleaseOptions & GuestCancelOptions,
  ): Promise<Reservation> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const current = await loadReservation(trx, location, id);
      if (!current) throw ApiError.notFound();
      const first = bookingTransition(current.bookingStatus, current.visitStatus, command);
      // "Delete" of a reservation that is already cancelled or a no-show only hides it.
      if (options.hide && (current.bookingStatus === 'cancelled' || current.bookingStatus === 'no_show')) {
        const before = await this.locked(trx, scope, id, options.version, true);
        if (await this.hidden(trx, location, id)) return before;
        await this.hide(trx, scope, actor, id, this.clock.now());
        return (await loadReservation(trx, location, id))!;
      }
      if (first.kind === 'noop') return current;
      if (first.kind === 'invalid') throw ApiError.invalidTransition('bookingStatus', first.code);
      await this.capacity.lockStay(trx, scope, new Date(current.startAt), current.durationMinutes);
      const before = await this.locked(trx, scope, id, options.version, true);
      const verdict = bookingTransition(before.bookingStatus, before.visitStatus, command);
      if (verdict.kind === 'noop') return before;
      if (verdict.kind === 'invalid') throw ApiError.invalidTransition('bookingStatus', verdict.code);
      const now = this.clock.now();
      const fee =
        command === 'no_show' ? noShowFeeFor(await loadReservationSettings(trx, location), before.partySize) : null;
      // ZC item 1: only a cancellation after the deadline is marked late; the guest's is decided here, locked.
      const late =
        command === 'cancel' &&
        (options.late === true || (options.decideLate ? await options.decideLate(trx, before) : false));
      await trx
        .updateTable('reservation')
        .set((eb) => ({
          booking_status: verdict.to,
          version: eb('version', '+', 1),
          ...(command === 'cancel' ? { cancelled_at: now, cancelled_late: late } : { no_show_at: now }),
          ...(fee ? { no_show_fee: fee.amount, no_show_fee_currency: fee.currency } : {}),
        }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      await this.assignments.release(trx, withLocation(scope), id, now);
      await syncDecisionOutcome(trx, location, [id]);
      const after = (await loadReservation(trx, location, id))!;
      await this.record(
        trx,
        scope,
        actor,
        command === 'cancel' ? 'reservation.cancel' : 'reservation.no_show',
        id,
        { bookingStatus: before.bookingStatus, seatId: before.seatId },
        {
          bookingStatus: after.bookingStatus,
          ...(late ? { late: true } : {}),
          ...(fee ? { noShowFee: { amount: fee.amount, currency: fee.currency }, basis: fee.basis } : {}),
        },
      );
      await this.notify(trx, scope, { kind: command === 'cancel' ? 'cancelled' : 'no_show', reservationId: id });
      if (options.hide) {
        await this.hide(trx, scope, actor, id, now);
        return (await loadReservation(trx, location, id))!;
      }
      return after;
    });
  }

  private async hidden(trx: Transaction<DB>, location: string, id: string): Promise<boolean> {
    const row = await trx
      .selectFrom('reservation')
      .select('hidden_at')
      .where('location_id', '=', location)
      .where('id', '=', id)
      .executeTakeFirst();
    return row?.hidden_at != null;
  }

  private async hide(trx: Transaction<DB>, scope: TenantContext, actor: AuditActor, id: string, now: Date) {
    await trx
      .updateTable('reservation')
      .set((eb) => ({ hidden_at: now, version: eb('version', '+', 1) }))
      .where('location_id', '=', locationOf(scope))
      .where('id', '=', id)
      .execute();
    await this.record(trx, scope, actor, 'reservation.hidden', id, { hidden: false }, { hidden: true });
  }

  /**
   * A cancelled or no-show reservation back to confirmed (register DR-62):
   * the full capacity check runs again, on its last table when it had one; if
   * that table or the capacity is gone it is refused and stays as it was.
   */
  async restore(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    options: StatusOptions = {},
  ): Promise<CreatedReservation> {
    await this.authorise(scope, actor, 'reservation.cancel');
    return this.reactivate(scope, id, actor, 'restore', options, {});
  }

  /** A request confirmed by staff (RES-014): the full check runs, without the large-party exemption. */
  async confirmRequest(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    input: ConfirmRequestInput = {},
  ): Promise<CreatedReservation> {
    await this.authorise(scope, actor, 'reservation.modify');
    if (input.seatId !== undefined || input.seatTables) await this.authorise(scope, actor, 'table.assign');
    if (input.override) await this.capacity.authoriseOverride(scope, input.override, actor);
    return this.reactivate(scope, id, actor, 'confirm', input, input);
  }

  /**
   * ZC item 6 (Zenchef: propose a new time on a request): staff propose another
   * arrival for a request. The time is checked like the request itself (the
   * full check, no large-party exemption) but nothing is held. The request's
   * zone is kept when the party fits there at the proposed time; otherwise the
   * first zone with room takes it (the guest's acceptance checks again and
   * moves the zone). The guest gets
   * the `time_proposal` message and accepts from the manage link. A new
   * proposal replaces the old; confirming, cancelling or moving the request
   * clears it (database trigger).
   */
  async proposeTime(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    input: { date: string; time: string; occurrence?: 'first' | 'second'; version: number },
  ): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.modify');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const current = await loadReservation(trx, location, id);
      if (!current) throw ApiError.notFound();
      if (current.bookingStatus !== 'request' || current.visitStatus !== 'expected') {
        throw ApiError.invalidTransition('bookingStatus', `${current.bookingStatus}->proposal`);
      }
      // A locked table fixes the stay: unlock before proposing another time (block B18; DR-71 b).
      if (current.assignment?.locked) throw assignmentLocked();
      const checked = await this.capacity.lockAndCheck(
        trx,
        scope,
        {
          date: input.date,
          time: input.time,
          ...(input.occurrence ? { occurrence: input.occurrence } : {}),
          partySize: current.partySize,
          durationMinutes: current.durationMinutes,
          channel: current.channel,
          zoneId: current.zoneId,
          // A move keeps the stored table requirement (block B19) and meets the type's day and time rules
          // (FEAT-020); a zone that stays is not judged by its zone rule again (as requestFor).
          requiredAttributes: current.requiredAttributes,
          reservationTypeId: current.reservationTypeId,
          typeRules: { days: true, zones: false },
        },
        // The party may not fit the request's zone (an online large-party request lands in the first open
        // zone without a table): then a zone where it fits, as the free-zone search picks one.
        { reservationId: id, otherZoneIfFull: true },
      );
      const startAt = checked.candidate.startsAt;
      if (startAt.getTime() <= this.clock.now().getTime()) {
        throw ApiError.validation([{ field: 'time', code: 'proposal_in_past' }]);
      }
      const before = await this.locked(trx, scope, id, input.version);
      if (before.bookingStatus !== 'request') {
        throw ApiError.invalidTransition('bookingStatus', `${before.bookingStatus}->proposal`);
      }
      if (before.assignment?.locked) throw assignmentLocked();
      await trx
        .updateTable('reservation')
        .set((eb) => ({ proposed_start_at: startAt, version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      await this.record(
        trx,
        scope,
        actor,
        'reservation.time_proposed',
        id,
        { proposedStartAt: before.proposal?.startAt ?? null },
        { proposedStartAt: startAt.toISOString() },
      );
      await this.notify(trx, scope, { kind: 'time_proposed', reservationId: id });
      return (await loadReservation(trx, location, id))!;
    });
  }

  /**
   * ZC item 6: the guest accepts the proposed time from the manage link: the
   * request moves there and is confirmed in one transaction, with the full
   * check run again (nothing was held). Accepting twice answers the confirmed
   * reservation; without a standing proposal 409 NO_PROPOSAL. `seen` is the
   * proposal the guest's page showed: when staff replaced it meanwhile, the
   * guest is not confirmed at a time they never saw (409 NO_PROPOSAL).
   */
  acceptProposal(scope: TenantContext, id: string, seen: { date: string; time: string }): Promise<CreatedReservation> {
    return this.reactivate(scope, id, GUEST_ACTOR, 'confirm', {}, { acceptProposal: seen });
  }

  private reactivate(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    command: Extract<BookingCommand, 'restore' | 'confirm'>,
    options: StatusOptions,
    given: {
      seatId?: string;
      seatTables?: string[];
      zoneId?: string;
      override?: Override;
      /** ZC item 6: the proposal the guest accepts, as their page showed it. */
      acceptProposal?: { date: string; time: string };
    },
  ): Promise<CreatedReservation> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const current = await loadReservation(trx, location, id);
      if (!current) throw ApiError.notFound();
      const first = bookingTransition(current.bookingStatus, current.visitStatus, command);
      if (first.kind === 'noop') return { ...current, overridden: [] };
      if (first.kind === 'invalid') throw ApiError.invalidTransition('bookingStatus', first.code);
      // ZC item 6: accepting a proposal confirms at the proposed arrival, in the request's zone when the party
      // fits there, otherwise in a zone where it fits (as the proposal was checked).
      const seen = given.acceptProposal;
      const moveTo = seen && current.proposal ? new Date(current.proposal.startAt) : null;
      if (seen && (!moveTo || moveTo.getTime() <= this.clock.now().getTime())) {
        throw ApiError.conflict('NO_PROPOSAL', 'There is no proposed time to accept; please contact the restaurant.');
      }
      // The guest accepts the proposal their page showed, never one staff put in its place meanwhile.
      if (seen && (current.proposal!.date !== seen.date || current.proposal!.time !== seen.time)) {
        throw ApiError.conflict('NO_PROPOSAL', 'The proposed time changed; please look at the reservation again.');
      }
      const at = moveTo ? toLocal(moveTo, current.timeZone) : null;
      // ZC item 6: accepting moves the stay, and a locked table fixes it (block B18): staff unlock it first.
      if (moveTo && current.assignment?.locked) throw assignmentLocked();
      const choice = await this.withJoinedTables(trx, scope, given, actor);
      // A locked table stays (block B18): confirming keeps it, naming another seat is refused.
      if (
        current.assignment?.locked &&
        ((choice.seatId !== undefined && choice.seatId !== current.seatId) || choice.zoneId !== undefined)
      ) {
        throw assignmentLocked();
      }
      const previousSeat = command === 'restore' ? await lastSeat(trx, location, id) : current.seatId;
      const seat =
        choice.seatId !== undefined
          ? { seatId: choice.seatId }
          : choice.zoneId !== undefined || moveTo
            ? { zoneId: choice.zoneId ?? current.zoneId }
            : previousSeat
              ? { seatId: previousSeat }
              : { zoneId: current.zoneId };
      const checked = await this.capacity.lockAndCheck(
        trx,
        scope,
        {
          date: at?.date ?? current.date,
          time: at?.time ?? current.time,
          occurrence: occurrenceOf(moveTo ?? new Date(current.startAt), current.timeZone),
          partySize: current.partySize,
          durationMinutes: current.durationMinutes,
          channel: current.channel,
          ...seat,
          // DR-207: the table the request already has (or had) is never too small for it now.
          ...('seatId' in seat && seat.seatId === previousSeat && !moveTo
            ? { keepSeat: { seatId: seat.seatId, partySize: current.partySize } }
            : {}),
          // DR-191 (A): the service's zones judge a seat or zone named now, never the booking's own place.
          serviceZones: choice.seatId !== undefined || choice.zoneId !== undefined,
          // ZC item 6: accepting moves the arrival, so the stored table requirement (block B19) and the
          // type's day and time rules (FEAT-020) apply as for any move; a zone that stays is not judged by its
          // zone rule again.
          ...(moveTo
            ? {
                requiredAttributes: current.requiredAttributes,
                reservationTypeId: current.reservationTypeId,
                typeRules: { days: true, zones: false },
              }
            : {}),
        },
        {
          reservationId: id,
          overrides: choice.override?.codes,
          ...(moveTo && choice.zoneId === undefined ? { otherZoneIfFull: true } : {}),
        },
      );
      const before = await this.locked(trx, scope, id, options.version, true);
      // Block B32 (ADR 0008): a restored agreement takes a cap place again — after the capacity lock.
      if (command === 'restore' && before.experience) {
        await recheckRestoredAgreement(trx, location, id, before.experience);
      }
      // ZC item 6: the proposal checked above must still be the one that stands, under the row lock.
      if (moveTo && before.proposal?.startAt !== current.proposal?.startAt) {
        throw ApiError.conflict('NO_PROPOSAL', 'The proposed time changed; please look at the reservation again.');
      }
      // The table may have been locked while this acceptance waited for the row (locking takes the row first).
      if (moveTo && before.assignment?.locked) throw assignmentLocked();
      const verdict = bookingTransition(before.bookingStatus, before.visitStatus, command);
      if (verdict.kind === 'noop') return { ...before, overridden: [] };
      if (verdict.kind === 'invalid') throw ApiError.invalidTransition('bookingStatus', verdict.code);
      // ZC item 6: the capacity was checked with the request as read before the locks (party, length);
      // an edit that landed meanwhile is never overwritten by the move below.
      if (moveTo && before.version !== current.version) {
        throw ApiError.conflict('STALE_VERSION', 'The reservation was changed meanwhile; please look at it again.');
      }
      const now = this.clock.now();
      await trx
        .updateTable('reservation')
        .set((eb) => ({
          booking_status: 'confirmed',
          version: eb('version', '+', 1),
          zone_id: checked.zoneId,
          cancelled_at: null,
          cancelled_late: false,
          // ZC item 3: a staff restore is a new agreement; free cancellation follows the normal rule again.
          ...(command === 'restore' ? { guest_cancel_until: null } : {}),
          no_show_at: null,
          no_show_fee: null,
          no_show_fee_currency: null,
        }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      // ZC item 6: the accepted proposal's arrival (the trigger clears the proposal).
      if (moveTo) await this.writeStay(trx, location, before, checked);
      if (!before.assignment?.locked) {
        await this.assignments.release(trx, withLocation(scope), id, now);
        if (checked.seat) {
          await this.seat(
            trx,
            scope,
            id,
            checked,
            actor,
            command === 'confirm' ? 'booking' : 'manual',
            choice.override,
          );
        }
      }
      await syncDecisionOutcome(trx, location, [id]);
      const after = (await loadReservation(trx, location, id))!;
      await this.record(
        trx,
        scope,
        actor,
        command === 'restore' ? 'reservation.restore' : 'reservation.confirm',
        id,
        { bookingStatus: before.bookingStatus, seatId: before.seatId, ...(moveTo ? { startAt: before.startAt } : {}) },
        {
          bookingStatus: after.bookingStatus,
          seatId: after.seatId,
          zoneId: after.zoneId,
          ...(moveTo ? { startAt: after.startAt, proposalAccepted: true } : {}),
        },
      );
      await this.recordOverride(trx, scope, actor, id, checked, choice.override);
      // A confirmed request is told so; a restored reservation gets its reminder planned again.
      await this.notify(trx, scope, { kind: command === 'confirm' ? 'request_confirmed' : 'moved', reservationId: id });
      return { ...after, overridden: checked.overridden };
    });
  }

  // ---- visit status (RES-006) ----

  /**
   * Arrived, seated, done — Floor Staff may (decision B3, `reservation.service`).
   * Done frees the table from now plus turn time; reopening a done visit holds
   * the full stay again and is refused when the table was taken meanwhile.
   */
  async setVisit(
    scope: TenantContext,
    id: string,
    to: VisitStatus,
    actor: AuditActor,
    options: StatusOptions = {},
  ): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.service');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const current = await loadReservation(trx, location, id);
      if (!current) throw ApiError.notFound();
      const first = visitTransition(current.bookingStatus, current.visitStatus, to);
      if (first.kind === 'noop') return current;
      if (first.kind === 'invalid') throw ApiError.invalidTransition('visitStatus', first.code);
      const reopens = current.visitStatus === 'done';
      if (reopens) await this.capacity.lockStay(trx, scope, new Date(current.startAt), current.durationMinutes);
      const before = await this.locked(trx, scope, id, options.version, true);
      const verdict = visitTransition(before.bookingStatus, before.visitStatus, to);
      if (verdict.kind === 'noop') return before;
      if (verdict.kind === 'invalid') throw ApiError.invalidTransition('visitStatus', verdict.code);
      const now = this.clock.now();
      const moments = visitMoments(
        to,
        {
          arrivedAt: before.arrivedAt ? new Date(before.arrivedAt) : null,
          seatedAt: before.seatedAt ? new Date(before.seatedAt) : null,
        },
        now,
      );
      await trx
        .updateTable('reservation')
        .set((eb) => ({
          visit_status: to,
          arrived_at: moments.arrivedAt,
          seated_at: moments.seatedAt,
          left_at: moments.leftAt,
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      if (before.visitStatus === 'done') {
        await this.capacity.occupy(() => this.assignments.restoreStay(trx, withLocation(scope), id));
      }
      if (to === 'done') await this.assignments.endStay(trx, withLocation(scope), id, now);
      // FEAT-019 item 7: the review request after the visit; a reopened visit drops it.
      if (to === 'done') await this.notify(trx, scope, { kind: 'visited', reservationId: id });
      else if (before.visitStatus === 'done') await this.notify(trx, scope, { kind: 'reopened', reservationId: id });
      // The guest is here: a provisional table becomes final (block B18; DR-71 a, interpretation 2).
      if (to !== 'expected') await this.assignments.finalise(trx, withLocation(scope), id);
      // The real outcome in the decision log, in this transaction (block B20; DR-86 d).
      await syncDecisionOutcome(trx, location, [id]);
      const after = (await loadReservation(trx, location, id))!;
      await this.record(
        trx,
        scope,
        actor,
        'reservation.visit',
        id,
        { visitStatus: before.visitStatus },
        { visitStatus: after.visitStatus, ...(after.leftAt ? { leftAt: after.leftAt } : {}) },
      );
      return after;
    });
  }

  /**
   * Sets the reservation's phase, or clears it (block B22a; SET-006; DR-73 b):
   * a label of the location's active phases. The visit status, the table and
   * the capacity stay as they are. Version-checked and audited.
   */
  async setPhase(
    scope: TenantContext,
    id: string,
    phaseId: string | null,
    actor: AuditActor,
    options: { version: number },
  ): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.service');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.locked(trx, scope, id, options.version);
      if (before.bookingStatus === 'cancelled' || before.bookingStatus === 'no_show') {
        throw ApiError.invalidTransition('phaseId', `${before.bookingStatus}->phase`);
      }
      if (phaseId === before.phaseId) return before;
      if (phaseId !== null) {
        const phase = await trx
          .selectFrom('reservation_phase')
          .select('active')
          .where('location_id', '=', location)
          .where('id', '=', phaseId)
          .executeTakeFirst();
        if (!phase) throw ApiError.validation([{ field: 'phaseId', code: 'unknown' }]);
        if (!phase.active) throw ApiError.validation([{ field: 'phaseId', code: 'inactive' }]);
      }
      await trx
        .updateTable('reservation')
        .set((eb) => ({ phase_id: phaseId, version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      const after = (await loadReservation(trx, location, id))!;
      await this.record(
        trx,
        scope,
        actor,
        'reservation.phase',
        id,
        { phaseId: before.phaseId },
        { phaseId: after.phaseId },
      );
      return after;
    });
  }

  // ---- Booking Experience rewards (block B32; FEAT-007 P7; DR-95 b) ----

  /**
   * Records everything still open of the reward as one redemption (`Beloning
   * verstrekt`). Floor Staff may (`reservation.service`; decision B3, O7).
   * Never beyond the quantity: with nothing open, 409
   * EXPERIENCE_ALREADY_ISSUED; never on a cancelled or no-show reservation
   * (409 RESERVATION_NOT_LIVE) or a dropped agreement (409 EXPERIENCE_DROPPED).
   */
  /**
   * FEAT-024 P6: the visit history of one guest at this location (the guest
   * profile's "Visit history"), newest first, at most 50; hidden (deleted)
   * reservations are left out. A guest id with no reservations here is an
   * empty list (the guest itself is checked by the guest routes).
   */
  forGuest(scope: TenantContext, guestId: string): Promise<Reservation[]> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const rows = await trx
        .selectFrom('reservation')
        .select('id')
        .where('location_id', '=', location)
        .where('guest_id', '=', guestId)
        .where('hidden_at', 'is', null)
        .orderBy('start_at', 'desc')
        .orderBy('id', 'desc')
        .limit(50)
        .execute();
      const found = await loadReservations(
        trx,
        location,
        rows.map((row) => row.id),
      );
      return found.sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));
    });
  }

  // ---- agreements and benefits (FEAT-024 P5 part 3; register DR-161 o) ----

  /** The agreements of one reservation that are not removed, oldest first (reservation.read on the route). */
  agreements(scope: TenantContext, id: string): Promise<AgreementRow[]> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const found = await loadReservation(trx, location, id);
      if (!found) throw ApiError.notFound();
      return loadAgreements(trx, location, id, found.partySize);
    });
  }

  /**
   * A discount, a free product or another agreement for this reservation;
   * audited `reservation.agreement_added`. Not on a cancelled or no-show one.
   * The reservation's own version is not raised (the editor keeps saving).
   */
  async addAgreement(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    input: CreateAgreementRequest,
  ): Promise<AgreementRow> {
    await this.authorise(scope, actor, 'reservation.modify');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const found = await loadReservation(trx, location, id);
      if (!found) throw ApiError.notFound();
      if (found.bookingStatus === 'cancelled' || found.bookingStatus === 'no_show') {
        throw ApiError.conflict('RESERVATION_NOT_LIVE', 'No agreements on a cancelled or no-show reservation.');
      }
      const now = this.clock.now();
      const row = await trx
        .insertInto('reservation_agreement')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          reservation_id: id,
          kind: input.kind,
          product_group: input.kind === 'product' ? input.productGroup : null,
          product_name: input.kind === 'product' ? (input.productName ?? null) : null,
          quantity: input.kind === 'product' ? input.quantity : null,
          per: input.kind === 'product' ? input.per : null,
          discount_kind: input.kind === 'discount' ? input.discountKind : null,
          discount_value: input.kind === 'discount' ? String(input.value) : null,
          discount_group: input.kind === 'discount' ? (input.discountGroup ?? null) : null,
          text: input.kind === 'other' ? input.text : null,
          conditions: input.conditions ?? null,
          created_by_user_id: staffId(actor),
          created_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      // Free text (the agreement, the conditions) is not copied into the audit record.
      await this.record(trx, scope, actor, 'reservation.agreement_added', id, undefined, {
        agreementId: row.id,
        kind: input.kind,
      });
      return (await loadAgreements(trx, location, id, found.partySize, row.id))[0]!;
    });
  }

  /** Staff register the use: everything still open at once (prototype "Gebruikt"); `reservation.service`. */
  async useAgreement(
    scope: TenantContext,
    id: string,
    agreementId: string,
    actor: AuditActor,
    version: number,
  ): Promise<AgreementRow> {
    await this.authorise(scope, actor, 'reservation.service');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const found = await loadReservation(trx, location, id);
      if (!found) throw ApiError.notFound();
      const current = (await loadAgreements(trx, location, id, found.partySize, agreementId, true))[0];
      if (!current) throw ApiError.notFound();
      if (current.version !== version)
        throw ApiError.conflict('STALE_VERSION', 'The agreement was changed by someone else; reload and try again.');
      if (found.bookingStatus === 'cancelled' || found.bookingStatus === 'no_show') {
        throw ApiError.conflict('RESERVATION_NOT_LIVE', 'Nothing is used on a cancelled or no-show reservation.');
      }
      if (current.total === 0 || current.used >= current.total) {
        throw ApiError.conflict('AGREEMENT_USED', 'Nothing is left to register on this agreement.');
      }
      await trx
        .updateTable('reservation_agreement')
        .set((eb) => ({
          used_quantity: current.total,
          used_at: this.clock.now(),
          used_by_user_id: staffId(actor),
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', agreementId)
        .execute();
      await this.record(
        trx,
        scope,
        actor,
        'reservation.agreement_used',
        id,
        { agreementId, used: current.used },
        { agreementId, used: current.total },
      );
      return (await loadAgreements(trx, location, id, found.partySize, agreementId))[0]!;
    });
  }

  /** Removed while nothing was used (`reservation.modify`); kept as removed, audited. */
  async removeAgreement(
    scope: TenantContext,
    id: string,
    agreementId: string,
    actor: AuditActor,
    version: number,
  ): Promise<void> {
    await this.authorise(scope, actor, 'reservation.modify');
    const location = locationOf(scope);
    await this.inScope(scope, async (trx) => {
      const found = await loadReservation(trx, location, id);
      if (!found) throw ApiError.notFound();
      const current = (await loadAgreements(trx, location, id, found.partySize, agreementId, true))[0];
      if (!current) throw ApiError.notFound();
      if (current.version !== version)
        throw ApiError.conflict('STALE_VERSION', 'The agreement was changed by someone else; reload and try again.');
      if (current.used > 0) throw ApiError.conflict('AGREEMENT_USED', 'A used agreement stays.');
      await trx
        .updateTable('reservation_agreement')
        .set((eb) => ({
          removed_at: this.clock.now(),
          removed_by_user_id: staffId(actor),
          version: eb('version', '+', 1),
        }))
        .where('location_id', '=', location)
        .where('id', '=', agreementId)
        .execute();
      await this.record(
        trx,
        scope,
        actor,
        'reservation.agreement_removed',
        id,
        { agreementId, kind: current.kind },
        {
          agreementId,
          removed: true,
        },
      );
    });
  }

  async redeem(
    scope: TenantContext,
    id: string,
    actor: AuditActor,
    options: { version: number },
  ): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.service');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.locked(trx, scope, id, options.version);
      const agreement = before.experience;
      if (!agreement) throw ApiError.notFound();
      if (before.bookingStatus === 'cancelled' || before.bookingStatus === 'no_show') {
        throw ApiError.conflict('RESERVATION_NOT_LIVE', 'Nothing is issued on a cancelled or no-show reservation.');
      }
      if (agreement.status === 'dropped') {
        throw ApiError.conflict('EXPERIENCE_DROPPED', 'The reward of this reservation was dropped after a change.');
      }
      if (agreement.open <= 0) {
        throw ApiError.conflict('EXPERIENCE_ALREADY_ISSUED', 'The whole reward has been given already.');
      }
      const now = this.clock.now();
      const redemption = await trx
        .insertInto('benefit_redemption')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          reservation_id: id,
          quantity: agreement.open,
          applied_by_user_id: staffId(actor),
          applied_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.bumpVersion(trx, location, id);
      const after = (await loadReservation(trx, location, id))!;
      await this.record(
        trx,
        scope,
        actor,
        'reservation.experience_reward_issued',
        id,
        { used: agreement.used, total: agreement.total },
        {
          used: after.experience!.used,
          total: after.experience!.total,
          redemptionId: redemption.id,
          quantity: agreement.open,
        },
      );
      return after;
    });
  }

  /**
   * A correction (`Corrigeren`, `reservation.modify`): the redemption is set
   * to `reversed` with who, when and why — never deleted. Reversing a reversed
   * one changes nothing. A use recorded in the POS is corrected there
   * (409 REDEMPTION_IN_POS; FEAT-008).
   */
  async reverseRedemption(
    scope: TenantContext,
    id: string,
    redemptionId: string,
    actor: AuditActor,
    options: { version: number; reason: string },
  ): Promise<Reservation> {
    await this.authorise(scope, actor, 'reservation.modify');
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.locked(trx, scope, id, options.version);
      const redemption = before.experience?.redemptions.find((r) => r.id === redemptionId);
      if (!redemption) throw ApiError.notFound();
      if (redemption.status === 'reversed') return before;
      if (redemption.source !== 'back_office') {
        throw ApiError.conflict('REDEMPTION_IN_POS', 'This use was recorded in the POS; correct it there.');
      }
      await trx
        .updateTable('benefit_redemption')
        .set({
          status: 'reversed',
          reversed_by_user_id: staffId(actor),
          reversed_at: this.clock.now(),
          reversal_reason: options.reason.trim(),
        })
        .where('location_id', '=', location)
        .where('id', '=', redemptionId)
        .execute();
      await this.bumpVersion(trx, location, id);
      const after = (await loadReservation(trx, location, id))!;
      // The previous value is kept; the reason is free text and stays on the redemption only.
      await this.record(
        trx,
        scope,
        actor,
        'reservation.experience_reward_corrected',
        id,
        { redemptionId, status: 'applied', quantity: redemption.quantity, used: before.experience!.used },
        { redemptionId, status: 'reversed', used: after.experience!.used },
      );
      return after;
    });
  }

  private async bumpVersion(trx: Transaction<DB>, location: string, id: string): Promise<void> {
    await trx
      .updateTable('reservation')
      .set((eb) => ({ version: eb('version', '+', 1) }))
      .where('location_id', '=', location)
      .where('id', '=', id)
      .execute();
  }

  /** The advanced options of a reservation are for who manages the location (DR-202). */
  authoriseAdvanced(scope: TenantContext, actor: AuditActor): Promise<void> {
    return this.authorise(scope, actor, 'settings.modify');
  }

  // ---- helpers ----

  /**
   * Permission per action, in the domain (acceptance 5): staff need the
   * permission at this location; the system (jobs, onboarding) acts as itself.
   */
  private async authorise(scope: TenantContext, actor: AuditActor, permission: PermissionKey): Promise<void> {
    if (actor.actorType === 'system') return;
    // A guest books online and cancels their own reservation; the public routes
    // decide whom (slug scope, manage token, cancellation window). Nothing else.
    if (actor.actorType === 'guest') {
      if (permission === 'reservation.create' || permission === 'reservation.cancel' || permission === 'table.assign')
        return;
      throw ApiError.forbidden();
    }
    if (!actor.actorId) throw ApiError.forbidden();
    const decision = await this.permissions.decide(actor.actorId, permission, {
      organisationId: scope.organisationId,
      locationId: locationOf(scope),
    });
    if (decision === 'out_of_scope') throw ApiError.notFound();
    if (decision !== 'granted') throw ApiError.forbidden();
  }

  /** Reads the reservation FOR UPDATE and checks the version the caller last read. */
  private async locked(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    version: number | undefined,
    optional = false,
  ): Promise<Reservation> {
    const row = await loadReservation(trx, locationOf(scope), id, { forUpdate: true });
    if (!row) throw ApiError.notFound();
    if ((version !== undefined || !optional) && row.version !== version) {
      throw ApiError.conflict('STALE_VERSION', 'The reservation was changed by someone else; reload and try again.');
    }
    return row;
  }

  /**
   * Seats the reservation on the checked seat through the one assignment
   * service, with its decision for the log (block B20; DR-86 b): the other
   * seats of this moment, why each was discarded or ranked lower, and the
   * event it answers.
   */
  private async seat(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    checked: Checked,
    actor: AuditActor,
    trigger: DecisionTrigger,
    override?: { reason: string } | null,
    /** Block B25: a table written by an import commit. */
    source: 'import' | null = null,
  ) {
    const seat = checked.seat!;
    const location = locationOf(scope);
    const [wantedRow, config] = [
      await trx
        .selectFrom('reservation')
        .select(['required_attributes', 'preferred_attributes'])
        .where('location_id', '=', location)
        .where('id', '=', id)
        .executeTakeFirstOrThrow(),
      await effectiveConfig(trx, scope.organisationId, location),
    ];
    const wanted = [
      ...new Set([...wantedRow.required_attributes, ...wantedRow.preferred_attributes]),
    ] as TableAttribute[];
    const analysis = analyse(
      checked.loaded.world,
      { ...checked.candidate, reservationId: id },
      seat.seatId,
      wanted,
      config.weights,
    );
    await this.capacity.occupy(() =>
      this.assignments.assign(trx, withLocation(scope), {
        reservationId: id,
        seat: { kind: seat.kind, id: seat.seatId, tableIds: seat.tableIds },
        startsAt: checked.candidate.startsAt,
        endsAt: new Date(checked.candidate.startsAt.getTime() + checked.candidate.durationMinutes * MINUTE),
        turnMinutes: checked.loaded.world.turnMinutes,
        // The server chose the table of a guest's booking (block B15); staff chose theirs.
        origin: source ?? (actor.actorType === 'guest' ? 'engine' : 'staff'),
        createdBy: actor.actorId,
        decision: {
          trigger,
          actorType: source ?? actor.actorType,
          seatLabel: seat.name,
          analysis,
          weights: config.weights,
          overrideReason: override?.reason?.trim() || null,
          at: this.clock.now(),
        },
      }),
    );
  }

  private async byRequestId(trx: Transaction<DB>, scope: TenantContext, requestId: string) {
    const row = await trx
      .selectFrom('reservation')
      .select('id')
      .where('location_id', '=', locationOf(scope))
      .where('request_id', '=', requestId)
      .executeTakeFirst();
    return row ? loadReservation(trx, locationOf(scope), row.id) : null;
  }

  private async checkGuest(trx: Transaction<DB>, scope: TenantContext, guestId: string): Promise<void> {
    const guest = await trx
      .selectFrom('guest')
      .select('id')
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', guestId)
      // Block B25 (DR-103 d): nothing new links to a profile an import rollback archived.
      .where('archived_at', 'is', null)
      .executeTakeFirst();
    if (!guest) throw ApiError.validation([{ field: 'guestId', code: 'unknown_guest' }]);
  }

  private recordOverride(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    id: string,
    checked: Pick<Checked, 'overridden'>,
    override: Override | undefined,
  ): Promise<void> {
    if (checked.overridden.length === 0) return Promise.resolve();
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action: 'capacity.override',
        entityType: 'reservation',
        entityId: id,
        after: { codes: checked.overridden, reason: override!.reason.trim() },
      },
      this.clock.now(),
    );
  }

  /**
   * Block B31 (FEAT-006 P6): `reservation.invoice_details_changed` names the
   * fields only — which changed field held a value before and which after —
   * never the values (business contact data is personal data).
   */
  private recordInvoice(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    id: string,
    before: string[],
    after: string[],
  ): Promise<void> {
    return this.record(
      trx,
      scope,
      actor,
      'reservation.invoice_details_changed',
      id,
      { fields: before },
      {
        fields: after,
      },
    );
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
        entityType: 'reservation',
        entityId: id,
        before,
        after,
      },
      this.clock.now(),
    );
  }
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('reservations need a location scope');
  return scope.locationId;
}

const withLocation = (scope: TenantContext) => ({ ...scope, locationId: locationOf(scope) });

/** The staff user behind a change, for `updated_by`; null for the system or a guest. */
const staffId = (actor: AuditActor): string | null => (actor.actorType === 'staff' ? actor.actorId : null);

type UnavailableTable = NonNullable<FeasibleDraftList['unavailable']>[number];

/** DR-210: the tables that cannot be given at that moment and why, for staff who put tables together. */
function unavailableTables(discarded: readonly DiscardedSeat[]): UnavailableTable[] {
  return discarded
    .filter((seat) => seat.kind === 'table' && !seat.reasons.some((r) => r === 'archived' || r === 'zone-archived'))
    .map(({ seatId, reasons }) => ({
      id: seatId,
      reason: reasons.includes('occupied') ? 'occupied' : reasons.includes('blocked') ? 'blocked' : 'other',
    }));
}

function capacityFieldsChange(current: Reservation, patch: UpdateReservationInput): boolean {
  return (
    (patch.date !== undefined && patch.date !== current.date) ||
    (patch.time !== undefined && patch.time !== current.time) ||
    patch.occurrence !== undefined ||
    (patch.partySize !== undefined && patch.partySize !== current.partySize) ||
    (patch.durationMinutes !== undefined && patch.durationMinutes !== current.durationMinutes) ||
    (patch.requiredAttributes !== undefined && patch.requiredAttributes.length > 0)
  );
}

/** Escapes LIKE wildcards in user input. */
function likeEscape(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  const e = error as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === constraint;
}

/**
 * What the audit record shows: the reservation without timestamps and
 * without free text that may hold personal data (only whether an occasion is set).
 */
function snapshot(reservation: Reservation): Record<string, unknown> {
  return {
    startAt: reservation.startAt,
    businessDate: reservation.businessDate,
    durationMinutes: reservation.durationMinutes,
    partySize: reservation.partySize,
    zoneId: reservation.zoneId,
    seatId: reservation.seatId,
    bookingStatus: reservation.bookingStatus,
    channel: reservation.channel,
    source: reservation.source,
    sourceDetail: reservation.sourceDetail,
    // DR-191 (NM): `true` in reservation.create = no confirmation sent at creation.
    transferred: reservation.transferred,
    guestId: reservation.guestId,
    hasContact: reservation.guest !== null,
    language: reservation.language,
    hasOccasion: reservation.occasion !== null,
    hasNote: reservation.note !== null,
    tags: reservation.tags,
    offerId: reservation.offerId,
    phaseId: reservation.phaseId,
    reservationTypeId: reservation.reservationTypeId,
    deposit: reservation.deposit,
    optionUntil: reservation.optionUntil,
  };
}

/**
 * ZC item 2 (Codex finding 1): an option never runs past the arrival, also
 * after a move (staff, swap or the guest's own change): a later arrival keeps
 * it, an earlier one brings it back to the new arrival. No option stays none
 * (LEAST alone would turn a null into the arrival).
 */
function optionNoLaterThan(startsAt: Date) {
  return sql<Date | null>`CASE WHEN option_until IS NULL THEN NULL ELSE LEAST(option_until, ${startsAt}::timestamptz) END`;
}

function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changed = Object.keys(after).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  return {
    before: Object.fromEntries(changed.map((key) => [key, before[key]])),
    after: Object.fromEntries(changed.map((key) => [key, after[key]])),
  };
}

/** 409 ASSIGNMENT_LOCKED (block B18; API-CONTRACT): staff unlock the table first. */
function assignmentLocked(): ApiError {
  return ApiError.conflict(
    'ASSIGNMENT_LOCKED',
    'The table is locked; unlock it before changing the table or the stay.',
  );
}

/** What the prediction is made for: the checked party, arrival and duration (block B21b). */
function predictionInput(reservationId: string, checked: Checked, date: string, time: string): RecordInput {
  return {
    reservationId,
    partySize: checked.candidate.partySize,
    startAt: checked.candidate.startsAt,
    plannedMinutes: checked.candidate.durationMinutes,
    businessDate: checked.businessDate,
    date,
    time,
  };
}

/**
 * FEAT-022 (DR-159): what a guest may change themselves — a confirmed booking
 * that has not started, without a locked table or an agreed Booking
 * Experience (both are staff decisions). The cancellation window is the
 * public route's rule.
 */
export function guestMayChange(
  r: Pick<Reservation, 'bookingStatus' | 'visitStatus' | 'experience' | 'assignment'>,
): boolean {
  return r.bookingStatus === 'confirmed' && r.visitStatus === 'expected' && !r.experience && !r.assignment?.locked;
}

/** 409 CHANGE_NOT_ALLOWED: the guest contacts the restaurant. */
function changeNotAllowed(): ApiError {
  return ApiError.conflict('CHANGE_NOT_ALLOWED', 'This reservation cannot be changed online; contact the restaurant.');
}

/** The planned end of the checked stay: the manage links expire then. */
/** ZC item 3 (Codex): whether a checked stay moves the arrival, the one staff change that clears a kept deadline. */
function movesArrival(before: Reservation, checked: Checked): boolean {
  return checked.candidate.startsAt.getTime() !== new Date(before.startAt).getTime();
}

function plannedEnd(checked: Checked): Date {
  return new Date(checked.candidate.startsAt.getTime() + checked.candidate.durationMinutes * MINUTE);
}

function staleReservation(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The reservation was changed by someone else; reload and try again.');
}

/**
 * Block B32 (FEAT-007 O2; acceptance 5): a change that moves a reservation
 * with a live Booking Experience to another date or time needs the staff
 * decision — keep the reward or drop it; a decision without such a move is
 * refused. A reward already partly used cannot be dropped (reverse it first).
 */
function experienceDecisionFor(current: Reservation, patch: UpdateReservationInput): ExperienceDecision | null {
  const moves =
    (patch.date !== undefined && patch.date !== current.date) ||
    (patch.time !== undefined && patch.time !== current.time);
  const live = current.experience?.status === 'active';
  if (!(moves && live)) {
    if (patch.experienceDecision !== undefined) {
      throw ApiError.validation([{ field: 'experienceDecision', code: 'not_applicable' }]);
    }
    return null;
  }
  if (patch.experienceDecision === undefined) {
    throw ApiError.validation([{ field: 'experienceDecision', code: 'required' }]);
  }
  if (patch.experienceDecision === 'drop' && current.experience!.used > 0) {
    throw ApiError.conflict(
      'EXPERIENCE_REDEEMED',
      'Part of the reward was already given; correct the redemption before dropping it.',
    );
  }
  return patch.experienceDecision;
}

export type AgreementRow = ReservationAgreement;

/** The agreements of a reservation (FEAT-024 P5 part 3); `forUpdate` locks the one row asked for. */
async function loadAgreements(
  trx: Transaction<DB>,
  location: string,
  reservationId: string,
  partySize: number,
  agreementId?: string,
  forUpdate = false,
): Promise<AgreementRow[]> {
  let query = trx
    .selectFrom('reservation_agreement as a')
    .leftJoin('user_ as c', 'c.id', 'a.created_by_user_id')
    .leftJoin('user_ as u', 'u.id', 'a.used_by_user_id')
    .select([
      'a.id',
      'a.kind',
      'a.product_group',
      'a.product_name',
      'a.quantity',
      'a.per',
      'a.discount_kind',
      'a.discount_value',
      'a.discount_group',
      'a.text',
      'a.conditions',
      'a.used_quantity',
      'a.used_at',
      'a.created_at',
      'a.version',
      'c.name as created_by',
      'u.name as used_by',
    ])
    .where('a.location_id', '=', location)
    .where('a.reservation_id', '=', reservationId)
    .where('a.removed_at', 'is', null)
    .orderBy('a.created_at')
    .orderBy('a.id');
  if (agreementId) query = query.where('a.id', '=', agreementId);
  if (forUpdate) query = query.forUpdate('a');
  const rows = await query.execute();
  return rows.map((row) => {
    const quantity = row.quantity ?? null;
    const total =
      row.kind === 'product'
        ? (quantity ?? 1) * (row.per === 'person' ? partySize : 1)
        : row.kind === 'discount'
          ? 1
          : 0;
    return {
      id: row.id,
      kind: row.kind as AgreementRow['kind'],
      productGroup: (row.product_group ?? null) as AgreementRow['productGroup'],
      productName: row.product_name ?? null,
      quantity,
      per: (row.per ?? null) as AgreementRow['per'],
      discountKind: (row.discount_kind ?? null) as AgreementRow['discountKind'],
      value: row.discount_value === null ? null : Number(row.discount_value),
      discountGroup: (row.discount_group ?? null) as AgreementRow['discountGroup'],
      text: row.text ?? null,
      conditions: row.conditions ?? null,
      total,
      // Never above the total: a party that shrank after the use still shows it used in full.
      used: Math.min(row.used_quantity, total),
      usedAt: row.used_at ? new Date(row.used_at).toISOString() : null,
      usedBy: row.used_by ?? null,
      createdBy: row.created_by ?? null,
      createdAt: new Date(row.created_at).toISOString(),
      version: row.version,
    };
  });
}
