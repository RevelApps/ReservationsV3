import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

/** The Guestit Admin console (block B27a; ADM-001; register DR-79). */
@Module({
  imports: [AuthorizationModule, OnboardingModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
