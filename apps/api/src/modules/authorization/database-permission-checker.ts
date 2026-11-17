import { Inject, Injectable } from '@nestjs/common';
import {
  type AccessDecision,
  type Permission,
  PermissionChecker,
  type ReachDecision,
  type ScopeTarget,
} from '../tenancy/access';
import { decideFrom, decidePlatformFrom, GrantReader, reachFrom } from './grants';

/** The production permission check (block B06): memberships, roles and the matrix in the database. */
@Injectable()
export class DatabasePermissionChecker extends PermissionChecker {
  constructor(@Inject(GrantReader) private readonly grants: GrantReader) {
    super();
  }

  async decide(userId: string, permission: Permission, target: ScopeTarget): Promise<AccessDecision> {
    return decideFrom(await this.grants.grants(userId), permission, target);
  }

  override async reach(userId: string, permission: Permission, organisationId: string): Promise<ReachDecision> {
    return reachFrom(await this.grants.grants(userId), permission, organisationId);
  }

  override async decidePlatform(userId: string, permission: Permission): Promise<AccessDecision> {
    return decidePlatformFrom(await this.grants.grants(userId), permission);
  }
}
