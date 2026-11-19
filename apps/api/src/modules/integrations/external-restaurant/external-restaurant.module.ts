import { Module } from '@nestjs/common';
import { EXTERNAL_DATA, ExternalDataService, externalDataSetupFromEnv } from './external-data.service';

/**
 * The external restaurant data adapter, api side (block B34; ADR 0015;
 * DR-02, DR-98). The console routes live in the admin module; the
 * synchronisation runs in the worker.
 */
@Module({
  providers: [{ provide: EXTERNAL_DATA, useFactory: () => externalDataSetupFromEnv(process.env) }, ExternalDataService],
  exports: [ExternalDataService],
})
export class ExternalRestaurantModule {}
