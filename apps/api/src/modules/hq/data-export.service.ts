import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { Clock } from '../../common/clock';
import { csv } from '../../common/csv';
import { zip } from '../../common/zip';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import { AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import type { RequestContext } from '../tenancy/request-context';

/**
 * The organisation's data as a ZIP of CSV files (block B28b; decision B9;
 * register DR-83 c): generated on request in the organisation's tenant
 * transaction (row-level security keeps it to the organisation), nothing is
 * stored, audited as `organisation.exported` with the row counts only.
 * Columns that hold secrets or internal match keys are left out.
 */
export const EXPORT_TABLES = [
  'location',
  'organisation_settings',
  'location_reservation_settings',
  'location_capacity_settings',
  'location_service_settings',
  'location_widget_settings',
  'zone',
  'floor_table',
  'table_combination',
  'combination_table',
  'service',
  'service_exception',
  'service_exception_shift',
  'reservation_type',
  'offer',
  'tag_definition',
  'guest',
  'guest_location_data',
  'consent_event',
  'reservation',
  // Block B31 (FEAT-006 § 6): invoice details are part of the reservation data.
  'reservation_invoice_details',
  'waitlist_entry',
] as const;

/** Never exported: hashes, tokens, secrets and the normalized match keys. */
export const EXCLUDED_COLUMN = /(hash|token|secret|password|_key$)/i;

@Injectable()
export class DataExportService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  async export(ctx: RequestContext): Promise<{ file: Buffer; filename: string }> {
    const organisationId = ctx.scope.organisationId;
    const now = this.clock.now();
    return this.inScope({ organisationId }, async (trx) => {
      const columns = await sql<{ table_name: string; column_name: string }>`
        SELECT table_name::text, column_name::text FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY(${[...EXPORT_TABLES]}::text[])
        ORDER BY table_name, ordinal_position`.execute(trx);
      const byTable = new Map<string, string[]>();
      for (const row of columns.rows) {
        if (EXCLUDED_COLUMN.test(row.column_name)) continue;
        byTable.set(row.table_name, [...(byTable.get(row.table_name) ?? []), row.column_name]);
      }
      const entries = [];
      const counts: Record<string, number> = {};
      for (const table of EXPORT_TABLES) {
        const cols = byTable.get(table) ?? [];
        const { rows } = await sql<Record<string, unknown>>`
          SELECT ${sql.join(cols.map((c) => sql.ref(c)))} FROM ${sql.table(table)}
          WHERE organisation_id = ${organisationId}::uuid
          ORDER BY ${sql.ref(cols.includes('created_at') ? 'created_at' : cols[0]!)}`.execute(trx);
        counts[table] = rows.length;
        entries.push({ name: `${table}.csv`, data: csv(cols, rows) });
      }
      await this.audit.tenant(
        trx,
        {
          organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: 'organisation.exported',
          entityType: 'organisation',
          entityId: organisationId,
          after: { rows: counts },
        },
        now,
      );
      const slug = (
        await trx.selectFrom('organisation').select('slug').where('id', '=', organisationId).executeTakeFirstOrThrow()
      ).slug;
      return { file: zip(entries, now), filename: `${slug}-${now.toISOString().slice(0, 10)}.zip` };
    });
  }
}
