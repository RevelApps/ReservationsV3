import { Global, Module } from '@nestjs/common';
import { AuditWriter } from './audit-writer';

/** The audit write interface (blocks B05, B06; block B07 extends it). One provider for every module. */
@Global()
@Module({ providers: [AuditWriter], exports: [AuditWriter] })
export class AuditModule {}
