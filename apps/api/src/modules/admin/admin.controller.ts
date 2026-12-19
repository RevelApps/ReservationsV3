import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import {
  type AdminFailedImportList,
  type AdminImportTemplateList,
  AdminImportUsageQuery,
  type AdminImportUsageList,
  type ImportAiSetting,
  UpdateImportAiSettingRequest,
  type AdminLocationList,
  type AdminOrganisationList,
  type AdminPosConnectionList,
  CloseExternalLinkRequest,
  ConvertTrialRequest,
  type AdminOrganisation,
  type ExternalLink,
  type ExternalLinkList,
  ProposeExternalLinkRequest,
  VerifyExternalLinkRequest,
  CreateAdminOrganisationRequest,
  type CreatedAdminOrganisation,
  CreateOrganisationFromExternalRequest,
  ExternalRecordSearchQuery,
  type ExternalRecordList,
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
import { AdminImportsService } from './admin-imports.service';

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
  constructor(
    @Inject(AdminService) private readonly admin: AdminService,
    @Inject(AdminImportsService) private readonly imports: AdminImportsService,
  ) {}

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

  @Post('organisations/:orgId/convert')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('trial.convert', { platform: true, stepUp: true })
  convert(
    @Auth() auth: AuthContext,
    @Param('orgId') orgId: string,
    @Body(new ZodBody(ConvertTrialRequest)) body: ConvertTrialRequest,
  ): Promise<AdminOrganisation> {
    return this.admin.convertTrial(auth.userId, idOf(orgId), body);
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

  // Block B27b: link verification and POS connections (ADM-002, ADM-003; register DR-79 c).

  @Get('locations')
  @RequirePermission('organisation.read', { platform: true })
  async locations(): Promise<AdminLocationList> {
    return { items: await this.admin.locations() };
  }

  @Get('external-links')
  @RequirePermission('external_link.verify', { platform: true })
  async externalLinks(): Promise<ExternalLinkList> {
    return { items: await this.admin.externalLinks(), syncEnabled: this.admin.externalSyncEnabled };
  }

  // Block B34: the external restaurant data adapter (EXT-001..003; decision B4; DR-98).

  @Get('external-records')
  @RequirePermission('external_link.verify', { platform: true })
  async externalRecords(@Query() query: Record<string, unknown>): Promise<ExternalRecordList> {
    const parsed = ExternalRecordSearchQuery.safeParse(query);
    if (!parsed.success) throw ApiError.validation([{ field: 'q', code: 'invalid' }]);
    return { items: await this.admin.searchExternalRecords(parsed.data.q) };
  }

  @Post('organisations/from-external')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('organisation.create', { platform: true, stepUp: true })
  createFromExternal(
    @Auth() auth: AuthContext,
    @Body(new ZodBody(CreateOrganisationFromExternalRequest)) body: CreateOrganisationFromExternalRequest,
  ): Promise<CreatedAdminOrganisation> {
    return this.admin.createOrganisationFromExternal(auth.userId, body);
  }

  @Post('external-links')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('external_link.verify', { platform: true, stepUp: true })
  propose(
    @Auth() auth: AuthContext,
    @Body(new ZodBody(ProposeExternalLinkRequest)) body: ProposeExternalLinkRequest,
  ): Promise<ExternalLink> {
    return this.admin.proposeExternalLink(auth.userId, body);
  }

  @Post('external-links/:externalLinkId/verify')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('external_link.verify', { platform: true, stepUp: true })
  verify(
    @Auth() auth: AuthContext,
    @Param('externalLinkId') id: string,
    @Body(new ZodBody(VerifyExternalLinkRequest)) body: VerifyExternalLinkRequest,
  ): Promise<ExternalLink> {
    return this.admin.decideExternalLink(auth.userId, idOf(id), 'verify', body);
  }

  @Post('external-links/:externalLinkId/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('external_link.verify', { platform: true, stepUp: true })
  reject(
    @Auth() auth: AuthContext,
    @Param('externalLinkId') id: string,
    @Body(new ZodBody(CloseExternalLinkRequest)) body: CloseExternalLinkRequest,
  ): Promise<ExternalLink> {
    return this.admin.decideExternalLink(auth.userId, idOf(id), 'reject', body);
  }

  @Post('external-links/:externalLinkId/unlink')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('external_link.verify', { platform: true, stepUp: true })
  unlink(
    @Auth() auth: AuthContext,
    @Param('externalLinkId') id: string,
    @Body(new ZodBody(CloseExternalLinkRequest)) body: CloseExternalLinkRequest,
  ): Promise<ExternalLink> {
    return this.admin.decideExternalLink(auth.userId, idOf(id), 'unlink', body);
  }

  // FEAT-027 part 7: the AI import — usage and cost, failed imports, templates, the kill switch.
  // import.execute on a platform grant: platform_admin only (support has no import data).

  @Get('imports/usage')
  @RequirePermission('import.execute', { platform: true })
  importUsage(@Query() query: Record<string, unknown>): Promise<AdminImportUsageList> {
    const parsed = AdminImportUsageQuery.safeParse(query);
    if (!parsed.success) throw ApiError.validation([{ field: 'days', code: 'invalid' }]);
    return this.imports.usage(parsed.data.days);
  }

  @Get('imports/failed')
  @RequirePermission('import.execute', { platform: true })
  async failedImports(): Promise<AdminFailedImportList> {
    return { items: await this.imports.failed() };
  }

  @Get('imports/templates')
  @RequirePermission('import.execute', { platform: true })
  async importTemplates(): Promise<AdminImportTemplateList> {
    return { items: await this.imports.templates() };
  }

  @Get('imports/settings')
  @RequirePermission('import.execute', { platform: true })
  importSetting(): Promise<ImportAiSetting> {
    return this.imports.setting();
  }

  @Put('imports/settings')
  @RequirePermission('import.execute', { platform: true, stepUp: true })
  updateImportSetting(
    @Auth() auth: AuthContext,
    @Body(new ZodBody(UpdateImportAiSettingRequest)) body: UpdateImportAiSettingRequest,
  ): Promise<ImportAiSetting> {
    return this.imports.updateSetting(auth.userId, body);
  }

  @Get('pos-connections')
  @RequirePermission('integration.manage', { platform: true })
  async posConnections(): Promise<AdminPosConnectionList> {
    return { items: await this.admin.posConnections() };
  }
}
