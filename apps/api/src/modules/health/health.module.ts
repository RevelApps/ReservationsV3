import { Module } from '@nestjs/common';
import { APP_INFO, resolveAppInfo } from '../../config/app-info';
import { ClientConfigController } from './client-config.controller';
import { DatabaseProbe, KyselyDatabaseProbe } from './database-probe';
import { HealthController } from './health.controller';
import { EnvelopeForwarder, MonitoringRelayController } from './monitoring-relay.controller';

@Module({
  controllers: [HealthController, ClientConfigController, MonitoringRelayController],
  providers: [
    { provide: APP_INFO, useFactory: () => resolveAppInfo() },
    { provide: DatabaseProbe, useClass: KyselyDatabaseProbe },
    EnvelopeForwarder,
  ],
})
export class HealthModule {}
