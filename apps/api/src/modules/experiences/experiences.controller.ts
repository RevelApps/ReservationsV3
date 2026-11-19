import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import {
  type BookingExperience,
  type BookingExperienceList,
  CreateBookingExperienceRequest,
  type ExperienceReport,
  ExperienceReportQuery,
  ExperienceStatusRequest,
  UpdateBookingExperienceRequest,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { ExperienceReportService } from './experience-report.service';
import { ExperiencesService } from './experiences.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};
const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * Booking Experiences of one location (block B32; packages/contracts/src/experiences).
 * Managing them needs settings.modify (FEAT-007 P10); the report needs report.read.
 * Redemptions live on the reservation routes (DR-95 b).
 */
@Controller('orgs/:orgId/locations/:locationId')
export class ExperiencesController {
  constructor(
    @Inject(ExperiencesService) private readonly experiences: ExperiencesService,
    @Inject(ExperienceReportService) private readonly reports: ExperienceReportService,
  ) {}

  @Get('booking-experiences')
  @RequirePermission('settings.modify')
  list(@Ctx() ctx: RequestContext): Promise<BookingExperienceList> {
    return this.experiences.list(ctx.scope);
  }

  @Post('booking-experiences')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateBookingExperienceRequest)) body: CreateBookingExperienceRequest,
  ): Promise<BookingExperience> {
    return this.experiences.create(ctx.scope, body, staff(ctx));
  }

  @Get('booking-experiences/:experienceId')
  @RequirePermission('settings.modify')
  get(@Ctx() ctx: RequestContext, @Param('experienceId') id: string): Promise<BookingExperience> {
    return this.experiences.get(ctx.scope, idOf(id));
  }

  @Put('booking-experiences/:experienceId')
  @RequirePermission('settings.modify')
  update(
    @Ctx() ctx: RequestContext,
    @Param('experienceId') id: string,
    @Body(new ZodBody(UpdateBookingExperienceRequest)) body: UpdateBookingExperienceRequest,
  ): Promise<BookingExperience> {
    return this.experiences.update(ctx.scope, idOf(id), body, staff(ctx));
  }

  @Post('booking-experiences/:experienceId/activate')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  activate(
    @Ctx() ctx: RequestContext,
    @Param('experienceId') id: string,
    @Body(new ZodBody(ExperienceStatusRequest)) body: ExperienceStatusRequest,
  ): Promise<BookingExperience> {
    return this.experiences.setStatus(ctx.scope, idOf(id), 'active', body.version, staff(ctx));
  }

  @Post('booking-experiences/:experienceId/pause')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  pause(
    @Ctx() ctx: RequestContext,
    @Param('experienceId') id: string,
    @Body(new ZodBody(ExperienceStatusRequest)) body: ExperienceStatusRequest,
  ): Promise<BookingExperience> {
    return this.experiences.setStatus(ctx.scope, idOf(id), 'paused', body.version, staff(ctx));
  }

  @Delete('booking-experiences/:experienceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  delete(@Ctx() ctx: RequestContext, @Param('experienceId') id: string): Promise<void> {
    return this.experiences.delete(ctx.scope, idOf(id), staff(ctx));
  }

  @Get('reports/booking-experiences')
  @RequirePermission('report.read')
  report(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ExperienceReportQuery)) query: ExperienceReportQuery,
  ): Promise<ExperienceReport> {
    return this.reports.report(ctx.scope, query);
  }
}
