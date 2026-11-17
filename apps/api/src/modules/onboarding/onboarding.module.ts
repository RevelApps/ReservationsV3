import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { TenancyModule } from '../tenancy/tenancy.module';
import {
  DUPLICATE_SIGNAL_SOURCES,
  type DuplicateSignalSource,
  NameAndTownSource,
  PendingExternalRecordSource,
  OwnerEmailSource,
} from './duplicate-detection';
import { OnboardingService } from './onboarding.service';

/**
 * Onboarding (block B04): the one service that creates organisations
 * (decision B4). The Guestit Admin console (block B27a), self-registration
 * (block B28) and the external import (block B34) call it.
 */
@Module({
  imports: [TenancyModule, AuthorizationModule],
  providers: [
    NameAndTownSource,
    OwnerEmailSource,
    PendingExternalRecordSource,
    {
      provide: DUPLICATE_SIGNAL_SOURCES,
      inject: [NameAndTownSource, OwnerEmailSource, PendingExternalRecordSource],
      useFactory: (...sources: DuplicateSignalSource[]) => sources,
    },
    OnboardingService,
  ],
  exports: [OnboardingService],
})
export class OnboardingModule {}
