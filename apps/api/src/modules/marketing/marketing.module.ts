import { Module } from '@nestjs/common';
import {
  marketingFromAddress,
  messagingFromEnv,
  senderDomainVerifierFor,
  smsPriceMillisFromEnv,
  smsTransportFor,
} from '@guestit/backend';
import { AuthorizationModule } from '../authorization/authorization.module';
import { PublicBookingModule } from '../public-booking/public-booking.module';
import { CampaignImageGuard, MarketingTokenGuard, PublicScopeResolver } from '../public-booking/public-scope';
import { WidgetDesignModule } from '../widget-design/widget-design.module';
import {
  MARKETING_FROM,
  MARKETING_SMS,
  type MarketingSenderConfig,
  type MarketingSmsConfig,
  SENDER_DOMAIN,
} from './marketing.config';
import {
  LocationMarketingSettingsController,
  MarketingAudiencesController,
  MarketingCampaignsController,
  MarketingImagesController,
  MarketingSettingsController,
  MarketingSmsController,
} from './marketing.controller';
import {
  PublicCampaignClickController,
  PublicCampaignImageController,
  PublicUnsubscribeController,
} from './marketing-public.controller';
import { MarketingAutomationsController } from './marketing-automations.controller';
import { MarketingAutomationsService } from './marketing-automations.service';
import { MarketingPublicService } from './marketing-public.service';
import { MarketingService } from './marketing.service';
import { MarketingSettingsService } from './marketing-settings.service';
import { MarketingSmsService } from './marketing-sms.service';

/**
 * Marketing campaigns (FEAT-026 P1; registers DR-165, DR-166, DR-175):
 * audiences, the composer, sending through the worker and the one
 * notification path, the sender settings and the public unsubscribe. The
 * default sender is MARKETING_FROM_ADDRESS (default book@guestit.nl, a
 * no-reply address); an own address is used only once the e-mail adapter
 * verified its domain. Without a messaging provider the Verify action
 * answers 503 and everything else works. P2 (DR-176): SMS campaigns through
 * the same path, with a monthly SMS budget per location; without an SMS
 * provider they cannot be scheduled or tested (409).
 */
@Module({
  // Campaign images are the location's widget image store (as gift card images, DR-174 a).
  imports: [AuthorizationModule, WidgetDesignModule, PublicBookingModule],
  controllers: [
    MarketingAudiencesController,
    MarketingCampaignsController,
    MarketingAutomationsController,
    MarketingImagesController,
    LocationMarketingSettingsController,
    MarketingSmsController,
    MarketingSettingsController,
    PublicUnsubscribeController,
    PublicCampaignClickController,
    PublicCampaignImageController,
  ],
  providers: [
    MarketingService,
    MarketingAutomationsService,
    MarketingSettingsService,
    MarketingSmsService,
    MarketingPublicService,
    PublicScopeResolver,
    MarketingTokenGuard,
    CampaignImageGuard,
    {
      provide: MARKETING_FROM,
      useFactory: (): MarketingSenderConfig => ({ fromAddress: marketingFromAddress(process.env) }),
    },
    { provide: SENDER_DOMAIN, useFactory: () => senderDomainVerifierFor(messagingFromEnv(process.env)) },
    {
      // FEAT-026 P2 (DR-176): the SMS provider's availability, the STOP capability and the price per segment.
      provide: MARKETING_SMS,
      useFactory: (): MarketingSmsConfig => {
        const transport = smsTransportFor(messagingFromEnv(process.env));
        return {
          available: transport.available,
          replyCapable: transport.replyCapable,
          priceMillis: smsPriceMillisFromEnv(process.env),
          publicBaseUrl: process.env.PUBLIC_BOOKING_BASE_URL || 'https://book.guestit.nl',
        };
      },
    },
  ],
})
export class MarketingModule {}
