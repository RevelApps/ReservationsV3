import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  activationGaps,
  type BookingExperience,
  type BookingExperienceList,
  type CreateBookingExperienceRequest,
  type UpdateBookingExperienceRequest,
} from '@guestit/contracts';
import { localDateAt } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { cleanTranslations } from '../../common/translations';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { experiencesEnabled, experienceUsage, loadExperience, loadExperiences } from './experience-records';
import type { Experience } from './experience-rules';

/**
 * Settings → Booking Experiences (block B32; FEAT-007 S5, P1, P15, P16; §
 * 6.1). `settings.modify` for everything here. A new experience starts
 * paused; activating needs a name and at least one alternative time (422
 * EXPERIENCE_INCOMPLETE); one that any reservation ever carried is paused,
 * never deleted (409 EXPERIENCE_IN_USE; the foreign key is the second lock).
 * Every change is version-checked, takes the experience row lock — so a pause
 * that commits first is seen by every booking waiting for that row (ADR
 * 0008) — and is audited as `bookingexperience.<change>`
 * (the B29 precedent `reservationtype.*`). Editing never touches an
 * existing agreement (P2).
 */
@Injectable()
export class ExperiencesService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<BookingExperienceList> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const timeZone = await this.timeZone(trx, scope);
      const today = localDateAt(this.clock.now(), timeZone);
      const experiences = await loadExperiences(trx, location);
      const [usage, tables, enabled] = await Promise.all([
        experienceUsage(trx, location, today),
        countTables(trx, location),
        experiencesEnabled(trx, location),
      ]);
      return { enabled, today, items: experiences.map((x) => toDto(x, usage.get(x.id), tables)) };
    });
  }

  get(scope: TenantContext, id: string): Promise<BookingExperience> {
    return this.inScope(scope, async (trx) => this.dto(trx, scope, await this.found(trx, scope, id)));
  }

  create(scope: TenantContext, body: CreateBookingExperienceRequest, actor: AuditActor): Promise<BookingExperience> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.timeZone(trx, scope);
      const row = await trx
        .insertInto('booking_experience')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          ...columns(body),
          status: 'paused',
          created_by: staffId(actor),
          updated_by: staffId(actor),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const created = await this.found(trx, scope, row.id);
      await this.write(trx, scope, actor, 'create', row.id, null, created);
      return this.dto(trx, scope, created);
    });
  }

  update(
    scope: TenantContext,
    id: string,
    body: UpdateBookingExperienceRequest,
    actor: AuditActor,
  ): Promise<BookingExperience> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.found(trx, scope, id, true);
      if (before.version !== body.version) throw stale();
      const { version: _version, ...fields } = body;
      // An active experience must stay complete (P15).
      if (before.status === 'active') incomplete(fields);
      await trx
        .updateTable('booking_experience')
        .set((eb) => ({ ...columns(fields), updated_by: staffId(actor), version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      const after = await this.found(trx, scope, id);
      await this.write(trx, scope, actor, 'update', id, before, after);
      return this.dto(trx, scope, after);
    });
  }

  /** Publication (P15; O8): active only when complete; pausing stops every new offer at once. */
  setStatus(
    scope: TenantContext,
    id: string,
    status: 'active' | 'paused',
    version: number,
    actor: AuditActor,
  ): Promise<BookingExperience> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.found(trx, scope, id, true);
      if (before.version !== version) throw stale();
      if (before.status === status) return this.dto(trx, scope, before);
      if (status === 'active') incomplete(before);
      await trx
        .updateTable('booking_experience')
        .set((eb) => ({ status, updated_by: staffId(actor), version: eb('version', '+', 1) }))
        .where('location_id', '=', location)
        .where('id', '=', id)
        .execute();
      const after = await this.found(trx, scope, id);
      await this.write(trx, scope, actor, status === 'active' ? 'activate' : 'pause', id, before, after);
      return this.dto(trx, scope, after);
    });
  }

  delete(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const before = await this.found(trx, scope, id, true);
      const usage = (await experienceUsage(trx, location, '1970-01-01', { experienceIds: [id] })).get(id);
      if ((usage?.ever ?? 0) > 0) {
        throw ApiError.conflict('EXPERIENCE_IN_USE', 'A reservation carries this experience; pause it instead.');
      }
      await trx.deleteFrom('booking_experience').where('location_id', '=', location).where('id', '=', id).execute();
      await this.write(trx, scope, actor, 'delete', id, before, null);
    });
  }

  // ---- helpers ----

  private async found(trx: Transaction<DB>, scope: TenantContext, id: string, forUpdate = false) {
    const experience = await loadExperience(trx, locationOf(scope), id, { forUpdate });
    if (!experience) throw ApiError.notFound();
    return experience;
  }

  private async dto(trx: Transaction<DB>, scope: TenantContext, experience: Experience): Promise<BookingExperience> {
    const location = locationOf(scope);
    const today = localDateAt(this.clock.now(), await this.timeZone(trx, scope));
    const usage = await experienceUsage(trx, location, today, { experienceIds: [experience.id] });
    return toDto(experience, usage.get(experience.id), await countTables(trx, location));
  }

  /** The location's zone; 404 when the location is not the caller's. */
  private async timeZone(trx: Transaction<DB>, scope: TenantContext): Promise<string> {
    const row = await trx
      .selectFrom('location')
      .select('timezone')
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row.timezone;
  }

  /** `bookingexperience.<change>` (P11) with the experience as before and after; no personal data in it. */
  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    change: 'create' | 'update' | 'activate' | 'pause' | 'delete',
    id: string,
    before: Experience | null,
    after: Experience | null,
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action: `bookingexperience.${change}`,
        entityType: 'booking_experience',
        entityId: id,
        before: before as never,
        after: after as never,
      },
      this.clock.now(),
    );
  }
}

function columns(body: Omit<CreateBookingExperienceRequest, never>) {
  return {
    name: body.name,
    internal_description: body.internalDescription || null,
    guest_title: body.guestTitle,
    guest_text: body.guestText,
    mode: body.mode,
    weekdays: [...body.weekdays].sort((a, b) => a - b),
    valid_from: body.validFrom,
    valid_until: body.validUntil,
    window_start: body.windowStart,
    window_end: body.windowEnd,
    excluded_dates: sql<string[]>`${[...new Set(body.excludedDates)].sort()}::date[]` as never,
    service_name: body.serviceName,
    min_party: body.minParty,
    max_party: body.maxParty,
    fixed_times: sql<string[]>`${[...body.fixedTimes].sort()}::time[]` as never,
    shift_earlier_min: [...body.shiftEarlier].sort((a, b) => a - b),
    shift_later_min: [...body.shiftLater].sort((a, b) => a - b),
    daily_cap: body.dailyCap,
    total_cap: body.totalCap,
    duration_min: body.durationMinutes,
    min_lead_min: body.minLeadMinutes,
    reward_kind: body.rewardKind,
    reward_label: body.rewardLabel,
    reward_basis: body.rewardBasis,
    reward_quantity: body.rewardQuantity,
    reward_unit_cost: body.rewardUnitCost,
    guest_conditions: body.guestConditions || null,
    // FEAT-019: left out = unchanged (Kysely skips undefined).
    translations: body.translations === undefined ? undefined : JSON.stringify(cleanTranslations(body.translations)),
  };
}

function toDto(
  x: Experience,
  usage: { day: number; total: number; ever: number } | undefined,
  tables: number,
): BookingExperience {
  const { locationId: _location, ...fields } = x;
  // The stored values passed the same allowlists on the way in (P16; the database checks repeat them).
  return {
    ...fields,
    shiftEarlier: fields.shiftEarlier as BookingExperience['shiftEarlier'],
    shiftLater: fields.shiftLater as BookingExperience['shiftLater'],
    durationMinutes: fields.durationMinutes as BookingExperience['durationMinutes'],
    minLeadMinutes: fields.minLeadMinutes as BookingExperience['minLeadMinutes'],
    usage: { today: usage?.day ?? 0, total: usage?.total ?? 0, ever: usage?.ever ?? 0 },
    // P9; S11: without tables Smart Optimization cannot reason per table — the manual rules apply.
    smart: tables > 0 ? { available: true, limitation: null } : { available: false, limitation: 'no_tables' },
  };
}

/** 422 EXPERIENCE_INCOMPLETE with what is missing (P15). */
function incomplete(fields: { name: string; fixedTimes: string[]; shiftEarlier: number[]; shiftLater: number[] }) {
  const gaps = activationGaps(fields);
  if (gaps.length === 0) return;
  throw new ApiError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'validation',
    'EXPERIENCE_INCOMPLETE',
    'The experience needs a name and at least one alternative time before it can be published.',
    gaps.map((gap) => ({ field: gap === 'name' ? 'name' : 'fixedTimes', code: 'required' })),
  );
}

async function countTables(trx: Transaction<DB>, locationId: string): Promise<number> {
  const row = await trx
    .selectFrom('floor_table')
    .select(sql<number>`count(*)::int`.as('n'))
    .where('location_id', '=', locationId)
    .where('archived_at', 'is', null)
    .executeTakeFirstOrThrow();
  return row.n;
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The experience was changed by someone else; reload and try again.');
}

const staffId = (actor: AuditActor): string | null => (actor.actorType === 'staff' ? actor.actorId : null);

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}
