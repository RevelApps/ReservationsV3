import { Module } from '@nestjs/common';
import { DenyAllPermissionChecker, PermissionChecker } from '../tenancy/access';
import { MembershipLookup, NoMembershipLookup } from './membership-lookup';

/**
 * The authorization seams (registers DR-35, DR-39): permissions and
 * memberships. Both fail closed until block B06 binds memberships, roles and
 * the permission matrix here. Tenancy (the access guard) and identity (device
 * trust, PIN switching) import this module.
 */
@Module({
  providers: [
    { provide: PermissionChecker, useClass: DenyAllPermissionChecker },
    { provide: MembershipLookup, useClass: NoMembershipLookup },
  ],
  exports: [PermissionChecker, MembershipLookup],
})
export class AuthorizationModule {}
