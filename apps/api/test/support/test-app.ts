import type { ObjectStore } from '@guestit/backend';
import { AttachmentLinks } from '../../src/modules/files/attachment-links';
import { GiftCardCodes } from '../../src/modules/gift-cards/gift-card-codes';
import { OrderTokens } from '../../src/modules/gift-card-shop/order-tokens';
import { TEST_ENCRYPTION_KEY } from './test-keys';
import { OBJECT_STORE } from '../../src/modules/files/attachments.service';
import { IMPORT_STORE } from '../../src/modules/import/import.service';
import { API_JOBS_CONFIG } from '../../src/modules/import/import-jobs.runner';
import 'reflect-metadata';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import { AppModule } from '../../src/app.module';
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { createLogger } from '@guestit/observability/node';
import { Clock } from '../../src/common/clock';
import { LOGGER } from '../../src/observability/observability.module';
import { MembershipLookup } from '../../src/modules/authorization/membership-lookup';
import { configureApp } from '../../src/configure-app';
import { TEST_CAPTCHA_TOKEN } from '@guestit/contracts';
import { CaptchaVerifier } from '../../src/modules/public-booking/public-abuse';
import { OptimizerBudget } from '../../src/modules/optimizer/optimizer.service';
import { DATABASE } from '../../src/database/database.module';
import { JOBS_CONNECTION } from '../../src/modules/jobs/jobs.module';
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
 * Test stand-ins for the identity, permission and membership seams (registers
 * DR-35, DR-39). They exist only under test/ and are never bound by the
 * application itself. Block B05 tests keep the real cookie-session identity
 * (identity: 'session') and bind only permissions, memberships and the clock.
 */
export const TEST_USER_HEADER = 'x-test-user-id';

/** Identity from a test header; no header = not signed in. No cookie, so no CSRF to check. */
export class HeaderIdentityResolver extends IdentityResolver {
  resolve(request: Request): Promise<Identity | null> {
    const userId = request.header(TEST_USER_HEADER);
    return Promise.resolve(userId ? { userId, csrfExempt: true } : null);
  }
}

/** A clock the test moves (session expiry, locks, step-up, link lifetimes). */
export class FakeClock extends Clock {
  constructor(private current = new Date('2026-11-13T09:00:00.000Z')) {
    super();
  }

  now(): Date {
    return new Date(this.current);
  }

  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export interface TestLocationMember {
  userId: string;
  organisationId: string;
  /** Omitted = the whole organisation. */
  locationId?: string;
}

export class TestMembershipLookup extends MembershipLookup {
  constructor(private readonly members: TestLocationMember[]) {
    super();
  }

  private covers(m: TestLocationMember, organisationId: string, locationId: string): boolean {
    return m.organisationId === organisationId && (m.locationId === undefined || m.locationId === locationId);
  }

  hasLocationAccess(userId: string, organisationId: string, locationId: string): Promise<boolean> {
    return Promise.resolve(this.members.some((m) => m.userId === userId && this.covers(m, organisationId, locationId)));
  }

  staffAtLocation(organisationId: string, locationId: string): Promise<string[]> {
    return Promise.resolve(this.members.filter((m) => this.covers(m, organisationId, locationId)).map((m) => m.userId));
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
  /** 'session' keeps the real cookie-session identity of block B05; default: the test header. */
  identity?: 'header' | 'session';
  /** Location memberships for PIN switching (block B05); default: the production lookup (none). */
  locationMembers?: TestLocationMember[];
  clock?: Clock;
  /** Collects every log line the app writes (secret scan, block B05 acceptance 8). */
  logs?: string[];
  /** Test-only controllers, behind the same global guard (block B06 permission probes). */
  controllers?: Type[];
  /** FEAT-025: false leaves gift cards unconfigured (no code secret), as an install without one; default: a key of its own. */
  giftCards?: false;
  /** The app's pool size; default 4. The concurrency suite (block B12) uses more, so writers really run in parallel. */
  maxConnections?: number;
  /** The captcha check of the public routes (block B15); default: the production one, which verifies nothing. */
  captcha?: CaptchaVerifier;
  /** The optimizer's time budget (block B19); default 2 s soft, 5 s hard. */
  optimizerBudget?: OptimizerBudget;
  /** Object storage and the link secret of attachments (block B30); default: none (the routes answer 503). */
  attachments?: { store: ObjectStore; linkSecret: string };
  /** The import file store (block B23); default: none (the upload answers 503). */
  imports?: { store: ObjectStore };
  /**
   * Block B25: the api runs the import commit and rollback jobs itself
   * (DR-103 a). Default off, so a test drives them step by step; on, with
   * half-second polling, for the end-to-end path.
   */
  apiJobs?: boolean;
}

/** The agreed captcha test double (block B15; register DR-67): exactly this answer verifies. */
export const CAPTCHA_PASS = TEST_CAPTCHA_TOKEN;
export class TestCaptcha extends CaptchaVerifier {
  readonly seen: string[] = [];
  verify(token: string): Promise<boolean> {
    this.seen.push(token);
    return Promise.resolve(token === CAPTCHA_PASS);
  }
}

export async function startTestApp(options: TestAppOptions): Promise<INestApplication> {
  let builder = Test.createTestingModule({ imports: [AppModule], controllers: options.controllers ?? [] })
    // FEAT-025: every test app can sell gift cards, with a key of its own.
    .overrideProvider(GiftCardCodes)
    .useValue(
      options.giftCards === false
        ? null
        : new GiftCardCodes(randomBytes(32).toString('base64url'), TEST_ENCRYPTION_KEY),
    )
    // FEAT-025 P2: the shop's order tokens are sealed under the test key (payments stay off unless a test sets
    // PAYMENTS_PROVIDER before it starts the app).
    .overrideProvider(OrderTokens)
    .useValue(new OrderTokens(TEST_ENCRYPTION_KEY))
    .overrideProvider(DATABASE)
    .useValue(createDatabase(options.url, { maxConnections: options.maxConnections ?? 4 }))
    .overrideProvider(JOBS_CONNECTION)
    .useValue(options.url)
    .overrideProvider(API_JOBS_CONFIG)
    .useValue({ enabled: options.apiJobs === true, pollingIntervalSeconds: 0.5 });
  if (options.memberships !== false) {
    builder = builder
      .overrideProvider(PermissionChecker)
      .useValue(new MembershipPermissionChecker(options.memberships ?? {}));
    if (options.identity !== 'session') {
      builder = builder.overrideProvider(IdentityResolver).useValue(new HeaderIdentityResolver());
    }
  }
  if (options.locationMembers) {
    builder = builder.overrideProvider(MembershipLookup).useValue(new TestMembershipLookup(options.locationMembers));
  }
  if (options.clock) builder = builder.overrideProvider(Clock).useValue(options.clock);
  if (options.captcha) builder = builder.overrideProvider(CaptchaVerifier).useValue(options.captcha);
  if (options.attachments) {
    builder = builder
      .overrideProvider(OBJECT_STORE)
      .useValue(options.attachments.store)
      .overrideProvider(AttachmentLinks)
      .useValue(new AttachmentLinks(options.attachments.linkSecret));
  }
  if (options.imports) builder = builder.overrideProvider(IMPORT_STORE).useValue(options.imports.store);
  if (options.optimizerBudget) builder = builder.overrideProvider(OptimizerBudget).useValue(options.optimizerBudget);
  if (options.logs) {
    const sink = options.logs;
    const destination = new Writable({
      write(chunk: Buffer, _encoding, done) {
        sink.push(...chunk.toString().split('\n').filter(Boolean));
        done();
      },
    });
    builder = builder.overrideProvider(LOGGER).useValue(createLogger({ service: 'api', level: 'trace', destination }));
  }
  const moduleRef = await builder.compile();
  const app = configureApp(moduleRef.createNestApplication({ rawBody: true }));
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
