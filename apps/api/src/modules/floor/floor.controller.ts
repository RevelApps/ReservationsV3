import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import {
  type Combination,
  type CombinationList,
  CreateCombinationRequest,
  CreateTableBlockRequest,
  CreateTableRequest,
  CreateZoneRequest,
  ReorderZonesRequest,
  type Floor,
  FloorListQuery,
  FloorQuery,
  type Table,
  type TableBlock,
  type TableBlockList,
  TableBlockQuery,
  type TableList,
  UpdateCombinationRequest,
  UpdateTableBlockRequest,
  UpdateTableRequest,
  UpdateZoneOverbookingRequest,
  UpdateZoneRequest,
  type Zone,
  type ZoneList,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { FloorRepository } from './floor.repository';

const Uuid = z.uuid();

/** A record id from the path; anything that is not a UUID is unknown → 404. */
function idOf(value: string): string {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
}

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

const ZoneListQuery = z.strictObject({ includeArchived: FloorListQuery.shape.includeArchived });

/**
 * Floor routes of one location (block B10; packages/contracts/src/floor/floor.ts).
 * Configuration needs settings.modify; the overbooking margin capacity.modify
 * (register DR-56); the floor model reservation.read. A location outside the
 * caller's scope answers 404.
 */
@Controller('orgs/:orgId/locations/:locationId')
export class FloorController {
  constructor(@Inject(FloorRepository) private readonly floor: FloorRepository) {}

  // ---- zones ----

  @Get('zones')
  @RequirePermission('settings.modify')
  async listZones(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ZoneListQuery)) query: z.infer<typeof ZoneListQuery>,
  ): Promise<ZoneList> {
    return { items: await this.floor.listZones(ctx.scope, query.includeArchived ?? false) };
  }

  @Post('zones')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  createZone(@Ctx() ctx: RequestContext, @Body(new ZodBody(CreateZoneRequest)) body: CreateZoneRequest): Promise<Zone> {
    return this.floor.createZone(ctx.scope, body, staff(ctx));
  }

  /** FEAT-013 item 2: the order every screen lists the zones in (before `zones/:zoneId`). */
  @Put('zones/order')
  @RequirePermission('settings.modify')
  async reorderZones(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(ReorderZonesRequest)) body: ReorderZonesRequest,
  ): Promise<ZoneList> {
    return { items: await this.floor.reorderZones(ctx.scope, body.ids, staff(ctx)) };
  }

  @Put('zones/:zoneId')
  @RequirePermission('settings.modify')
  updateZone(
    @Ctx() ctx: RequestContext,
    @Param('zoneId') zoneId: string,
    @Body(new ZodBody(UpdateZoneRequest)) body: UpdateZoneRequest,
  ): Promise<Zone> {
    return this.floor.updateZone(ctx.scope, idOf(zoneId), body, staff(ctx));
  }

  @Put('zones/:zoneId/overbooking')
  @RequirePermission('capacity.modify')
  updateOverbooking(
    @Ctx() ctx: RequestContext,
    @Param('zoneId') zoneId: string,
    @Body(new ZodBody(UpdateZoneOverbookingRequest)) body: UpdateZoneOverbookingRequest,
  ): Promise<Zone> {
    return this.floor.updateOverbooking(ctx.scope, idOf(zoneId), body, staff(ctx));
  }

  @Delete('zones/:zoneId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  deleteZone(@Ctx() ctx: RequestContext, @Param('zoneId') zoneId: string): Promise<void> {
    return this.floor.deleteZone(ctx.scope, idOf(zoneId), staff(ctx));
  }

  // ---- tables ----

  @Get('tables')
  @RequirePermission('settings.modify')
  async listTables(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(FloorListQuery)) query: FloorListQuery,
  ): Promise<TableList> {
    return { items: await this.floor.listTables(ctx.scope, query) };
  }

  @Post('tables')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  createTable(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateTableRequest)) body: CreateTableRequest,
  ): Promise<Table> {
    return this.floor.createTable(ctx.scope, body, staff(ctx));
  }

  @Put('tables/:tableId')
  @RequirePermission('settings.modify')
  updateTable(
    @Ctx() ctx: RequestContext,
    @Param('tableId') tableId: string,
    @Body(new ZodBody(UpdateTableRequest)) body: UpdateTableRequest,
  ): Promise<Table> {
    return this.floor.updateTable(ctx.scope, idOf(tableId), body, staff(ctx));
  }

  @Delete('tables/:tableId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  deleteTable(@Ctx() ctx: RequestContext, @Param('tableId') tableId: string): Promise<void> {
    return this.floor.deleteTable(ctx.scope, idOf(tableId), staff(ctx));
  }

  // ---- combinations ----

  @Get('table-combinations')
  @RequirePermission('settings.modify')
  async listCombinations(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(FloorListQuery)) query: FloorListQuery,
  ): Promise<CombinationList> {
    return { items: await this.floor.listCombinations(ctx.scope, query) };
  }

  @Post('table-combinations')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  createCombination(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateCombinationRequest)) body: CreateCombinationRequest,
  ): Promise<Combination> {
    return this.floor.createCombination(ctx.scope, body, staff(ctx));
  }

  @Put('table-combinations/:combinationId')
  @RequirePermission('settings.modify')
  updateCombination(
    @Ctx() ctx: RequestContext,
    @Param('combinationId') combinationId: string,
    @Body(new ZodBody(UpdateCombinationRequest)) body: UpdateCombinationRequest,
  ): Promise<Combination> {
    return this.floor.updateCombination(ctx.scope, idOf(combinationId), body, staff(ctx));
  }

  @Delete('table-combinations/:combinationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  deleteCombination(@Ctx() ctx: RequestContext, @Param('combinationId') combinationId: string): Promise<void> {
    return this.floor.deleteCombination(ctx.scope, idOf(combinationId), staff(ctx));
  }

  // ---- table blocks ----

  @Get('table-blocks')
  @RequirePermission('settings.modify')
  async listBlocks(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(TableBlockQuery)) query: TableBlockQuery,
  ): Promise<TableBlockList> {
    return { items: await this.floor.listBlocks(ctx.scope, query) };
  }

  @Post('table-blocks')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  createBlock(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateTableBlockRequest)) body: CreateTableBlockRequest,
  ): Promise<TableBlock> {
    return this.floor.createBlock(ctx.scope, body, staff(ctx));
  }

  @Put('table-blocks/:blockId')
  @RequirePermission('settings.modify')
  updateBlock(
    @Ctx() ctx: RequestContext,
    @Param('blockId') blockId: string,
    @Body(new ZodBody(UpdateTableBlockRequest)) body: UpdateTableBlockRequest,
  ): Promise<TableBlock> {
    return this.floor.updateBlock(ctx.scope, idOf(blockId), body, staff(ctx));
  }

  @Delete('table-blocks/:blockId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  deleteBlock(@Ctx() ctx: RequestContext, @Param('blockId') blockId: string): Promise<void> {
    return this.floor.deleteBlock(ctx.scope, idOf(blockId), staff(ctx));
  }

  // ---- the floor model ----

  @Get('floor')
  @RequirePermission('reservation.read')
  getFloor(@Ctx() ctx: RequestContext, @Query(new ZodBody(FloorQuery)) query: FloorQuery): Promise<Floor> {
    return this.floor.floor(ctx.scope, query);
  }
}
