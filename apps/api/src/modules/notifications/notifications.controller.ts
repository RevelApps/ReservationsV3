import { Body, Controller, Delete, Get, Inject, Param, Put, Query } from '@nestjs/common';
import {
  NotificationLocale,
  type NotificationLog,
  NotificationLogQuery,
  type NotificationTemplate,
  NotificationTemplateKey,
  type NotificationTemplateList,
  UpdateNotificationTemplateRequest,
} from '@guestit/contracts';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { NotificationAdminService } from './notification-admin.service';

const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/** An unknown message or language is not a resource: 404, like an id out of scope. */
function messageOf(key: string, locale: string) {
  const k = NotificationTemplateKey.safeParse(key);
  const l = NotificationLocale.safeParse(locale);
  if (!k.success || !l.success) throw ApiError.notFound();
  return { key: k.data, locale: l.data };
}

/** HQ's e-mail texts for the organisation (block B22b; DR-74 g). */
@Controller('orgs/:orgId/notification-templates')
export class OrganisationTemplatesController {
  constructor(@Inject(NotificationAdminService) private readonly admin: NotificationAdminService) {}

  @Get()
  @RequirePermission('settings.modify')
  async list(@Ctx() ctx: RequestContext): Promise<NotificationTemplateList> {
    return { items: await this.admin.templates(ctx.scope) };
  }

  @Put(':key/:locale')
  @RequirePermission('settings.modify')
  save(
    @Ctx() ctx: RequestContext,
    @Param('key') key: string,
    @Param('locale') locale: string,
    @Body(new ZodBody(UpdateNotificationTemplateRequest)) body: UpdateNotificationTemplateRequest,
  ): Promise<NotificationTemplate> {
    const m = messageOf(key, locale);
    return this.admin.saveTemplate(ctx.scope, m.key, m.locale, body, staff(ctx));
  }

  @Delete(':key/:locale')
  @RequirePermission('settings.modify')
  revert(
    @Ctx() ctx: RequestContext,
    @Param('key') key: string,
    @Param('locale') locale: string,
  ): Promise<NotificationTemplate> {
    const m = messageOf(key, locale);
    return this.admin.revertTemplate(ctx.scope, m.key, m.locale, staff(ctx));
  }
}

/** A location's e-mail texts and its notification log (block B22b; DR-74 f, g). */
@Controller('orgs/:orgId/locations/:locationId')
export class LocationNotificationsController {
  constructor(@Inject(NotificationAdminService) private readonly admin: NotificationAdminService) {}

  @Get('notification-templates')
  @RequirePermission('settings.modify')
  async list(@Ctx() ctx: RequestContext): Promise<NotificationTemplateList> {
    return { items: await this.admin.templates(ctx.scope) };
  }

  @Put('notification-templates/:key/:locale')
  @RequirePermission('settings.modify')
  save(
    @Ctx() ctx: RequestContext,
    @Param('key') key: string,
    @Param('locale') locale: string,
    @Body(new ZodBody(UpdateNotificationTemplateRequest)) body: UpdateNotificationTemplateRequest,
  ): Promise<NotificationTemplate> {
    const m = messageOf(key, locale);
    return this.admin.saveTemplate(ctx.scope, m.key, m.locale, body, staff(ctx));
  }

  @Delete('notification-templates/:key/:locale')
  @RequirePermission('settings.modify')
  revert(
    @Ctx() ctx: RequestContext,
    @Param('key') key: string,
    @Param('locale') locale: string,
  ): Promise<NotificationTemplate> {
    const m = messageOf(key, locale);
    return this.admin.revertTemplate(ctx.scope, m.key, m.locale, staff(ctx));
  }

  /** Readable by everyone who reads reservations (DR-74 f): did the guest's message go out? */
  @Get('notifications')
  @RequirePermission('reservation.read')
  log(@Ctx() ctx: RequestContext, @Query() query: Record<string, string>): Promise<NotificationLog> {
    const parsed = NotificationLogQuery.safeParse(query);
    if (!parsed.success) {
      throw ApiError.validation(
        parsed.error.issues.slice(0, 3).map((issue) => ({ field: String(issue.path[0] ?? 'query'), code: 'invalid' })),
      );
    }
    return this.admin.log(ctx.scope, parsed.data);
  }
}
