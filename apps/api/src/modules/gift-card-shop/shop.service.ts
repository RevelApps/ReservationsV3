import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  CreateGiftCardOrderRequest,
  GIFT_CARD_SHOP,
  type GiftCardCheckout,
  type GiftCardDetail,
  type GiftCardKind,
  type GiftCardOrderStatus,
  type GiftCardProduct,
  type GiftCardShopSettings,
  type Locale,
  type LocationPaymentSettings,
  type PublicGiftCardOrder,
  type PublicShop,
  type RefundGiftCardRequest,
  type ShopProduct,
  type UpdateGiftCardShopRequest,
  type UpdateLocationPaymentSettingsRequest,
} from '@guestit/contracts';
import { maskEmail, sha256 } from '@guestit/backend';
import type { Logger } from '@guestit/observability/node';
import { sql, type Selectable, type Transaction } from 'kysely';
import type { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { LOGGER } from '../../observability/observability.module';
import { type AuditActor, AuditWriter, GUEST_ACTOR, SYSTEM_ACTOR } from '../audit/audit-writer';
import { GiftCardsService } from '../gift-cards/gift-cards.service';
import type { IdempotencyCaller, IdempotencyReplayer } from '../idempotency/idempotency';
import { IdempotencyReplayers } from '../idempotency/idempotency';
import { PaymentProvider, PaymentProviderError, type ProviderOrderStatus } from '../payments/payment-provider';
import {
  PAYMENTS_SETUP,
  paymentsLive,
  type PaymentsSetup,
  paymentsTestMode,
  paymentsUnavailable,
  paynlServiceIdFor,
} from '../payments/payments.config';
import { SimulatedPaymentProvider } from '../payments/simulated-provider';
import { bookingClosed } from '../public-booking/public-booking.service';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { OrderTokens } from './order-tokens';
import {
  checkoutDescription,
  checkRefund,
  exchangeReference,
  needsProvider,
  orderReturnUrl,
  payNlExchangeUrl,
  publicOrderStatus,
  type SettleDecision,
  settleDecision,
  type SettleOrder,
  shopOpen,
  shopPageUrl,
  termsExtraOf,
} from './shop-rules';

export const GIFT_CARD_ORDER_REPLAY = 'gift-card-order';

/** A public route's scope: always one location (the booking page's). */
type ShopScope = { organisationId: string; locationId: string };
type OrderRow = Selectable<DB['gift_card_order']>;
type CreateOrder = z.output<typeof CreateGiftCardOrderRequest>;

/** What the idempotency store keeps of an order's answer: never the token itself (DR-40). */
interface StoredCheckout {
  tokenHash: string;
  /** The redirect with the token replaced by TOKEN_SLOT (the simulated link carries it). */
  redirectUrl: string;
  status: GiftCardCheckout['status'];
}
const TOKEN_SLOT = ':orderToken';

/**
 * The online shop of gift cards and packages (FEAT-025 P2; registers DR-164,
 * DR-171 b; ADR 0020 "Payments adapter", Proposed).
 *
 * - The server decides: the amount comes from the product (`quote`), the
 *   browser only names the choice. The order is stored before the provider
 *   is called; the card exists only when the provider reports the order paid.
 * - Issue exactly once: under a row lock on the order, through the one issue
 *   path (`GiftCardsService.issueWithin`: card, `issue` entry, audit, voucher
 *   e-mail job) in the same transaction that sets the order `issued`. A repeat
 *   — exchange call, return-page poll, sweep — finds the order issued and does
 *   nothing.
 * - A provider's callback is a hint: only the order id is read from it, and
 *   the status is asked from the provider before anything changes.
 * - Off unless every switch is on (`shopOpen`); the simulated provider is
 *   refused in production (payments.config).
 */
@Injectable()
export class GiftCardShopService extends ScopedRepository implements IdempotencyReplayer {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(GiftCardsService) private readonly giftCards: GiftCardsService,
    @Inject(PAYMENTS_SETUP) private readonly setup: PaymentsSetup,
    @Inject(PaymentProvider) private readonly provider: PaymentProvider | null,
    @Inject(OrderTokens) private readonly tokens: OrderTokens | null,
    @Inject(IdempotencyReplayers) replayers: IdempotencyReplayers,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {
    super(database);
    replayers.register(GIFT_CARD_ORDER_REPLAY, this);
  }

  // ── Public shop ───────────────────────────────────────────────────────────

  publicShop(scope: ShopScope): Promise<PublicShop> {
    return this.inScope(scope, async (trx) => {
      const location = await this.giftCards.sellingLocation(trx, scope);
      const open = await this.isOpen(trx, scope);
      const products = open ? await this.giftCards.activeProducts(trx, scope) : [];
      const row = await this.shopRow(trx, scope, scope.locationId);
      return {
        restaurant: location.name,
        open,
        simulated: this.provider?.name === 'simulated',
        currency: location.currency,
        language: location.language,
        withdrawalDays: GIFT_CARD_SHOP.withdrawalDays,
        products: products.map(toShopProduct),
        // The page generates the terms from the products and adds this text (DR-174 e).
        termsExtra: row?.terms_extra ?? null,
      };
    });
  }

  /**
   * A guest's order: stored `open` with the server's amount, then the
   * provider's checkout is created and its ids stored. When the provider
   * fails, the order is `failed` and the guest may try again (502).
   */
  async createOrder(scope: ShopScope, slug: string, body: CreateOrder): Promise<GiftCardCheckout> {
    const provider = this.provider;
    const tokens = this.tokens;
    if (!provider || !tokens) throw shopClosed();
    const base = publicBaseUrl();
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + GIFT_CARD_SHOP.orderMinutes * 60_000);
    const created = await this.inScope(scope, async (trx) => {
      if (!(await this.isOpen(trx, scope))) throw shopClosed();
      // PAY.: the location's own sales location, else the platform's default (DR-171 j).
      const salesLocationId =
        paynlServiceIdFor(this.setup, (await this.shopRow(trx, scope, scope.locationId))?.paynl_service_id) ?? null;
      const location = await this.giftCards.sellingLocation(trx, scope);
      const { product, value } = await this.giftCards.quote(trx, scope, body);
      const { id } = await sql<{ id: string }>`SELECT app_uuid_v7() AS id`
        .execute(trx)
        .then((result) => result.rows[0]!);
      const token = tokens.newToken();
      await trx
        .insertInto('gift_card_order')
        .values({
          id,
          organisation_id: scope.organisationId,
          location_id: scope.locationId,
          product_id: product.id,
          kind: product.kind,
          product_name: product.name,
          amount_cents: value,
          currency: product.currency,
          buyer_name: body.buyerName,
          buyer_email: body.buyerEmail,
          recipient_name: body.recipientName,
          message: body.message,
          language: body.language ?? location.language,
          provider: provider.name,
          return_token_hash: token.hash,
          return_token_sealed: tokens.seal(id, token.token),
          expires_at: expiresAt,
          created_at: now,
          updated_at: now,
        })
        .execute();
      // No buyer contact details in the audit trail: the order row holds them.
      await this.write(trx, scope, GUEST_ACTOR, 'gift_card_order.create', id, null, {
        productId: product.id,
        kind: product.kind,
        amountCents: value,
        currency: product.currency,
        provider: provider.name,
        expiresAt: expiresAt.toISOString(),
        ...(salesLocationId ? { salesLocationId } : {}),
      });
      return { id, token: token.token, product, value, restaurant: location.name, salesLocationId };
    });
    let checkout;
    try {
      checkout = await provider.createCheckout({
        reference: created.id,
        amountCents: created.value,
        currency: created.product.currency,
        description: checkoutDescription(created.product.kind, created.restaurant),
        returnUrl: orderReturnUrl(base, slug, created.token),
        exchangeUrl: payNlExchangeUrl(base),
        expiresAt,
        salesLocationId: created.salesLocationId,
      });
    } catch (error) {
      this.logger.warn('the payment provider did not create a checkout', {
        operation: 'gift_card_order.checkout',
        outcome: 'failed',
        orderId: created.id,
        reason: error instanceof PaymentProviderError ? error.message : 'unexpected',
      });
      await this.inScope(scope, (trx) => this.mark(trx, scope, created.id, 'failed', SYSTEM_ACTOR));
      throw providerUnavailable();
    }
    await this.inScope(scope, async (trx) => {
      await trx
        .updateTable('gift_card_order')
        .set((eb) => ({
          provider_order_id: checkout.providerOrderId,
          provider_payment_id: checkout.providerPaymentId,
          version: eb('version', '+', 1),
          updated_at: this.clock.now(),
        }))
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', scope.locationId)
        .where('id', '=', created.id)
        .execute();
    });
    return { orderToken: created.token, redirectUrl: checkout.redirectUrl, status: 'open' };
  }

  /** The return page. An unfinished order is settled first (idempotent), so a missed callback is caught. */
  async publicOrder(scope: ShopScope, token: string): Promise<PublicGiftCardOrder> {
    const order = await this.orderByToken(scope, token);
    const status =
      order.status === 'open' || order.status === 'paid' ? await this.settle(scope, order.id) : order.status;
    return this.toPublicOrder(order, status as GiftCardOrderStatus);
  }

  /** Simulated provider only, never in production: the guest's choice on the fake checkout. */
  async simulate(scope: ShopScope, token: string, outcome: 'paid' | 'cancelled'): Promise<PublicGiftCardOrder> {
    const provider = this.provider;
    if (process.env.NODE_ENV === 'production' || !(provider instanceof SimulatedPaymentProvider)) {
      throw ApiError.notFound();
    }
    const order = await this.orderByToken(scope, token);
    if (order.provider !== 'simulated' || !order.provider_order_id) throw ApiError.notFound();
    provider.settle(order.provider_order_id, outcome);
    const status = await this.settle(scope, order.id);
    return this.toPublicOrder(order, status);
  }

  /**
   * PAY.'s exchange call. Only the order id is read; an unknown id, another
   * provider or a call while payments are off changes nothing. The answer is
   * the same in every case (no existence leak): `TRUE|received`.
   */
  async exchange(providerName: 'paynl', body: unknown, query: unknown): Promise<string> {
    const reference = exchangeReference(body, query);
    if (!reference || this.provider?.name !== providerName) return EXCHANGE_ANSWER;
    const found = await sql<{ organisation_id: string; location_id: string; order_id: string }>`
      SELECT organisation_id, location_id, order_id FROM app_resolve_gift_card_order(${providerName}, ${reference})`.execute(
      this.db,
    );
    const row = found.rows[0];
    if (row) await this.settle({ organisationId: row.organisation_id, locationId: row.location_id }, row.order_id);
    return EXCHANGE_ANSWER;
  }

  // ── Settling (exchange, return page, sweep) ──────────────────────────────

  /**
   * Brings an order in line with the provider and issues its card at most
   * once. The provider is asked outside any transaction; the decision is
   * taken again under the order's row lock with the fresh row, so concurrent
   * settles issue one card. A provider that cannot be reached changes nothing
   * (the sweep tries again). When issuing fails because the code key is
   * missing, the order is kept `paid` and retried.
   */
  async settle(scope: ShopScope, orderId: string): Promise<GiftCardOrderStatus> {
    const order = await this.inScope(scope, (trx) => this.orderRow(trx, scope, orderId));
    if (!order) return 'failed';
    const current = order.status as GiftCardOrderStatus;
    let reported: ProviderOrderStatus | null = null;
    if (needsProvider(settleView(order))) {
      if (!order.provider_order_id || !this.provider || this.provider.name !== order.provider) return current;
      try {
        reported = await this.provider.status(order.provider_order_id);
      } catch (error) {
        this.logger.warn('the payment provider did not answer a status', {
          operation: 'gift_card_order.settle',
          outcome: 'provider_unavailable',
          orderId,
          reason: error instanceof PaymentProviderError ? error.message : 'unexpected',
        });
        return current;
      }
    }
    if (settleDecision(settleView(order), reported, this.clock.now()).action === 'none') return current;
    try {
      return await this.inScope(scope, async (trx) => {
        const locked = await this.orderRow(trx, scope, orderId, true);
        if (!locked) return 'failed';
        const decision = settleDecision(settleView(locked), reported, this.clock.now());
        return this.apply(trx, scope, locked, decision);
      });
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'GIFT_CARDS_UNAVAILABLE') throw error;
      // An order already `paid` stays so; only a fresh "paid" from the provider is recorded.
      if (reported !== 'paid') return current;
      // Paid, but no card can be issued now: keep the money's fact, retry later.
      return this.inScope(scope, async (trx) => {
        const locked = await this.orderRow(trx, scope, orderId, true);
        if (!locked || locked.gift_card_id !== null || !needsProvider(settleView(locked))) {
          return (locked?.status ?? 'failed') as GiftCardOrderStatus;
        }
        const now = this.clock.now();
        await this.update(trx, scope, orderId, { status: 'paid', paid_at: now });
        await this.write(
          trx,
          scope,
          SYSTEM_ACTOR,
          'gift_card_order.paid',
          orderId,
          { status: locked.status },
          {
            status: 'paid',
          },
        );
        return 'paid';
      });
    }
  }

  private async apply(
    trx: Transaction<DB>,
    scope: ShopScope,
    order: OrderRow,
    decision: SettleDecision,
  ): Promise<GiftCardOrderStatus> {
    if (decision.action === 'none') return order.status as GiftCardOrderStatus;
    if (decision.action === 'mark') {
      await this.mark(trx, scope, order.id, decision.status, SYSTEM_ACTOR);
      return decision.status;
    }
    const product = await this.giftCards.productForIssue(trx, scope, order.product_id);
    const sold = await this.giftCards.issueWithin(
      trx,
      scope,
      product,
      order.amount_cents,
      {
        buyerName: order.buyer_name,
        buyerEmail: order.buyer_email,
        recipientName: order.recipient_name,
        message: order.message,
        paymentMethod: 'online',
        language: order.language as Locale,
      },
      SYSTEM_ACTOR,
      { orderId: order.id },
    );
    const now = this.clock.now();
    await this.update(trx, scope, order.id, {
      status: 'issued',
      gift_card_id: sold.card.id,
      paid_at: order.paid_at ?? now,
    });
    await this.write(
      trx,
      scope,
      SYSTEM_ACTOR,
      'gift_card_order.issue',
      order.id,
      { status: order.status },
      {
        status: 'issued',
        giftCardId: sold.card.id,
      },
    );
    return 'issued';
  }

  private async mark(
    trx: Transaction<DB>,
    scope: ShopScope,
    orderId: string,
    status: 'cancelled' | 'expired' | 'failed',
    actor: AuditActor,
  ): Promise<void> {
    await this.update(trx, scope, orderId, { status });
    await this.write(trx, scope, actor, `gift_card_order.${status}`, orderId, null, { status });
  }

  // ── Staff: the shop switch and the refund ────────────────────────────────

  settings(scope: TenantContext): Promise<GiftCardShopSettings> {
    return this.inScope(scope, async (trx) => {
      const location = locationOf(scope);
      await this.giftCards.sellingLocation(trx, scope);
      const row = await this.shopRow(trx, scope, location);
      return this.toSettings(trx, scope, row);
    });
  }

  updateSettings(
    scope: TenantContext,
    body: UpdateGiftCardShopRequest,
    actor: AuditActor,
  ): Promise<GiftCardShopSettings> {
    return this.inScope(scope, async (trx) => {
      const location = locationOf(scope);
      await this.giftCards.sellingLocation(trx, scope);
      const row = await this.shopRow(trx, scope, location, true);
      if ((row?.version ?? 0) !== body.version) {
        throw ApiError.conflict('STALE_VERSION', 'The shop switch was changed by someone else; reload and try again.');
      }
      const now = this.clock.now();
      // The location's own terms text (DR-174 e): left out = unchanged.
      const termsBefore = row?.terms_extra ?? null;
      const termsExtra = body.termsExtra === undefined ? termsBefore : termsExtraOf(body.termsExtra);
      if (row) {
        await trx
          .updateTable('gift_card_shop')
          .set((eb) => ({
            enabled: body.enabled,
            terms_extra: termsExtra,
            version: eb('version', '+', 1),
            updated_at: now,
            updated_by: actor.actorId,
          }))
          .where('organisation_id', '=', scope.organisationId)
          .where('location_id', '=', location)
          .execute();
      } else {
        await trx
          .insertInto('gift_card_shop')
          .values({
            location_id: location,
            organisation_id: scope.organisationId,
            enabled: body.enabled,
            terms_extra: termsExtra,
            created_at: now,
            updated_at: now,
            updated_by: actor.actorId,
          })
          .execute();
      }
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: location,
          ...actor,
          action: 'gift_card_shop.update',
          entityType: 'gift_card_shop',
          entityId: location,
          before: { enabled: row?.enabled ?? false, termsExtra: termsBefore },
          after: { enabled: body.enabled, termsExtra },
        },
        now,
      );
      return this.toSettings(trx, scope, await this.shopRow(trx, scope, location));
    });
  }

  // ── Guestit Admin: where a location's money goes (DR-171 j) ────────────────

  /** A location's PAY. sales location, for the console (trial.convert on a platform role). */
  async paymentSettings(locationId: string): Promise<LocationPaymentSettings> {
    const scope = await this.locationScope(locationId);
    return this.inScope(scope, async (trx) =>
      this.toPaymentSettings(scope, await this.shopRow(trx, scope, locationId)),
    );
  }

  /**
   * Sets or clears a location's own PAY. sales location: version-checked on the
   * shop row (a row is created, switched off, when there is none), audited
   * with the code before and after. The restaurant's own PUT never touches it.
   */
  async updatePaymentSettings(
    locationId: string,
    body: UpdateLocationPaymentSettingsRequest,
    userId: string,
  ): Promise<LocationPaymentSettings> {
    const scope = await this.locationScope(locationId);
    return this.inScope(scope, async (trx) => {
      const row = await this.shopRow(trx, scope, locationId, true);
      if ((row?.version ?? 0) !== body.version) {
        throw ApiError.conflict(
          'STALE_VERSION',
          'The payment settings were changed by someone else; reload and try again.',
        );
      }
      const now = this.clock.now();
      const before = row?.paynl_service_id ?? null;
      if (row) {
        await trx
          .updateTable('gift_card_shop')
          .set((eb) => ({
            paynl_service_id: body.paynlServiceId,
            version: eb('version', '+', 1),
            updated_at: now,
            updated_by: userId,
          }))
          .where('organisation_id', '=', scope.organisationId)
          .where('location_id', '=', locationId)
          .execute();
      } else {
        await trx
          .insertInto('gift_card_shop')
          .values({
            location_id: locationId,
            organisation_id: scope.organisationId,
            enabled: false,
            paynl_service_id: body.paynlServiceId,
            created_at: now,
            updated_at: now,
            updated_by: userId,
          })
          .execute();
      }
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId,
          actorType: 'staff',
          actorId: userId,
          action: 'gift_card_shop.paynl_service_id',
          entityType: 'gift_card_shop',
          entityId: locationId,
          before: { paynlServiceId: before },
          after: { paynlServiceId: body.paynlServiceId },
        },
        now,
      );
      return this.toPaymentSettings(scope, await this.shopRow(trx, scope, locationId));
    });
  }

  /** The organisation of a location, read before any tenant context exists (ids only); unknown = 404. */
  private async locationScope(locationId: string): Promise<{ organisationId: string; locationId: string }> {
    const { rows } = await sql<{ id: string; organisation_id: string }>`
      SELECT id, organisation_id FROM app_admin_locations() WHERE id = ${locationId}`.execute(this.db);
    const row = rows[0];
    if (!row) throw ApiError.notFound();
    return { organisationId: row.organisation_id, locationId: row.id };
  }

  private toPaymentSettings(
    scope: { organisationId: string; locationId: string },
    row: Selectable<DB['gift_card_shop']> | undefined,
  ): LocationPaymentSettings {
    return {
      organisationId: scope.organisationId,
      locationId: scope.locationId,
      provider: this.setup.provider,
      paynlServiceId: row?.paynl_service_id ?? null,
      defaultServiceId: Boolean(this.setup.paynl?.serviceId),
      testMode: paymentsTestMode(this.setup),
      version: row?.version ?? 0,
    };
  }

  /**
   * Refunds a card bought online (giftcard.adjust): the rules in
   * `checkRefund`, then the provider's refund while the card and the order
   * are locked, then the card is cancelled and the order `refunded` in the
   * same transaction. "Not available" changes nothing (409).
   */
  refund(
    scope: TenantContext,
    cardId: string,
    body: RefundGiftCardRequest,
    actor: AuditActor,
  ): Promise<GiftCardDetail> {
    return this.inScope(scope, async (trx) => {
      const location = locationOf(scope);
      await this.giftCards.sellingLocation(trx, scope);
      const card = await this.giftCards.lockedCard(trx, scope, cardId);
      if (card.version !== body.version) {
        throw ApiError.conflict('STALE_VERSION', 'The card was changed by someone else; reload and try again.');
      }
      const order = await trx
        .selectFrom('gift_card_order')
        .selectAll()
        .where('organisation_id', '=', scope.organisationId)
        .where('gift_card_id', '=', cardId)
        .forUpdate()
        .executeTakeFirst();
      const usage = await this.giftCards.usage(trx, scope, cardId);
      const now = this.clock.now();
      checkRefund({
        online: order !== undefined && card.payment_method === 'online',
        soldHere: order?.location_id === location && card.location_id === location,
        orderStatus: (order?.status ?? 'open') as GiftCardOrderStatus,
        cardStatus: card.status,
        initialCents: card.initial_cents,
        balanceCents: Number(card.balance),
        redemptions: usage.redemptions,
        reserved: usage.reserved,
        paidAt: new Date(order?.paid_at ?? card.created_at),
        now,
      });
      const paid = order!;
      if (!this.provider) throw paymentsUnavailable();
      if (this.provider.name !== paid.provider || !paid.provider_order_id) throw refundUnavailable();
      let result;
      try {
        // Known risk (ADR 0020): the provider refunds inside this transaction; if the commit then fails, the
        // money is back but the card stays active — staff see it unchanged and cancel it by hand.
        result = await this.provider.refund({
          providerOrderId: paid.provider_order_id,
          providerPaymentId: paid.provider_payment_id,
          amountCents: paid.amount_cents,
          currency: paid.currency,
          description: refundDescription(paid.id),
        });
      } catch (error) {
        this.logger.warn('the payment provider did not refund', {
          operation: 'gift_card.refund',
          outcome: 'unknown',
          orderId: paid.id,
          reason: error instanceof PaymentProviderError ? error.message : 'unexpected',
        });
        throw refundFailed();
      }
      if (result.status === 'not_available') throw refundUnavailable();
      if (result.status === 'retry_later') throw refundRetryLater();
      if (result.status !== 'refunded') {
        this.logger.warn('the payment provider refused the refund', {
          operation: 'gift_card.refund',
          outcome: 'failed',
          orderId: paid.id,
          reason: result.reason ?? 'unknown',
        });
        throw refundFailed();
      }
      const detail = await this.giftCards.cancelLocked(trx, scope, card, body.reason, actor, {
        action: 'gift_card.refund',
        extra: {
          orderId: paid.id,
          refundedCents: paid.amount_cents,
          provider: paid.provider,
          ...(result.amountRefundedCents != null ? { providerRefundedCents: result.amountRefundedCents } : {}),
        },
      });
      await this.update(trx, scope, paid.id, { status: 'refunded', refunded_at: now });
      await this.write(
        trx,
        scope,
        actor,
        'gift_card_order.refund',
        paid.id,
        { status: paid.status },
        {
          status: 'refunded',
          giftCardId: cardId,
        },
      );
      return detail;
    });
  }

  // ── Idempotency: the token never rests in the store ──────────────────────

  strip(body: unknown): unknown {
    const checkout = body as GiftCardCheckout;
    const stored: StoredCheckout = {
      tokenHash: sha256(checkout.orderToken).toString('hex'),
      redirectUrl: checkout.redirectUrl.split(checkout.orderToken).join(TOKEN_SLOT),
      status: checkout.status,
    };
    return stored;
  }

  /** The stored answer with the same token, opened from the order (sealed, bound to it). */
  async replay(body: unknown, caller: IdempotencyCaller): Promise<unknown> {
    const stored = body as StoredCheckout;
    const locationId = caller.caller.slice('public:'.length);
    const scope = { organisationId: caller.organisationId, locationId };
    const order = await this.inScope(scope, (trx) =>
      trx
        .selectFrom('gift_card_order')
        .select(['id', 'return_token_sealed'])
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', locationId)
        .where('return_token_hash', '=', Buffer.from(stored.tokenHash, 'hex'))
        .executeTakeFirst(),
    );
    const token = order && this.tokens ? this.tokens.open(order.id, order.return_token_sealed) : null;
    if (!token) throw ApiError.notFound();
    const answer: GiftCardCheckout = {
      orderToken: token,
      redirectUrl: stored.redirectUrl.split(TOKEN_SLOT).join(token),
      status: stored.status,
    };
    return answer;
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  /** The platform side of the switch: a live provider, codes and tokens can be made, a public address. */
  private available(row: { paynl_service_id: string | null } | undefined): boolean {
    return (
      paymentsLive(this.setup) &&
      this.provider !== null &&
      this.tokens !== null &&
      this.giftCards.codesAvailable() &&
      // PAY. needs a sales location: the location's own or the platform's default (DR-171 j).
      paynlServiceIdFor(this.setup, row?.paynl_service_id) !== null &&
      // The return page and the exchange address are built from the public address.
      Boolean(process.env.PUBLIC_BOOKING_BASE_URL)
    );
  }

  private async isOpen(trx: Transaction<DB>, scope: ShopScope): Promise<boolean> {
    const row = await this.shopRow(trx, scope, scope.locationId);
    return shopOpen({
      paymentsLive: this.available(row),
      enabled: row?.enabled === true,
      codesAvailable: this.giftCards.codesAvailable(),
      closed: await bookingClosed(trx, scope.organisationId),
    });
  }

  private shopRow(trx: Transaction<DB>, scope: TenantContext, locationId: string, lock = false) {
    let query = trx
      .selectFrom('gift_card_shop')
      .selectAll()
      .where('organisation_id', '=', scope.organisationId)
      .where('location_id', '=', locationId);
    if (lock) query = query.forUpdate();
    return query.executeTakeFirst();
  }

  private async toSettings(
    trx: Transaction<DB>,
    scope: TenantContext,
    row: Selectable<DB['gift_card_shop']> | undefined,
  ): Promise<GiftCardShopSettings> {
    const location = await trx
      .selectFrom('location')
      .select('public_slug')
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    const base = process.env.PUBLIC_BOOKING_BASE_URL;
    return {
      enabled: row?.enabled ?? false,
      version: row?.version ?? 0,
      available: this.available(row),
      provider: this.setup.provider,
      simulated: this.setup.provider === 'simulated',
      shopUrl: base && location ? shopPageUrl(base, location.public_slug) : null,
      termsExtra: row?.terms_extra ?? null,
      paynlServiceId: row?.paynl_service_id ?? null,
      paynlUsesDefault:
        this.setup.provider === 'paynl' && !row?.paynl_service_id && Boolean(this.setup.paynl?.serviceId),
      testMode: paymentsTestMode(this.setup),
    };
  }

  private async orderByToken(scope: ShopScope, token: string): Promise<OrderRow> {
    const order = await this.inScope(scope, (trx) =>
      trx
        .selectFrom('gift_card_order')
        .selectAll()
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', scope.locationId)
        .where('return_token_hash', '=', sha256(token))
        .executeTakeFirst(),
    );
    if (!order) throw ApiError.notFound();
    return order;
  }

  private orderRow(trx: Transaction<DB>, scope: ShopScope, id: string, lock = false) {
    let query = trx
      .selectFrom('gift_card_order')
      .selectAll()
      .where('organisation_id', '=', scope.organisationId)
      .where('location_id', '=', scope.locationId)
      .where('id', '=', id);
    if (lock) query = query.forUpdate();
    return query.executeTakeFirst();
  }

  private async update(
    trx: Transaction<DB>,
    scope: { organisationId: string; locationId?: string },
    id: string,
    values: { status: GiftCardOrderStatus; gift_card_id?: string; paid_at?: Date; refunded_at?: Date },
  ): Promise<void> {
    await trx
      .updateTable('gift_card_order')
      .set((eb) => ({ ...values, version: eb('version', '+', 1), updated_at: this.clock.now() }))
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', id)
      .execute();
  }

  private async write(
    trx: Transaction<DB>,
    scope: { organisationId: string; locationId?: string },
    actor: AuditActor,
    action: string,
    id: string,
    before: Record<string, unknown> | null,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: scope.locationId ?? null,
        ...actor,
        action,
        entityType: 'gift_card_order',
        entityId: id,
        ...(before ? { before } : {}),
        after,
      },
      this.clock.now(),
    );
  }

  private toPublicOrder(order: OrderRow, status: GiftCardOrderStatus): PublicGiftCardOrder {
    return {
      status: publicOrderStatus(status),
      kind: order.kind as GiftCardKind,
      productName: order.product_name,
      currency: order.currency,
      amountCents: order.amount_cents,
      recipientName: order.recipient_name,
      emailMasked: maskEmail(order.buyer_email),
      simulated: order.provider === 'simulated',
    };
  }
}

/** PAY. stops retrying an exchange call on an answer that starts with TRUE (historical; ADR 0020). */
export const EXCHANGE_ANSWER = 'TRUE|received';

function settleView(order: OrderRow): SettleOrder {
  return {
    status: order.status as GiftCardOrderStatus,
    giftCardId: order.gift_card_id,
    expiresAt: new Date(order.expires_at),
  };
}

function toShopProduct(product: GiftCardProduct): ShopProduct {
  return {
    id: product.id,
    kind: product.kind,
    name: product.name,
    description: product.description,
    currency: product.currency,
    amountsCents: product.amountsCents,
    customMinCents: product.customMinCents,
    customMaxCents: product.customMaxCents,
    priceCents: product.priceCents,
    guests: product.guests,
    includes: product.includes,
    validityMonths: product.validityMonths,
    messageEnabled: product.messageEnabled,
    designColour: product.designColour,
    shared: product.shared,
  };
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw ApiError.notFound();
  return scope.locationId;
}

function publicBaseUrl(): string {
  const base = process.env.PUBLIC_BOOKING_BASE_URL;
  if (!base) throw shopClosed();
  return base;
}

function shopClosed(): ApiError {
  return ApiError.conflict('GIFT_CARD_SHOP_CLOSED', 'This restaurant does not sell gift cards online at the moment.');
}

function providerUnavailable(): ApiError {
  return new ApiError(
    HttpStatus.BAD_GATEWAY,
    'server',
    'PAYMENT_PROVIDER_UNAVAILABLE',
    'The payment could not be started. Please try again.',
  );
}

function refundUnavailable(): ApiError {
  return ApiError.conflict(
    'GIFT_CARD_REFUND_UNAVAILABLE',
    'This refund cannot be made from Guestit: refund it in the payment provider’s admin, then cancel the card.',
  );
}

function refundFailed(): ApiError {
  return new ApiError(
    HttpStatus.BAD_GATEWAY,
    'server',
    'GIFT_CARD_REFUND_FAILED',
    'The payment provider did not refund. Check the provider’s admin before trying again.',
  );
}

function refundRetryLater(): ApiError {
  return ApiError.conflict(
    'GIFT_CARD_REFUND_RETRY_LATER',
    'The payment provider asks to wait before this refund; nothing changed. Try again in a few minutes.',
  );
}

/** What PAY. shows with the refund (at most 32 characters): our order reference, no personal data. */
function refundDescription(orderId: string): string {
  return `Refund ${orderId.slice(0, 18)}`;
}
