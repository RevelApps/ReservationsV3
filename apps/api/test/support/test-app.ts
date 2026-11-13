import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { DATABASE } from '../../src/database/database.module';
import { createDatabase } from '../../src/database/database';
import {
  type AccessDecision,
  type Identity,
  IdentityResolver,
  type Permission,
  PermissionChecker,
  type ScopeTarget,
} from '../../src/modules/tenancy/access';
import { OnboardingService } from '../../src/modules/onboarding/onboarding.service';
import { LocationRepository } from '../../src/modules/tenancy/location.repository';
import type { CreateOrganisationCommand } from '../../src/modules/onboarding/create-organisation.command';

/**
 * Test stand-ins for the identity and permission seams (register DR-35).
 * Blocks B05 and B06 replace the production implementations; these exist only
 * under test/ and are never bound by the application itself.
 */
export const TEST_USER_HEADER = 'x-test-user-id';

/** Identity from a test header; no header = not signed in. */
export class HeaderIdentityResolver extends IdentityResolver {
  resolve(request: Request): Promise<Identity | null> {
    const userId = request.header(TEST_USER_HEADER);
    return Promise.resolve(userId ? { userId } : null);
  }
}

export interface TestMembership {
  organisationId: string;
  permissions: Permission[];
}

/** Organisation-level memberships with explicit permissions. */
export class MembershipPermissionChecker extends PermissionChecker {
  constructor(private readonly memberships: Record<string, TestMembership[]>) {
    super();
  }

  decide(userId: string, permission: Permission, target: ScopeTarget): Promise<AccessDecision> {
    const membership = (this.memberships[userId] ?? []).find((m) => m.organisationId === target.organisationId);
    if (!membership) return Promise.resolve('out_of_scope');
    return Promise.resolve(membership.permissions.includes(permission) ? 'granted' : 'forbidden');
  }
}

export interface TestAppOptions {
  /** Application login URL; the app gets its own pool and closes it on shutdown. */
  url: string;
  /** Bind the test seams; false keeps the production (fail-closed) implementations. */
  memberships?: Record<string, TestMembership[]> | false;
}

export async function startTestApp(options: TestAppOptions): Promise<INestApplication> {
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATABASE)
    .useValue(createDatabase(options.url, { maxConnections: 4 }));
  if (options.memberships !== false) {
    builder = builder
      .overrideProvider(IdentityResolver)
      .useValue(new HeaderIdentityResolver())
      .overrideProvider(PermissionChecker)
      .useValue(new MembershipPermissionChecker(options.memberships ?? {}));
  }
  const moduleRef = await builder.compile();
  const app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return app;
}

/** A complete, valid onboarding command; override what the test cares about. */
export function onboardingCommand(
  key: string,
  overrides: { name?: string; town?: string; ownerEmail?: string } = {},
): CreateOrganisationCommand {
  return {
    channel: 'admin',
    organisation: { name: overrides.name ?? `Restaurant ${key}`, slug: `org-${key}`, country: 'NL' },
    firstLocation: {
      name: `Restaurant ${key}`,
      slug: 'main',
      publicSlug: `pub-${key}`,
      timezone: 'Europe/Amsterdam',
      address: { line: null, postalCode: null, town: overrides.town ?? `Town ${key}`, country: 'NL' },
    },
    ownerEmail: overrides.ownerEmail ?? `owner-${key}@test.invalid`,
  };
}

/** Onboarding and repository wired by hand, as the seed does. */
export function services(app: INestApplication): { onboarding: OnboardingService; locations: LocationRepository } {
  return { onboarding: app.get(OnboardingService), locations: app.get(LocationRepository) };
}
