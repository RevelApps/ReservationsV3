import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Put } from '@nestjs/common';
import {
  StaffActiveRequest,
  type StaffList,
  type StaffMember,
  StaffPermissionsRequest,
  StaffPinRequest,
  type StaffPinResult,
  StaffRoleRequest,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { StaffPermissionsService } from './staff-permissions.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};

/**
 * Settings → Staff (FEAT-015; packages/contracts/src/authorization/staff.ts):
 * the staff of a location, their role and their permissions. Reading needs
 * user.manage at the location; a change needs it with a step-up, like inviting
 * and revoking (decision B2). Role or permissions in the body are checked
 * against the caller's own (DR-46); the scope comes from the path.
 */
@Controller('orgs/:orgId/locations/:locationId/staff')
export class StaffController {
  constructor(@Inject(StaffPermissionsService) private readonly staff: StaffPermissionsService) {}

  @Get()
  @RequirePermission('user.manage')
  list(@Ctx() ctx: RequestContext): Promise<StaffList> {
    return this.staff.list(ctx);
  }

  @Put(':membershipId/role')
  @RequirePermission('user.manage', { stepUp: true })
  role(
    @Ctx() ctx: RequestContext,
    @Param('membershipId') membershipId: string,
    @Body(new ZodBody(StaffRoleRequest)) body: StaffRoleRequest,
  ): Promise<StaffMember> {
    return this.staff.setRole(ctx, idOf(membershipId), body);
  }

  @Put(':membershipId/permissions')
  @RequirePermission('user.manage', { stepUp: true })
  permissions(
    @Ctx() ctx: RequestContext,
    @Param('membershipId') membershipId: string,
    @Body(new ZodBody(StaffPermissionsRequest)) body: StaffPermissionsRequest,
  ): Promise<StaffMember> {
    return this.staff.setPermissions(ctx, idOf(membershipId), body);
  }

  // FEAT-024 P11 (DR-161 ah): access at the location off or on.
  @Put(':membershipId/active')
  @RequirePermission('user.manage', { stepUp: true })
  active(
    @Ctx() ctx: RequestContext,
    @Param('membershipId') membershipId: string,
    @Body(new ZodBody(StaffActiveRequest)) body: StaffActiveRequest,
  ): Promise<StaffMember> {
    return this.staff.setActive(ctx, idOf(membershipId), body);
  }

  // FEAT-024 P11 (DR-161 c): a new PIN, shown once.
  @Post(':membershipId/pin')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('user.manage', { stepUp: true })
  pin(
    @Ctx() ctx: RequestContext,
    @Param('membershipId') membershipId: string,
    @Body(new ZodBody(StaffPinRequest)) body: StaffPinRequest,
  ): Promise<StaffPinResult> {
    return this.staff.newPin(ctx, idOf(membershipId), body);
  }
}
