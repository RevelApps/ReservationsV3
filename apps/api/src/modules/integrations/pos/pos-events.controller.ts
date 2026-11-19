import { Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, type RawBodyRequest, Req } from '@nestjs/common';
import { POS_SIGNATURE_HEADER, POS_TIMESTAMP_HEADER, type PosEventList, type PosEventResult } from '@guestit/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { ApiError } from '../../../common/api-error';
import { Public, RequirePermission } from '../../tenancy/access';
import { Ctx, type RequestContext } from '../../tenancy/request-context';
import { PosEventsService } from './pos-events.service';

const Uuid = z.uuid();

/**
 * The POS walk-in intake (block B35; DR-99 b): no session — the connection's
 * signature authenticates the request, and the connection decides the
 * organisation and location. Every processed event answers `200` with its
 * result (also `refused` and `rejected`: the POS should not resend those);
 * a repeated delivery gets the same answer.
 */
@Controller('integrations/pos')
@Public()
export class PosIntakeController {
  constructor(@Inject(PosEventsService) private readonly events: PosEventsService) {}

  @Post(':connectionId/events')
  @HttpCode(HttpStatus.OK)
  receive(
    @Param('connectionId') connectionId: string,
    @Req() request: RawBodyRequest<Request>,
  ): Promise<PosEventResult> {
    if (!Uuid.safeParse(connectionId).success) throw ApiError.notFound();
    return this.events.receive({
      connectionId,
      timestamp: request.header(POS_TIMESTAMP_HEADER),
      signature: request.header(POS_SIGNATURE_HEADER),
      rawBody: request.rawBody?.toString('utf8') ?? '',
      body: request.body as unknown,
    });
  }
}

/** The location's POS event log (block B35): what arrived and what became of it. */
@Controller('orgs/:orgId/locations/:locationId/pos-events')
export class PosEventsController {
  constructor(@Inject(PosEventsService) private readonly events: PosEventsService) {}

  @Get()
  @RequirePermission('integration.manage')
  async list(@Ctx() ctx: RequestContext): Promise<PosEventList> {
    return { items: await this.events.list(ctx.scope) };
  }
}
