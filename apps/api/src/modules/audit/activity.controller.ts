import { Controller, Get, Inject, Query, Res, StreamableFile } from '@nestjs/common';
import { ActivityPeopleQuery, type ActivityPage, type ActivityPeople, ActivityQuery } from '@guestit/contracts';
import type { Response } from 'express';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { ActivityLog } from './activity-log';

/**
 * The activity log of a location (FEAT-016; register DR-141, DR-150):
 * `audit.activity_read` at the location. Read only: the log has no route that
 * changes or deletes an entry, and the database refuses it too (block B07).
 */
@Controller('orgs/:orgId/locations/:locationId/activity')
export class ActivityController {
  constructor(@Inject(ActivityLog) private readonly log: ActivityLog) {}

  /** One page newest first, or with `format=csv` every filtered row as a download. */
  @Get()
  @RequirePermission('audit.activity_read')
  async list(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ActivityQuery)) query: ActivityQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ActivityPage | StreamableFile> {
    if (query.format !== 'csv') return this.log.page(ctx.scope, query);
    const { filename, body } = await this.log.csv(ctx.scope, query, ctx.userId);
    response.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(body, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${filename}"`,
      length: body.length,
    });
  }

  /** The staff filter: who changed a reservation here in the period. */
  @Get('people')
  @RequirePermission('audit.activity_read')
  people(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ActivityPeopleQuery)) query: ActivityPeopleQuery,
  ): Promise<ActivityPeople> {
    return this.log.people(ctx.scope, query);
  }
}
