import { Controller, Get, Header, Inject } from '@nestjs/common';
import type { ClientConfig } from '@guestit/contracts';
import { parseErrorMonitoringDsn } from '@guestit/observability';
import { APP_INFO, type AppInfo } from '../../config/app-info';
import { demoEmailOnlySignIn } from '../identity/demo-sign-in';
import { Public } from '../tenancy/access';

/**
 * What the browser apps read from the server's configuration at start (block
 * B26; register DR-107 c): whether error monitoring is on and where it
 * reports. Public, no tenant. The Sentry-protocol DSN only allows sending
 * events, so it may be public. `demoEmailOnlySignIn` tells the sign-in page to
 * skip the code (DR-195). Nothing else of the configuration is exposed.
 */
@Controller('client-config')
@Public()
export class ClientConfigController {
  constructor(@Inject(APP_INFO) private readonly appInfo: AppInfo) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  config(): ClientConfig {
    const dsn = parseErrorMonitoringDsn(process.env.ERROR_MONITORING_DSN);
    return {
      errorMonitoring: dsn
        ? {
            dsn,
            environment: process.env.NODE_ENV ?? null,
            release: this.appInfo.commitSha === 'unknown' ? null : this.appInfo.commitSha,
          }
        : null,
      demoEmailOnlySignIn: demoEmailOnlySignIn(),
    };
  }
}
