import { Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import type { SetupSteps } from '@guestit/contracts';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { SetupService } from './setup.service';

/** The five setup steps (FEAT-024 P10; register DR-161 ad): settings.modify. */
@Controller('orgs/:orgId/locations/:locationId/setup-steps')
export class SetupController {
  constructor(@Inject(SetupService) private readonly setup: SetupService) {}

  @Get()
  @RequirePermission('settings.modify')
  list(@Ctx() ctx: RequestContext): Promise<SetupSteps> {
    return this.setup.list(ctx.scope);
  }

  @Post(':step/done')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('settings.modify')
  mark(@Ctx() ctx: RequestContext, @Param('step') step: string): Promise<SetupSteps> {
    return this.setup.mark(ctx.scope, step, { actorType: 'staff', actorId: ctx.userId });
  }
}
