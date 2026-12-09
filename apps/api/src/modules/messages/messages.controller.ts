import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { type ConversationList, type ConversationThread, ReplyRequest } from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { MessagesService } from './messages.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};
const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/**
 * Messages (FEAT-017, FEAT-014 item 7; register DR-145, DR-155): reading
 * needs guest.read, marking read too; a reply and archiving need guest.modify.
 */
@Controller('orgs/:orgId/locations/:locationId/messages')
export class MessagesController {
  constructor(@Inject(MessagesService) private readonly messages: MessagesService) {}

  @Get()
  @RequirePermission('guest.read')
  list(@Ctx() ctx: RequestContext): Promise<ConversationList> {
    return this.messages.list(ctx.scope);
  }

  @Get(':guestId')
  @RequirePermission('guest.read')
  thread(@Ctx() ctx: RequestContext, @Param('guestId') guestId: string): Promise<ConversationThread> {
    return this.messages.thread(ctx.scope, idOf(guestId));
  }

  @Post(':guestId/read')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('guest.read')
  read(@Ctx() ctx: RequestContext, @Param('guestId') guestId: string): Promise<ConversationThread> {
    return this.messages.markRead(ctx.scope, idOf(guestId), staff(ctx));
  }

  @Post(':guestId/archive')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('guest.modify')
  archive(@Ctx() ctx: RequestContext, @Param('guestId') guestId: string): Promise<void> {
    return this.messages.archive(ctx.scope, idOf(guestId), staff(ctx));
  }

  @Post(':guestId/reply')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('guest.modify')
  reply(
    @Ctx() ctx: RequestContext,
    @Param('guestId') guestId: string,
    @Body(new ZodBody(ReplyRequest)) body: ReplyRequest,
  ): Promise<ConversationThread> {
    return this.messages.reply(ctx.scope, idOf(guestId), body.body, staff(ctx));
  }
}
