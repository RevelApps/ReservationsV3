import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, Put } from '@nestjs/common';
import { CreateLocationRequest, type Location, type LocationList, UpdateLocationRequest } from '@guestit/contracts';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from './access';
import { LocationRepository } from './location.repository';
import { Ctx, type RequestContext } from './request-context';

/**
 * Location routes (block B04; packages/contracts/src/tenancy/location.ts).
 * Scope comes only from the path through the request context; the AccessGuard
 * has authorized it before any lookup. A location of another organisation
 * is invisible (row-level security and the repository filter) and answers 404.
 * Every change is audited with the signed-in user as actor (block B07; DR-35).
 */
@Controller('orgs/:orgId/locations')
export class LocationsController {
  constructor(@Inject(LocationRepository) private readonly locations: LocationRepository) {}

  @Get()
  @RequirePermission('location.read', { perLocation: true })
  async list(@Ctx() ctx: RequestContext): Promise<LocationList> {
    // Each user sees only the locations in their scope (register DR-36).
    const items = await this.locations.list(ctx.scope);
    return { items: ctx.reach === 'all' ? items : items.filter((location) => ctx.reach.includes(location.id)) };
  }

  @Get(':locationId')
  @RequirePermission('location.read')
  async get(@Ctx() ctx: RequestContext): Promise<Location> {
    const location = await this.locations.find(ctx.scope, locationIdOf(ctx));
    if (!location) throw ApiError.notFound();
    return location;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('location.manage')
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(CreateLocationRequest)) body: CreateLocationRequest,
  ): Promise<Location> {
    return this.locations.create(ctx.scope, body, { actorType: 'staff', actorId: ctx.userId });
  }

  @Put(':locationId')
  @RequirePermission('location.manage')
  async update(
    @Ctx() ctx: RequestContext,
    @Body(new ZodBody(UpdateLocationRequest)) body: UpdateLocationRequest,
  ): Promise<Location> {
    const { version, ...fields } = body;
    const outcome = await this.locations.update(ctx.scope, locationIdOf(ctx), fields, version, {
      actorType: 'staff',
      actorId: ctx.userId,
    });
    if (outcome.kind === 'not_found') throw ApiError.notFound();
    if (outcome.kind === 'stale') {
      throw ApiError.conflict('STALE_VERSION', 'The location was changed by someone else; reload and try again.');
    }
    return outcome.location;
  }
}

function locationIdOf(ctx: RequestContext): string {
  // The guard put :locationId into the scope after checking it is a UUID.
  if (!ctx.scope.locationId) throw new Error('route without :locationId');
  return ctx.scope.locationId;
}
