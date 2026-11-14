import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  AvailabilityMonthQuery,
  AvailabilityQuery,
  type DayAvailability,
  type MonthAvailability,
} from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { AvailabilityService } from './availability.service';

/**
 * Availability routes of one location (block B14; packages/contracts/src/availability/availability.ts).
 * reservation.read; indicative, never a confirmation.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class AvailabilityController {
  constructor(@Inject(AvailabilityService) private readonly availability: AvailabilityService) {}

  @Get('availability')
  @RequirePermission('reservation.read')
  day(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(AvailabilityQuery)) query: AvailabilityQuery,
  ): Promise<DayAvailability> {
    return this.availability.day(ctx.scope, query);
  }

  @Get('availability/month')
  @RequirePermission('reservation.read')
  month(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(AvailabilityMonthQuery)) query: AvailabilityMonthQuery,
  ): Promise<MonthAvailability> {
    return this.availability.month(ctx.scope, query);
  }
}
