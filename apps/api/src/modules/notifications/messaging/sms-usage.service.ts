import { Inject, Injectable } from '@nestjs/common';
import { lastClosedMonth, type SmsUsageReport, type UsageMonth, usageMonthOf } from '@guestit/contracts';
import { sql } from 'kysely';
import { Clock } from '../../../common/clock';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import { ScopedRepository } from '../../tenancy/scoped-repository';

interface UsageRow {
  organisation_id: string;
  organisation_name: string;
  location_id: string;
  location_name: string;
  messages: number;
  segments: number;
  marketing_messages: number;
  marketing_segments: number;
  closed_at: Date | null;
}

/**
 * The monthly SMS usage report for manual invoicing (block B36; SYS-005;
 * decision T15; DR-100 c): per location, the messages and billable segments
 * the provider reported in a UTC month, with the marketing share (FEAT-026 P2). A month is `closed` from the 5th of
 * the next month; then it never changes.
 */
@Injectable()
export class SmsUsageService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  async report(month: UsageMonth | undefined): Promise<SmsUsageReport> {
    const now = this.clock.now();
    const wanted = month ?? usageMonthOf(now);
    const { rows } = await sql<UsageRow>`SELECT * FROM app_admin_sms_usage(${`${wanted}-01`}::date)`.execute(this.db);
    const items = rows.map((row) => ({
      organisationId: row.organisation_id,
      organisationName: row.organisation_name,
      locationId: row.location_id,
      locationName: row.location_name,
      messages: row.messages,
      segments: row.segments,
      marketingMessages: row.marketing_messages,
      marketingSegments: row.marketing_segments,
      closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,
    }));
    return {
      month: wanted,
      status: wanted <= lastClosedMonth(now) && items.every((item) => item.closedAt !== null) ? 'closed' : 'open',
      items,
      totals: {
        messages: items.reduce((sum, item) => sum + item.messages, 0),
        segments: items.reduce((sum, item) => sum + item.segments, 0),
      },
    };
  }
}
