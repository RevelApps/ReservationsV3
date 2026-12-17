import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  CAPTCHA_HEADER,
  IdempotencyKey,
  IDEMPOTENCY_KEY_HEADER,
  PublicSlug,
  VOUCHER_TOKEN_PATTERN,
} from '@guestit/contracts';
import { sha256 } from '@guestit/backend';
import type { Request, Response } from 'express';
import { sql } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import { attachIdempotencyCaller, idempotencyKeyRequired } from '../idempotency/idempotency';
import { PublicAbuseGuard, type PublicKind } from './public-abuse';

/**
 * Scope of the public routes (block B15; decision B17). No session: the scope
 * comes from the location's public slug or from the guest's manage token,
 * looked up by SECURITY DEFINER functions that return ids only, before any
 * tenant context exists; everything after runs inside that context. Unknown
 * or archived = 404, the same answer for both. Each route is rate limited
 * before its lookup, so scanning slugs or tokens is limited too.
 */

export interface PublicScope {
  organisationId: string;
  locationId: string;
}

export interface ManageScope extends PublicScope {
  reservationId: string;
}

/** FEAT-025: the public voucher page, resolved from its link token. */
export interface VoucherScope extends PublicScope {
  giftCardId: string;
}

/** FEAT-026: a campaign e-mail's link token (unsubscribe page, button), resolved to its recipient. */
export interface MarketingScope extends PublicScope {
  recipientId: string;
}

/** FEAT-026: a campaign's public image, resolved from the campaign id. */
export interface CampaignScope extends PublicScope {
  campaignId: string;
}

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPE = Symbol('guestit.publicScope');
type AnyScope = PublicScope | ManageScope | VoucherScope | MarketingScope | CampaignScope;
type WithScope = Request & { [SCOPE]?: AnyScope };

export const PUBLIC_KIND = 'guestit:public-kind';
/** The rate-limit kind of a public route; the guard refuses a route without one. */
export const PublicKindOf = (kind: PublicKind) => SetMetadata(PUBLIC_KIND, kind);

@Injectable()
export class PublicScopeResolver {
  constructor(@Inject(DATABASE) private readonly database: Database | null) {}

  private get db(): Database {
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    return this.database;
  }

  async location(slug: string): Promise<PublicScope | null> {
    const found = await sql<{ organisation_id: string; location_id: string }>`
      SELECT organisation_id, location_id FROM app_resolve_public_location(${slug})`.execute(this.db);
    const row = found.rows[0];
    return row ? { organisationId: row.organisation_id, locationId: row.location_id } : null;
  }

  async voucher(token: string): Promise<VoucherScope | null> {
    const found = await sql<{ organisation_id: string; location_id: string; gift_card_id: string }>`
      SELECT organisation_id, location_id, gift_card_id FROM app_resolve_gift_card_token(${sha256(token)})`.execute(
      this.db,
    );
    const row = found.rows[0];
    return row
      ? { organisationId: row.organisation_id, locationId: row.location_id, giftCardId: row.gift_card_id }
      : null;
  }

  async marketing(token: string): Promise<MarketingScope | null> {
    const found = await sql<{ organisation_id: string; location_id: string; recipient_id: string }>`
      SELECT organisation_id, location_id, recipient_id FROM app_resolve_marketing_token(${sha256(token)})`.execute(
      this.db,
    );
    const row = found.rows[0];
    return row
      ? { organisationId: row.organisation_id, locationId: row.location_id, recipientId: row.recipient_id }
      : null;
  }

  async campaign(campaignId: string): Promise<CampaignScope | null> {
    const found = await sql<{ organisation_id: string; location_id: string; campaign_id: string }>`
      SELECT organisation_id, location_id, campaign_id FROM app_resolve_marketing_campaign(${campaignId}::uuid)`.execute(
      this.db,
    );
    const row = found.rows[0];
    return row
      ? { organisationId: row.organisation_id, locationId: row.location_id, campaignId: row.campaign_id }
      : null;
  }

  async manage(token: string): Promise<(ManageScope & { expiresAt: Date }) | null> {
    const found = await sql<{ organisation_id: string; location_id: string; reservation_id: string; expires_at: Date }>`
      SELECT organisation_id, location_id, reservation_id, expires_at FROM app_resolve_manage_token(${sha256(token)})`.execute(
      this.db,
    );
    const row = found.rows[0];
    return row
      ? {
          organisationId: row.organisation_id,
          locationId: row.location_id,
          reservationId: row.reservation_id,
          expiresAt: new Date(row.expires_at),
        }
      : null;
  }
}

abstract class PublicGuardBase implements CanActivate {
  constructor(
    protected readonly reflector: Reflector,
    protected readonly abuse: PublicAbuseGuard,
    protected readonly resolver: PublicScopeResolver,
  ) {}

  abstract canActivate(context: ExecutionContext): Promise<boolean>;

  protected kindOf(context: ExecutionContext): PublicKind {
    const kind = this.reflector.get<PublicKind | undefined>(PUBLIC_KIND, context.getHandler());
    if (!kind) throw new Error(`public route ${context.getHandler().name} declares no rate-limit kind`);
    return kind;
  }

  protected async admit(context: ExecutionContext, kind: PublicKind, locationId: string | null): Promise<void> {
    const request = context.switchToHttp().getRequest<Request>();
    try {
      await this.abuse.admit(kind, request.ip ?? null, locationId, request.header(CAPTCHA_HEADER));
    } catch (error) {
      if (error instanceof ApiError && error.status === HttpStatus.TOO_MANY_REQUESTS) {
        context.switchToHttp().getResponse<Response>().setHeader('Retry-After', '600');
      }
      throw error;
    }
  }

  protected requireKey(request: Request): void {
    if (MUTATIONS.has(request.method) && !IdempotencyKey.safeParse(request.header(IDEMPOTENCY_KEY_HEADER)).success) {
      throw idempotencyKeyRequired();
    }
  }
}

/** /public/book/:slug routes. */
@Injectable()
export class PublicBookingGuard extends PublicGuardBase {
  constructor(
    @Inject(Reflector) reflector: Reflector,
    @Inject(PublicAbuseGuard) abuse: PublicAbuseGuard,
    @Inject(PublicScopeResolver) resolver: PublicScopeResolver,
  ) {
    super(reflector, abuse, resolver);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.kindOf(context);
    const request = context.switchToHttp().getRequest<Request>();
    const slug = (request.params as { slug?: string }).slug;
    const scope = slug && PublicSlug.safeParse(slug).success ? await this.resolver.location(slug) : null;
    await this.admit(context, kind, scope?.locationId ?? null);
    if (!scope) throw ApiError.notFound();
    this.requireKey(request);
    (request as WithScope)[SCOPE] = Object.freeze({ ...scope });
    attachIdempotencyCaller(request, { organisationId: scope.organisationId, caller: `public:${scope.locationId}` });
    return true;
  }
}

/** /manage/:token routes: the link works until the planned end of the visit (RES-013). */
@Injectable()
export class ManageTokenGuard extends PublicGuardBase {
  constructor(
    @Inject(Reflector) reflector: Reflector,
    @Inject(PublicAbuseGuard) abuse: PublicAbuseGuard,
    @Inject(PublicScopeResolver) resolver: PublicScopeResolver,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(reflector, abuse, resolver);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.kindOf(context);
    const request = context.switchToHttp().getRequest<Request>();
    const token = (request.params as { token?: string }).token;
    const scope = token && TOKEN.test(token) ? await this.resolver.manage(token) : null;
    await this.admit(context, kind, scope?.locationId ?? null);
    if (!scope) throw ApiError.notFound();
    if (scope.expiresAt.getTime() <= this.clock.now().getTime()) {
      throw new ApiError(HttpStatus.GONE, 'not_found', 'MANAGE_LINK_EXPIRED', 'This link has expired.');
    }
    this.requireKey(request);
    const { expiresAt: _expiresAt, ...manage } = scope;
    (request as WithScope)[SCOPE] = Object.freeze(manage);
    attachIdempotencyCaller(request, { organisationId: scope.organisationId, caller: `manage:${scope.reservationId}` });
    return true;
  }
}

/** /public/vouchers/:token routes (FEAT-025): read-only, rate limited before the lookup; unknown or cancelled = 404. */
@Injectable()
export class VoucherTokenGuard extends PublicGuardBase {
  constructor(
    @Inject(Reflector) reflector: Reflector,
    @Inject(PublicAbuseGuard) abuse: PublicAbuseGuard,
    @Inject(PublicScopeResolver) resolver: PublicScopeResolver,
  ) {
    super(reflector, abuse, resolver);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.kindOf(context);
    const request = context.switchToHttp().getRequest<Request>();
    const token = (request.params as { token?: string }).token;
    const scope = token && VOUCHER_TOKEN_PATTERN.test(token) ? await this.resolver.voucher(token) : null;
    await this.admit(context, kind, scope?.locationId ?? null);
    if (!scope) throw ApiError.notFound();
    if (request.method !== 'GET') throw ApiError.notFound();
    (request as WithScope)[SCOPE] = Object.freeze(scope);
    return true;
  }
}

/**
 * The payment provider's exchange call (FEAT-025 P2; ADR 0020): server to
 * server, no slug and no token. Only rate limited per IP here; the order is
 * looked up and its status asked from the provider in the service. No
 * idempotency caller is attached: a repeat is harmless by the order's state.
 */
@Injectable()
export class PaymentExchangeGuard extends PublicGuardBase {
  constructor(
    @Inject(Reflector) reflector: Reflector,
    @Inject(PublicAbuseGuard) abuse: PublicAbuseGuard,
    @Inject(PublicScopeResolver) resolver: PublicScopeResolver,
  ) {
    super(reflector, abuse, resolver);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await this.admit(context, this.kindOf(context), null);
    return true;
  }
}

/**
 * FEAT-026: /public/unsubscribe/:token and /public/marketing/click/:token. Rate
 * limited before the lookup; an unknown token is 404. The one-click POST
 * (RFC 8058) comes from mail clients without an Idempotency-Key, so none is
 * required and no caller is attached: an unsubscribe is harmless to repeat by
 * its state (a second one records nothing).
 */
@Injectable()
export class MarketingTokenGuard extends PublicGuardBase {
  constructor(
    @Inject(Reflector) reflector: Reflector,
    @Inject(PublicAbuseGuard) abuse: PublicAbuseGuard,
    @Inject(PublicScopeResolver) resolver: PublicScopeResolver,
  ) {
    super(reflector, abuse, resolver);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.kindOf(context);
    const request = context.switchToHttp().getRequest<Request>();
    const token = (request.params as { token?: string }).token;
    const scope = token && TOKEN.test(token) ? await this.resolver.marketing(token) : null;
    await this.admit(context, kind, scope?.locationId ?? null);
    if (!scope) throw ApiError.notFound();
    (request as WithScope)[SCOPE] = Object.freeze(scope);
    return true;
  }
}

/** FEAT-026: /public/marketing/campaigns/:campaignId/image — read-only; unknown or cancelled = 404. */
@Injectable()
export class CampaignImageGuard extends PublicGuardBase {
  constructor(
    @Inject(Reflector) reflector: Reflector,
    @Inject(PublicAbuseGuard) abuse: PublicAbuseGuard,
    @Inject(PublicScopeResolver) resolver: PublicScopeResolver,
  ) {
    super(reflector, abuse, resolver);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.kindOf(context);
    const request = context.switchToHttp().getRequest<Request>();
    const id = (request.params as { campaignId?: string }).campaignId;
    const scope = id && UUID.test(id) ? await this.resolver.campaign(id.toLowerCase()) : null;
    await this.admit(context, kind, scope?.locationId ?? null);
    if (!scope) throw ApiError.notFound();
    if (request.method !== 'GET') throw ApiError.notFound();
    (request as WithScope)[SCOPE] = Object.freeze(scope);
    return true;
  }
}

/** Controller parameter: the scope a public guard resolved. */
export const PublicScoped = createParamDecorator((_data: unknown, ctx: ExecutionContext): AnyScope => {
  const scope = (ctx.switchToHttp().getRequest<Request>() as WithScope)[SCOPE];
  if (!scope) throw new Error('no public scope: the route has no public guard');
  return scope;
});
