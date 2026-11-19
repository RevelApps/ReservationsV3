import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import {
  CreatePosConnectionRequest,
  IssuePosSecretRequest,
  type IssuedPosSecret,
  type PosConnection,
  type PosConnectionList,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { PosConnectionsService } from './pos-connections.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};

/**
 * A location's POS connection records (block B27b; ADM-003; decision T9;
 * packages/contracts/src/admin/admin.ts). integration.manage: the
 * restaurant's managers, or a Guestit Admin for a provider without
 * self-service. Changes need step-up.
 */
@Controller('orgs/:orgId/locations/:locationId/pos-connections')
export class PosConnectionsController {
  constructor(@Inject(PosConnectionsService) private readonly connections: PosConnectionsService) {}

  @Get()
  @RequirePermission('integration.manage')
  async list(@Ctx() ctx: RequestContext): Promise<PosConnectionList> {
    return { items: await this.connections.list(ctx.scope) };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('integration.manage', { stepUp: true })
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreatePosConnectionRequest)) body: CreatePosConnectionRequest,
  ): Promise<PosConnection> {
    return this.connections.create(ctx.scope, ctx.userId, body);
  }

  /** Block B35: a new signing secret for the POS, shown once (DR-99 b). */
  @Post(':posConnectionId/secret')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('integration.manage', { stepUp: true })
  issueSecret(
    @Ctx() ctx: RequestContext,
    @Param('posConnectionId') id: string,
    @Body(new ZodBody(IssuePosSecretRequest)) body: IssuePosSecretRequest,
  ): Promise<IssuedPosSecret> {
    return this.connections.issueSecret(ctx.scope, ctx.userId, idOf(id), body.version);
  }

  @Delete(':posConnectionId')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('integration.manage', { stepUp: true })
  remove(@Ctx() ctx: RequestContext, @Param('posConnectionId') id: string): Promise<PosConnection> {
    return this.connections.remove(ctx.scope, ctx.userId, idOf(id));
  }
}
