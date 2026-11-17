import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import {
  type AdminOrganisationList,
  CreateAdminOrganisationRequest,
  type CreatedAdminOrganisation,
  OpenSupportAccessRequest,
  type SupportAccess,
  type SupportAccessList,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Auth, type AuthContext } from '../tenancy/request-context';
import { AdminService } from './admin.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};

/**
 * The Guestit Admin console (block B27a; packages/contracts/src/admin/admin.ts;
 * register DR-79). Platform routes: only a platform grant counts (none 404,
 * without the permission 403); every write needs step-up.
 */
@Controller('admin')
export class AdminController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get('organisations')
  @RequirePermission('organisation.read', { platform: true })
  async organisations(): Promise<AdminOrganisationList> {
    return { items: await this.admin.organisations() };
  }

  @Post('organisations')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('organisation.create', { platform: true, stepUp: true })
  create(
    @Auth() auth: AuthContext,
    @Body(new ZodBody(CreateAdminOrganisationRequest)) body: CreateAdminOrganisationRequest,
  ): Promise<CreatedAdminOrganisation> {
    return this.admin.createOrganisation(auth.userId, body);
  }

  @Get('support-access/mine')
  @RequirePermission('support.access', { platform: true })
  async mine(@Auth() auth: AuthContext): Promise<SupportAccessList> {
    return { items: await this.admin.supportAccess(auth.userId) };
  }

  @Get('support-access')
  @RequirePermission('support.manage', { platform: true })
  async all(): Promise<SupportAccessList> {
    return { items: await this.admin.supportAccess(null) };
  }

  @Post('support-access')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('support.access', { platform: true, stepUp: true })
  open(
    @Auth() auth: AuthContext,
    @Body(new ZodBody(OpenSupportAccessRequest)) body: OpenSupportAccessRequest,
  ): Promise<SupportAccess> {
    return this.admin.openSupportAccess(auth.userId, body);
  }

  @Post('support-access/:supportAccessId/end')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.access', { platform: true, stepUp: true })
  end(@Auth() auth: AuthContext, @Param('supportAccessId') id: string): Promise<SupportAccess> {
    return this.admin.endSupportAccess(auth.userId, idOf(id), 'end');
  }

  @Post('support-access/:supportAccessId/revoke')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.manage', { platform: true, stepUp: true })
  revoke(@Auth() auth: AuthContext, @Param('supportAccessId') id: string): Promise<SupportAccess> {
    return this.admin.endSupportAccess(auth.userId, idOf(id), 'revoke');
  }
}
