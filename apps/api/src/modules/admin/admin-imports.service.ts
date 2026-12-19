import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminFailedImport,
  AdminImportTemplate,
  AdminImportUsageList,
  ImportAiOutcome,
  ImportAiSetting,
  ImportFailure,
  ImportSourceType,
  UpdateImportAiSettingRequest,
} from '@guestit/contracts';
import { sql } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import { AuditWriter } from '../audit/audit-writer';

const AI_KEY = 'import.ai_enabled';
const DAY = 24 * 60 * 60 * 1000;
const usd = (micros: number) => Math.round(micros) / 1_000_000;
const iso = (value: Date | string | null) => (value === null ? null : new Date(value).toISOString());

/**
 * The AI import in the Guestit Admin console (FEAT-027 part 7; DR-178; ADR
 * 0021): AI usage and estimated cost per organisation, the latest failed
 * imports, the learned templates and the AI import kill switch. The reads go
 * through SECURITY DEFINER functions that return counts, codes and structure
 * only — never a file name, a value or a guest. The switch is a platform
 * setting the worker reads before every analysis.
 */
@Injectable()
export class AdminImportsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private get db(): Database {
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    return this.database;
  }

  async usage(days: number): Promise<AdminImportUsageList> {
    const since = new Date(this.clock.now().getTime() - days * DAY);
    const { rows } = await sql<{
      organisation_id: string;
      organisation_name: string;
      imports: string;
      failed: string;
      ai_calls: string;
      input_tokens: string;
      output_tokens: string;
      cost_micros: string;
      priced_calls: string;
      last_import_at: Date | null;
    }>`SELECT * FROM app_admin_import_usage(${since})`.execute(this.db);
    const items = rows.map((row) => ({
      organisationId: row.organisation_id,
      organisationName: row.organisation_name,
      imports: Number(row.imports),
      failed: Number(row.failed),
      aiCalls: Number(row.ai_calls),
      inputTokens: Number(row.input_tokens),
      outputTokens: Number(row.output_tokens),
      costUsd: usd(Number(row.cost_micros)),
      unpricedCalls: Number(row.ai_calls) - Number(row.priced_calls),
      lastImportAt: iso(row.last_import_at),
    }));
    const sum = (pick: (item: (typeof items)[number]) => number) =>
      items.reduce((total, item) => total + pick(item), 0);
    return {
      since: since.toISOString(),
      items,
      totals: {
        imports: sum((i) => i.imports),
        aiCalls: sum((i) => i.aiCalls),
        inputTokens: sum((i) => i.inputTokens),
        outputTokens: sum((i) => i.outputTokens),
        costUsd: Math.round(sum((i) => i.costUsd) * 1_000_000) / 1_000_000,
      },
    };
  }

  async failed(): Promise<AdminFailedImport[]> {
    const { rows } = await sql<{
      id: string;
      organisation_id: string;
      organisation_name: string;
      location_id: string;
      location_name: string;
      source_type: string;
      failure: string | null;
      ai_outcome: string | null;
      created_at: Date;
    }>`SELECT * FROM app_admin_failed_imports()`.execute(this.db);
    return rows.map((row) => ({
      id: row.id,
      organisationId: row.organisation_id,
      organisationName: row.organisation_name,
      locationId: row.location_id,
      locationName: row.location_name,
      sourceType: row.source_type as ImportSourceType,
      failure: row.failure as ImportFailure | null,
      aiOutcome: row.ai_outcome as ImportAiOutcome | null,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async templates(): Promise<AdminImportTemplate[]> {
    const { rows } = await sql<{
      id: string;
      organisation_id: string;
      organisation_name: string;
      version: number;
      status: 'active' | 'retired';
      source_platform: string | null;
      column_count: number;
      mapped_count: number;
      uses: number;
      last_used_at: Date | null;
      created_at: Date;
    }>`SELECT * FROM app_admin_import_templates()`.execute(this.db);
    return rows.map((row) => ({
      id: row.id,
      organisationId: row.organisation_id,
      organisationName: row.organisation_name,
      version: row.version,
      status: row.status,
      platform: row.source_platform,
      columns: row.column_count,
      mappedColumns: row.mapped_count,
      uses: row.uses,
      lastUsedAt: iso(row.last_used_at),
      createdAt: row.created_at.toISOString(),
    }));
  }

  async setting(): Promise<ImportAiSetting> {
    const row = await this.db
      .selectFrom('platform_setting')
      .select(['value_json', 'version', 'updated_at'])
      .where('key', '=', AI_KEY)
      .executeTakeFirstOrThrow();
    return { aiEnabled: row.value_json === true, version: row.version, updatedAt: row.updated_at.toISOString() };
  }

  async updateSetting(userId: string, body: UpdateImportAiSettingRequest): Promise<ImportAiSetting> {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      const current = await trx
        .selectFrom('platform_setting')
        .select(['value_json', 'version'])
        .where('key', '=', AI_KEY)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (current.version !== body.version) {
        throw ApiError.conflict('STALE_VERSION', 'The switch was changed by someone else; reload and try again.');
      }
      await trx
        .updateTable('platform_setting')
        .set({
          value_json: JSON.stringify(body.aiEnabled),
          version: current.version + 1,
          updated_by: userId,
          updated_at: now,
        })
        .where('key', '=', AI_KEY)
        .execute();
      await this.audit.platform(
        trx,
        {
          action: body.aiEnabled ? 'import.ai_enabled' : 'import.ai_disabled',
          actorType: 'staff',
          actorId: userId,
          entityType: 'platform_setting',
          after: { key: AI_KEY, aiEnabled: body.aiEnabled, before: current.value_json === true },
        },
        now,
      );
    });
    return this.setting();
  }
}
