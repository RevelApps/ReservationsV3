import { Inject, Injectable } from '@nestjs/common';
import type {
  HqDay,
  HqLocationTotals,
  HqReservation,
  HqWeek,
  SiblingLinks,
  UpdateSiblingLinksRequest,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';

/**
 * HQ (block B22c; HQ-001, HQ-006, HQ-007; decision B8; register DR-75).
 * Reads every location of the organisation in one tenant transaction without
 * a location (row-level security still keeps it to the organisation). HQ
 * never writes reservations here: it acts in the location's workspace, where
 * the normal engine and `reservation.group_manage` apply (DR-75 a, c).
 */
@Injectable()
export class HqService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  /** The combined day list: every location (archived ones left out), each with its totals and bookings. */
  day(scope: TenantContext, businessDate: string): Promise<HqDay> {
    return this.inScope(scope, async (trx) => {
      const locations = await this.locations(trx, scope);
      const rows = await trx
        .selectFrom('reservation as r')
        .leftJoin('table_assignment as a', (join) =>
          join.onRef('a.reservation_id', '=', 'r.id').on('a.active', '=', true),
        )
        .leftJoin('floor_table as t', 't.id', 'a.table_id')
        .leftJoin('table_combination as c', 'c.id', 'a.combination_id')
        .select([
          'r.id',
          'r.location_id',
          'r.start_at',
          'r.party_size',
          'r.guest_name',
          'r.booking_status',
          'r.visit_status',
          sql<string>`to_char(r.start_at AT TIME ZONE r.time_zone, 'HH24:MI')`.as('local_time'),
          sql<string | null>`coalesce(t.label, c.name)`.as('seat'),
          // Block B31 (FEAT-004): the paperclip's facts, without the remark itself.
          sql<boolean>`coalesce(btrim(r.note), '') <> ''`.as('has_remark'),
          sql<number>`(SELECT count(*)::int FROM reservation_attachment f
            WHERE f.reservation_id = r.id AND f.location_id = r.location_id
              AND f.deleted_at IS NULL AND f.purged_at IS NULL)`.as('attachment_count'),
          sql<boolean>`EXISTS (SELECT 1 FROM reservation_invoice_details i
            WHERE i.reservation_id = r.id AND i.location_id = r.location_id)`.as('has_invoice_details'),
        ])
        .where('r.organisation_id', '=', scope.organisationId)
        .where('r.business_date', '=', sql<Date>`${businessDate}::date`)
        .orderBy('r.start_at')
        .orderBy('r.id')
        .execute();
      const byLocation = new Map<string, HqReservation[]>();
      for (const row of rows) {
        const list = byLocation.get(row.location_id) ?? [];
        list.push({
          id: row.id,
          locationId: row.location_id,
          time: row.local_time,
          startAt: new Date(row.start_at).toISOString(),
          partySize: row.party_size,
          guestName: row.guest_name,
          hasRemark: row.has_remark,
          attachmentCount: row.attachment_count,
          hasInvoiceDetails: row.has_invoice_details,
          bookingStatus: row.booking_status as HqReservation['bookingStatus'],
          visitStatus: row.visit_status as HqReservation['visitStatus'],
          seat: row.seat,
        });
        byLocation.set(row.location_id, list);
      }
      const days = locations.map((location) => {
        const items = byLocation.get(location.id) ?? [];
        return {
          locationId: location.id,
          name: location.name,
          timeZone: location.timezone,
          totals: totals(items),
          items,
        };
      });
      return { businessDate, totals: totals(days.flatMap((d) => d.items)), locations: days };
    });
  }

  /** Seven business dates from `from`: reservations and covers per location (cancelled and no-show not counted). */
  week(scope: TenantContext, from: string): Promise<HqWeek> {
    return this.inScope(scope, async (trx) => {
      const locations = await this.locations(trx, scope);
      const dates = Array.from({ length: 7 }, (_, i) => addDays(from, i));
      const rows = await trx
        .selectFrom('reservation as r')
        .select([
          'r.location_id',
          sql<string>`to_char(r.business_date, 'YYYY-MM-DD')`.as('day'),
          sql<number>`count(*)::int`.as('reservations'),
          sql<number>`coalesce(sum(r.party_size), 0)::int`.as('covers'),
        ])
        .where('r.organisation_id', '=', scope.organisationId)
        .where('r.business_date', '>=', sql<Date>`${from}::date`)
        .where('r.business_date', '<=', sql<Date>`${dates[6]}::date`)
        .where('r.booking_status', 'in', ['confirmed', 'request'])
        .groupBy(['r.location_id', 'r.business_date'])
        .execute();
      const counts = new Map(rows.map((row) => [`${row.location_id}|${row.day}`, row]));
      return {
        from,
        dates,
        locations: locations.map((location) => ({
          locationId: location.id,
          name: location.name,
          days: dates.map((date) => {
            const row = counts.get(`${location.id}|${date}`);
            return { reservations: row?.reservations ?? 0, covers: row?.covers ?? 0 };
          }),
        })),
      };
    });
  }

  siblings(scope: TenantContext): Promise<SiblingLinks> {
    return this.inScope(scope, (trx) => this.loadSiblings(trx, scope));
  }

  /**
   * The switch lives on the organisation settings (sharing their version) and
   * each location's "show me" on the location; both are written together and
   * audited as `settings.siblings` (DR-75 d).
   */
  updateSiblings(scope: TenantContext, body: UpdateSiblingLinksRequest, actor: AuditActor): Promise<SiblingLinks> {
    return this.inScope(scope, async (trx) => {
      await this.organisation(trx, scope);
      const current = await trx
        .selectFrom('organisation_settings')
        .select('version')
        .where('organisation_id', '=', scope.organisationId)
        .forUpdate()
        .executeTakeFirst();
      if ((current?.version ?? 0) !== body.version) {
        throw ApiError.conflict('STALE_VERSION', 'The settings were changed by someone else; reload and try again.');
      }
      const locations = await this.locations(trx, scope);
      const known = new Set(locations.map((l) => l.id));
      const unknown = body.hidden.filter((id) => !known.has(id));
      if (unknown.length > 0) throw ApiError.validation([{ field: 'hidden', code: 'unknown' }]);
      const before = await this.loadSiblings(trx, scope);
      if (current) {
        await trx
          .updateTable('organisation_settings')
          .set((eb) => ({ sibling_links_enabled: body.enabled, version: eb('version', '+', 1) }))
          .where('organisation_id', '=', scope.organisationId)
          .execute();
      } else {
        await trx
          .insertInto('organisation_settings')
          .values({ organisation_id: scope.organisationId, sibling_links_enabled: body.enabled })
          .execute();
      }
      const hidden = new Set(body.hidden);
      for (const location of locations) {
        const shown = !hidden.has(location.id);
        if (location.sibling_shown === shown) continue;
        await trx
          .updateTable('location')
          .set({ sibling_shown: shown })
          .where(this.organisationFilter('location', scope))
          .where('id', '=', location.id)
          .execute();
      }
      const after = await this.loadSiblings(trx, scope);
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: null,
          ...actor,
          action: 'settings.siblings',
          entityType: 'organisation',
          entityId: scope.organisationId,
          before: auditable(before),
          after: auditable(after),
        },
        this.clock.now(),
      );
      return after;
    });
  }

  private async loadSiblings(trx: Transaction<DB>, scope: TenantContext): Promise<SiblingLinks> {
    await this.organisation(trx, scope);
    const settings = await trx
      .selectFrom('organisation_settings')
      .select(['sibling_links_enabled', 'version'])
      .where('organisation_id', '=', scope.organisationId)
      .executeTakeFirst();
    const locations = await this.locations(trx, scope);
    return {
      enabled: settings?.sibling_links_enabled ?? true,
      locations: locations.map((l) => ({ locationId: l.id, name: l.name, town: l.town, shown: l.sibling_shown })),
      version: settings?.version ?? 0,
    };
  }

  private locations(trx: Transaction<DB>, scope: TenantContext) {
    return trx
      .selectFrom('location')
      .select(['id', 'name', 'town', 'timezone', 'sibling_shown'])
      .where(this.organisationFilter('location', scope))
      .where('archived_at', 'is', null)
      .orderBy('name')
      .orderBy('id')
      .execute();
  }

  private async organisation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    const row = await trx
      .selectFrom('organisation')
      .select('id')
      .where('id', '=', scope.organisationId)
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }
}

function totals(items: readonly HqReservation[]): HqLocationTotals {
  const open = items.filter((i) => i.bookingStatus === 'confirmed' || i.bookingStatus === 'request');
  return {
    reservations: open.length,
    covers: open.reduce((sum, i) => sum + i.partySize, 0),
    requests: open.filter((i) => i.bookingStatus === 'request').length,
    unassigned: open.filter((i) => i.seat === null).length,
  };
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Ids, names and switches only: no personal data in the audit. */
const auditable = (links: SiblingLinks) => ({
  enabled: links.enabled,
  hidden: links.locations.filter((l) => !l.shown).map((l) => l.locationId),
});
