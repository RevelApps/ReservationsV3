import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './modules/health/health.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { TenancyModule } from './modules/tenancy/tenancy.module';
import { ObservabilityModule } from './observability/observability.module';

@Module({
  imports: [ObservabilityModule, DatabaseModule, HealthModule, TenancyModule, OnboardingModule],
})
export class AppModule {}
