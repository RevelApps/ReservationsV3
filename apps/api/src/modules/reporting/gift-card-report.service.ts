import { Inject, Injectable } from '@nestjs/common';
import type {
  GiftCardEntryKind,
  GiftCardKind,
  GiftCardPackageBookings,
  GiftCardReport,
  ReportQuery,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { giftCardFigures, type LedgerSum, type ProductInfo } from './gift-card-report-rules';

/** P1 sells in euro only (as the gift card service). */
const CURRENCY = 'EUR';

/**
 * The gift card report (FEAT-025 handover item 12; § 3.5, § 4; acceptance 9;
 * register DR-171 g). Read only. One query sums the ledger up to the end of
 * the period, grouped as `gift-card-report-rules.ts` needs it; the figures
 * and the liability formula are computed there. Same permission as every
 * report (`report.read`, on the route) plus `giftcard.read` in the same
 * scope (checked here, 403 without it): the report shows the money of sold
 * cards, which the gift card screens show only with that permission.
 *
 * Location scope: the entries written at the location and every entry of the
 * cards it sold — a shared card's entries elsewhere are readable there, as
 * row-level security already allows for its balance. Organisation scope: one
 * tenant transaction without a location; every card and entry once.
 */
@Injectable()
export class GiftCardReportService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
  ) {
    super(database);
  }

  async location(scope: TenantContext, userId: string, query: ReportQuery): Promise<GiftCardReport> {
    const locationId = scope.locationId;
    if (!locationId) throw new Error('route without :locationId');
    await this.mayReadGiftCards(userId, { organisationId: scope.organisationId, locationId });
    return this.inScope(scope, async (trx) => {
      const location = await trx
        .selectFrom('location')
        .select('id')
        .where(this.organisationFilter('location', scope))
        .where('id', '=', locationId)
        .executeTakeFirst();
      if (!location) throw ApiError.notFound();
      const sums = await this.sums(trx, scope, query, locationId);
      const [products, packages] = await Promise.all([
        this.products(trx, scope, sums),
        this.packages(trx, scope, query, locationId),
      ]);
      const figures = giftCardFigures(sums, locationId, query.to, products);
      return {
        locationId,
        from: query.from,
        to: query.to,
        currency: CURRENCY,
        ...figures,
        packages: packages.get(locationId) ?? noPackages(),
        locations: [],
      };
    });
  }

  async organisation(scope: TenantContext, userId: string, query: ReportQuery): Promise<GiftCardReport> {
    await this.mayReadGiftCards(userId, { organisationId: scope.organisationId });
    return this.inScope(scope, async (trx) => {
      const organisation = await trx
        .selectFrom('organisation')
        .select('id')
        .where('id', '=', scope.organisationId)
        .executeTakeFirst();
      if (!organisation) throw ApiError.notFound();
      const [locations, sums, packages] = await Promise.all([
        trx
          .selectFrom('location')
          .select(['id', 'name', 'archived_at'])
          .where(this.organisationFilter('location', scope))
          .orderBy('name')
          .orderBy('id')
          .execute(),
        this.sums(trx, scope, query, null),
        this.packages(trx, scope, query, null),
      ]);
      const products = await this.products(trx, scope, sums);
      const total = giftCardFigures(sums, null, query.to, products);
      // An archived location is listed while it has anything to report: its cards may still be owed.
      const used = new Set([...sums.flatMap((s) => [s.entryLocationId, s.cardLocationId]), ...packages.keys()]);
      const lines = locations
        .filter((l) => l.archived_at === null || used.has(l.id))
        .map((l) => {
          const part = giftCardFigures(sums, l.id, query.to);
          return {
            locationId: l.id,
            name: l.name,
            period: part.period,
            liability: part.liability,
            packages: packages.get(l.id) ?? noPackages(),
          };
        });
      const packageTotal = noPackages();
      for (const p of packages.values()) {
        packageTotal.booked += p.booked;
        packageTotal.redeemed += p.redeemed;
      }
      return {
        locationId: null,
        from: query.from,
        to: query.to,
        currency: CURRENCY,
        ...total,
        packages: packageTotal,
        locations: lines,
      };
    });
  }

  /** giftcard.read in the same scope as the route's report.read (organisation-wide without a location). */
  private async mayReadGiftCards(userId: string, target: { organisationId: string; locationId?: string }) {
    const decision = await this.permissions.decide(userId, 'giftcard.read', target);
    if (decision === 'out_of_scope') throw ApiError.notFound();
    if (decision !== 'granted') throw ApiError.forbidden();
  }

  /**
   * The ledger up to `to`, summed per entry kind, card kind, product, month,
   * period and both locations. At a location: the entries written there and
   * every entry of the cards sold there.
   */
  private async sums(
    trx: Transaction<DB>,
    scope: TenantContext,
    query: ReportQuery,
    locationId: string | null,
  ): Promise<LedgerSum[]> {
    const result = await sql<{
      kind: string;
      card_kind: string;
      product_id: string;
      month: string;
      in_period: boolean;
      entry_location_id: string;
      card_location_id: string;
      entries: number;
      cents: string;
    }>`
      SELECT e.kind, c.kind AS card_kind, c.product_id,
             to_char(e.business_date, 'YYYY-MM') AS month,
             (e.business_date >= ${query.from}::date) AS in_period,
             e.location_id AS entry_location_id, c.location_id AS card_location_id,
             count(*)::int AS entries, sum(e.amount_cents)::text AS cents
        FROM gift_card_entry e
        JOIN gift_card c ON c.id = e.gift_card_id AND c.organisation_id = e.organisation_id
       WHERE e.organisation_id = ${scope.organisationId}
         AND e.business_date <= ${query.to}::date
         AND (${locationId}::uuid IS NULL OR e.location_id = ${locationId}::uuid OR c.location_id = ${locationId}::uuid)
       GROUP BY e.kind, c.kind, c.product_id, month, in_period, e.location_id, c.location_id`.execute(trx);
    return result.rows.map((row) => ({
      kind: row.kind as GiftCardEntryKind,
      cardKind: row.card_kind as GiftCardKind,
      productId: row.product_id,
      month: row.month,
      inPeriod: row.in_period,
      entryLocationId: row.entry_location_id,
      cardLocationId: row.card_location_id,
      count: row.entries,
      cents: Number(row.cents),
    }));
  }

  /** The products behind the sums: their current name, kind and whether they are shared. */
  private async products(trx: Transaction<DB>, scope: TenantContext, sums: LedgerSum[]): Promise<ProductInfo[]> {
    const ids = [...new Set(sums.map((s) => s.productId))];
    if (ids.length === 0) return [];
    const rows = await trx
      .selectFrom('gift_card_product')
      .select(['id', 'name', 'kind', 'location_id'])
      .where(this.organisationFilter('gift_card_product', scope))
      .where('id', 'in', ids)
      .execute();
    return rows.map((row) => ({
      productId: row.id,
      name: row.name,
      kind: row.kind as GiftCardKind,
      shared: row.location_id === null,
    }));
  }

  /**
   * Packages booked through the booking page with their code (slice 3): claims
   * made in the period (the local date of the booking moment in the
   * location's zone) and claims redeemed in the period (by the redemption's
   * business date), per location where they were booked.
   */
  private async packages(
    trx: Transaction<DB>,
    scope: TenantContext,
    query: ReportQuery,
    locationId: string | null,
  ): Promise<Map<string, GiftCardPackageBookings>> {
    const result = await sql<{ location_id: string; booked: number; redeemed: number }>`
      SELECT g.location_id,
             count(*) FILTER (WHERE (g.created_at AT TIME ZONE l.timezone)::date
                                    BETWEEN ${query.from}::date AND ${query.to}::date)::int AS booked,
             count(*) FILTER (WHERE g.status = 'redeemed'
                                AND e.business_date BETWEEN ${query.from}::date AND ${query.to}::date)::int AS redeemed
        FROM reservation_gift_card g
        JOIN location l ON l.id = g.location_id AND l.organisation_id = g.organisation_id
        LEFT JOIN gift_card_entry e ON e.id = g.entry_id
       WHERE g.organisation_id = ${scope.organisationId}
         AND g.kind = 'package'
         AND (${locationId}::uuid IS NULL OR g.location_id = ${locationId}::uuid)
       GROUP BY g.location_id`.execute(trx);
    return new Map(
      result.rows
        .filter((row) => row.booked > 0 || row.redeemed > 0)
        .map((row) => [row.location_id, { booked: row.booked, redeemed: row.redeemed }]),
    );
  }
}

function noPackages(): GiftCardPackageBookings {
  return { booked: 0, redeemed: 0 };
}
