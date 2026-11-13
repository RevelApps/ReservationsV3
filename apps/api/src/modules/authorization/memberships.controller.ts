import { Body, Controller, Delete, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { InviteRequest, type Membership } from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { MembershipService } from './membership.service';

/**
 * Team routes (block B06; docs/api/API-CONTRACT.md § Endpoints). Inviting and
 * revoking need user.manage and a step-up (decision B2). A role or scope in a
 * body is never trusted: the body is strict, the scope comes from the path or
 * the membership, and the role is checked against the caller's own (DR-46).
 */
@Controller()
export class MembershipsController {
  constructor(@Inject(MembershipService) private readonly memberships: MembershipService) {}

  @Post('orgs/:orgId/users/invite')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('user.manage', { stepUp: true, perLocation: true })
  invite(@Ctx() ctx: RequestContext, @Body(new ZodBody(InviteRequest)) body: InviteRequest): Promise<Membership> {
    return this.memberships.invite(ctx, body);
  }

  @Delete('memberships/:membershipId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('user.manage', { stepUp: true, scopeFrom: 'membership' })
  revoke(@Ctx() ctx: RequestContext, @Param('membershipId') membershipId: string): Promise<void> {
    return this.memberships.revoke(ctx, membershipId);
  }
}
