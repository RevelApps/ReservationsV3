import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import {
  CreateServiceExceptionRequest,
  CreateServiceRequest,
  type DaySummaryList,
  DaySummaryQuery,
  type OperationalDay,
  OperationalDayQuery,
  type Service,
  type ServiceException,
  type ServiceExceptionList,
  ServiceExceptionQuery,
  type ServiceList,
  ServiceListQuery,
  type ServiceSettings,
  UpdateServiceExceptionRequest,
  UpdateServiceRequest,
  UpdateServiceSettingsRequest,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { ServicesRepository } from './services.repository';

const Uuid = z.uuid();

/** A record id from the path; anything that is not a UUID is unknown → 404. */
function idOf(value: string): string {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
}

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * Service routes of one location (block B09; packages/contracts/src/services/service.ts).
 * Configuration needs settings.modify at the location; the operational day
 * needs reservation.read. A location outside the caller's scope answers 404.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class ServicesController {
  constructor(@Inject(ServicesRepository) private readonly services: ServicesRepository) {}

  @Get('services')
  @RequirePermission('settings.modify')
  async list(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ServiceListQuery)) query: ServiceListQuery,
  ): Promise<ServiceList> {
    return { items: await this.services.listServices(ctx.scope, query.includeArchived ?? false) };
  }

  @Post('services')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateServiceRequest)) body: CreateServiceRequest,
  ): Promise<Service> {
    return this.services.createService(ctx.scope, body, staff(ctx));
  }

  @Put('services/:serviceId')
  @RequirePermission('settings.modify')
  update(
    @Ctx() ctx: RequestContext,
    @Param('serviceId') serviceId: string,
    @Body(new ZodBody(UpdateServiceRequest)) body: UpdateServiceRequest,
  ): Promise<Service> {
    return this.services.updateService(ctx.scope, idOf(serviceId), body, staff(ctx));
  }

  @Get('service-exceptions')
  @RequirePermission('settings.modify')
  async listExceptions(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ServiceExceptionQuery)) query: ServiceExceptionQuery,
  ): Promise<ServiceExceptionList> {
    return { items: await this.services.listExceptions(ctx.scope, query) };
  }

  @Post('service-exceptions')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  createException(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateServiceExceptionRequest)) body: CreateServiceExceptionRequest,
  ): Promise<ServiceException> {
    return this.services.createException(ctx.scope, body, staff(ctx));
  }

  @Put('service-exceptions/:exceptionId')
  @RequirePermission('settings.modify')
  updateException(
    @Ctx() ctx: RequestContext,
    @Param('exceptionId') exceptionId: string,
    @Body(new ZodBody(UpdateServiceExceptionRequest)) body: UpdateServiceExceptionRequest,
  ): Promise<ServiceException> {
    return this.services.updateException(ctx.scope, idOf(exceptionId), body, staff(ctx));
  }

  @Get('service-settings')
  @RequirePermission('settings.modify')
  getSettings(@Ctx() ctx: RequestContext): Promise<ServiceSettings> {
    return this.services.getSettings(ctx.scope);
  }

  @Put('service-settings')
  @RequirePermission('settings.modify')
  updateSettings(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateServiceSettingsRequest)) body: UpdateServiceSettingsRequest,
  ): Promise<ServiceSettings> {
    return this.services.updateSettings(ctx.scope, body, staff(ctx));
  }

  /** FEAT-024 P3: the figures per day of the Week and Month views (reservation.read, as the operational day). */
  @Get('day-summary')
  @RequirePermission('reservation.read')
  daySummary(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(DaySummaryQuery)) query: DaySummaryQuery,
  ): Promise<DaySummaryList> {
    return this.services.daySummary(ctx.scope, query.from, query.to);
  }

  @Get('operational-day')
  @RequirePermission('reservation.read')
  operationalDay(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(OperationalDayQuery)) query: OperationalDayQuery,
  ): Promise<OperationalDay> {
    return this.services.operationalDay(ctx.scope, query.businessDate);
  }
}
