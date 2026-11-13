import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { TenancyModule } from '../tenancy/tenancy.module';
import {
  DUPLICATE_SIGNAL_SOURCES,
  type DuplicateSignalSource,
  NameAndTownSource,
  PendingExternalRecordSource,
  PendingOwnerEmailSource,
} from './duplicate-detection';
import { OnboardingService } from './onboarding.service';

/**
 * Onboarding (block B04): the one service that creates organisations
 * (decision B4). No HTTP route yet — the Guestit Admin console (block B27),
 * self-registration (block B28) and the external import (block B34) call it.
 */
@Module({
  imports: [TenancyModule, AuthorizationModule],
  providers: [
    NameAndTownSource,
    PendingOwnerEmailSource,
    PendingExternalRecordSource,
    {
      provide: DUPLICATE_SIGNAL_SOURCES,
      inject: [NameAndTownSource, PendingOwnerEmailSource, PendingExternalRecordSource],
      useFactory: (...sources: DuplicateSignalSource[]) => sources,
    },
    OnboardingService,
  ],
  exports: [OnboardingService],
})
export class OnboardingModule {}
