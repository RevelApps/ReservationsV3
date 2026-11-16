import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { CatalogueService } from './catalogue.service';
import { LocationSettingsController, OrganisationSettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

/**
 * Settings and configuration inheritance (block B22a; registers DR-72,
 * DR-73): HQ defaults, location settings, offers, phases and attribute
 * catalogues. The effective values are resolved in settings-records.ts and
 * offers are checked in offer-records.ts, for every module that reads them.
 */
@Module({
  imports: [AuthorizationModule],
  controllers: [OrganisationSettingsController, LocationSettingsController],
  providers: [SettingsService, CatalogueService],
})
export class SettingsModule {}
