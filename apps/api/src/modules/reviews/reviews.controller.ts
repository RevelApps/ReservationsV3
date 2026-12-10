import { Body, Controller, Get, Inject, Param, Put } from '@nestjs/common';
import { ReplyReviewRequest, type Review, type ReviewList } from '@guestit/contracts';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { assetIdOf } from '../widget-design/widget-assets.controller';
import { ReviewsService } from './reviews.service';

/** Guest reviews (FEAT-024 P10; register DR-161 af): read with guest.read, replied with guest.modify. */
@Controller('orgs/:orgId/locations/:locationId/reviews')
export class ReviewsController {
  constructor(@Inject(ReviewsService) private readonly reviews: ReviewsService) {}

  @Get()
  @RequirePermission('guest.read')
  list(@Ctx() ctx: RequestContext): Promise<ReviewList> {
    return this.reviews.list(ctx.scope);
  }

  @Put(':reviewId/reply')
  @RequirePermission('guest.modify')
  reply(
    @Ctx() ctx: RequestContext,
    @Param('reviewId') reviewId: string,
    @Body(new ZodBody(ReplyReviewRequest)) body: ReplyReviewRequest,
  ): Promise<Review> {
    return this.reviews.reply(ctx.scope, assetIdOf(reviewId), body, { actorType: 'staff', actorId: ctx.userId });
  }
}
