import { Module } from '@nestjs/common';
import { PermissionChecker, ScopeResolver, TrialStatus } from '../tenancy/access';
import { DatabasePermissionChecker } from './database-permission-checker';
import { DatabaseScopeResolver } from './database-scope-resolver';
import { DatabaseTrialStatus } from './database-trial-status';
import { GrantReader } from './grants';
import { DatabaseMembershipLookup, MembershipLookup } from './membership-lookup';
import { MembershipWriter } from './membership-writer';

/**
 * Authorization (block B06; docs/security/AUTHORIZATION-MATRIX.md): grants
 * from memberships and roles, the permission check behind the access guard,
 * memberships for PIN switching, scope lookup by record id, and the one
 * membership writer. It depends only on the database, so identity, tenancy
 * and onboarding can import it; the team routes live in MembershipsModule.
 */
@Module({
  providers: [
    GrantReader,
    MembershipWriter,
    { provide: PermissionChecker, useClass: DatabasePermissionChecker },
    { provide: MembershipLookup, useClass: DatabaseMembershipLookup },
    { provide: ScopeResolver, useClass: DatabaseScopeResolver },
    { provide: TrialStatus, useClass: DatabaseTrialStatus },
  ],
  exports: [GrantReader, MembershipWriter, PermissionChecker, MembershipLookup, ScopeResolver, TrialStatus],
})
export class AuthorizationModule {}
