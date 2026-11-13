import { Module } from '@nestjs/common';
import { APP_INFO, resolveAppInfo } from '../../config/app-info';
import { DatabaseProbe, KyselyDatabaseProbe } from './database-probe';
import { HealthController } from './health.controller';

@Module({
  controllers: [HealthController],
  providers: [
    { provide: APP_INFO, useFactory: () => resolveAppInfo() },
    { provide: DatabaseProbe, useClass: KyselyDatabaseProbe },
  ],
})
export class HealthModule {}
