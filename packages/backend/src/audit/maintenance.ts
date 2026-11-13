import { sql } from 'kysely';
import type { Logger } from '@guestit/observability/node';
import type { Database } from '../database/database.ts';

/** Months of audit partitions kept ready ahead of the current month. */
export const AUDIT_PARTITIONS_AHEAD = 3;

/** Creates missing monthly audit partitions (app_ensure_audit_partitions); returns how many. */
export async function ensureAuditPartitions(db: Database, logger: Logger): Promise<number> {
  const { rows } = await sql<{ created: number }>`
    SELECT app_ensure_audit_partitions(${AUDIT_PARTITIONS_AHEAD}) AS created`.execute(db);
  const created = Number(rows[0]?.created ?? 0);
  logger.info('audit partitions ensured', { operation: 'audit.partitions', outcome: 'ok', created });
  return created;
}

/**
 * Retention framework (decision B9; register DR-09 pending legal review;
 * product owner 2026-11-13, DR-48). Periods are configuration; the rules
 * only REPORT what is due. No rule deletes anything in block B07: deletion
 * is switched on in a later block, after the legal review, with the product
 * owner's written approval.
 */
export interface RetentionConfig {
  /** RETENTION_AUDIT_MONTHS, default 60 (decision B9). */
  auditMonths: number;
  /** RETENTION_PLATFORM_AUDIT_MONTHS, default 60. */
  platformAuditMonths: number;
}

export const DEFAULT_RETENTION: RetentionConfig = { auditMonths: 60, platformAuditMonths: 60 };

export function retentionFromEnv(env: Record<string, string | undefined>): RetentionConfig {
  const months = (name: string, fallback: number): number => {
    const raw = env[name];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 240) {
      throw new Error(`${name} must be a whole number of months between 1 and 240`);
    }
    return value;
  };
  return {
    auditMonths: months('RETENTION_AUDIT_MONTHS', DEFAULT_RETENTION.auditMonths),
    platformAuditMonths: months('RETENTION_PLATFORM_AUDIT_MONTHS', DEFAULT_RETENTION.platformAuditMonths),
  };
}

export interface RetentionRule {
  table: 'audit_event' | 'platform_audit_event';
  months: number;
  /** Always false in block B07. */
  deletes: false;
}

export function retentionRules(config: RetentionConfig): RetentionRule[] {
  return [
    { table: 'audit_event', months: config.auditMonths, deletes: false },
    { table: 'platform_audit_event', months: config.platformAuditMonths, deletes: false },
  ];
}

export interface RetentionReportLine {
  table: string;
  cutoff: Date;
  rowsDue: number;
  deletion: 'off';
}

/** Months are calendar months in UTC: the cutoff is the same day and time, `months` earlier. */
export function retentionCutoff(now: Date, months: number): Date {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  return cutoff;
}

export async function retentionReport(
  db: Database,
  config: RetentionConfig,
  now: Date,
  logger: Logger,
): Promise<RetentionReportLine[]> {
  const report: RetentionReportLine[] = [];
  for (const rule of retentionRules(config)) {
    const cutoff = retentionCutoff(now, rule.months);
    const { rows } = await sql<{ rows_due: string }>`
      SELECT rows_due FROM app_retention_due(${rule.table}, ${cutoff})`.execute(db);
    const line: RetentionReportLine = {
      table: rule.table,
      cutoff,
      rowsDue: Number(rows[0]?.rows_due ?? 0),
      deletion: 'off',
    };
    logger.info('retention due', {
      operation: 'retention.report',
      outcome: 'reported',
      table: line.table,
      cutoff: cutoff.toISOString(),
      rowsDue: line.rowsDue,
      deletion: 'off',
    });
    report.push(line);
  }
  return report;
}
