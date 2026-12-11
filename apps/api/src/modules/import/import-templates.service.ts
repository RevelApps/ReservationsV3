import { Inject, Injectable } from '@nestjs/common';
import type { ImportTemplate, ImportTemplateList } from '@guestit/contracts';
import { storedTemplate } from '@guestit/backend';
import type { Selectable, Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB, ImportTemplate as TemplateRow } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';

/** At most this many templates are listed (active first, newest first). */
const LIST_LIMIT = 200;

/**
 * Learned mapping templates (FEAT-025; DR-164 e, h): the organisation's list
 * and retiring one. A template holds column names and target fields only.
 * Templates belong to the organisation and are shared by its locations; the
 * request's location only decides the permission (`import.execute`).
 */
@Injectable()
export class ImportTemplatesService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<ImportTemplateList> {
    return this.inScope(scope, async (trx) => {
      const rows = await trx
        .selectFrom('import_template')
        .selectAll()
        .where('organisation_id', '=', scope.organisationId)
        .orderBy('status', 'asc')
        .orderBy('updated_at', 'desc')
        .orderBy('id', 'desc')
        .limit(LIST_LIMIT)
        .execute();
      return { items: rows.flatMap((row) => templateOf(row) ?? []) };
    });
  }

  retire(scope: TenantContext, id: string, rowVersion: number, userId: string): Promise<ImportTemplate> {
    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      const row = await this.find(trx, scope, id, true);
      if (row.row_version !== rowVersion) {
        throw ApiError.conflict('STALE_VERSION', 'The template was changed meanwhile; reload and try again.');
      }
      if (row.status === 'retired') {
        throw ApiError.conflict('IMPORT_TEMPLATE_RETIRED', 'This template is already retired.');
      }
      await trx
        .updateTable('import_template')
        .set({
          status: 'retired',
          retired_at: now,
          retired_by: userId,
          updated_at: now,
          row_version: row.row_version + 1,
        })
        .where('id', '=', id)
        .where('organisation_id', '=', scope.organisationId)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: scope.locationId ?? null,
          actorType: 'staff',
          actorId: userId,
          action: 'import.template_retired',
          entityType: 'import_template',
          entityId: id,
          before: { status: 'active', version: row.version },
          after: { status: 'retired', cause: 'staff' },
        },
        now,
      );
      const updated = templateOf(await this.find(trx, scope, id));
      if (!updated) throw ApiError.notFound();
      return updated;
    });
  }

  private async find(trx: Transaction<DB>, scope: TenantContext, id: string, forUpdate = false) {
    let query = trx
      .selectFrom('import_template')
      .selectAll()
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', id);
    if (forUpdate) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row;
  }
}

function templateOf(row: Selectable<TemplateRow>): ImportTemplate | null {
  const stored = storedTemplate(row);
  if (!stored) return null;
  return {
    id: row.id,
    version: row.version,
    status: row.status as ImportTemplate['status'],
    platform: row.source_platform,
    columns: row.columns.length,
    mappedColumns: stored.entries.filter((entry) => entry.targetField !== null).length,
    entries: stored.entries,
    uses: row.uses,
    learnedAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    rowVersion: row.row_version,
  };
}
