import { Module } from '@nestjs/common';
import { objectStoreConfigFromEnv, type ObjectStore, s3ObjectStore } from '@guestit/backend';
import { AuditModule } from '../audit/audit.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { GiftCardShopModule } from '../gift-card-shop/shop.module';
import { GuestsModule } from '../guests/guests.module';
import { ReservationsModule } from '../reservations/reservations.module';
import { ImportCommitService } from './import-commit.service';
import { API_JOBS_CONFIG, apiJobsConfigFromEnv, ImportJobsRunner } from './import-jobs.runner';
import { ImportController } from './import.controller';
import { IMPORT_STORE, ImportService } from './import.service';
import { ImportTemplatesService } from './import-templates.service';
import { ImportCapacityService } from './import-capacity.service';

/**
 * Import (block B23; ARCHITECTURE.md § modules: import jobs, source files,
 * mapping). The file is kept in private object storage; without
 * OBJECT_STORAGE_* the upload answers 503. The analysis runs in the worker
 * (`import.analyze`), the AI layer only there. The commit and rollback
 * (block B25; DR-103 a) run as jobs in the api itself, through the guest and
 * reservation services (ImportJobsRunner; API_JOBS=off turns that off).
 */
@Module({
  // The api's job consumer also settles online shop orders (FEAT-025 P2).
  imports: [AuditModule, AuthorizationModule, GuestsModule, ReservationsModule, GiftCardShopModule],
  controllers: [ImportController],
  providers: [
    ImportService,
    ImportCommitService,
    ImportTemplatesService,
    ImportCapacityService,
    ImportJobsRunner,
    { provide: API_JOBS_CONFIG, useFactory: () => apiJobsConfigFromEnv(process.env) },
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
