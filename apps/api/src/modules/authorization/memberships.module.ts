import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { AuthorizationModule } from './authorization.module';
import { InvitationService } from './invitation.service';
import { InvitationsController } from './invitations.controller';
import { MembershipService } from './membership.service';
import { MembershipsController } from './memberships.controller';
import { StaffPermissionsService } from './staff-permissions.service';
import { StaffController } from './staff.controller';

/**
 * Team management (block B06): invitations, acceptance and revocation. Kept
 * apart from AuthorizationModule because it uses identity's sessions, hashing
 * and link tokens, while identity itself uses the authorization checks.
 * FEAT-015 adds the staff of a location with per-person permissions.
 */
@Module({
  imports: [IdentityModule, AuthorizationModule],
  controllers: [MembershipsController, InvitationsController, StaffController],
  providers: [MembershipService, InvitationService, StaffPermissionsService],
  exports: [MembershipService, InvitationService],
})
export class MembershipsModule {}
