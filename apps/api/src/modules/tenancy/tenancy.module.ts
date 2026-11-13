import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DenyAllPermissionChecker, IdentityResolver, NoSessionIdentityResolver, PermissionChecker } from './access';
import { AccessGuard } from './access.guard';
import { LocationRepository } from './location.repository';
import { LocationsController } from './locations.controller';

/**
 * Tenancy (block B04): request context, access guard, scoped repositories and
 * the location routes. The identity resolver and permission checker fail
 * closed until blocks B05 and B06 bind real ones (register DR-35).
 */
@Module({
  controllers: [LocationsController],
  providers: [
    LocationRepository,
    { provide: IdentityResolver, useClass: NoSessionIdentityResolver },
    { provide: PermissionChecker, useClass: DenyAllPermissionChecker },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [LocationRepository],
})
export class TenancyModule {}
