import { Controller, Get, Inject, Query } from '@nestjs/common';
import { AuditQuery, type AuditPage } from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { AuditSearch } from './audit-search';

/** GET /orgs/:orgId/audit (block B07; AUDIT-002; packages/contracts/src/audit/audit.ts). */
@Controller('orgs/:orgId/audit')
export class AuditController {
  constructor(@Inject(AuditSearch) private readonly audit: AuditSearch) {}

  @Get()
  @RequirePermission('audit.read', { perLocation: true })
  search(@Ctx() ctx: RequestContext, @Query(new ZodBody(AuditQuery)) query: AuditQuery): Promise<AuditPage> {
    return this.audit.search(ctx.scope.organisationId, ctx.reach, query);
  }
}
