import { Inject, Injectable } from '@nestjs/common';
import type {
  LocationSettings,
  OrganisationSettings,
  UpdateLocationSettingsRequest,
  UpdateOrganisationSettingsRequest,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { countActiveReservationTypes } from '../reservation-types/reservation-type-records';
import { loadReservationSettings } from '../reservations/reservation-records';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { loadOrganisationDefaults, loadWidgetRow, resolve } from './settings-records';

/**
 * Settings with inheritance (block B22a; HQ-003, SET-001, SET-003, SET-007;
 * registers DR-72, DR-73): the organisation's defaults (HQ) and a location's
 * settings, where each inheritable value is HQ's unless the location set its
 * own (an explicit value; null removes it, acceptance 1). Versioned and
 * audited (`settings.update`). Changing settings never moves or cancels a
 * reservation (CLAUDE.md §7): new bookings are checked against new values.
 */
@Injectable()
export class SettingsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  getOrganisation(scope: TenantContext): Promise<OrganisationSettings> {
    return this.inScope(scope, async (trx) => {
      await this.organisation(trx, scope);
      return organisationDto(scope.organisationId, await loadOrganisationDefaults(trx, scope.organisationId));
    });
  }

  updateOrganisation(
    scope: TenantContext,
    body: UpdateOrganisationSettingsRequest,
    actor: AuditActor,
  ): Promise<OrganisationSettings> {
    return this.inScope(scope, async (trx) => {
      await this.organisation(trx, scope);
      const current = await trx
        .selectFrom('organisation_settings')
        .select('version')
        .where('organisation_id', '=', scope.organisationId)
        .forUpdate()
        .executeTakeFirst();
      if ((current?.version ?? 0) !== body.version) throw stale();
      const before = organisationDto(scope.organisationId, await loadOrganisationDefaults(trx, scope.organisationId));
      const columns = {
        lead_minutes: body.leadMinutes,
        horizon_days: body.horizonDays,
        online_max_party: body.onlineMaxParty,
        cancel_hours: body.cancelHours,
        widget_style: body.widgetStyle,
        widget_accent: body.widgetAccent.toUpperCase(),
        widget_headings: body.widgetHeadings,
        widget_corners: body.widgetCorners,
      };
      if (current) {
        await trx
          .updateTable('organisation_settings')
          .set((eb) => ({ ...columns, version: eb('version', '+', 1) }))
          .where('organisation_id', '=', scope.organisationId)
          .execute();
      } else {
        await trx
          .insertInto('organisation_settings')
          .values({ organisation_id: scope.organisationId, ...columns })
          .execute();
      }
      const after = organisationDto(scope.organisationId, await loadOrganisationDefaults(trx, scope.organisationId));
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: null,
          ...actor,
          action: 'settings.update',
          entityType: 'organisation',
          entityId: scope.organisationId,
          before: strip(before),
          after: strip(after),
        },
        this.clock.now(),
      );
      return after;
    });
  }

  getLocation(scope: TenantContext): Promise<LocationSettings> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      return loadLocationSettings(trx, scope.organisationId, locationOf(scope));
    });
  }

  updateLocation(
    scope: TenantContext,
    body: UpdateLocationSettingsRequest,
    actor: AuditActor,
  ): Promise<LocationSettings> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const current = await trx
        .selectFrom('location_reservation_settings')
        .select('version')
        .where('location_id', '=', location)
        .forUpdate()
        .executeTakeFirst();
      if ((current?.version ?? 0) !== body.version) throw stale();
      const before = await loadLocationSettings(trx, scope.organisationId, location);
      // Block B29 (FEAT-003 P2): asking guests for a type needs a type to choose; refused while none is active.
      if (body.widgetAskReservationType && !before.widgetAskReservationType) {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`catalogue:reservation_type:${location}`}))`.execute(trx);
        if ((await countActiveReservationTypes(trx, location)) === 0) {
          throw ApiError.validation([{ field: 'widgetAskReservationType', code: 'reservation_type_needed' }]);
        }
      }
      // FEAT-019 item 7: asking for reviews needs the link they are sent to.
      const reviewOn = body.reviewRequestEnabled ?? before.reviewRequestEnabled;
      const reviewLink = body.reviewLink === undefined ? before.reviewLink : body.reviewLink || null;
      if (reviewOn && !reviewLink) {
        throw ApiError.validation([{ field: 'reviewLink', code: 'review_link_needed' }]);
      }
      const o = body.overrides;
      const reservation = {
        lead_minutes: o.leadMinutes,
        horizon_days: o.horizonDays,
        online_max_party: o.onlineMaxParty,
        cancel_hours: o.cancelHours,
        group_requests_enabled: body.groupRequestsEnabled,
        no_show_fee_per_guest: body.noShowFee?.perGuest ?? null,
        no_show_fee_currency: body.noShowFee?.currency ?? null,
        deposit_from_party: body.deposit?.fromParty ?? null,
        deposit_per_guest: body.deposit?.perGuest ?? null,
        deposit_currency: body.deposit?.currency ?? null,
        waitlist_enabled: body.waitlistEnabled,
        waitlist_quoted_minutes: body.waitlistQuotedMinutes,
        waitlist_answer_minutes: body.waitlistAnswerMinutes,
        walkins_enabled: body.walkinsEnabled,
        reminder_enabled: body.reminderEnabled,
        reminder_min_days: body.reminderMinDays,
        // ZC item 4: left out = unchanged.
        reminder_hours: body.reminderHours,
        cancellation_email_enabled: body.cancellationEmailEnabled,
        waitlist_offer_email_enabled: body.waitlistOfferEmailEnabled,
        // FEAT-019 item 7: left out = unchanged (Kysely skips undefined).
        change_email_enabled: body.changeEmailEnabled,
        review_request_enabled: body.reviewRequestEnabled,
        review_link: body.reviewLink === undefined ? undefined : body.reviewLink || null,
        // ZC item 7: left out = unchanged; null = no limit.
        waitlist_max_parties: body.waitlistMaxParties,
        // ZC item 1: left out = unchanged.
        late_cancel_online: body.lateCancelOnline,
        // ZC item 3: left out = unchanged; null = the same as the cancellation window.
        change_hours: body.changeHours,
      };
      if (current) {
        await trx
          .updateTable('location_reservation_settings')
          .set((eb) => ({ ...reservation, version: eb('version', '+', 1) }))
          .where('location_id', '=', location)
          .execute();
      } else {
        await trx
          .insertInto('location_reservation_settings')
          .values({ organisation_id: scope.organisationId, location_id: location, ...reservation })
          .execute();
      }
      // The SMS switch lives on the location (decision B18; DR-74 d).
      await trx
        .updateTable('location')
        .set({ sms_enabled: body.smsEnabled })
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', location)
        .execute();
      const widget = {
        style: o.widgetStyle,
        accent: o.widgetAccent === null ? null : o.widgetAccent.toUpperCase(),
        headings: o.widgetHeadings,
        corners: o.widgetCorners,
        ask_phone: body.widgetAskPhone,
        ask_occasion: body.widgetAskOccasion,
        ask_note: body.widgetAskNote,
        // ZC item 11: left out = unchanged (Kysely skips undefined; an insert takes the column default).
        require_occasion: body.widgetRequireOccasion,
        require_note: body.widgetRequireNote,
        ask_marketing: body.widgetAskMarketing,
        fuller_times_hint: body.widgetFullerTimesHint,
        show_offers: body.widgetShowOffers,
        reservation_types_enabled: body.widgetAskReservationType,
        booking_experiences_enabled: body.widgetBookingExperiences,
      };
      await trx
        .insertInto('location_widget_settings')
        .values({ organisation_id: scope.organisationId, location_id: location, ...widget })
        .onConflict((oc) =>
          oc
            .column('location_id')
            .doUpdateSet((eb) => ({ ...widget, version: eb('location_widget_settings.version', '+', 1) })),
        )
        .execute();
      const after = await loadLocationSettings(trx, scope.organisationId, location);
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: location,
          ...actor,
          action: 'settings.update',
          entityType: 'location',
          entityId: location,
          before: strip(before),
          after: strip(after),
        },
        this.clock.now(),
      );
      return after;
    });
  }

  private async organisation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    const row = await trx
      .selectFrom('organisation')
      .select('id')
      .where('id', '=', scope.organisationId)
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }

  private async location(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    const row = await trx
      .selectFrom('location')
      .select('id')
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }
}

/** A location's settings: each inheritable value with its source, and its own values. */
export async function loadLocationSettings(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
): Promise<LocationSettings> {
  const [hq, effective, local, widget] = await Promise.all([
    loadOrganisationDefaults(trx, organisationId),
    loadReservationSettings(trx, locationId),
    trx
      .selectFrom('location_reservation_settings')
      .select([
        'lead_minutes',
        'horizon_days',
        'online_max_party',
        'cancel_hours',
        'change_email_enabled',
        'review_request_enabled',
        'review_link',
        'version',
      ])
      .where('location_id', '=', locationId)
      .executeTakeFirst(),
    loadWidgetRow(trx, locationId),
  ]);
  return {
    locationId,
    inherited: {
      leadMinutes: resolve(local?.lead_minutes, hq.leadMinutes),
      horizonDays: resolve(local?.horizon_days, hq.horizonDays),
      onlineMaxParty: resolve(local?.online_max_party, hq.onlineMaxParty),
      cancelHours: resolve(local?.cancel_hours, hq.cancelHours),
      widgetStyle: resolve(widget.style, hq.widgetStyle),
      widgetAccent: resolve(widget.accent, hq.widgetAccent),
      widgetHeadings: resolve(widget.headings, hq.widgetHeadings),
      widgetCorners: resolve(widget.corners, hq.widgetCorners),
    },
    groupRequestsEnabled: effective.groupRequestsEnabled,
    noShowFee:
      effective.noShowFeePerGuest !== null && effective.noShowFeeCurrency !== null
        ? { perGuest: money(effective.noShowFeePerGuest), currency: effective.noShowFeeCurrency }
        : null,
    deposit: effective.deposit ? { ...effective.deposit, perGuest: money(effective.deposit.perGuest) } : null,
    waitlistEnabled: effective.waitlistEnabled,
    waitlistQuotedMinutes: effective.waitlistQuotedMinutes,
    waitlistAnswerMinutes: effective.waitlistAnswerMinutes,
    waitlistMaxParties: effective.waitlistMaxParties,
    walkinsEnabled: effective.walkinsEnabled,
    widgetAskPhone: widget.askPhone,
    widgetAskOccasion: widget.askOccasion,
    widgetAskNote: widget.askNote,
    widgetRequireOccasion: widget.requireOccasion,
    widgetRequireNote: widget.requireNote,
    widgetAskMarketing: widget.askMarketing,
    widgetFullerTimesHint: widget.fullerTimesHint,
    widgetShowOffers: widget.showOffers,
    widgetAskReservationType: widget.askReservationType,
    widgetBookingExperiences: widget.bookingExperiences,
    smsEnabled: effective.smsEnabled,
    reminderEnabled: effective.reminderEnabled,
    reminderMinDays: effective.reminderMinDays,
    reminderHours: effective.reminderHours,
    cancellationEmailEnabled: effective.cancellationEmailEnabled,
    waitlistOfferEmailEnabled: effective.waitlistOfferEmailEnabled,
    // FEAT-019 item 7 (DR-148).
    changeEmailEnabled: local?.change_email_enabled ?? true,
    reviewRequestEnabled: local?.review_request_enabled ?? false,
    reviewLink: local?.review_link ?? null,
    // ZC item 1.
    lateCancelOnline: effective.lateCancelOnline,
    // ZC item 3.
    changeHours: effective.changeHours,
    version: local?.version ?? 0,
  };
}

function organisationDto(
  organisationId: string,
  d: Awaited<ReturnType<typeof loadOrganisationDefaults>>,
): OrganisationSettings {
  return {
    organisationId,
    leadMinutes: d.leadMinutes,
    horizonDays: d.horizonDays,
    onlineMaxParty: d.onlineMaxParty,
    cancelHours: d.cancelHours,
    widgetStyle: d.widgetStyle,
    widgetAccent: d.widgetAccent,
    widgetHeadings: d.widgetHeadings,
    widgetCorners: d.widgetCorners,
    version: d.version,
  };
}

/** numeric(10,2) reads as "20.00": the API answers the shortest exact form ("20", "12.5"). */
function money(value: string): string {
  return String(Number(value));
}

function strip<T extends { version: number }>(value: T): Omit<T, 'version'> {
  const { version: _v, ...rest } = value;
  return rest;
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The settings were changed by someone else; reload and try again.');
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
