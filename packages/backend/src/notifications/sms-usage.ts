import { lastClosedMonth, usageMonthOf, type UsageMonth } from '@guestit/contracts';
import type { Logger } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';

/**
 * The SMS usage ledger (block B36; SYS-005; decision T15; DR-100 c): one row
 * per location and UTC month of the messages and billable segments the
 * provider reported. A report counts in the month it describes; once that
 * month is closed (from the 5th of the next month) a late report counts in
 * the current month, so a closed month never changes — the database refuses
 * it too (trigger).
 *
 * FEAT-026 P2 (DR-176): one row per location, month and category — `service`
 * (booking messages, segments from the provider's report) or `marketing`
 * (campaigns, segments counted at send, DR-166) — so marketing is billed apart.
 */

export type SmsUsageCategory = 'service' | 'marketing';

const firstDay = (month: UsageMonth) => `${month}-01`;

/** The month a report dated `occurredAt` is booked in, received at `now`. */
export function ledgerMonth(occurredAt: Date, now: Date): UsageMonth {
  const reported = usageMonthOf(occurredAt);
  const current = usageMonthOf(now);
  // A report from the future (clock skew) counts now; one for a closed month counts now as well.
  if (reported > current || reported <= lastClosedMonth(now)) return current;
  return reported;
}

/** Adds one message and its segments to the location's month and category (in the tenant's transaction). */
export async function recordSmsUsage(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  report: { occurredAt: Date; segments: number },
  now: Date,
  category: SmsUsageCategory = 'service',
): Promise<UsageMonth> {
  const add = async (month: UsageMonth) =>
    trx
      .insertInto('sms_usage_ledger')
      .values({
        organisation_id: scope.organisationId,
        location_id: scope.locationId,
        month: firstDay(month),
        messages: 1,
        segments: report.segments,
        category,
      })
      .onConflict((oc) =>
        oc
          .columns(['location_id', 'month', 'category'])
          .doUpdateSet((eb) => ({
            messages: eb('sms_usage_ledger.messages', '+', 1),
            segments: eb('sms_usage_ledger.segments', '+', report.segments),
            updated_at: now,
          }))
          .where('sms_usage_ledger.closed_at', 'is', null),
      )
      .returning('id')
      .executeTakeFirst();
  const month = ledgerMonth(report.occurredAt, now);
  if (await add(month)) return month;
  // Closed in the meantime: the current month.
  const current = usageMonthOf(now);
  if (current !== month && (await add(current))) return current;
  throw new Error(`sms usage: month ${current} of location ${scope.locationId} is closed`);
}

/** Platform job `sms.usage-close` (daily): closes every month up to the last closable one. */
export async function closeSmsUsage(db: Database, now: Date, logger: Logger): Promise<number> {
  const through = firstDay(lastClosedMonth(now));
  const { rows } = await sql<{
    closed: number;
  }>`SELECT app_close_sms_usage(${through}::date, ${now}) AS closed`.execute(db);
  const closed = rows[0]?.closed ?? 0;
  if (closed > 0) {
    logger.info('sms usage months closed', { operation: 'job.sms.usage-close', outcome: 'closed', count: closed });
  }
  return closed;
}
