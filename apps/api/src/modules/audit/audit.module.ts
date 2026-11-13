import { Global, Module } from '@nestjs/common';
import { AuditController } from './audit.controller';
import { AuditSearch } from './audit-search';
import { AuditWriter } from './audit-writer';

/**
 * Audit (blocks B05, B06, B07): the one write interface for every module
 * (events are written in the transaction of the change) and the search route.
 */
@Global()
@Module({ controllers: [AuditController], providers: [AuditWriter, AuditSearch], exports: [AuditWriter] })
export class AuditModule {}
