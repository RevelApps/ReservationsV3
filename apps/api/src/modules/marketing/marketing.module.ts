import { Module } from '@nestjs/common';
import { marketingFromAddress, messagingFromEnv, senderDomainVerifierFor } from '@guestit/backend';
import { AuthorizationModule } from '../authorization/authorization.module';
import { PublicBookingModule } from '../public-booking/public-booking.module';
import { CampaignImageGuard, MarketingTokenGuard, PublicScopeResolver } from '../public-booking/public-scope';
import { WidgetDesignModule } from '../widget-design/widget-design.module';
import { MARKETING_FROM, type MarketingSenderConfig, SENDER_DOMAIN } from './marketing.config';
import {
  LocationMarketingSettingsController,
  MarketingAudiencesController,
  MarketingCampaignsController,
  MarketingImagesController,
  MarketingSettingsController,
} from './marketing.controller';
import {
  PublicCampaignClickController,
  PublicCampaignImageController,
  PublicUnsubscribeController,
} from './marketing-public.controller';
import { MarketingPublicService } from './marketing-public.service';
import { MarketingService } from './marketing.service';
import { MarketingSettingsService } from './marketing-settings.service';

/**
 * Marketing campaigns (FEAT-026 P1; registers DR-165, DR-166, DR-175):
 * audiences, the composer, sending through the worker and the one
 * notification path, the sender settings and the public unsubscribe. The
 * default sender is MARKETING_FROM_ADDRESS (default book@guestit.nl, a
 * no-reply address); an own address is used only once the e-mail adapter
 * verified its domain. Without a messaging provider the Verify action
 * answers 503 and everything else works.
 */
@Module({
  // Campaign images are the location's widget image store (as gift card images, DR-174 a).
  imports: [AuthorizationModule, WidgetDesignModule, PublicBookingModule],
  controllers: [
    MarketingAudiencesController,
    MarketingCampaignsController,
    MarketingImagesController,
    LocationMarketingSettingsController,
    MarketingSettingsController,
    PublicUnsubscribeController,
    PublicCampaignClickController,
    PublicCampaignImageController,
  ],
  providers: [
    MarketingService,
    MarketingSettingsService,
    MarketingPublicService,
    PublicScopeResolver,
    MarketingTokenGuard,
    CampaignImageGuard,
    {
      provide: MARKETING_FROM,
      useFactory: (): MarketingSenderConfig => ({ fromAddress: marketingFromAddress(process.env) }),
    },
    { provide: SENDER_DOMAIN, useFactory: () => senderDomainVerifierFor(messagingFromEnv(process.env)) },
  ],
})
export class MarketingModule {}
