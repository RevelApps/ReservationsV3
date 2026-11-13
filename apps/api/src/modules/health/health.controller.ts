import { Controller, Get, HttpCode, HttpStatus, Inject, Res } from '@nestjs/common';
import type { HealthResponse, ReadinessResponse } from '@guestit/contracts';
import type { Response } from 'express';
import { APP_INFO, type AppInfo } from '../../config/app-info';
import { Public } from '../tenancy/access';
import { DatabaseProbe } from './database-probe';

/** Health checks need no session and no tenant (block B04 access rule: public). */
@Controller('health')
@Public()
export class HealthController {
  constructor(
    @Inject(APP_INFO) private readonly appInfo: AppInfo,
    @Inject(DatabaseProbe) private readonly database: DatabaseProbe,
  ) {}

  /** Liveness: the process answers; includes version and commit SHA. */
  @Get()
  @HttpCode(HttpStatus.OK)
  health(): HealthResponse {
    return { status: 'ok', version: this.appInfo.version, commitSha: this.appInfo.commitSha };
  }

  /** Readiness: 200 when the database is reachable, otherwise 503. */
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response): Promise<ReadinessResponse> {
    const databaseUp = await this.database.isReachable();
    res.status(databaseUp ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: databaseUp ? 'ready' : 'not_ready', checks: { database: databaseUp ? 'up' : 'down' } };
  }
}
