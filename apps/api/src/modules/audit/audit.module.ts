import { Global, Module } from '@nestjs/common';
import { ActivityController } from './activity.controller';
import { ActivityLog } from './activity-log';
import { AuditController } from './audit.controller';
import { AuditSearch } from './audit-search';
import { AuditWriter } from './audit-writer';

/**
 * Audit (blocks B05, B06, B07): the one write interface for every module
 * (events are written in the transaction of the change), the search route and
 * the activity log of a location (FEAT-016).
 */
@Global()
@Module({
  controllers: [AuditController, ActivityController],
  providers: [AuditWriter, AuditSearch, ActivityLog],
  exports: [AuditWriter],
})
export class AuditModule {}
