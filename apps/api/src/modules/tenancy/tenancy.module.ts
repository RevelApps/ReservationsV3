import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthorizationModule } from '../authorization/authorization.module';
import { IdentityModule } from '../identity/identity.module';
import { CookieDeviceResolver, SessionIdentityResolver } from '../identity/resolvers';
import { DeviceResolver, IdentityResolver } from './access';
import { AccessGuard } from './access.guard';
import { LocationRepository } from './location.repository';
import { LocationsController } from './locations.controller';

/**
 * Tenancy (block B04): request context, access guard, scoped repositories and
 * the location routes. Identity is the session cookie (block B05); the
 * permission checker still fails closed until block B06 binds memberships and
 * roles in AuthorizationModule (registers DR-35, DR-39).
 */
@Module({
  imports: [IdentityModule, AuthorizationModule],
  controllers: [LocationsController],
  providers: [
    LocationRepository,
    { provide: IdentityResolver, useExisting: SessionIdentityResolver },
    { provide: DeviceResolver, useExisting: CookieDeviceResolver },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
  exports: [LocationRepository],
})
export class TenancyModule {}
