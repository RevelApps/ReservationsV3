import { Controller, Get, Inject, Query } from '@nestjs/common';
import { PredictionQuery, type Predictions } from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { PredictionService } from './predictions.service';

/** Advisory predictions of one business date (block B21b; PRED-001..004; DR-89): prediction.read. */
@Controller('orgs/:orgId/locations/:locationId')
export class PredictionsController {
  constructor(@Inject(PredictionService) private readonly predictions: PredictionService) {}

  @Get('predictions')
  @RequirePermission('prediction.read')
  forDate(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(PredictionQuery)) query: PredictionQuery,
  ): Promise<Predictions> {
    return this.predictions.forDate(ctx.scope, query);
  }
}
