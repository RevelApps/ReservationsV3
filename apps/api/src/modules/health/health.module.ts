import { Module } from '@nestjs/common';
import { APP_INFO, resolveAppInfo } from '../../config/app-info';
import { ClientConfigController } from './client-config.controller';
import { DatabaseProbe, KyselyDatabaseProbe } from './database-probe';
import { HealthController } from './health.controller';

@Module({
  controllers: [HealthController, ClientConfigController],
  providers: [
    { provide: APP_INFO, useFactory: () => resolveAppInfo() },
    { provide: DatabaseProbe, useClass: KyselyDatabaseProbe },
  ],
})
export class HealthModule {}
