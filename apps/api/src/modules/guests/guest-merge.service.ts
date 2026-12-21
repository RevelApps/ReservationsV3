import { Inject, Injectable } from '@nestjs/common';
import type { MergeGuestRequest, MergeResult, UndoMergeResult } from '@guestit/contracts';
import type { Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { mapDatabaseError } from '../../common/database-errors';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import { AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import type { RequestContext } from '../tenancy/request-context';
import { findGuest, type GuestRecord, type LocationDataRecord } from './guest-records';
import { GuestService, orgScope, requireLive, stale } from './guest.service';

/** The parts of a profile a merge changes and an undo restores. */
interface ProfileSnapshot {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  language: string | null;
  tags: string[];
  notes: string | null;
  /** Block B31: the saved invoice details; absent in snapshots of merges made before B31. */
  invoiceDetails?: unknown;
  /** DR-189: the FEAT-023 name parts; absent in snapshots of merges made before DR-189. */
  salutation?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
  /** DR-189 (part 2): absent in snapshots of merges made before part 2. */
  country?: string | null;
  birthMonth?: number | null;
  birthDay?: number | null;
  blocked: boolean;
  externalSystem: string | null;
  externalId: string | null;
  lastActivityAt: string;
  mergedIntoId: string | null;
  version: number;
}

interface LocationSnapshot {
  locationId: string;
  notes: string | null;
  tags: string[];
  visits: number;
  noShows: number;
  /**
   * ZC item 1. Absent in the audit of a merge made by code without the counter (main before ZC item 1):
   * such a merge cannot be undone automatically (409 MERGE_UNDO_LEGACY, see `isLegacy`).
   */
  lateCancellations?: number;
}

/**
 * ZC item 1: the audit format of a merge. 2 = the location rows carry lateCancellations. Main's audit
 * has no format (legacy, never undone automatically).
 */
const MERGE_AUDIT_FORMAT = 2;

interface MergeBefore {
  /** Absent in a merge audited before ZC item 1. */
  format?: number;
  target: ProfileSnapshot;
  source: ProfileSnapshot;
  targetLocations: LocationSnapshot[];
  sourceLocations: LocationSnapshot[];
}

interface MergeAfter {
  target: ProfileSnapshot;
  source: ProfileSnapshot;
  targetLocations: LocationSnapshot[];
}

/**
 * Merging two guest profiles and undoing it (block B08; acceptances 1 and 4).
 * A merge is always a person's decision (guest.merge, with a reason) — the
 * matcher never merges. It is transactional and version-checked on both
 * profiles; the audit event `guest.merged` holds both profiles and their
 * location data before and after, and the undo restores from that record.
 *
 * Merge rules (register DR-53): the path's guest survives; its own values
 * win, empty fields are filled from the other profile; tags are combined,
 * notes joined, blocked if either was; the latest activity counts. Location
 * data is combined per location (counts added); data only the other profile
 * had moves to the survivor. The merged profile stays as a row with
 * merged_into_id, so its consent events keep counting for the survivor.
 */
@Injectable()
export class GuestMergeService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(GuestService) private readonly guests: GuestService,
  ) {
    super(database);
  }

  merge(ctx: RequestContext, targetId: string, body: MergeGuestRequest): Promise<MergeResult> {
    return this.inScope(orgScope(ctx), async (trx) => {
      const { mergeId, survivor } = await this.mergeWithin(trx, ctx, targetId, body);
      return { mergeId, guest: await this.guests.present(trx, survivor, ctx) };
    });
  }

  /**
   * The merge in the caller's transaction (block B25: an import commit
   * carries out a merge a person decided in the dry run). The same rules,
   * checks and audit as `merge`.
   */
  async mergeWithin(
    trx: Transaction<DB>,
    ctx: RequestContext,
    targetId: string,
    body: MergeGuestRequest,
  ): Promise<{ mergeId: string; survivor: GuestRecord }> {
    const scope = orgScope(ctx);
    if (body.sourceGuestId === targetId) {
      throw ApiError.conflict('GUEST_MERGE_SELF', 'A guest cannot be merged into itself.');
    }
    {
      const { target, source } = await this.lockPair(trx, scope.organisationId, targetId, body.sourceGuestId);
      requireLive(target);
      requireLive(source);
      if (target.version !== body.version || source.version !== body.sourceVersion) throw stale();

      const targetLocations = await this.locations(trx, scope.organisationId, targetId);
      const sourceLocations = await this.locations(trx, scope.organisationId, source.id);
      const before: MergeBefore = {
        format: MERGE_AUDIT_FORMAT,
        target: snapshot(target),
        source: snapshot(source),
        targetLocations: targetLocations.map(locationSnapshot),
        sourceLocations: sourceLocations.map(locationSnapshot),
      };
      const now = this.clock.now();

      // The merged profile first: it leaves the live email and phone indexes.
      const merged = await trx
        .updateTable('guest')
        .set((eb) => ({ merged_into_id: targetId, version: eb('version', '+', 1) }))
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', source.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      let survivor: GuestRecord;
      try {
        survivor = await trx
          .updateTable('guest')
          .set((eb) => ({
            email: target.email ?? source.email,
            phone: target.phone ?? source.phone,
            language: target.language ?? source.language,
            tags: [...new Set([...target.tags, ...source.tags])],
            notes: joinNotes(target.notes, source.notes),
            // Block B31: the survivor's saved invoice details win; empty is filled from the other profile.
            invoice_details: target.invoice_details ?? source.invoice_details,
            // DR-189: so do the salutation and the name parts.
            salutation: target.salutation ?? source.salutation,
            first_name: target.first_name ?? source.first_name,
            last_name: target.last_name ?? source.last_name,
            company_name: target.company_name ?? source.company_name,
            // DR-189 (part 2): the country too; the birthday as one (day and month from the same profile).
            country: target.country ?? source.country,
            birth_month: target.birth_month !== null ? target.birth_month : source.birth_month,
            birth_day: target.birth_month !== null ? target.birth_day : source.birth_day,
            blocked: target.blocked || source.blocked,
            external_system: target.external_id ? target.external_system : source.external_system,
            external_id: target.external_id ? target.external_id : source.external_id,
            last_activity_at: latest(target.last_activity_at, source.last_activity_at),
            version: eb('version', '+', 1),
          }))
          .where('organisation_id', '=', scope.organisationId)
          .where('id', '=', targetId)
          .returningAll()
          .executeTakeFirstOrThrow();
      } catch (error) {
        mapDatabaseError(error);
      }

      for (const other of sourceLocations) {
        const own = targetLocations.find((row) => row.location_id === other.location_id);
        if (own) {
          await trx
            .updateTable('guest_location_data')
            .set((eb) => ({
              notes: joinNotes(own.notes, other.notes),
              tags: [...new Set([...own.tags, ...other.tags])],
              visits: own.visits + other.visits,
              no_shows: own.no_shows + other.no_shows,
              late_cancellations: own.late_cancellations + other.late_cancellations,
              version: eb('version', '+', 1),
            }))
            .where('organisation_id', '=', scope.organisationId)
            .where('guest_id', '=', targetId)
            .where('location_id', '=', other.location_id)
            .execute();
        } else {
          await trx
            .updateTable('guest_location_data')
            .set((eb) => ({ guest_id: targetId, version: eb('version', '+', 1) }))
            .where('organisation_id', '=', scope.organisationId)
            .where('guest_id', '=', source.id)
            .where('location_id', '=', other.location_id)
            .execute();
        }
      }

      // Register DR-64: the merged guest's reservations follow the survivor; only the link changes.
      const moved = await trx
        .updateTable('reservation')
        .set((eb) => ({ guest_id: targetId, version: eb('version', '+', 1) }))
        .where('organisation_id', '=', scope.organisationId)
        .where('guest_id', '=', source.id)
        .returning('id')
        .execute();
      const movedIds = moved.map((row) => row.id);
      // FEAT-017 (DR-155): the merged guest's conversation follows the survivor too.
      const movedMessages = await trx
        .updateTable('guest_message')
        .set({ guest_id: targetId })
        .where('organisation_id', '=', scope.organisationId)
        .where('guest_id', '=', source.id)
        .returning('id')
        .execute();

      const record = await trx
        .insertInto('guest_merge')
        .values({
          organisation_id: scope.organisationId,
          target_guest_id: targetId,
          source_guest_id: source.id,
          merged_by: ctx.userId,
          merged_at: now,
          target_version_after: survivor.version,
          moved_reservation_ids: movedIds,
          moved_message_ids: movedMessages.map((row) => row.id),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const after: MergeAfter = {
        target: snapshot(survivor),
        source: snapshot(merged),
        targetLocations: (await this.locations(trx, scope.organisationId, targetId)).map(locationSnapshot),
      };
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: 'guest.merged',
          entityType: 'guest_merge',
          entityId: record.id,
          before: before as unknown as Record<string, unknown>,
          after: { ...(after as unknown as Record<string, unknown>), movedReservations: movedIds.length },
          reason: body.reason,
        },
        now,
      );
      return { mergeId: record.id, survivor };
    }
  }

  /** Restores both profiles from the audit record of the merge (acceptance 4). */
  undo(ctx: RequestContext, mergeId: string, reason: string): Promise<UndoMergeResult> {
    return this.inScope(orgScope(ctx), async (trx) => {
      const { target, source } = await this.undoWithin(trx, ctx, mergeId, reason);
      return {
        guest: await this.guests.present(trx, target, ctx),
        restored: await this.guests.present(trx, source, ctx),
      };
    });
  }

  /**
   * The undo in the caller's transaction (block B25: the rollback of an
   * import undoes the merges it made). The same checks: a profile changed
   * since refuses with MERGE_CHANGED_SINCE; a merge audited before the
   * late-cancellation counter refuses with MERGE_UNDO_LEGACY.
   */
  async undoWithin(
    trx: Transaction<DB>,
    ctx: RequestContext,
    mergeId: string,
    reason: string,
  ): Promise<{ target: GuestRecord; source: GuestRecord }> {
    const scope = orgScope(ctx);
    {
      const merge = await trx
        .selectFrom('guest_merge')
        .selectAll()
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', mergeId)
        .forUpdate()
        .executeTakeFirst();
      if (!merge) throw ApiError.notFound();
      if (merge.undone_at) throw ApiError.conflict('MERGE_ALREADY_UNDONE', 'This merge was already undone.');

      const { target, source } = await this.lockPair(
        trx,
        scope.organisationId,
        merge.target_guest_id,
        merge.source_guest_id,
      );
      const event = await trx
        .selectFrom('audit_event')
        .select(['before_json', 'after_json'])
        .where('organisation_id', '=', scope.organisationId)
        .where('action', '=', 'guest.merged')
        .where('entity_id', '=', mergeId)
        .where('occurred_at', '=', merge.merged_at)
        .executeTakeFirst();
      const before = event?.before_json as unknown as MergeBefore | null;
      const after = event?.after_json as unknown as MergeAfter | null;
      // ZC item 1 (Codex): a merge audited without the late-cancellation counter cannot say whose late
      // cancellations the survivor's counter holds; an undo could leave one on the wrong guest. Refused.
      if (before && after && isLegacy(before, after)) {
        throw ApiError.conflict(
          'MERGE_UNDO_LEGACY',
          'This merge was made before the update and cannot be undone automatically.',
        );
      }
      const currentLocations = (await this.locations(trx, scope.organisationId, target.id)).map(locationSnapshot);
      if (
        !before ||
        !after ||
        target.version !== merge.target_version_after ||
        target.merged_into_id !== null ||
        target.anonymised_at !== null ||
        source.merged_into_id !== target.id ||
        source.anonymised_at !== null ||
        !sameLocations(currentLocations, after.targetLocations)
      ) {
        throw ApiError.conflict(
          'MERGE_CHANGED_SINCE',
          'One of the profiles changed after the merge; it can no longer be undone automatically.',
        );
      }

      // The survivor first: it gives back the email the other profile needs.
      const restoredTarget = await this.restoreProfile(trx, scope.organisationId, before.target);
      for (const row of after.targetLocations) {
        const own = before.targetLocations.find((l) => l.locationId === row.locationId);
        if (own) {
          await this.restoreLocation(trx, scope.organisationId, target.id, target.id, own);
        } else {
          const moved = before.sourceLocations.find((l) => l.locationId === row.locationId);
          if (moved) await this.restoreLocation(trx, scope.organisationId, target.id, source.id, moved);
        }
      }
      const restoredSource = await this.restoreProfile(trx, scope.organisationId, before.source);
      // Exactly the reservations this merge moved go back, when they still point at the survivor (DR-64).
      let movedBack = 0;
      if (merge.moved_reservation_ids.length > 0) {
        const back = await trx
          .updateTable('reservation')
          .set((eb) => ({ guest_id: source.id, version: eb('version', '+', 1) }))
          .where('organisation_id', '=', scope.organisationId)
          .where('id', 'in', merge.moved_reservation_ids)
          .where('guest_id', '=', target.id)
          .returning('id')
          .execute();
        movedBack = back.length;
      }
      if (merge.moved_message_ids.length > 0) {
        await trx
          .updateTable('guest_message')
          .set({ guest_id: source.id })
          .where('organisation_id', '=', scope.organisationId)
          .where('id', 'in', merge.moved_message_ids)
          .where('guest_id', '=', target.id)
          .execute();
      }

      const now = this.clock.now();
      await trx
        .updateTable('guest_merge')
        .set({ undone_at: now, undone_by: ctx.userId })
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', mergeId)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: 'guest.merge_undone',
          entityType: 'guest_merge',
          entityId: mergeId,
          after: { targetGuestId: target.id, sourceGuestId: source.id, movedReservationsBack: movedBack },
          reason,
        },
        now,
      );
      return { target: restoredTarget, source: restoredSource };
    }
  }

  /** Locks both profiles in id order (no deadlock between two opposite merges). */
  private async lockPair(
    trx: Transaction<DB>,
    organisationId: string,
    targetId: string,
    sourceId: string,
  ): Promise<{ target: GuestRecord; source: GuestRecord }> {
    const locked = new Map<string, GuestRecord>();
    for (const id of [targetId, sourceId].sort()) {
      const row = await findGuest(trx, organisationId, id, { forUpdate: true });
      if (row) locked.set(row.id, row);
    }
    const target = locked.get(targetId);
    const source = locked.get(sourceId);
    // Unknown or another organisation's profile: the same answer (no existence leak).
    if (!target || !source) throw ApiError.notFound();
    return { target, source };
  }

  private locations(trx: Transaction<DB>, organisationId: string, guestId: string): Promise<LocationDataRecord[]> {
    return trx
      .selectFrom('guest_location_data')
      .selectAll()
      .where('organisation_id', '=', organisationId)
      .where('guest_id', '=', guestId)
      .orderBy('location_id')
      .execute();
  }

  private async restoreProfile(
    trx: Transaction<DB>,
    organisationId: string,
    profile: ProfileSnapshot,
  ): Promise<GuestRecord> {
    try {
      return await trx
        .updateTable('guest')
        .set((eb) => ({
          name: profile.name,
          email: profile.email,
          phone: profile.phone,
          language: profile.language,
          tags: profile.tags,
          notes: profile.notes,
          ...(profile.invoiceDetails !== undefined ? { invoice_details: profile.invoiceDetails as never } : {}),
          ...(profile.salutation !== undefined ? { salutation: profile.salutation } : {}),
          ...(profile.firstName !== undefined ? { first_name: profile.firstName } : {}),
          ...(profile.lastName !== undefined ? { last_name: profile.lastName } : {}),
          ...(profile.companyName !== undefined ? { company_name: profile.companyName } : {}),
          ...(profile.country !== undefined ? { country: profile.country } : {}),
          ...(profile.birthMonth !== undefined
            ? { birth_month: profile.birthMonth, birth_day: profile.birthDay ?? null }
            : {}),
          blocked: profile.blocked,
          external_system: profile.externalSystem,
          external_id: profile.externalId,
          last_activity_at: new Date(profile.lastActivityAt),
          merged_into_id: profile.mergedIntoId,
          version: eb('version', '+', 1),
        }))
        .where('organisation_id', '=', organisationId)
        .where('id', '=', profile.id)
        .returningAll()
        .executeTakeFirstOrThrow();
    } catch (error) {
      mapDatabaseError(error);
    }
  }

  private async restoreLocation(
    trx: Transaction<DB>,
    organisationId: string,
    currentGuestId: string,
    ownerId: string,
    row: LocationSnapshot,
  ): Promise<void> {
    await trx
      .updateTable('guest_location_data')
      .set((eb) => ({
        guest_id: ownerId,
        notes: row.notes,
        tags: row.tags,
        visits: row.visits,
        no_shows: row.noShows,
        late_cancellations: row.lateCancellations ?? 0,
        version: eb('version', '+', 1),
      }))
      .where('organisation_id', '=', organisationId)
      .where('guest_id', '=', currentGuestId)
      .where('location_id', '=', row.locationId)
      .execute();
  }
}

function snapshot(row: GuestRecord): ProfileSnapshot {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    language: row.language,
    tags: row.tags,
    notes: row.notes,
    invoiceDetails: row.invoice_details,
    salutation: row.salutation,
    firstName: row.first_name,
    lastName: row.last_name,
    companyName: row.company_name,
    country: row.country,
    birthMonth: row.birth_month,
    birthDay: row.birth_day,
    blocked: row.blocked,
    externalSystem: row.external_system,
    externalId: row.external_id,
    lastActivityAt: new Date(row.last_activity_at).toISOString(),
    mergedIntoId: row.merged_into_id,
    version: row.version,
  };
}

function locationSnapshot(row: LocationDataRecord): LocationSnapshot {
  return {
    locationId: row.location_id,
    notes: row.notes,
    tags: row.tags,
    visits: row.visits,
    noShows: row.no_shows,
    lateCancellations: row.late_cancellations,
  };
}

/**
 * A merge audited by code without the late-cancellation counter (main before ZC item 1). Told by the
 * audit's format marker, not by the location rows (main's audit of guests without location data has
 * empty arrays). Without the marker (audits of this branch before the marker) the merge counts as
 * current only when it has location rows and every one carries the counter; otherwise it is refused.
 */
function isLegacy(before: MergeBefore, after: MergeAfter): boolean {
  if (before.format !== undefined && before.format >= MERGE_AUDIT_FORMAT) return false;
  const rows = [...before.targetLocations, ...before.sourceLocations, ...after.targetLocations];
  return rows.length === 0 || rows.some((row) => row.lateCancellations === undefined);
}

function sameLocations(current: LocationSnapshot[], recorded: LocationSnapshot[]): boolean {
  // Field by field: the audit's jsonb does not keep the key order.
  const key = (rows: LocationSnapshot[]) =>
    JSON.stringify(
      [...rows]
        .sort((x, y) => x.locationId.localeCompare(y.locationId))
        .map((r) => [r.locationId, r.notes, [...r.tags].sort(), r.visits, r.noShows, r.lateCancellations ?? 0]),
    );
  return key(current) === key(recorded);
}

function joinNotes(own: string | null, other: string | null): string | null {
  if (!own) return other;
  if (!other || other === own) return own;
  return `${own}\n\n${other}`.slice(0, 4000);
}

function latest(a: Date | string, b: Date | string): Date {
  return new Date(Math.max(new Date(a).getTime(), new Date(b).getTime()));
}
