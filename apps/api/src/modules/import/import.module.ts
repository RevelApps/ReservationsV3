import { Module } from '@nestjs/common';
import { objectStoreConfigFromEnv, type ObjectStore, s3ObjectStore } from '@guestit/backend';
import { AuditModule } from '../audit/audit.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { ImportController } from './import.controller';
import { IMPORT_STORE, ImportService } from './import.service';

/**
 * Import (block B23; ARCHITECTURE.md § modules: import jobs, source files,
 * mapping). The file is kept in private object storage; without
 * OBJECT_STORAGE_* the upload answers 503. The analysis runs in the worker
 * (`import.analyze`), the AI layer only there.
 */
@Module({
  imports: [AuditModule, AuthorizationModule],
  controllers: [ImportController],
  providers: [
    ImportService,
    {
      provide: IMPORT_STORE,
      useFactory: (): ObjectStore | null => {
        const config = objectStoreConfigFromEnv(process.env);
        return config ? s3ObjectStore(config) : null;
      },
    },
  ],
})
export class ImportModule {}
