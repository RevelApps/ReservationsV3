import { Module } from '@nestjs/common';
import { APP_INFO, resolveAppInfo } from '../../config/app-info';
import { DatabaseProbe, PgDatabaseProbe } from './database-probe';
import { HealthController } from './health.controller';

@Module({
  controllers: [HealthController],
  providers: [
    { provide: APP_INFO, useFactory: () => resolveAppInfo() },
    { provide: DatabaseProbe, useFactory: () => new PgDatabaseProbe(process.env.DATABASE_URL) },
  ],
})
export class HealthModule {}
