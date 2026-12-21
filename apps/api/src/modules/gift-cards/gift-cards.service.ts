import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type ArchiveGiftCardProductRequest,
  type CancelGiftCardRequest,
  type CreateGiftCardProductRequest,
  type ExtendGiftCardRequest,
  formatGiftCardCode,
  GIFT_CARD_LIMITS,
  type GiftCard,
  type GiftCardDetail,
  type GiftCardEntry,
  type GiftCardEntryKind,
  type GiftCardKind,
  type GiftCardList,
  type GiftCardListQuery,
  type GiftCardPaidWith,
  type GiftCardProduct,
  type GiftCardProductList,
  type GiftCardProductTypeLink,
  type UpdateGiftCardProductTypeLinkRequest,
  type GiftCardStatus,
  type GiftCardClaim,
  type GiftCardClaimStatus,
  type GiftCardVoucherQueued,
  type PublicGiftCardCheck,
  type ReleaseGiftCardClaimRequest,
  type ReservationGiftCardLine,
  type Locale,
  type PublicVoucher,
  type LookupGiftCardRequest,
  type RedeemGiftCardRequest,
  type ReverseGiftCardEntryRequest,
  type SellGiftCardRequest,
  type SoldGiftCard,
  type UpdateGiftCardProductRequest,
} from '@guestit/contracts';
import {
  currentBusinessDate,
  NotificationPlanner,
  voucherLinkBinding,
  voucherPageUrl,
  voucherPdf,
} from '@guestit/backend';
import { type ExpressionBuilder, type Selectable, sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import type { IdempotencyCaller, IdempotencyReplayer } from '../idempotency/idempotency';
import { IdempotencyReplayers } from '../idempotency/idempotency';
import { PermissionChecker } from '../tenancy/access';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { WidgetAssetsService } from '../widget-design/widget-assets.service';
import { GiftCardCodes, voucherTokenHash } from './gift-card-codes';
import {
  addMonths,
  checkSaleMessage,
  checkSharedImage,
  checkTypeLinkSwitch,
  decodeCursor,
  encodeCursor,
  likePattern,
  monthOf,
  packageReservationType,
  saleValue,
} from './gift-card-rules';

export const GIFT_CARD_SALE_REPLAY = 'gift-card-sale';

/** A public route's scope: always one location (the booking page's). */
type PublicScope = { organisationId: string; locationId: string };

/** A card row with its current balance (the balance_after of its highest seq). */
export type CardRow = Awaited<ReturnType<ReturnType<GiftCardsService['cardRows']>['executeTakeFirstOrThrow']>>;

/** Who bought a card and how it was paid: what `issueWithin` writes besides the product and the value. */
export interface IssueSale {
  buyerName: string;
  buyerEmail: string | null;
  recipientName: string | null;
  message: string | null;
  paymentMethod: GiftCardPaidWith;
  /** Left out: the location's default language. */
  language?: Locale | undefined;
}

/**
 * Gift cards and packages (FEAT-025 P1; register DR-164). The rules:
 * - no money moves through Guestit (decision B19): a sale records how the
 *   restaurant was paid;
 * - the balance is never stored: every change is a new ledger entry, numbered
 *   per card and written under a row lock on the card, and the database
 *   refuses a negative balance and any change to an entry;
 * - the code is returned once, by the sale; it is never logged, audited,
 *   stored in clear or answered again (register DR-168);
 * - a shared card (from an organisation-wide product) is valid in every
 *   location of its organisation and is 404 everywhere else.
 */
@Injectable()
export class GiftCardsService extends ScopedRepository implements IdempotencyReplayer {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
    @Inject(GiftCardCodes) private readonly codes: GiftCardCodes | null,
    @Inject(IdempotencyReplayers) replayers: IdempotencyReplayers,
    @Inject(NotificationPlanner) private readonly notifications: NotificationPlanner,
    @Inject(WidgetAssetsService) private readonly assets: WidgetAssetsService,
  ) {
    super(database);
    replayers.register(GIFT_CARD_SALE_REPLAY, this);
  }

  // ── Products ──────────────────────────────────────────────────────────────

  /**
   * A location's list: its own products and the shared ones, shared first. With
   * no location in scope (HQ, register DR-171 d): the shared products only.
   */
  listProducts(scope: TenantContext): Promise<GiftCardProductList> {
    return this.inScope(scope, async (trx) => {
      await productHome(trx, scope);
      const rows = await this.productRows(trx, scope).where('archived_at', 'is', null).execute();
      return { items: rows.map(toProduct) };
    });
  }

  /** With no location in scope, HQ makes a shared product (location_id NULL, DR-171 d). */
  createProduct(scope: TenantContext, body: CreateGiftCardProductRequest, actor: AuditActor): Promise<GiftCardProduct> {
    const location = scope.locationId ?? null;
    return this.inScope(scope, async (trx) => {
      const { currency } = await productHome(trx, scope);
      if (location === null) refuseSharedType(body.reservationTypeId);
      else await ownReservationType(trx, scope, body.reservationTypeId);
      checkTypeLinkSwitch(location, body.locationsMayLinkType);
      await this.checkImage(trx, scope, body.designImageId);
      const lockKey = `gift-card-products:${location ?? `shared:${scope.organisationId}`}`;
      await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);
      const count = await trx
        .selectFrom('gift_card_product')
        .select((eb) => [eb.fn.countAll<string>().as('n'), sql<number>`coalesce(max(position), -1)::int`.as('last')])
        .where('organisation_id', '=', scope.organisationId)
        .where((eb) => (location === null ? eb('location_id', 'is', null) : eb('location_id', '=', location)))
        .where('archived_at', 'is', null)
        .executeTakeFirstOrThrow();
      const limit = location === null ? GIFT_CARD_LIMITS.sharedProducts : GIFT_CARD_LIMITS.productsPerLocation;
      if (Number(count.n) >= limit) {
        throw ApiError.conflict(
          'GIFT_CARD_PRODUCT_LIMIT',
          location === null
            ? `An organisation can share at most ${limit} gift cards and packages.`
            : `A location can sell at most ${limit} gift cards and packages.`,
        );
      }
      const now = this.clock.now();
      const row = await trx
        .insertInto('gift_card_product')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          kind: body.kind,
          currency,
          position: count.last + 1,
          created_at: now,
          updated_at: now,
          created_by: actor.actorId,
          ...productColumns(body),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const product = await this.product(trx, scope, row.id);
      await this.write(trx, scope, actor, 'giftcardproduct.create', 'gift_card_product', row.id, null, product);
      return product;
    });
  }

  updateProduct(
    scope: TenantContext,
    id: string,
    body: UpdateGiftCardProductRequest,
    actor: AuditActor,
  ): Promise<GiftCardProduct> {
    return this.inScope(scope, async (trx) => {
      const before = await this.product(trx, scope, id, { own: true, lock: true });
      if (before.version !== body.version) throw stale('product');
      if (before.kind !== body.kind) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation',
          'GIFT_CARD_KIND_FIXED',
          'A gift card stays a gift card and a package a package; make a new product instead.',
          [{ field: 'kind', code: 'GIFT_CARD_KIND_FIXED' }],
        );
      }
      if (scope.locationId) await ownReservationType(trx, scope, body.reservationTypeId);
      else refuseSharedType(body.reservationTypeId);
      // DR-174 h: turning the switch off keeps the locations' links; they stop applying (packageReservationType).
      checkTypeLinkSwitch(scope.locationId ?? null, body.locationsMayLinkType);
      // Left out: unchanged; the image is checked only when one is (re)chosen.
      if (body.designImageId !== undefined && body.designImageId !== before.designImageId) {
        await this.checkImage(trx, scope, body.designImageId);
      }
      await trx
        .updateTable('gift_card_product')
        .set((eb) => ({ ...productColumns(body), updated_at: this.clock.now(), version: eb('version', '+', 1) }))
        .where('organisation_id', '=', scope.organisationId)
        .where((eb) => ownProduct(eb, scope))
        .where('id', '=', id)
        .execute();
      const after = await this.product(trx, scope, id);
      await this.write(trx, scope, actor, 'giftcardproduct.update', 'gift_card_product', id, before, after);
      return after;
    });
  }

  archiveProduct(
    scope: TenantContext,
    id: string,
    body: ArchiveGiftCardProductRequest,
    actor: AuditActor,
  ): Promise<GiftCardProduct> {
    return this.inScope(scope, async (trx) => {
      const before = await this.product(trx, scope, id, { own: true, lock: true });
      if (before.version !== body.version) throw stale('product');
      const now = this.clock.now();
      await trx
        .updateTable('gift_card_product')
        .set((eb) => ({ archived_at: now, active: false, updated_at: now, version: eb('version', '+', 1) }))
        .where('organisation_id', '=', scope.organisationId)
        .where((eb) => ownProduct(eb, scope))
        .where('id', '=', id)
        .execute();
      const after = await this.product(trx, scope, id, { archived: true });
      await this.write(trx, scope, actor, 'giftcardproduct.archive', 'gift_card_product', id, before, after);
      return after;
    });
  }

  // ── A location's reservation type for a shared package (DR-174 h) ──────────

  /** The type this location linked to a shared package, and whether head office allows a link. */
  typeLink(scope: TenantContext, productId: string): Promise<GiftCardProductTypeLink> {
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const product = await sharedPackage(trx, scope, productId);
      return toTypeLink(product, await linkRow(trx, scope, productId));
    });
  }

  /**
   * Links one of this location's active types to a shared package, or none.
   * A type needs head office's switch (409); clearing does not, so a location
   * can tidy up a link that stopped applying. Version-checked (0 = no row yet);
   * the application never deletes a link, it sets the type to null.
   */
  updateTypeLink(
    scope: TenantContext,
    productId: string,
    body: UpdateGiftCardProductTypeLinkRequest,
    actor: AuditActor,
  ): Promise<GiftCardProductTypeLink> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const product = await sharedPackage(trx, scope, productId);
      if (body.reservationTypeId !== null && !product.locations_may_link_type) {
        throw ApiError.conflict(
          'GIFT_CARD_TYPE_LINK_NOT_ALLOWED',
          'Head office has not allowed the locations to link a reservation type to this package.',
        );
      }
      const row = await linkRow(trx, scope, productId, true);
      if ((row?.version ?? 0) !== body.version) throw stale('link');
      if (body.reservationTypeId !== null) await activeOwnType(trx, scope, body.reservationTypeId);
      const now = this.clock.now();
      if (row) {
        await trx
          .updateTable('gift_card_product_location_type')
          .set((eb) => ({
            reservation_type_id: body.reservationTypeId,
            version: eb('version', '+', 1),
            updated_at: now,
            updated_by: actor.actorId,
          }))
          .where('organisation_id', '=', scope.organisationId)
          .where('product_id', '=', productId)
          .where('location_id', '=', location)
          .execute();
      } else {
        // Two first saves at once: the second finds the row and is stale, as with any version.
        const made = await trx
          .insertInto('gift_card_product_location_type')
          .values({
            organisation_id: scope.organisationId,
            product_id: productId,
            location_id: location,
            reservation_type_id: body.reservationTypeId,
            created_at: now,
            updated_at: now,
            updated_by: actor.actorId,
          })
          .onConflict((oc) => oc.columns(['product_id', 'location_id']).doNothing())
          .returning('product_id')
          .executeTakeFirst();
        if (!made) throw stale('link');
      }
      await this.write(
        trx,
        scope,
        actor,
        'giftcardproduct.location_type',
        'gift_card_product',
        productId,
        { reservationTypeId: row?.reservation_type_id ?? null },
        { reservationTypeId: body.reservationTypeId, allowed: product.locations_may_link_type },
      );
      return toTypeLink(product, await linkRow(trx, scope, productId));
    });
  }

  // ── Cards ─────────────────────────────────────────────────────────────────

  list(scope: TenantContext, query: GiftCardListQuery): Promise<GiftCardList> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const { zone, currency } = await ownLocation(trx, scope);
      let rows = this.cardRows(trx, scope);
      if (query.status) rows = rows.where('c.status', '=', query.status);
      if (query.kind) rows = rows.where('c.kind', '=', query.kind);
      if (query.productId) rows = rows.where('c.product_id', '=', query.productId);
      if (query.q) {
        const q = query.q;
        const pattern = likePattern(q);
        rows = rows.where((eb) =>
          eb.or([
            eb('c.code_last4', '=', q.toUpperCase()),
            eb('c.buyer_name', 'ilike', pattern),
            eb('c.recipient_name', 'ilike', pattern),
          ]),
        );
      }
      if (query.cursor) {
        const cursor = decodeCursor(query.cursor);
        if (!cursor) throw ApiError.validation([{ field: 'cursor', code: 'invalid' }]);
        rows = rows.where((eb) =>
          eb.or([
            eb('c.created_at', '<', new Date(cursor.createdAt)),
            eb.and([eb('c.created_at', '=', new Date(cursor.createdAt)), eb('c.id', '<', cursor.id)]),
          ]),
        );
      }
      const page = await rows
        .orderBy('c.created_at', 'desc')
        .orderBy('c.id', 'desc')
        .limit(GIFT_CARD_LIMITS.pageSize + 1)
        .execute();
      const items = page.slice(0, GIFT_CARD_LIMITS.pageSize).map(toCard);
      const last = items[items.length - 1];
      const nextCursor =
        page.length > GIFT_CARD_LIMITS.pageSize && last
          ? encodeCursor({ createdAt: last.createdAt, id: last.id })
          : null;

      const today = await currentBusinessDate(trx, location, zone, this.clock.now());
      const month = monthOf(today);
      const flows = await trx
        .selectFrom('gift_card_entry')
        .select([
          sql<string>`coalesce(sum(amount_cents) FILTER (WHERE kind = 'issue'), 0)`.as('sold'),
          sql<string>`coalesce(-sum(amount_cents) FILTER (WHERE kind IN ('redeem', 'reverse')), 0)`.as('redeemed'),
        ])
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', location)
        .where('business_date', '>=', sql<Date>`${month.first}::date`)
        .where('business_date', '<=', sql<Date>`${month.last}::date`)
        .executeTakeFirstOrThrow();
      const outstanding = await trx
        .selectFrom('gift_card as c')
        .select(sql<string>`coalesce(sum(${balanceOf()}), 0)`.as('open'))
        .where('c.organisation_id', '=', scope.organisationId)
        .where('c.location_id', '=', location)
        .where('c.status', '=', 'active')
        .executeTakeFirstOrThrow();
      return {
        items,
        nextCursor,
        totals: {
          currency,
          soldMonthCents: Number(flows.sold),
          redeemedMonthCents: Number(flows.redeemed),
          outstandingCents: Number(outstanding.open),
        },
      };
    });
  }

  get(scope: TenantContext, id: string): Promise<GiftCardDetail> {
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      return this.detail(trx, scope, await this.card(trx, scope, id));
    });
  }

  /**
   * By the code, or by the link token of the voucher page (the QR; DR-171 f):
   * matched on its stored hash, as the public page does, but in the staff
   * scope — any status, so staff see why a card cannot be used. The token is
   * never logged or audited, like the code.
   */
  lookup(scope: TenantContext, body: LookupGiftCardRequest): Promise<GiftCardDetail> {
    // The token needs no key; the code needs the HMAC key (else 503 as before).
    const match =
      'token' in body
        ? { column: 'c.public_token_hash' as const, value: voucherTokenHash(body.token) }
        : { column: 'c.code_hmac' as const, value: this.codesOrUnavailable().hmac(body.code) };
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const row = await this.cardRows(trx, scope).where(match.column, '=', match.value).executeTakeFirst();
      // Unknown and "sold elsewhere, not shared" are the same answer.
      if (!row) throw ApiError.notFound();
      return this.detail(trx, scope, row);
    });
  }

  sell(scope: TenantContext, body: SellGiftCardRequest, actor: AuditActor): Promise<SoldGiftCard> {
    this.codesOrUnavailable();
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const { product, value } = await this.quote(trx, scope, body);
      return this.issueWithin(
        trx,
        scope,
        product,
        value,
        {
          buyerName: body.buyerName,
          buyerEmail: body.buyerEmail ?? null,
          recipientName: body.recipientName ?? null,
          message: body.message ?? null,
          paymentMethod: body.paymentMethod,
          language: body.language,
        },
        actor,
      );
    });
  }

  /** Selling and looking up codes work: the code key and the encryption key are configured. */
  codesAvailable(): boolean {
    return this.codes !== null;
  }

  /**
   * The product on sale here and the value of a sale of it, computed from the
   * product (never from the caller's price). Shared by the sale at the
   * counter and the online shop's order (FEAT-025 P2).
   */
  async quote(
    trx: Transaction<DB>,
    scope: TenantContext,
    choice: { productId: string; amountCents?: number | undefined; message?: string | null | undefined },
  ): Promise<{ product: GiftCardProduct; value: number }> {
    const product = await this.product(trx, scope, choice.productId);
    if (!product.active) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'validation',
        'GIFT_CARD_PRODUCT_INACTIVE',
        'This gift card or package is not on sale.',
        [{ field: 'productId', code: 'GIFT_CARD_PRODUCT_INACTIVE' }],
      );
    }
    const value = saleValue(product, choice.amountCents);
    checkSaleMessage(product.messageEnabled, choice.message);
    return { product, value };
  }

  /**
   * The product of an order paid online (P2), even when it was archived or
   * taken off sale after the order: the guest has paid for it.
   */
  productForIssue(trx: Transaction<DB>, scope: TenantContext, id: string): Promise<GiftCardProduct> {
    return this.product(trx, scope, id, { archived: true });
  }

  /** The selling location's name, currency and default language (404 outside the scope). */
  sellingLocation(
    trx: Transaction<DB>,
    scope: TenantContext,
  ): Promise<{ zone: string; currency: string; language: Locale; name: string }> {
    return ownLocation(trx, scope);
  }

  /** The products on sale at the location: its own active ones and the shared ones (the online shop, P2). */
  async activeProducts(trx: Transaction<DB>, scope: TenantContext): Promise<GiftCardProduct[]> {
    const rows = await this.productRows(trx, scope)
      .where('archived_at', 'is', null)
      .where('active', '=', true)
      .execute();
    return rows.map(toProduct);
  }

  /**
   * Whether a card was used (P2's refund rule): redemptions or reversals in its
   * ledger, and a live claim of a booking at this location.
   */
  async usage(
    trx: Transaction<DB>,
    scope: TenantContext,
    cardId: string,
  ): Promise<{ redemptions: number; reserved: boolean }> {
    const row = await trx
      .selectFrom('gift_card_entry')
      .select(sql<string>`count(*)`.as('n'))
      .where('organisation_id', '=', scope.organisationId)
      .where('gift_card_id', '=', cardId)
      .where('kind', 'in', ['redeem', 'reverse'])
      .executeTakeFirstOrThrow();
    const claim = await liveClaim(trx, scope, cardId);
    return { redemptions: Number(row.n), reserved: claim !== undefined };
  }

  /**
   * Issues one card, inside the caller's transaction: the card, its `issue`
   * entry, the `giftcard.sell` audit row and the voucher e-mail job, all or
   * nothing (FEAT-025 § 3.3). The one issue path: the sale at the counter and
   * the online shop (P2, `paymentMethod: online`) both come here. The value
   * was decided by `quote` (or, for a paid order, when it was ordered).
   */
  async issueWithin(
    trx: Transaction<DB>,
    scope: TenantContext,
    product: GiftCardProduct,
    value: number,
    sale: IssueSale,
    actor: AuditActor,
    auditExtra: Record<string, unknown> = {},
  ): Promise<SoldGiftCard> {
    const codes = this.codesOrUnavailable();
    const location = locationOf(scope);
    const { zone, language: standard } = await ownLocation(trx, scope);
    const language = sale.language ?? standard;
    const now = this.clock.now();
    const today = await currentBusinessDate(trx, location, zone, now);
    const code = codes.newCode();
    // The id is drawn first: the sealed code is bound to it.
    const { id: cardId } = await sql<{ id: string }>`SELECT app_uuid_v7() AS id`
      .execute(trx)
      .then((result) => result.rows[0]!);
    const token = codes.newToken();
    const card = await trx
      .insertInto('gift_card')
      .values({
        id: cardId,
        organisation_id: scope.organisationId,
        location_id: location,
        product_id: product.id,
        kind: product.kind,
        product_name: product.name,
        package_guests: product.guests,
        package_includes: product.includes,
        currency: product.currency,
        initial_cents: value,
        shared: product.shared,
        code_hmac: codes.hmac(code),
        code_last4: code.slice(-4),
        code_sealed: codes.seal(cardId, code),
        public_token_hash: token.hash,
        public_token_sealed: codes.seal(voucherLinkBinding(cardId), token.token),
        language,
        issued_on: today,
        expires_on: addMonths(today, product.validityMonths),
        buyer_name: sale.buyerName,
        buyer_email: sale.buyerEmail,
        recipient_name: sale.recipientName,
        message: sale.message,
        payment_method: sale.paymentMethod,
        created_at: now,
        created_by: actor.actorId,
        updated_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.entry(trx, scope, card.id, 1, {
      kind: 'issue',
      amount: value,
      balanceAfter: value,
      businessDate: today,
      actor,
      now,
    });
    const detail = await this.detail(trx, scope, await this.card(trx, scope, card.id));
    await this.write(trx, scope, actor, 'giftcard.sell', 'gift_card', card.id, null, {
      ...auditView(detail),
      ...auditExtra,
    });
    // FEAT-025 § 3.3: the voucher e-mail, queued in this transaction (notifications never undo a sale).
    await this.notifications.voucher(
      trx,
      { organisationId: scope.organisationId, locationId: location },
      { giftCardId: card.id, language, email: sale.buyerEmail },
      now,
    );
    return { code: formatGiftCardCode(code), card: detail };
  }

  redeem(scope: TenantContext, id: string, body: RedeemGiftCardRequest, actor: AuditActor): Promise<GiftCardDetail> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const { zone } = await ownLocation(trx, scope);
      const card = await this.card(trx, scope, id, true);
      if (card.version !== body.version) throw stale('card');
      const now = this.clock.now();
      const today = await currentBusinessDate(trx, location, zone, now);
      if (card.status !== 'active') throw notActive(card.status as GiftCardStatus);
      if (localDate(card.expires_on) < today) {
        throw ApiError.conflict('GIFT_CARD_EXPIRED', 'This card has expired; a manager can extend it.');
      }
      const balance = Number(card.balance);
      let amount: number;
      if (card.kind === 'package') {
        if (body.amountCents !== undefined) {
          throw ApiError.validation([{ field: 'amountCents', code: 'GIFT_CARD_PACKAGE_WHOLE' }]);
        }
        amount = balance;
      } else {
        if (body.amountCents === undefined) throw ApiError.validation([{ field: 'amountCents', code: 'required' }]);
        amount = body.amountCents;
        if (amount > balance) {
          throw ApiError.conflict('GIFT_CARD_BALANCE_TOO_LOW', 'The amount is more than the balance of the card.');
        }
      }
      // Slice 3 (DR-170): a package reserved for a booking here is redeemed with that claim.
      const claim = card.kind === 'package' ? await liveClaim(trx, scope, id) : null;
      const reservationId = body.reservationId ?? claim?.reservation_id ?? null;
      if (reservationId) await ownReservation(trx, scope, reservationId);
      const after = balance - amount;
      const entryId = await this.entry(trx, scope, id, Number(card.seq) + 1, {
        kind: 'redeem',
        amount: -amount,
        balanceAfter: after,
        businessDate: today,
        reservationId,
        actor,
        now,
      });
      await this.bump(trx, scope, id, after === 0 ? 'used' : 'active', now);
      if (claim) {
        await trx
          .updateTable('reservation_gift_card')
          .set({ status: 'redeemed', entry_id: entryId, updated_at: now })
          .where('id', '=', claim.id)
          .execute();
      }
      const detail = await this.detail(trx, scope, await this.card(trx, scope, id));
      await this.write(trx, scope, actor, 'giftcard.redeem', 'gift_card', id, null, {
        amountCents: amount,
        balanceAfterCents: after,
        reservationId,
        ...(claim ? { claimId: claim.id } : {}),
      });
      return detail;
    });
  }

  reverse(
    scope: TenantContext,
    id: string,
    body: ReverseGiftCardEntryRequest,
    actor: AuditActor,
  ): Promise<GiftCardDetail> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const { zone } = await ownLocation(trx, scope);
      const card = await this.card(trx, scope, id, true);
      if (card.version !== body.version) throw stale('card');
      if (card.status !== 'active' && card.status !== 'used') throw notActive(card.status as GiftCardStatus);
      const target = await trx
        .selectFrom('gift_card_entry as e')
        .select(['e.id', 'e.kind', 'e.amount_cents', sql<string>`to_char(e.business_date, 'YYYY-MM-DD')`.as('day')])
        .select((eb) =>
          eb
            .exists(eb.selectFrom('gift_card_entry as r').select('r.id').whereRef('r.reverses_entry_id', '=', 'e.id'))
            .as('reversed'),
        )
        .where('e.organisation_id', '=', scope.organisationId)
        .where('e.gift_card_id', '=', id)
        .where('e.id', '=', body.entryId)
        .executeTakeFirst();
      if (!target || target.kind !== 'redeem' || target.reversed) {
        throw ApiError.conflict('GIFT_CARD_ENTRY_NOT_REVERSIBLE', 'Only a redemption can be undone, and only once.');
      }
      const now = this.clock.now();
      const today = await currentBusinessDate(trx, location, zone, now);
      // The same business day is part of redeeming; later it is a correction (FEAT-025 § 3.4).
      if (target.day !== today && actor.actorId) {
        const decision = await this.permissions.decide(actor.actorId, 'giftcard.adjust', {
          organisationId: scope.organisationId,
          locationId: location,
        });
        if (decision !== 'granted') throw ApiError.forbidden();
      }
      const amount = -target.amount_cents;
      const after = Number(card.balance) + amount;
      await this.entry(trx, scope, id, Number(card.seq) + 1, {
        kind: 'reverse',
        amount,
        balanceAfter: after,
        businessDate: today,
        reversesEntryId: target.id,
        reason: body.reason,
        actor,
        now,
      });
      await this.bump(trx, scope, id, 'active', now);
      const detail = await this.detail(trx, scope, await this.card(trx, scope, id));
      await this.write(trx, scope, actor, 'giftcard.reverse', 'gift_card', id, null, {
        entryId: target.id,
        amountCents: amount,
        balanceAfterCents: after,
        reason: body.reason,
      });
      return detail;
    });
  }

  extend(scope: TenantContext, id: string, body: ExtendGiftCardRequest, actor: AuditActor): Promise<GiftCardDetail> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      const { zone } = await ownLocation(trx, scope);
      const card = await this.card(trx, scope, id, true);
      if (card.version !== body.version) throw stale('card');
      if (card.status !== 'active' && card.status !== 'expired') {
        throw ApiError.conflict(
          'GIFT_CARD_NOT_EXTENDABLE',
          'Only a card that is valid or has expired can be extended.',
        );
      }
      const now = this.clock.now();
      const today = await currentBusinessDate(trx, location, zone, now);
      const current = localDate(card.expires_on);
      if (body.expiresOn <= current || body.expiresOn < today) {
        throw ApiError.validation([{ field: 'expiresOn', code: 'GIFT_CARD_EXPIRY_NOT_LATER' }]);
      }
      // An expired card gets back what its expiry wrote off.
      let restore = 0;
      if (card.status === 'expired') {
        const expiry = await trx
          .selectFrom('gift_card_entry')
          .select('amount_cents')
          .where('organisation_id', '=', scope.organisationId)
          .where('gift_card_id', '=', id)
          .where('kind', '=', 'expire')
          .orderBy('seq', 'desc')
          .limit(1)
          .executeTakeFirst();
        restore = -(expiry?.amount_cents ?? 0);
      }
      const after = Number(card.balance) + restore;
      await this.entry(trx, scope, id, Number(card.seq) + 1, {
        kind: 'extend',
        amount: restore,
        balanceAfter: after,
        businessDate: today,
        expiresOn: body.expiresOn,
        reason: body.reason ?? null,
        actor,
        now,
      });
      await trx
        .updateTable('gift_card')
        .set((eb) => ({
          expires_on: body.expiresOn,
          status: after > 0 ? 'active' : 'used',
          updated_at: now,
          version: eb('version', '+', 1),
        }))
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', id)
        .execute();
      const detail = await this.detail(trx, scope, await this.card(trx, scope, id));
      await this.write(trx, scope, actor, 'giftcard.extend', 'gift_card', id, null, {
        expiresOnBefore: current,
        expiresOn: body.expiresOn,
        restoredCents: restore,
        reason: body.reason ?? null,
      });
      return detail;
    });
  }

  cancel(scope: TenantContext, id: string, body: CancelGiftCardRequest, actor: AuditActor): Promise<GiftCardDetail> {
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const card = await this.card(trx, scope, id, true);
      if (card.version !== body.version) throw stale('card');
      return this.cancelLocked(trx, scope, card, body.reason, actor);
    });
  }

  /** A card under a row lock, in the caller's transaction (the online refund, P2, checks it before cancelling). */
  lockedCard(trx: Transaction<DB>, scope: TenantContext, id: string): Promise<CardRow> {
    return this.card(trx, scope, id, true);
  }

  /**
   * Cancels a card the caller has locked: a `cancel` entry writing off the
   * balance, the status, the audit row. The one cancel path, shared by staff's
   * cancel and the shop's refund of a card bought online (P2: `giftcard.refund`, with the order).
   */
  async cancelLocked(
    trx: Transaction<DB>,
    scope: TenantContext,
    card: CardRow,
    reason: string,
    actor: AuditActor,
    audit: { action: string; extra: Record<string, unknown> } = { action: 'giftcard.cancel', extra: {} },
  ): Promise<GiftCardDetail> {
    const location = locationOf(scope);
    if (card.status !== 'active') throw notActive(card.status as GiftCardStatus);
    const { zone } = await ownLocation(trx, scope);
    const now = this.clock.now();
    const today = await currentBusinessDate(trx, location, zone, now);
    const balance = Number(card.balance);
    await this.entry(trx, scope, card.id, Number(card.seq) + 1, {
      kind: 'cancel',
      amount: -balance,
      balanceAfter: 0,
      businessDate: today,
      reason,
      actor,
      now,
    });
    await this.bump(trx, scope, card.id, 'cancelled', now);
    const detail = await this.detail(trx, scope, await this.card(trx, scope, card.id));
    await this.write(trx, scope, actor, audit.action, 'gift_card', card.id, null, {
      writtenOffCents: balance,
      reason,
      ...audit.extra,
    });
    return detail;
  }

  // ── Replay of a sale (IdempotencyReplayer) ───────────────────────────────

  /** The stored answer never holds the code. */
  // ── The voucher (P1 slice 2; DR-168) ─────────────────────────────────────

  /**
   * "Resend": the voucher e-mail once more to the buyer's address. Only an
   * active card with an address, at the location that sold it (another
   * location of a shared card cannot show the seller's name and design).
   */
  resendVoucher(scope: TenantContext, id: string, actor: AuditActor): Promise<GiftCardVoucherQueued> {
    this.codesOrUnavailable();
    return this.inScope(scope, async (trx) => {
      const row = await this.card(trx, scope, id);
      soldHere(row, scope);
      if (row.status !== 'active') throw notActive(row.status as GiftCardStatus);
      if (!row.buyer_email) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation',
          'GIFT_CARD_NO_EMAIL',
          'This card has no e-mail address to send the voucher to.',
        );
      }
      const queued = await this.notifications.voucher(
        trx,
        { organisationId: scope.organisationId, locationId: row.location_id },
        { giftCardId: row.id, language: row.language as Locale, email: row.buyer_email },
        this.clock.now(),
      );
      // No address, masked or not, in the audit (FEAT-025 § 7).
      await this.write(trx, scope, actor, 'giftcard.voucher_resend', 'gift_card', row.id, null, {
        notificationId: queued.notificationId,
      });
      return { toMasked: queued.toMasked ?? '' };
    });
  }

  /** The printable voucher: shows the code, so giftcard.sell, an active card, at the location that sold it; audited. */
  voucherPdf(scope: TenantContext, id: string, actor: AuditActor): Promise<{ bytes: Buffer; name: string }> {
    const codes = this.codesOrUnavailable();
    return this.inScope(scope, async (trx) => {
      const row = await this.card(trx, scope, id);
      soldHere(row, scope);
      if (row.status !== 'active') throw notActive(row.status as GiftCardStatus);
      const sealed = await trx
        .selectFrom('gift_card')
        .select(['code_sealed', 'public_token_sealed'])
        .where('id', '=', row.id)
        .executeTakeFirstOrThrow();
      const code = codes.open(row.id, sealed.code_sealed);
      const token = codes.open(voucherLinkBinding(row.id), sealed.public_token_sealed);
      // Another ENCRYPTION_KEY than at the sale: the card still works, its voucher cannot be shown.
      if (!code || !token) throw unavailable();
      const { name } = await ownLocation(trx, scope);
      // Voucher design (DR-171 e): the colour for the band and frame; the PDF carries no image.
      const design = await this.voucherDesign(trx, scope, row.product_id);
      const bytes = voucherPdf({
        colour: design.colour,
        locale: row.language as Locale,
        restaurant: name,
        kind: row.kind as GiftCardKind,
        productName: row.product_name,
        packageGuests: row.package_guests,
        packageIncludes: row.package_includes,
        currency: row.currency,
        initialCents: row.initial_cents,
        expiresOn: row.expires_on,
        recipientName: row.recipient_name,
        message: row.message,
        code: formatGiftCardCode(code),
        pageUrl: voucherPageUrl(process.env.PUBLIC_BOOKING_BASE_URL ?? '', token),
      });
      await this.write(trx, scope, actor, 'giftcard.voucher_pdf', 'gift_card', row.id, null, {});
      return { bytes, name: `voucher-${row.code_last4}.pdf` };
    });
  }

  /**
   * The public voucher page (`/bon/<token>`): resolved from the link token by
   * the public guard, in the tenant context of the location that sold it.
   * Never the code, the buyer or the ledger. An active card past its last day
   * shows as expired, as the till would refuse it.
   */
  publicVoucher(scope: { organisationId: string; locationId: string }, id: string): Promise<PublicVoucher> {
    return this.inScope(scope as TenantContext, async (trx) => {
      const row = await this.card(trx, scope as TenantContext, id);
      const location = await trx
        .selectFrom('location')
        .select(['name', 'public_slug', 'timezone'])
        .where('id', '=', scope.locationId)
        .executeTakeFirstOrThrow();
      const today = await currentBusinessDate(trx, scope.locationId, location.timezone, this.clock.now());
      const expired = row.status === 'active' && row.expires_on < today;
      const base = (process.env.PUBLIC_BOOKING_BASE_URL ?? '').replace(/\/+$/, '');
      const design = await this.voucherDesign(trx, scope as TenantContext, row.product_id);
      // The generated terms (DR-174 e): the product's validity as it stands, and the seller's own text.
      const product = await trx
        .selectFrom('gift_card_product')
        .select('validity_months')
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', row.product_id)
        .executeTakeFirst();
      const shop = await trx
        .selectFrom('gift_card_shop')
        .select('terms_extra')
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', scope.locationId)
        .executeTakeFirst();
      return {
        restaurant: location.name,
        kind: row.kind as GiftCardKind,
        productName: row.product_name,
        packageGuests: row.package_guests,
        packageIncludes: row.package_includes,
        currency: row.currency,
        initialCents: row.initial_cents,
        balanceCents: expired ? 0 : Number(row.balance),
        status: expired ? 'expired' : (row.status as GiftCardStatus),
        expiresOn: localDate(row.expires_on),
        recipientName: row.recipient_name,
        message: row.message,
        language: row.language as Locale,
        bookingUrl: base ? `${base}/book/${location.public_slug}` : null,
        designColour: design.colour,
        hasImage: design.imageId !== null,
        validityMonths: product?.validity_months ?? null,
        shared: row.shared,
        paidOnline: row.payment_method === 'online',
        termsExtra: shop?.terms_extra ?? null,
      };
    });
  }

  /**
   * The design image of a voucher's product, for the public page and the
   * e-mail (DR-171 e): only a clean image of the location that sold the card;
   * anything else (no image, being scanned, refused) is 404.
   */
  async publicVoucherImage(
    scope: { organisationId: string; locationId: string },
    id: string,
  ): Promise<{ bytes: Buffer; contentType: string }> {
    const imageId = await this.inScope(scope as TenantContext, async (trx) => {
      const row = await this.card(trx, scope as TenantContext, id);
      return (await this.voucherDesign(trx, scope as TenantContext, row.product_id)).imageId;
    });
    if (!imageId) throw ApiError.notFound();
    return this.assets.voucherContent(scope as TenantContext, imageId);
  }

  /**
   * A product's voucher design, as guests see it: its colour, and its image
   * only when that is a clean image of the location in scope (the one that
   * sold the card). The design is read from the product, not frozen on the
   * card: a changed design shows on vouchers already sold.
   */
  private async voucherDesign(
    trx: Transaction<DB>,
    scope: TenantContext,
    productId: string,
  ): Promise<{ colour: string | null; imageId: string | null }> {
    const product = await trx
      .selectFrom('gift_card_product')
      .select(['design_colour', 'design_image_id', 'location_id'])
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', productId)
      .executeTakeFirst();
    if (!product) return { colour: null, imageId: null };
    const imageId =
      product.design_image_id && product.location_id === scope.locationId
        ? (await this.assets.cleanIds(trx, scope, [product.design_image_id])).has(product.design_image_id)
          ? product.design_image_id
          : null
        : null;
    return { colour: product.design_colour, imageId };
  }

  /** Voucher design: a shared product has no image; a location's product one of its own widget images (else 422). */
  private async checkImage(trx: Transaction<DB>, scope: TenantContext, imageId: string | null | undefined) {
    checkSharedImage(scope.locationId ?? null, imageId);
    if (!imageId) return;
    try {
      await this.assets.checkUsable(trx, scope, [imageId]);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'validation',
        'WIDGET_IMAGE_UNKNOWN',
        'The image is not one of this location’s widget images, or the virus check refused it.',
        [{ field: 'designImageId', code: 'WIDGET_IMAGE_UNKNOWN' }],
      );
    }
  }

  strip(body: unknown): unknown {
    return { ...(body as SoldGiftCard), code: null };
  }

  replay(body: unknown, _caller: IdempotencyCaller): Promise<unknown> {
    return Promise.resolve(body);
  }

  // ── Reading ───────────────────────────────────────────────────────────────

  private codesOrUnavailable(): GiftCardCodes {
    if (!this.codes) throw unavailable();
    return this.codes;
  }

  /** A location's own and the shared products; with no location in scope (HQ) the shared ones only. */
  private productRows(trx: Transaction<DB>, scope: TenantContext) {
    const location = scope.locationId;
    return trx
      .selectFrom('gift_card_product')
      .selectAll()
      .where('organisation_id', '=', scope.organisationId)
      .where((eb) =>
        location
          ? eb.or([eb('location_id', '=', location), eb('location_id', 'is', null)])
          : eb('location_id', 'is', null),
      )
      .orderBy(sql`location_id IS NOT NULL`)
      .orderBy('position')
      .orderBy('id');
  }

  private async product(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    options: { own?: boolean; lock?: boolean; archived?: boolean } = {},
  ): Promise<GiftCardProduct> {
    let query = this.productRows(trx, scope).where('id', '=', id);
    if (!options.archived) query = query.where('archived_at', 'is', null);
    // A shared product belongs to HQ: a location cannot change it (404).
    if (options.own) query = query.where((eb) => ownProduct(eb, scope));
    if (options.lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return toProduct(row);
  }

  /** Cards visible at the location: sold here, or shared within the organisation. */
  cardRows(trx: Transaction<DB>, scope: TenantContext) {
    const location = locationOf(scope);
    return trx
      .selectFrom('gift_card as c')
      .select([
        'c.id',
        'c.location_id',
        'c.product_id',
        'c.kind',
        'c.product_name',
        'c.package_guests',
        'c.package_includes',
        'c.currency',
        'c.initial_cents',
        'c.code_last4',
        'c.status',
        'c.shared',
        sql<string>`to_char(c.issued_on, 'YYYY-MM-DD')`.as('issued_on'),
        sql<string>`to_char(c.expires_on, 'YYYY-MM-DD')`.as('expires_on'),
        'c.buyer_name',
        'c.buyer_email',
        'c.recipient_name',
        'c.message',
        'c.payment_method',
        'c.language',
        'c.version',
        'c.created_at',
        balanceOf().as('balance'),
        sql<number>`(SELECT max(e.seq) FROM gift_card_entry e WHERE e.gift_card_id = c.id)`.as('seq'),
      ])
      .where('c.organisation_id', '=', scope.organisationId)
      .where((eb) => eb.or([eb('c.location_id', '=', location), eb('c.shared', '=', true)]));
  }

  private async card(trx: Transaction<DB>, scope: TenantContext, id: string, lock = false): Promise<CardRow> {
    let query = this.cardRows(trx, scope).where('c.id', '=', id);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row;
  }

  private async detail(trx: Transaction<DB>, scope: TenantContext, row: CardRow): Promise<GiftCardDetail> {
    const entries = await trx
      .selectFrom('gift_card_entry as e')
      .leftJoin('user_ as u', 'u.id', 'e.actor_user_id')
      .leftJoin('gift_card_entry as r', 'r.reverses_entry_id', 'e.id')
      .select([
        'e.id',
        'e.kind',
        'e.amount_cents',
        'e.balance_after_cents',
        'e.location_id',
        'e.reservation_id',
        'e.reverses_entry_id',
        'e.reason',
        'e.actor_user_id',
        'e.occurred_at',
        'u.name as actor_name',
        'r.id as reversed_by',
        sql<string>`to_char(e.business_date, 'YYYY-MM-DD')`.as('day'),
        sql<string | null>`to_char(e.expires_on, 'YYYY-MM-DD')`.as('expires'),
      ])
      .where('e.organisation_id', '=', scope.organisationId)
      .where('e.gift_card_id', '=', row.id)
      .orderBy('e.seq')
      .execute();
    return {
      ...toCard(row),
      buyerEmail: row.buyer_email,
      message: row.message,
      packageGuests: row.package_guests,
      packageIncludes: row.package_includes,
      paymentMethod: row.payment_method as GiftCardPaidWith,
      claims: await claimsOf(trx, scope, row.id),
      entries: entries.map((e): GiftCardEntry => ({
        id: e.id,
        kind: e.kind as GiftCardEntryKind,
        amountCents: e.amount_cents,
        balanceAfterCents: e.balance_after_cents,
        businessDate: e.day,
        locationId: e.location_id,
        reservationId: e.reservation_id,
        reversesEntryId: e.reverses_entry_id,
        reversedByEntryId: e.reversed_by,
        reason: e.reason,
        expiresOn: e.expires,
        actorUserId: e.actor_user_id,
        actorName: e.actor_name,
        occurredAt: new Date(e.occurred_at).toISOString(),
      })),
    };
  }

  // ── Packages booked through the widget (slice 3; DR-170) ──────────────────

  /** The reservation editor's line: the package reserved for it or the card noted on it. */
  reservationLine(scope: TenantContext, reservationId: string): Promise<ReservationGiftCardLine> {
    return this.inScope(scope, async (trx) => {
      const reservation = await trx
        .selectFrom('reservation')
        .select('id')
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', reservationId)
        .executeTakeFirst();
      if (!reservation) throw ApiError.notFound();
      const claim = await claimRows(trx, scope).where('g.reservation_id', '=', reservationId).executeTakeFirst();
      if (!claim) return { line: null };
      const card = await this.cardRows(trx, scope).where('c.id', '=', claim.gift_card_id).executeTakeFirst();
      return { line: card ? { claim: toClaim(claim), card: toCard(card) } : null };
    });
  }

  /** Staff release a reserved package (a no-show: the guest may book again). */
  releaseClaim(
    scope: TenantContext,
    id: string,
    claimId: string,
    body: ReleaseGiftCardClaimRequest,
    actor: AuditActor,
  ): Promise<GiftCardDetail> {
    return this.inScope(scope, async (trx) => {
      const card = await this.card(trx, scope, id, true);
      if (card.version !== body.version) throw stale('card');
      const claim = await claimRows(trx, scope)
        .where('g.gift_card_id', '=', id)
        .where('g.id', '=', claimId)
        .executeTakeFirst();
      if (!claim) throw ApiError.notFound();
      if (claim.status !== 'reserved') {
        throw ApiError.conflict('GIFT_CARD_CLAIM_NOT_RESERVED', 'This package is no longer reserved for the booking.');
      }
      const now = this.clock.now();
      await trx
        .updateTable('reservation_gift_card')
        .set({ status: 'released', updated_at: now })
        .where('id', '=', claimId)
        .execute();
      await this.bump(trx, scope, id, card.status as GiftCardStatus, now);
      const detail = await this.detail(trx, scope, await this.card(trx, scope, id));
      await this.write(trx, scope, actor, 'giftcard.claim_release', 'gift_card', id, null, {
        claimId,
        reservationId: claim.reservation_id,
      });
      return detail;
    });
  }

  /** The widget's code check: what the card is and how it books; one 404 for every reason it cannot be used. */
  publicCheck(scope: PublicScope, body: { code: string }): Promise<PublicGiftCardCheck> {
    return this.inScope(scope, async (trx) => {
      const usable = await this.usableCard(trx, scope, body.code, null);
      return {
        kind: usable.row.kind as GiftCardKind,
        productName: usable.row.product_name,
        packageGuests: usable.row.package_guests,
        packageIncludes: usable.row.package_includes,
        reservationTypeId: usable.reservationTypeId,
        currency: usable.row.currency,
        balanceCents: Number(usable.row.balance),
        expiresOn: localDate(usable.row.expires_on),
      };
    });
  }

  /**
   * Inside the public booking's transaction, before the reservation is made:
   * the card behind the code, locked, usable on the booking date. Answers the
   * reservation type a package books with.
   */
  async claimForBooking(
    trx: Transaction<DB>,
    scope: PublicScope,
    code: string,
    date: string,
  ): Promise<{ cardId: string; kind: GiftCardKind; reservationTypeId: string | null }> {
    const usable = await this.usableCard(trx, scope, code, date);
    return {
      cardId: usable.row.id,
      kind: usable.row.kind as GiftCardKind,
      reservationTypeId: usable.reservationTypeId,
    };
  }

  /** Whether codes can be looked up here: GIFT_CARD_CODE_SECRET and ENCRYPTION_KEY are configured. */
  get codesConfigured(): boolean {
    return this.codes !== null;
  }

  /**
   * DR-191 (K), review round 4: the reservation type the package behind this
   * code books with here, for availability and holds — the card checked by the
   * booking's own rules (usable here, active, not past its last day or the
   * date, not reserved for another live booking), with the card's last day.
   * Null for a code that cannot be used and for a card that is no package or
   * books no type. Writes nothing.
   */
  async packageTypeOf(
    trx: Transaction<DB>,
    scope: PublicScope,
    code: string,
    date: string | null,
  ): Promise<{ reservationTypeId: string; lastDay: string } | null> {
    try {
      const usable = await this.usableCard(trx, scope, code, null);
      if (usable.row.kind !== 'package' || usable.reservationTypeId === null) return null;
      const lastDay = localDate(usable.row.expires_on);
      if (date !== null && date > lastDay) return null;
      return { reservationTypeId: usable.reservationTypeId, lastDay };
    } catch (error) {
      if (error instanceof ApiError && error.code === 'GIFT_CARD_NOT_FOUND') return null;
      throw error;
    }
  }

  /** After the reservation is made, in the same transaction: the claim (reserved package or noted card). */
  async attachToBooking(
    trx: Transaction<DB>,
    scope: PublicScope,
    claim: { cardId: string; kind: GiftCardKind },
    reservationId: string,
  ): Promise<void> {
    const now = this.clock.now();
    const row = await trx
      .insertInto('reservation_gift_card')
      .values({
        organisation_id: scope.organisationId,
        location_id: scope.locationId,
        reservation_id: reservationId,
        gift_card_id: claim.cardId,
        kind: claim.kind,
        status: claim.kind === 'package' ? 'reserved' : 'noted',
        created_at: now,
        updated_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.write(
      trx,
      scope,
      { actorType: 'guest', actorId: null },
      claim.kind === 'package' ? 'giftcard.claim_reserve' : 'giftcard.claim_note',
      'gift_card',
      claim.cardId,
      null,
      { claimId: row.id, reservationId },
    );
  }

  /**
   * A card usable at this location now (and on `date`, for a booking): known,
   * here or shared, active, with a balance, not past its last day, and — a
   * package — not reserved for another live booking. A claim whose booking was
   * cancelled is released on the spot. Every other case is the same 404.
   */
  private async usableCard(trx: Transaction<DB>, scope: PublicScope, code: string, date: string | null) {
    const codes = this.codesOrUnavailable();
    const notFound = () =>
      new ApiError(HttpStatus.NOT_FOUND, 'not_found', 'GIFT_CARD_NOT_FOUND', 'This code cannot be used here.');
    const { zone } = await ownLocation(trx, scope);
    const row = await this.cardRows(trx, scope)
      .where('c.code_hmac', '=', codes.hmac(code))
      .forUpdate()
      .executeTakeFirst();
    if (!row || row.status !== 'active' || !(Number(row.balance) > 0)) throw notFound();
    const today = await currentBusinessDate(trx, scope.locationId, zone, this.clock.now());
    const last = localDate(row.expires_on);
    if (last < today || (date !== null && date > last)) throw notFound();
    let reservationTypeId: string | null = null;
    if (row.kind === 'package') {
      const claim = await trx
        .selectFrom('reservation_gift_card as g')
        .innerJoin('reservation as r', 'r.id', 'g.reservation_id')
        .select(['g.id', 'r.booking_status'])
        .where('g.gift_card_id', '=', row.id)
        .where('g.status', '=', 'reserved')
        .executeTakeFirst();
      if (claim && claim.booking_status !== 'cancelled') throw notFound();
      if (claim && date !== null) {
        await trx
          .updateTable('reservation_gift_card')
          .set({ status: 'released', updated_at: this.clock.now() })
          .where('id', '=', claim.id)
          .execute();
      }
      // The type: the package's own at its location, or — a shared package — this location's link while head
      // office allows it (DR-174 h); otherwise none, a normal table.
      const product = await trx
        .selectFrom('gift_card_product')
        .select(['location_id', 'reservation_type_id', 'locations_may_link_type'])
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', row.product_id)
        .executeTakeFirst();
      let linkedTypeId: string | null = null;
      if (product && product.location_id === null && product.locations_may_link_type) {
        const link = await trx
          .selectFrom('gift_card_product_location_type')
          .select('reservation_type_id')
          .where('organisation_id', '=', scope.organisationId)
          .where('product_id', '=', row.product_id)
          .where('location_id', '=', scope.locationId)
          .executeTakeFirst();
        linkedTypeId = link?.reservation_type_id ?? null;
      }
      reservationTypeId = product
        ? packageReservationType(
            {
              productLocationId: product.location_id,
              productTypeId: product.reservation_type_id,
              locationsMayLinkType: product.locations_may_link_type,
              linkedTypeId,
            },
            scope.locationId,
          )
        : null;
    }
    return { row, reservationTypeId };
  }

  // ── Writing ───────────────────────────────────────────────────────────────

  private async entry(
    trx: Transaction<DB>,
    scope: TenantContext,
    cardId: string,
    seq: number,
    entry: {
      kind: GiftCardEntryKind;
      amount: number;
      balanceAfter: number;
      businessDate: string;
      actor: AuditActor;
      now: Date;
      reservationId?: string | null;
      reversesEntryId?: string;
      reason?: string | null;
      expiresOn?: string;
    },
  ): Promise<string> {
    const row = await trx
      .insertInto('gift_card_entry')
      .values({
        organisation_id: scope.organisationId,
        location_id: locationOf(scope),
        gift_card_id: cardId,
        seq,
        kind: entry.kind,
        amount_cents: entry.amount,
        balance_after_cents: entry.balanceAfter,
        business_date: entry.businessDate,
        reservation_id: entry.reservationId ?? null,
        reverses_entry_id: entry.reversesEntryId ?? null,
        reason: entry.reason ?? null,
        expires_on: entry.expiresOn ?? null,
        actor_user_id: entry.actor.actorType === 'staff' ? entry.actor.actorId : null,
        occurred_at: entry.now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  private async bump(
    trx: Transaction<DB>,
    scope: TenantContext,
    id: string,
    status: GiftCardStatus,
    now: Date,
  ): Promise<void> {
    await trx
      .updateTable('gift_card')
      .set((eb) => ({ status, updated_at: now, version: eb('version', '+', 1) }))
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', id)
      .execute();
  }

  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    entityType: 'gift_card' | 'gift_card_product',
    id: string,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        // HQ's shared products are audited at organisation level.
        locationId: scope.locationId ?? null,
        ...actor,
        action,
        entityType,
        entityId: id,
        before: (before ?? null) as never,
        after: (after ?? null) as never,
      },
      this.clock.now(),
    );
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** The balance of card c: the balance_after of its highest seq. */
function balanceOf() {
  return sql<number>`(SELECT e.balance_after_cents FROM gift_card_entry e WHERE e.gift_card_id = c.id ORDER BY e.seq DESC LIMIT 1)`;
}

function productColumns(body: CreateGiftCardProductRequest | UpdateGiftCardProductRequest) {
  return {
    name: body.name,
    description: body.description || null,
    amounts_cents: [...body.amountsCents].sort((a, b) => a - b),
    custom_min_cents: body.customMinCents,
    custom_max_cents: body.customMaxCents,
    price_cents: body.priceCents,
    guests: body.guests,
    includes: body.includes || null,
    validity_months: body.validityMonths,
    active: body.active,
    // Slice 3: left out of an update = unchanged.
    ...(body.reservationTypeId !== undefined ? { reservation_type_id: body.reservationTypeId } : {}),
    ...(body.expiryReminder !== undefined ? { expiry_reminder: body.expiryReminder } : {}),
    // Voucher design (DR-171 e): left out of an update = unchanged.
    ...(body.designColour !== undefined ? { design_colour: body.designColour?.toUpperCase() ?? null } : {}),
    ...(body.designImageId !== undefined ? { design_image_id: body.designImageId } : {}),
    ...(body.messageEnabled !== undefined ? { message_enabled: body.messageEnabled } : {}),
    // DR-174 h: left out of an update = unchanged.
    ...(body.locationsMayLinkType !== undefined ? { locations_may_link_type: body.locationsMayLinkType } : {}),
  };
}

function toProduct(r: Selectable<DB['gift_card_product']>): GiftCardProduct {
  return {
    id: r.id,
    kind: r.kind as GiftCardKind,
    name: r.name,
    description: r.description,
    currency: r.currency,
    amountsCents: r.amounts_cents,
    customMinCents: r.custom_min_cents,
    customMaxCents: r.custom_max_cents,
    priceCents: r.price_cents,
    guests: r.guests,
    includes: r.includes,
    validityMonths: r.validity_months,
    reservationTypeId: r.reservation_type_id,
    expiryReminder: r.expiry_reminder,
    designColour: r.design_colour,
    designImageId: r.design_image_id,
    messageEnabled: r.message_enabled,
    shared: r.location_id === null,
    locationsMayLinkType: r.locations_may_link_type,
    active: r.active,
    position: r.position,
    version: r.version,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

function toCard(row: CardRow): GiftCard {
  return {
    id: row.id,
    kind: row.kind as GiftCardKind,
    productId: row.product_id,
    productName: row.product_name,
    codeLast4: row.code_last4,
    status: row.status as GiftCardStatus,
    currency: row.currency,
    initialCents: row.initial_cents,
    balanceCents: Number(row.balance),
    issuedOn: localDate(row.issued_on),
    expiresOn: localDate(row.expires_on),
    buyerName: row.buyer_name,
    recipientName: row.recipient_name,
    language: row.language as Locale,
    shared: row.shared,
    locationId: row.location_id,
    version: row.version,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** What the audit keeps of a sale: no code, no buyer contact, no names (FEAT-025 § 7). */
function auditView(card: GiftCardDetail) {
  return {
    kind: card.kind,
    productId: card.productId,
    productName: card.productName,
    codeLast4: card.codeLast4,
    initialCents: card.initialCents,
    currency: card.currency,
    issuedOn: card.issuedOn,
    expiresOn: card.expiresOn,
    paymentMethod: card.paymentMethod,
    shared: card.shared,
  };
}

async function ownLocation(
  trx: Transaction<DB>,
  scope: TenantContext,
): Promise<{ zone: string; currency: string; language: Locale; name: string }> {
  const location = await trx
    .selectFrom('location')
    .select(['timezone', 'default_language', 'name'])
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', locationOf(scope))
    .executeTakeFirst();
  if (!location) throw ApiError.notFound();
  // P1: euro only (Guestit's markets); the column keeps room for more.
  return {
    zone: location.timezone,
    currency: 'EUR',
    language: location.default_language as Locale,
    name: location.name,
  };
}

async function ownReservation(trx: Transaction<DB>, scope: TenantContext, id: string): Promise<void> {
  const row = await trx
    .selectFrom('reservation')
    .select('id')
    .where('organisation_id', '=', scope.organisationId)
    .where('location_id', '=', locationOf(scope))
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row) throw ApiError.validation([{ field: 'reservationId', code: 'not_found' }]);
}

/**
 * Where products are made: the location in scope, or — with none (HQ) — the
 * organisation itself, whose shared products are in euro too (P1).
 */
async function productHome(trx: Transaction<DB>, scope: TenantContext): Promise<{ currency: string }> {
  if (scope.locationId) return ownLocation(trx, scope);
  const organisation = await trx
    .selectFrom('organisation')
    .select('id')
    .where('id', '=', scope.organisationId)
    .executeTakeFirst();
  if (!organisation) throw ApiError.notFound();
  return { currency: 'EUR' };
}

/** The products the scope may change: its own location's, or (HQ) the shared ones. */
function ownProduct(eb: ExpressionBuilder<DB, 'gift_card_product'>, scope: TenantContext) {
  return scope.locationId ? eb('location_id', '=', scope.locationId) : eb('location_id', 'is', null);
}

/** Reservation types belong to one location, so a shared package cannot carry one (DR-171 d). */
function refuseSharedType(reservationTypeId: string | null | undefined): void {
  if (!reservationTypeId) return;
  throw new ApiError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'validation',
    'GIFT_CARD_SHARED_NO_TYPE',
    'A package for all locations cannot be booked with a reservation type; types belong to one location.',
    [{ field: 'reservationTypeId', code: 'GIFT_CARD_SHARED_NO_TYPE' }],
  );
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('gift cards need a location scope');
  return scope.locationId;
}

/** Dates are read with to_char (YYYY-MM-DD), so no zone can shift them. */
function localDate(value: string): string {
  return value;
}

function stale(what: 'card' | 'product' | 'link'): ApiError {
  const subject = what === 'link' ? 'reservation type of this package' : what;
  return ApiError.conflict('STALE_VERSION', `The ${subject} was changed by someone else; reload and try again.`);
}

function unavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'GIFT_CARDS_UNAVAILABLE',
    'Gift cards are not available at the moment.',
  );
}

/** Resend and print belong to the location that sold the card (a shared card is visible elsewhere too). */
function soldHere(row: CardRow, scope: TenantContext): void {
  if (row.location_id === locationOf(scope)) return;
  throw ApiError.conflict(
    'GIFT_CARD_OTHER_LOCATION',
    'This voucher can be sent or printed only at the location that sold it.',
  );
}

function notActive(status: GiftCardStatus): ApiError {
  const why = { used: 'is used up', expired: 'has expired', cancelled: 'was cancelled', active: 'is active' }[status];
  return ApiError.conflict('GIFT_CARD_NOT_ACTIVE', `This card ${why}.`);
}

/** Slice 3: a package's reservation type must be one of this location's. */
async function ownReservationType(
  trx: Transaction<DB>,
  scope: TenantContext,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  const row = await trx
    .selectFrom('reservation_type')
    .select('id')
    .where('organisation_id', '=', scope.organisationId)
    .where('location_id', '=', locationOf(scope))
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row) throw ApiError.validation([{ field: 'reservationTypeId', code: 'unknown' }]);
}

/** DR-174 h: a shared (HQ) package of this organisation that is not archived; anything else is 404. */
async function sharedPackage(trx: Transaction<DB>, scope: TenantContext, productId: string) {
  const row = await trx
    .selectFrom('gift_card_product')
    .select(['id', 'locations_may_link_type'])
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', productId)
    .where('location_id', 'is', null)
    .where('kind', '=', 'package')
    .where('archived_at', 'is', null)
    .executeTakeFirst();
  if (!row) throw ApiError.notFound();
  return row;
}

/** DR-174 h: this location's link to a shared package, if it ever saved one. */
function linkRow(trx: Transaction<DB>, scope: TenantContext, productId: string, lock = false) {
  let query = trx
    .selectFrom('gift_card_product_location_type')
    .select(['reservation_type_id', 'version'])
    .where('organisation_id', '=', scope.organisationId)
    .where('product_id', '=', productId)
    .where('location_id', '=', locationOf(scope));
  if (lock) query = query.forUpdate();
  return query.executeTakeFirst();
}

function toTypeLink(
  product: { id: string; locations_may_link_type: boolean },
  row: { reservation_type_id: string | null; version: number } | undefined,
): GiftCardProductTypeLink {
  return {
    productId: product.id,
    allowed: product.locations_may_link_type,
    reservationTypeId: row?.reservation_type_id ?? null,
    version: row?.version ?? 0,
  };
}

/** DR-174 h: the linked type must be one of this location's and switched on (422 otherwise). */
async function activeOwnType(trx: Transaction<DB>, scope: TenantContext, id: string): Promise<void> {
  const row = await trx
    .selectFrom('reservation_type')
    .select('active')
    .where('organisation_id', '=', scope.organisationId)
    .where('location_id', '=', locationOf(scope))
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row) throw ApiError.validation([{ field: 'reservationTypeId', code: 'unknown' }]);
  if (!row.active) throw ApiError.validation([{ field: 'reservationTypeId', code: 'inactive' }]);
}

/** Claims at this location (row-level security keeps them to it). */
function claimRows(trx: Transaction<DB>, scope: TenantContext) {
  return trx
    .selectFrom('reservation_gift_card as g')
    .select(['g.id', 'g.reservation_id', 'g.gift_card_id', 'g.kind', 'g.status', 'g.created_at'])
    .where('g.organisation_id', '=', scope.organisationId)
    .where('g.location_id', '=', locationOf(scope));
}

type ClaimRow = Awaited<ReturnType<ReturnType<typeof claimRows>['executeTakeFirstOrThrow']>>;

function toClaim(row: ClaimRow): GiftCardClaim {
  return {
    id: row.id,
    reservationId: row.reservation_id,
    giftCardId: row.gift_card_id,
    kind: row.kind as GiftCardKind,
    status: row.status as GiftCardClaimStatus,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

async function claimsOf(trx: Transaction<DB>, scope: TenantContext, cardId: string): Promise<GiftCardClaim[]> {
  const rows = await claimRows(trx, scope).where('g.gift_card_id', '=', cardId).orderBy('g.created_at').execute();
  return rows.map(toClaim);
}

/** The package's live claim at this location, if any. */
function liveClaim(trx: Transaction<DB>, scope: TenantContext, cardId: string) {
  return claimRows(trx, scope)
    .where('g.gift_card_id', '=', cardId)
    .where('g.status', '=', 'reserved')
    .executeTakeFirst();
}
