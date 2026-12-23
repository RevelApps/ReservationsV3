import { HttpStatus, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { MenusService } from '../menus/menus.service';
import { measuredLocations } from './booking-attempts.service';
import type {
  CaptchaSettings,
  DayAvailability,
  ExperienceEventRequest,
  ExperienceOfferQuery,
  ExperienceOffers,
  ManageAvailabilityMonthQuery,
  ManageCancelRequest,
  ManageAvailabilityQuery,
  ManageChangeRequest,
  ManageView,
  MonthAvailability,
  PublicAvailabilityMonthQuery,
  PublicAvailabilityQuery,
  PublicExperience,
  PublicHold,
  PublicHoldRequest,
  PublicLocation,
  PublicReservationRequest,
  PublicReservationResult,
} from '@guestit/contracts';
import { SUPPORTED_LOCALES, type Locale } from '@guestit/contracts';
import { addDays, campaignSourceDetail, localDateAt, resolveLocal, sha256, toLocal } from '@guestit/backend';
import { randomBytes } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import { GUEST_ACTOR } from '../audit/audit-writer';
import { GiftCardsService } from '../gift-cards/gift-cards.service';
import { AvailabilityService } from '../availability/availability.service';
import { CapacityService } from '../capacity/capacity.service';
import { chosenExperience } from '../experiences/experience-gate';
import { ExperienceOffersService } from '../experiences/experience-offers.service';
import { type IdempotencyCaller, type IdempotencyReplayer, IdempotencyReplayers } from '../idempotency/idempotency';
import {
  guestCancelDeadline,
  keptGuestCancelUntil,
  loadReservation,
  loadReservationSettings,
  type Reservation,
  type ReservationSettings,
} from '../reservations/reservation-records';
import { loadExceptions, loadSettings, toStaySettings } from '../services/service-records';
import { stayRule } from '../services/service-rules';
import { type CreateReservationInput, guestMayChange, ReservationsService } from '../reservations/reservations.service';
import { currentOnlineOffers } from '../settings/offer-records';
import {
  askedReservationTypes,
  refuseStaffType,
  reservationTypeName,
  typeDurationOf,
} from '../reservation-types/reservation-type-records';
import { googleState } from '../integrations/google/google-records';
import { loadWidgetRow, loadWidgetSettings } from '../settings/settings-records';
import { publishedDesign } from '../widget-design/widget-design-records';
import { openingHoursOf } from '../tenancy/opening-hours-records';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { CAPTCHA_SETTINGS } from './public-abuse';
import type { ManageScope, PublicScope } from './public-scope';

const HOUR = 3_600_000;
export const PUBLIC_RESERVATION_REPLAY = 'public.reservation';

/**
 * DR-191 (K), review round 4: the gift card code a guest gave, for availability and holds of a package's
 * staff-only type; `miss` counts a code that cannot be used against the IP, as the code check does.
 */
export interface GuestCode {
  code: string;
  miss: () => Promise<void>;
}

/**
 * The public booking API and guest self-service (block B15; RES-002, RES-013,
 * RES-014; decisions B10, B17; register DR-67). Guests act through the same
 * reservation domain as staff — the same capacity check under the lock, the
 * same guest matching — as actor `guest`. The online channel always applies:
 * service windows for online, lead time, horizon and the online maximum.
 *
 * The manage link is a 128-bit token; only its SHA-256 hash is stored, with
 * the planned end of the visit as expiry. It is answered once; a replay of
 * the booking (same Idempotency-Key) mints a new token, which replaces the
 * old one, so no token ever rests in the idempotency store (register DR-40).
 */
@Injectable()
export class PublicBookingService extends ScopedRepository implements OnModuleInit, IdempotencyReplayer {
  private readonly logger = new Logger(PublicBookingService.name);
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AvailabilityService) private readonly availability: AvailabilityService,
    @Inject(CapacityService) private readonly capacity: CapacityService,
    @Inject(ReservationsService) private readonly reservations: ReservationsService,
    @Inject(IdempotencyReplayers) private readonly replayers: IdempotencyReplayers,
    @Inject(CAPTCHA_SETTINGS) private readonly captcha: CaptchaSettings,
    @Inject(ExperienceOffersService) private readonly experiences: ExperienceOffersService,
    @Inject(MenusService) private readonly menus: MenusService,
    @Inject(GiftCardsService) private readonly giftCards: GiftCardsService,
  ) {
    super(database);
  }

  onModuleInit(): void {
    this.replayers.register(PUBLIC_RESERVATION_REPLAY, this);
  }

  location(scope: PublicScope): Promise<PublicLocation> {
    return this.inScope(scope, async (trx) => {
      const location = await trx
        .selectFrom('location')
        .select(['name', 'town', 'phone', 'hide_phone_in_guest_messages', 'timezone', 'default_language'])
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', scope.locationId)
        .executeTakeFirstOrThrow();
      const settings = await loadReservationSettings(trx, scope.locationId);
      const today = localDateAt(this.clock.now(), location.timezone);
      const widget = await loadWidgetSettings(trx, scope.organisationId, scope.locationId);
      const offers = widget.showOffers
        ? await currentOnlineOffers(trx, scope.organisationId, scope.locationId, today)
        : [];
      // Block B29 (FEAT-003 C1–C7): the types to choose from, names only; no key at all when none is asked.
      const types = await askedReservationTypes(
        trx,
        scope.locationId,
        (await loadWidgetRow(trx, scope.locationId)).askReservationType,
        // DR-191 (K): a type whose period has ended is no longer offered.
        today,
      );
      return {
        name: location.name,
        town: location.town,
        phone: guestPhone(location),
        timeZone: location.timezone,
        openingHours: (await openingHoursOf(trx, [scope.locationId])).get(scope.locationId) ?? [],
        today,
        onlineMaxParty: settings.onlineMaxParty,
        groupRequestsEnabled: settings.groupRequestsEnabled,
        leadMinutes: settings.leadMinutes,
        horizonDays: settings.horizonDays,
        cancelHours: settings.cancelHours,
        languages: [...SUPPORTED_LOCALES],
        defaultLanguage: location.default_language as Locale,
        widget,
        // FEAT-021: the published design (AC-2), packages only for the types offered here.
        design: await publishedDesign(
          trx,
          scope.organisationId,
          scope.locationId,
          (types ?? []).map((t) => t.id),
        ),
        deposit: settings.deposit ? { ...settings.deposit, perGuest: String(Number(settings.deposit.perGuest)) } : null,
        offers: offers.map((o) => ({
          id: o.id,
          name: o.name,
          description: o.description,
          translations: o.translations,
          weekdays: o.weekdays,
          fromTime: o.fromTime,
          toTime: o.toTime,
          minParty: o.minParty,
          maxParty: o.maxParty,
          validFrom: o.validFrom,
          validTo: o.validTo,
        })),
        // Block B22c (HQ-007; DR-75 d): the group's other suggested locations.
        ...(types ? { reservationTypes: types } : {}),
        // Block B32 (FEAT-007 P18): only then does the page ask for offers.
        bookingExperiences: await this.experiences.showsOffers(trx, scope.locationId),
        // FEAT-039 (DR-199): off unless BOOKING_ANALYSIS_LOCATIONS names this location.
        measureAttempts: measuredLocations(process.env)(scope.locationId),
        // Block B33 (FEAT-009 P4): Google visitors see the phone number while Google is paused or off.
        google: (await googleState(trx, scope.locationId)) === 'active' ? 'open' : 'paused',
        siblings: (
          await sql<{ name: string; public_slug: string; town: string }>`
            SELECT name, public_slug, town FROM app_public_siblings(${scope.locationId}::uuid)`.execute(trx)
        ).rows.map((row) => ({ name: row.name, publicSlug: row.public_slug, town: row.town })),
        // FEAT-024 P9 (DR-161 ab): published menu cards with a clean PDF.
        menus: await this.menus.publicList(trx, scope),
        // Block B37 (register DR-77): always open here.
        publicBooking: 'open',
        // Block B28b (DR-83 a): the trial ended its grace period; the page says so, holds and bookings are refused.
        bookingClosed: await bookingClosed(trx, scope.organisationId),
        captcha: { ...this.captcha },
        // FEAT-024 P8 (DR-161 s): coming closures with a widget notice; no reason or note.
        notices: (
          await loadExceptions(trx, scope.locationId, {
            from: today,
            to: addDays(today, settings.horizonDays),
            includeArchived: false,
          })
        )
          .filter((e) => e.kind === 'close' && e.online && e.widgetNotice)
          .map((e) => ({
            dateFrom: e.dateFrom,
            dateTo: e.dateTo,
            closedFrom: e.closedFrom,
            closedTo: e.closedTo,
            text: e.guestText,
          })),
      };
    });
  }

  async day(scope: PublicScope, query: PublicAvailabilityQuery, code?: GuestCode): Promise<DayAvailability> {
    await this.guestType(scope, query.type, code, query.date);
    const day = await this.availability.day(scope, { ...query, channel: 'online' });
    await this.countDemand(scope, day);
    return day;
  }

  /**
   * Rejected demand (block B21b; OPT-010; DR-88 c): every online request for
   * an open date counts, and one that finds no time counts as rejected. A
   * closed date or one outside the booking window is no demand. Counting
   * never fails the request: it is a separate small transaction, and a
   * failure is only logged.
   */
  private async countDemand(scope: PublicScope, day: DayAvailability): Promise<void> {
    if (day.status !== 'bookable' && day.status !== 'full') return;
    const rejected = day.slots.length === 0 ? 1 : 0;
    try {
      await this.inScope(scope, (trx) =>
        trx
          .insertInto('availability_demand')
          .values({
            organisation_id: scope.organisationId,
            location_id: scope.locationId,
            business_date: day.date as never,
            party_size: day.partySize,
            requests: 1,
            rejected,
            updated_at: this.clock.now(),
          })
          .onConflict((conflict) =>
            conflict.columns(['location_id', 'business_date', 'party_size']).doUpdateSet((eb) => ({
              requests: eb('availability_demand.requests', '+', 1),
              rejected: eb('availability_demand.rejected', '+', rejected),
              updated_at: this.clock.now(),
            })),
          )
          .execute(),
      );
    } catch (error) {
      this.logger.warn(`demand not counted: ${(error as Error).name}`);
    }
  }

  /** Block B32 (FEAT-007 P3): the offers for a chosen time; never for a trial that stopped taking bookings. */
  async experienceOffers(scope: PublicScope, query: ExperienceOfferQuery): Promise<ExperienceOffers> {
    const closed = await this.inScope(scope, (trx) => bookingClosed(trx, scope.organisationId));
    if (closed) return { chosenTime: query.time, offers: [] };
    return this.experiences.offers(scope, query);
  }

  experienceEvent(scope: PublicScope, body: ExperienceEventRequest): Promise<void> {
    return this.experiences.event(scope, body);
  }

  async month(scope: PublicScope, query: PublicAvailabilityMonthQuery, code?: GuestCode): Promise<MonthAvailability> {
    const lastDay = await this.guestType(scope, query.type, code, null);
    const month = await this.availability.month(scope, { ...query, channel: 'online' });
    if (lastDay === null) return month;
    // Codex review 20-12: a staff-only type opened by a package's code books up to the card's last day only, as its
    // days and holds are checked; the month is shared through the cache, so the answer is a copy.
    return {
      ...month,
      days: month.days.map((day) => (day.date > lastDay ? { ...day, status: 'outside' as const } : day)),
    };
  }

  /**
   * DR-191 (K): a staff-only type is unknown to a guest (422 `reservationTypeId` `unknown`), unless the guest's
   * own gift card code is for a package that books with it (review round 4): the widget then asks with the
   * package's type and sends the code.
   */
  private async guestType(
    scope: PublicScope,
    typeId: string | undefined,
    code: GuestCode | undefined,
    date: string | null,
  ): Promise<string | null> {
    if (!typeId) return null;
    const lookup = this.codeLookup(scope, code, date);
    await lookup.settled(
      this.inScope(scope, (trx) =>
        refuseStaffType(trx, scope.locationId, typeId, { packageType: lookup.packageType(trx) }),
      ),
    );
    return lookup.lastDayOf(typeId);
  }

  /**
   * The type the package behind the guest's code books with (null: no usable package; counted as a miss). The miss
   * is written only after the request's transaction has ended (Codex review 20-12): written through the pool while
   * that transaction holds a connection, concurrent requests with unusable codes could take every connection and
   * each wait for one more. Without gift card configuration a code is as no code (Codex review 20-12): no lookup
   * and no miss, so a staff-only type is refused as a type that does not exist, never with 503.
   */
  private codeLookup(scope: PublicScope, code: GuestCode | undefined, date: string | null) {
    let missed = false;
    let found: { reservationTypeId: string; lastDay: string } | null = null;
    return {
      packageType: (trx: Transaction<DB>): (() => Promise<string | null>) | undefined =>
        code && this.giftCards.codesConfigured
          ? async () => {
              found = await this.giftCards.packageTypeOf(trx, scope, code.code, date);
              if (found === null) missed = true;
              return found?.reservationTypeId ?? null;
            }
          : undefined,
      /** The last day of the card whose code opened this type (null: the code opened nothing). */
      lastDayOf: (typeId: string): string | null => (found?.reservationTypeId === typeId ? found.lastDay : null),
      /** The transaction's outcome, once it has ended and a miss it found is counted (also when it refused). */
      settled: async <T>(work: Promise<T>): Promise<T> => {
        try {
          return await work;
        } finally {
          if (missed && code) await code.miss();
        }
      },
    };
  }

  /** A hold for a party that books a table; large-party requests book without one (RES-014). */
  async hold(scope: PublicScope, body: PublicHoldRequest, code?: GuestCode): Promise<PublicHold> {
    const lookup = this.codeLookup(scope, code, body.date);
    const settings = await lookup.settled(
      this.inScope(scope, async (trx) => {
        if (await bookingClosed(trx, scope.organisationId)) throw publicBookingClosed();
        await refuseStaffType(trx, scope.locationId, body.reservationTypeId, { packageType: lookup.packageType(trx) });
        return loadReservationSettings(trx, scope.locationId);
      }),
    );
    if (body.partySize > settings.onlineMaxParty) {
      throw ApiError.validation([
        { field: 'partySize', code: settings.groupRequestsEnabled ? 'request-only' : 'maxpax' },
      ]);
    }
    // Block B32 (FEAT-007 P8): a hold for an experience's offer lasts its table duration.
    const durationMinutes = body.experienceId
      ? await this.experiences.holdMinutes(scope, body.experienceId)
      : undefined;
    const hold = await this.capacity.createHold(
      scope,
      {
        date: body.date,
        time: body.time,
        ...(body.occurrence ? { occurrence: body.occurrence } : {}),
        partySize: body.partySize,
        channel: 'online',
        ...(durationMinutes !== undefined ? { durationMinutes } : {}),
        // FEAT-020: the server picks a table in a zone the chosen type allows, on a day and time it allows.
        ...(body.reservationTypeId ? { reservationTypeId: body.reservationTypeId } : {}),
      },
      GUEST_ACTOR,
      { autoSeat: true },
    );
    const timeZone = await this.inScope(scope, (trx) => this.capacity.zoneOf(trx, scope));
    const local = toLocal(new Date(hold.startAt), timeZone);
    return {
      id: hold.id,
      date: local.date,
      time: local.time,
      startAt: hold.startAt,
      durationMinutes: hold.durationMinutes,
      partySize: hold.partySize,
      expiresAt: hold.expiresAt,
    };
  }

  async reserve(scope: PublicScope, body: PublicReservationRequest): Promise<PublicReservationResult> {
    const token = randomBytes(16).toString('base64url');
    // FEAT-026 (§ 8): a booking through a campaign's button carries the campaign id, when it is this location's.
    const campaign = await this.campaignOf(scope, body);
    const input: CreateReservationInput = {
      date: body.date,
      time: body.time,
      ...(body.occurrence ? { occurrence: body.occurrence } : {}),
      partySize: body.partySize,
      channel: 'online',
      source: sourceOf(body.ref),
      ...(body.ref ? { sourceDetail: campaign ?? detailOf(body.ref) } : {}),
      contact: body.guest,
      consentSource: 'booking',
      language: body.language,
      ...(body.occasion ? { occasion: body.occasion } : {}),
      note: body.note ?? null,
      ...(body.offerId ? { offerId: body.offerId } : {}),
      manageTokenHash: sha256(token),
    };
    // FEAT-025 slice 3 (DR-170): with a code, the card is checked and locked, the booking made and the package
    // reserved for it in one transaction — a code that cannot be used books nothing.
    if (body.giftCardCode) {
      const code = body.giftCardCode;
      let booked: Reservation;
      try {
        booked = await this.inScope(scope, async (trx) => {
          const card = await this.giftCards.claimForBooking(trx, scope, code, body.date);
          await this.prepare(trx, scope, body, input, card.reservationTypeId);
          const reservation = await this.reservations.createWithin(trx, scope, input, GUEST_ACTOR);
          await this.giftCards.attachToBooking(trx, scope, card, reservation.id);
          return reservation;
        });
      } catch (error) {
        return this.withOffers(error, scope, body);
      }
      return { reservation: toPublic(booked, manageUrl(token)) };
    }
    await this.inScope(scope, (trx) => this.prepare(trx, scope, body, input, null)).catch((error: unknown) =>
      this.withOffers(error, scope, body),
    );
    let created: Reservation;
    try {
      created = await this.reservations.create(scope, input, GUEST_ACTOR);
    } catch (error) {
      return this.withOffers(error, scope, body);
    }
    return { reservation: toPublic(created, manageUrl(token)) };
  }

  /** The checks of an online booking before it is written, filling in `input`. */
  private async prepare(
    trx: Transaction<DB>,
    scope: PublicScope,
    body: PublicReservationRequest,
    input: CreateReservationInput,
    /** FEAT-025 slice 3: the reservation type a package books with; it replaces the guest's choice. */
    packageType: string | null,
  ): Promise<void> {
    if (await bookingClosed(trx, scope.organisationId)) throw publicBookingClosed();
    // Block B33 (FEAT-009 P4): Google paused or off refuses Google-tagged bookings; the plain link still books.
    if (input.source === 'google' && (await googleState(trx, scope.locationId)) !== 'active') throw googlePaused();
    // The widget's requested fields (block B22a; SET-003): a required phone, offers only when shown.
    // ZC item 11: an asked occasion or note may be required too; every missing field in one 422.
    const widget = await loadWidgetSettings(trx, scope.organisationId, scope.locationId);
    const missing = [
      ...(widget.askPhone && !body.guest.phone ? ['guest.phone'] : []),
      ...(widget.askOccasion && widget.requireOccasion && !body.occasion ? ['occasion'] : []),
      ...(widget.askNote && widget.requireNote && !body.note ? ['note'] : []),
    ];
    if (missing.length) throw ApiError.validation(missing.map((field) => ({ field, code: 'required' })));
    if (body.offerId && !widget.showOffers) throw ApiError.validation([{ field: 'offerId', code: 'unknown' }]);
    // Block B29 (FEAT-003 C2, § 7): a type is required while the page lists any; one switched off after the
    // guest chose it still counts; without the question, a type is refused.
    const asks = (await loadWidgetRow(trx, scope.locationId)).askReservationType;
    if (packageType) {
      // FEAT-025 § 3.4: the package's type, whether or not the page asks for one.
      if (body.reservationTypeId && body.reservationTypeId !== packageType) {
        throw ApiError.validation([{ field: 'reservationTypeId', code: 'package_type' }]);
      }
      input.reservationTypeId = packageType;
      input.allowInactiveType = true;
    } else if (body.reservationTypeId) {
      if (!asks) throw ApiError.validation([{ field: 'reservationTypeId', code: 'unknown' }]);
      await refuseStaffType(trx, scope.locationId, body.reservationTypeId);
      input.reservationTypeId = body.reservationTypeId;
      input.allowInactiveType = true;
    } else if (await askedReservationTypes(trx, scope.locationId, asks, body.date)) {
      throw ApiError.validation([{ field: 'reservationTypeId', code: 'required' }]);
    }
    await this.refuseDuplicate(trx, scope, body);
    if (body.holdId) Object.assign(input, await this.fromHold(trx, scope, body, body.holdId));
    else input.autoSeat = true;
    // Block B32 (FEAT-007 P5, P8): the offer is decided under the lock in the write path; its stay is needed first.
    let experienceMinutes: number | null = null;
    if (body.experience) {
      const experience = await chosenExperience(trx, scope.locationId, body.experience.id);
      input.experience = body.experience;
      experienceMinutes = experience.durationMinutes;
      if (!body.holdId && experience.durationMinutes !== null) input.durationMinutes = experience.durationMinutes;
    }
    // ZC item 8 (Codex): a hold carries the stay it was made for, and that stay wins. A hold made without the
    // type, or with another, must not book at a length the booked type does not allow: a type with a fixed
    // stay needs exactly that stay; otherwise the stay may not be shorter than the usual rule allows. An
    // experience's own length still comes first.
    if (body.holdId && experienceMinutes === null) {
      const held = input.durationMinutes;
      const fixed = await typeDurationOf(trx, scope.locationId, input.reservationTypeId);
      const shortest =
        fixed ??
        stayRule(toStaySettings(await loadSettings(trx, scope.locationId)), body.partySize, body.date, body.time)
          .minMinutes;
      if (held === undefined || (fixed !== null ? held !== fixed : held < shortest)) {
        throw ApiError.validation([{ field: 'holdId', code: 'hold-mismatch' }]);
      }
    }
  }

  // ---- replay of a booking (IdempotencyReplayer) ----

  strip(body: unknown): unknown {
    const result = body as PublicReservationResult;
    return { reservation: { ...result.reservation, manageUrl: '' } };
  }

  /** The stored answer with a new manage link, which replaces the one answered before. */
  async replay(body: unknown, caller: IdempotencyCaller): Promise<unknown> {
    const result = body as PublicReservationResult;
    const locationId = caller.caller.slice('public:'.length);
    const token = randomBytes(16).toString('base64url');
    await this.inScope({ organisationId: caller.organisationId, locationId }, async (trx) => {
      await trx
        .updateTable('reservation')
        .set({ manage_token_hash: sha256(token) })
        .where('organisation_id', '=', caller.organisationId)
        .where('location_id', '=', locationId)
        .where('id', '=', result.reservation.id)
        .where('manage_token_hash', 'is not', null)
        .execute();
    });
    return { reservation: { ...result.reservation, manageUrl: manageUrl(token) } };
  }

  // ---- guest self-service (RES-013) ----

  manageView(scope: ManageScope): Promise<ManageView> {
    return this.inScope(scope, (trx) => this.view(trx, scope));
  }

  /**
   * Free cancellation up to and including exactly cancelHours before arrival; later 409 CANCEL_WINDOW_CLOSED,
   * unless the location lets guests cancel late online (ZC item 1): then it is cancelled and marked late,
   * but only when the guest confirmed it as late (`acceptLate`); otherwise 409 LATE_CANCEL_NOT_CONFIRMED
   * and nothing changes, so a guest whose page still showed the free cancellation is asked again.
   */
  async manageCancel(scope: ManageScope, body: ManageCancelRequest = {}): Promise<ManageView> {
    const current = await this.manageView(scope);
    if (current.reservation.bookingStatus === 'cancelled') return current;
    const decide = (eligibility: { inWindow: boolean; lateCancel: boolean }): boolean => {
      if (eligibility.inWindow) return false;
      if (!eligibility.lateCancel) {
        throw ApiError.conflict(
          'CANCEL_WINDOW_CLOSED',
          'Free cancellation is no longer possible online; please contact the restaurant.',
        );
      }
      if (body.acceptLate !== true) {
        throw ApiError.conflict(
          'LATE_CANCEL_NOT_CONFIRMED',
          'The free-cancellation deadline has passed; a cancellation now counts as late. Please confirm again.',
        );
      }
      return true;
    };
    // A quick answer without the lock; the decision that counts is taken again under it (Codex finding).
    decide({
      inWindow: this.clock.now().getTime() <= new Date(current.cancelUntil).getTime(),
      lateCancel: current.lateCancel === true,
    });
    await this.reservations.cancel(scope, scope.reservationId, GUEST_ACTOR, {
      // Under the reservation's row lock, from the reservation as it is now: a reschedule by staff in
      // between moves the deadline, and the mark follows the deadline that holds at the cancellation.
      decideLate: async (trx, locked) =>
        decide(
          cancelEligibility(
            locked,
            await loadReservationSettings(trx, scope.locationId),
            this.clock.now(),
            // ZC item 3: the deadline kept at a late guest move, read under the same lock.
            await keptGuestCancelUntil(trx, scope.locationId, scope.reservationId),
          ),
        ),
    });
    return this.manageView(scope);
  }

  /**
   * ZC item 6: the guest accepts the time the restaurant proposed: moved and
   * confirmed in one step (the engine checks it again). Twice is one acceptance.
   * `seen` is the proposal the page showed; another one standing now is refused.
   */
  async manageAcceptProposal(scope: ManageScope, seen: { date: string; time: string }): Promise<ManageView> {
    const closed = await this.inScope(scope, (trx) => bookingClosed(trx, scope.organisationId));
    if (closed) throw publicBookingClosed();
    try {
      await this.reservations.acceptProposal(scope, scope.reservationId, seen);
    } catch (error) {
      // Codex (ZC item 6): why the proposal no longer stands (staff's table lock, the engine's zone and capacity
      // reasons, a change meanwhile) is staff business; the guest gets the one generic conflict.
      if (
        error instanceof ApiError &&
        (error.status === HttpStatus.CONFLICT || error.status === HttpStatus.UNPROCESSABLE_ENTITY)
      ) {
        throw ApiError.conflict(
          'NO_PROPOSAL',
          'This proposal can no longer be accepted; please contact the restaurant.',
        );
      }
      throw error;
    }
    return this.manageView(scope);
  }

  // ---- FEAT-022: the guest's own change (DR-147, DR-159) ----

  /** The times for a change: as the booking page, with the reservation's own type. */
  async manageDay(scope: ManageScope, query: ManageAvailabilityQuery): Promise<DayAvailability> {
    const type = await this.changeType(scope);
    return this.availability.day(scope, { ...query, channel: 'online', ...(type ? { type } : {}) });
  }

  async manageMonth(scope: ManageScope, query: ManageAvailabilityMonthQuery): Promise<MonthAvailability> {
    const type = await this.changeType(scope);
    return this.availability.month(scope, { ...query, channel: 'online', ...(type ? { type } : {}) });
  }

  /**
   * The guest moves their booking: only while a free cancellation is possible
   * (409 CANCEL_WINDOW_CLOSED), only what guestMayChange allows (409
   * CHANGE_NOT_ALLOWED), never once the trial stopped taking bookings; the
   * engine then checks it like a new online booking.
   */
  async manageChange(scope: ManageScope, body: ManageChangeRequest): Promise<ManageView> {
    const { version, closed } = await this.inScope(scope, async (trx) => {
      const reservation = await loadReservation(trx, scope.locationId, scope.reservationId);
      if (!reservation) throw ApiError.notFound();
      return { version: reservation.version, closed: await bookingClosed(trx, scope.organisationId) };
    });
    if (closed) throw publicBookingClosed();
    const current = await this.manageView(scope);
    if (!current.canChange) {
      // ZC item 3: the change window may differ from the cancellation window; the code stays the same for clients.
      if (this.clock.now().getTime() > new Date(current.changeUntil ?? current.cancelUntil).getTime()) {
        throw ApiError.conflict(
          'CANCEL_WINDOW_CLOSED',
          'The reservation can no longer be changed online; please contact the restaurant.',
        );
      }
      throw ApiError.conflict(
        'CHANGE_NOT_ALLOWED',
        'This reservation cannot be changed online; contact the restaurant.',
      );
    }
    const same =
      body.date === current.reservation.date &&
      body.time === current.reservation.time &&
      body.partySize === current.reservation.partySize &&
      !body.occurrence;
    if (same) return current;
    await this.reservations.guestChange(scope, scope.reservationId, {
      version,
      date: body.date,
      time: body.time,
      ...(body.occurrence ? { occurrence: body.occurrence } : {}),
      partySize: body.partySize,
    });
    return this.manageView(scope);
  }

  private changeType(scope: ManageScope): Promise<string | undefined> {
    return this.inScope(scope, async (trx) => {
      const reservation = await loadReservation(trx, scope.locationId, scope.reservationId);
      if (!reservation) throw ApiError.notFound();
      return reservation.reservationTypeId ?? undefined;
    });
  }

  private async view(trx: Transaction<DB>, scope: ManageScope): Promise<ManageView> {
    const reservation = await loadReservation(trx, scope.locationId, scope.reservationId);
    if (!reservation) throw ApiError.notFound();
    const location = await trx
      .selectFrom('location')
      .select(['name', 'town', 'phone', 'hide_phone_in_guest_messages', 'timezone'])
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', scope.locationId)
      .executeTakeFirstOrThrow();
    const settings = await loadReservationSettings(trx, scope.locationId);
    // ZC item 3 (Codex): a guest's move after the free-cancellation deadline keeps that deadline.
    const { cancelUntil, canCancel, lateCancel, changeUntil, changeInWindow } = cancelEligibility(
      reservation,
      settings,
      this.clock.now(),
      await keptGuestCancelUntil(trx, scope.locationId, scope.reservationId),
    );
    return {
      reservation: {
        date: reservation.date,
        time: reservation.time,
        startAt: reservation.startAt,
        durationMinutes: reservation.durationMinutes,
        partySize: reservation.partySize,
        bookingStatus: reservation.bookingStatus,
        visitStatus: reservation.visitStatus,
        language: reservation.language,
        guestName: reservation.guest?.name ?? null,
        reservationType: await reservationTypeName(trx, scope.locationId, reservation.reservationTypeId),
        experience: publicExperience(reservation),
      },
      location: {
        name: location.name,
        town: location.town,
        phone: guestPhone(location),
        timeZone: location.timezone,
        openingHours: (await openingHoursOf(trx, [scope.locationId])).get(scope.locationId) ?? [],
      },
      cancelUntil: cancelUntil.toISOString(),
      canCancel,
      lateCancel,
      // ZC item 3: changing online has its own window (changeHours; null = the cancellation window).
      canChange: guestMayChange(reservation) && changeInWindow,
      changeUntil: changeUntil.toISOString(),
      maxPartySize: settings.onlineMaxParty,
      // ZC item 6: only a standing proposal for an open request; the date and time, nothing else.
      // A table staff locked fixes the stay, so the proposal cannot be accepted then (block B18).
      proposal:
        reservation.proposal &&
        reservation.bookingStatus === 'request' &&
        reservation.visitStatus === 'expected' &&
        !reservation.assignment?.locked &&
        new Date(reservation.proposal.startAt).getTime() > this.clock.now().getTime()
          ? { date: reservation.proposal.date, time: reservation.proposal.time }
          : null,
    };
  }

  // ---- helpers ----

  /** Duplicate protection: the same email already holds a live booking at this exact arrival. */
  private async refuseDuplicate(trx: Transaction<DB>, scope: PublicScope, body: PublicReservationRequest) {
    const timeZone = await this.capacity.zoneOf(trx, scope);
    const resolved = resolveLocal(body.date, body.time, timeZone);
    const instant =
      resolved.kind === 'ok'
        ? resolved.instant
        : resolved.kind === 'ambiguous' && body.occurrence
          ? resolved.options.find((option) => option.occurrence === body.occurrence)?.instant
          : undefined;
    if (!instant) return;
    const existing = await trx
      .selectFrom('reservation')
      .select('id')
      .where('location_id', '=', scope.locationId)
      .where('start_at', '=', instant)
      .where('guest_email', '=', body.guest.email.trim())
      .where('booking_status', 'in', ['confirmed', 'request'])
      .executeTakeFirst();
    if (existing) {
      throw ApiError.conflict('DUPLICATE_RESERVATION', 'You already have a reservation at this time.');
    }
  }

  /** The seat and stay of a live hold of the same arrival and party; an expired hold is HOLD_EXPIRED. */
  private async fromHold(
    trx: Transaction<DB>,
    scope: PublicScope,
    body: PublicReservationRequest,
    holdId: string,
  ): Promise<Partial<CreateReservationInput>> {
    const hold = await trx
      .selectFrom('capacity_hold')
      .selectAll()
      .where('location_id', '=', scope.locationId)
      .where('id', '=', holdId)
      .executeTakeFirst();
    if (!hold) throw ApiError.validation([{ field: 'holdId', code: 'unknown_hold' }]);
    if (hold.consumed_at !== null) throw ApiError.conflict('HOLD_CONSUMED', 'This hold already became a reservation.');
    if (hold.released_at !== null || new Date(hold.expires_at).getTime() <= this.clock.now().getTime()) {
      throw ApiError.conflict(
        'HOLD_EXPIRED',
        'The hold has expired; the time is no longer held. Look again for availability.',
      );
    }
    const local = toLocal(new Date(hold.start_at), await this.capacity.zoneOf(trx, scope));
    if (local.date !== body.date || local.time !== body.time || hold.party_size !== body.partySize) {
      throw ApiError.validation([{ field: 'holdId', code: 'hold-mismatch' }]);
    }
    const seatId = hold.table_id ?? hold.combination_id;
    return {
      holdId,
      durationMinutes: hold.duration_min,
      ...(seatId ? { seatId } : { zoneId: hold.zone_id }),
    };
  }

  /** 409 HOLD_EXPIRED carries fresh indicative times of the same date (acceptance 5). */
  private async withOffers(error: unknown, scope: PublicScope, body: PublicReservationRequest): Promise<never> {
    if (!(error instanceof ApiError) || error.code !== 'HOLD_EXPIRED' || error.status !== HttpStatus.CONFLICT) {
      throw error;
    }
    const day = await this.availability.day(scope, { date: body.date, pax: body.partySize, channel: 'online' });
    throw error.withOffers(
      day.slots.map((slot) => ({
        time: slot.time,
        occurrence: slot.occurrence,
        startAt: slot.startAt,
        durationMinutes: slot.durationMinutes,
      })),
    );
  }

  /**
   * FEAT-026 (§ 8): the campaign id to store as `source_detail`, when the link
   * said `ref=campaign` and named a campaign of this location; otherwise null
   * (the booking is made as always — a wrong id is never an error for a guest).
   */
  private async campaignOf(scope: PublicScope, body: PublicReservationRequest): Promise<string | null> {
    const id = campaignSourceDetail(body.ref, body.campaignId);
    if (!id) return null;
    const row = await this.inScope(scope, (trx) =>
      trx
        .selectFrom('marketing_campaign')
        .select('id')
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', scope.locationId)
        .where('id', '=', id)
        .where('status', 'in', ['sending', 'sent'])
        .executeTakeFirst(),
    );
    return row ? row.id : null;
  }
}

function sourceOf(ref: string | undefined): CreateReservationInput['source'] {
  return ref === 'google' || ref === 'thefork' ? ref : 'widget';
}

/** Block B33 (DR-96): a booking through the Google-tagged link is `source = google`, `source_detail = link`. */
function detailOf(ref: string): string {
  return ref === 'google' ? 'link' : ref;
}

/**
 * DR-191 (1): the location's phone as guests may see it — null while the
 * location hides it. These two public answers (the booking page, which the
 * gift card shop reads too, and the guest's own reservation page) are the
 * only places the location's phone leaves the staff app; guest e-mails and
 * text messages never carry it.
 */
function guestPhone(location: { phone: string | null; hide_phone_in_guest_messages: boolean }): string | null {
  return location.hide_phone_in_guest_messages ? null : location.phone;
}

/** Block B33 (FEAT-009 P4): Google is paused or off; the plain link keeps working. */
function googlePaused(): ApiError {
  return ApiError.conflict('GOOGLE_PAUSED', 'Online booking through Google is not possible at the moment.');
}

function manageUrl(token: string): string {
  const base = (process.env.PUBLIC_BOOKING_BASE_URL ?? '').replace(/\/+$/, '');
  return `${base}/manage/${token}`;
}

function toPublic(reservation: Reservation, url: string): PublicReservationResult['reservation'] {
  return {
    id: reservation.id,
    date: reservation.date,
    time: reservation.time,
    startAt: reservation.startAt,
    durationMinutes: reservation.durationMinutes,
    partySize: reservation.partySize,
    bookingStatus: reservation.bookingStatus,
    language: reservation.language,
    manageUrl: url,
    experience: publicExperience(reservation),
  };
}

/** Block B32 (FEAT-007 P4, P14): what the guest was promised — never the internal name or the cost. */
function publicExperience(reservation: Reservation): PublicExperience | null {
  const agreement = reservation.experience;
  if (!agreement) return null;
  return {
    title: agreement.guestTitle,
    rewardLabel: agreement.rewardLabel,
    rewardBasis: agreement.rewardBasis,
    rewardQuantity: agreement.rewardQuantity,
    total: agreement.total,
    conditions: agreement.guestConditions,
    originalTime: agreement.originalTime,
    active: agreement.status === 'active',
  };
}

/**
 * Block B28b (DR-83 a): a restaurant whose trial ended its grace period takes no new online bookings. The
 * gift card shop (FEAT-025 P2) asks the same before it takes an order.
 */
export async function bookingClosed(trx: Transaction<DB>, organisationId: string): Promise<boolean> {
  const { rows } = await sql<{ closed: boolean }>`
    SELECT app_trial_read_only(${organisationId}::uuid) AS closed`.execute(trx);
  return rows[0]?.closed === true;
}

function publicBookingClosed(): ApiError {
  return new ApiError(
    HttpStatus.FORBIDDEN,
    'auth',
    'PUBLIC_BOOKING_CLOSED',
    'This restaurant does not take online bookings at the moment.',
  );
}

/**
 * The guest's one eligibility rule online, for the manage page and the cancellation alike:
 * - cancel free up to and including cancelUntil (RES-013): cancelHours before arrival, but never later
 *   than the deadline kept at a late guest move (`kept`, reservation.guest_cancel_until; ZC item 3), so a
 *   move does not reopen free cancellation;
 * - after it, cancel late only where the location allows late cancellation and only while the visit has
 *   not begun (startAt); such a cancellation is marked late (ZC item 1);
 * - change online up to and including changeUntil: changeHours before arrival, null = cancelHours (ZC item 3).
 */
export function cancelEligibility(
  reservation: Pick<Reservation, 'startAt' | 'bookingStatus' | 'visitStatus'>,
  settings: Pick<ReservationSettings, 'cancelHours' | 'lateCancelOnline' | 'changeHours'>,
  now: Date,
  kept: Date | null,
): {
  cancelUntil: Date;
  inWindow: boolean;
  canCancel: boolean;
  lateCancel: boolean;
  changeUntil: Date;
  changeInWindow: boolean;
} {
  const start = new Date(reservation.startAt).getTime();
  const cancelUntil = guestCancelDeadline(reservation.startAt, settings.cancelHours, kept);
  const live =
    (reservation.bookingStatus === 'confirmed' || reservation.bookingStatus === 'request') &&
    reservation.visitStatus === 'expected';
  const inWindow = now.getTime() <= cancelUntil.getTime();
  const lateCancel = live && !inWindow && settings.lateCancelOnline && now.getTime() < start;
  // ZC item 3: the guest's online change has a window of its own; null = the cancellation window.
  const changeUntil = new Date(start - (settings.changeHours ?? settings.cancelHours) * HOUR);
  const changeInWindow = now.getTime() <= changeUntil.getTime();
  return {
    cancelUntil,
    inWindow,
    canCancel: (live && inWindow) || lateCancel,
    lateCancel,
    changeUntil,
    changeInWindow,
  };
}
