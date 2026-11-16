import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import {
  CreateOfferRequest,
  CreatePhaseRequest,
  CreateTagRequest,
  type LocationSettings,
  type Offer,
  OfferStateRequest,
  type OrganisationSettings,
  type Phase,
  ReorderPhasesRequest,
  type TagDefinition,
  TagQuery,
  UpdateLocationSettingsRequest,
  UpdateOfferRequest,
  UpdateOrganisationSettingsRequest,
  UpdatePhaseRequest,
  UpdateTagRequest,
} from '@guestit/contracts';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import type { AuditActor } from '../audit/audit-writer';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { CatalogueService } from './catalogue.service';
import { SettingsService } from './settings.service';

const Uuid = z.uuid();
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw ApiError.notFound();
  return value;
};
const staff = (ctx: RequestContext): AuditActor => ({ actorType: 'staff', actorId: ctx.userId });

/** HQ settings and offers (block B22a; packages/contracts/src/settings/settings.ts): organisation scope. */
@Controller('orgs/:orgId')
export class OrganisationSettingsController {
  constructor(
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
  ) {}

  @Get('settings')
  @RequirePermission('settings.modify')
  get(@Ctx() ctx: RequestContext): Promise<OrganisationSettings> {
    return this.settings.getOrganisation(ctx.scope);
  }

  @Put('settings')
  @RequirePermission('settings.modify')
  update(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateOrganisationSettingsRequest)) body: UpdateOrganisationSettingsRequest,
  ): Promise<OrganisationSettings> {
    return this.settings.updateOrganisation(ctx.scope, body, staff(ctx));
  }

  @Get('offers')
  @RequirePermission('settings.modify')
  async offers(@Ctx() ctx: RequestContext): Promise<{ items: Offer[] }> {
    return { items: await this.catalogue.listOffers(ctx.scope) };
  }

  @Post('offers')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  createOffer(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateOfferRequest)) body: CreateOfferRequest,
  ): Promise<Offer> {
    return this.catalogue.createOffer(ctx.scope, body, staff(ctx));
  }

  @Put('offers/:offerId')
  @RequirePermission('settings.modify')
  updateOffer(
    @Ctx() ctx: RequestContext,
    @Param('offerId') offerId: string,
    @Body(new ZodBody(UpdateOfferRequest)) body: UpdateOfferRequest,
  ): Promise<Offer> {
    return this.catalogue.updateOffer(ctx.scope, idOf(offerId), body, staff(ctx));
  }

  @Delete('offers/:offerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  deleteOffer(@Ctx() ctx: RequestContext, @Param('offerId') offerId: string): Promise<void> {
    return this.catalogue.deleteOffer(ctx.scope, idOf(offerId), staff(ctx));
  }
}

/** A location's settings, offers, phases and attribute catalogues (block B22a). */
@Controller('orgs/:orgId/locations/:locationId')
export class LocationSettingsController {
  constructor(
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
  ) {}

  @Get('settings')
  @RequirePermission('settings.modify')
  get(@Ctx() ctx: RequestContext): Promise<LocationSettings> {
    return this.settings.getLocation(ctx.scope);
  }

  @Put('settings')
  @RequirePermission('settings.modify')
  update(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateLocationSettingsRequest)) body: UpdateLocationSettingsRequest,
  ): Promise<LocationSettings> {
    return this.settings.updateLocation(ctx.scope, body, staff(ctx));
  }

  @Get('offers')
  @RequirePermission('reservation.read')
  async offers(@Ctx() ctx: RequestContext): Promise<{ items: Offer[] }> {
    return { items: await this.catalogue.listOffers(ctx.scope) };
  }

  @Post('offers')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  createOffer(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateOfferRequest)) body: CreateOfferRequest,
  ): Promise<Offer> {
    return this.catalogue.createOffer(ctx.scope, body, staff(ctx));
  }

  @Put('offers/:offerId')
  @RequirePermission('settings.modify')
  updateOffer(
    @Ctx() ctx: RequestContext,
    @Param('offerId') offerId: string,
    @Body(new ZodBody(UpdateOfferRequest)) body: UpdateOfferRequest,
  ): Promise<Offer> {
    return this.catalogue.updateOffer(ctx.scope, idOf(offerId), body, staff(ctx));
  }

  @Delete('offers/:offerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  deleteOffer(@Ctx() ctx: RequestContext, @Param('offerId') offerId: string): Promise<void> {
    return this.catalogue.deleteOffer(ctx.scope, idOf(offerId), staff(ctx));
  }

  @Put('offers/:offerId/state')
  @RequirePermission('settings.modify')
  offerState(
    @Ctx() ctx: RequestContext,
    @Param('offerId') offerId: string,
    @Body(new ZodBody(OfferStateRequest)) body: OfferStateRequest,
  ): Promise<Offer> {
    return this.catalogue.setOfferState(ctx.scope, idOf(offerId), body.enabled, staff(ctx));
  }

  @Get('phases')
  @RequirePermission('reservation.read')
  async phases(@Ctx() ctx: RequestContext): Promise<{ items: Phase[] }> {
    return { items: await this.catalogue.listPhases(ctx.scope) };
  }

  @Post('phases')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  createPhase(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreatePhaseRequest)) body: CreatePhaseRequest,
  ): Promise<Phase> {
    return this.catalogue.createPhase(ctx.scope, body, staff(ctx));
  }

  @Put('phases/order')
  @RequirePermission('settings.modify')
  async reorderPhases(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(ReorderPhasesRequest)) body: ReorderPhasesRequest,
  ): Promise<{ items: Phase[] }> {
    return { items: await this.catalogue.reorderPhases(ctx.scope, body.ids, staff(ctx)) };
  }

  @Put('phases/:phaseId')
  @RequirePermission('settings.modify')
  updatePhase(
    @Ctx() ctx: RequestContext,
    @Param('phaseId') phaseId: string,
    @Body(new ZodBody(UpdatePhaseRequest)) body: UpdatePhaseRequest,
  ): Promise<Phase> {
    return this.catalogue.updatePhase(ctx.scope, idOf(phaseId), body, staff(ctx));
  }

  @Delete('phases/:phaseId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  deletePhase(@Ctx() ctx: RequestContext, @Param('phaseId') phaseId: string): Promise<void> {
    return this.catalogue.deletePhase(ctx.scope, idOf(phaseId), staff(ctx));
  }

  @Get('tags')
  @RequirePermission('reservation.read')
  async tags(@Ctx() ctx: RequestContext, @Query() query: Record<string, string>): Promise<{ items: TagDefinition[] }> {
    const parsed = TagQuery.safeParse(query);
    if (!parsed.success) throw ApiError.validation([{ field: 'kind', code: 'required' }]);
    return { items: await this.catalogue.listTags(ctx.scope, parsed.data.kind) };
  }

  @Post('tags')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('settings.modify')
  createTag(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateTagRequest)) body: CreateTagRequest,
  ): Promise<TagDefinition> {
    return this.catalogue.createTag(ctx.scope, body, staff(ctx));
  }

  @Put('tags/:tagId')
  @RequirePermission('settings.modify')
  updateTag(
    @Ctx() ctx: RequestContext,
    @Param('tagId') tagId: string,
    @Body(new ZodBody(UpdateTagRequest)) body: UpdateTagRequest,
  ): Promise<TagDefinition> {
    return this.catalogue.updateTag(ctx.scope, idOf(tagId), body, staff(ctx));
  }

  @Delete('tags/:tagId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('settings.modify')
  deleteTag(@Ctx() ctx: RequestContext, @Param('tagId') tagId: string): Promise<void> {
    return this.catalogue.deleteTag(ctx.scope, idOf(tagId), staff(ctx));
  }
}
