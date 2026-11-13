import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { AuthorizationModule } from './authorization.module';
import { InvitationService } from './invitation.service';
import { InvitationsController } from './invitations.controller';
import { MembershipService } from './membership.service';
import { MembershipsController } from './memberships.controller';

/**
 * Team management (block B06): invitations, acceptance and revocation. Kept
 * apart from AuthorizationModule because it uses identity's sessions, hashing
 * and link tokens, while identity itself uses the authorization checks.
 */
@Module({
  imports: [IdentityModule, AuthorizationModule],
  controllers: [MembershipsController, InvitationsController],
  providers: [MembershipService, InvitationService],
  exports: [MembershipService, InvitationService],
})
export class MembershipsModule {}
