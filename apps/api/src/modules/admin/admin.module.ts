import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { ExternalRestaurantModule } from '../integrations/external-restaurant/external-restaurant.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminImportsService } from './admin-imports.service';

/** The Guestit Admin console (block B27a; ADM-001; register DR-79). */
@Module({
  imports: [AuthorizationModule, OnboardingModule, ExternalRestaurantModule],
  controllers: [AdminController],
  providers: [AdminService, AdminImportsService],
})
export class AdminModule {}
