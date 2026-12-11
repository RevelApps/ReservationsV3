import type { Locale } from '@guestit/contracts';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { JobQueue } from '../jobs/queue.ts';
import { NotificationPlanner } from '../notifications/intents.ts';
import { currentBusinessDate } from '../services/service-records.ts';

/**
 * The gift card sweep (FEAT-025 P1 slice 3; registers DR-164, DR-170), every
 * ten minutes, per location in that location's tenant scope (row-level
 * security applies as for a staff action). In this order:
 *
 * 1. **Packages booked through the widget**: a reserved package whose guest
 *    has arrived (visit arrived, seated or done) is redeemed — one `redeem`
 *    entry for its value, linked to the reservation; one whose booking was
 *    cancelled is released, so the guest can book with it again. A no-show
 *    is left to staff (FEAT-025 § 3.4). The reservation write path is not
 *    touched: the claim follows the reservation, within minutes.
 * 2. **Expiry** (§ 3.5, acceptance 7): an active card whose last day is
 *    before the location's business date (ADR 0016: the zone and the
 *    business day, never the server clock) gets an `expire` entry for what
 *    is left and the status `expired`. A card still reserved for a booking
 *    waits until staff decide.
 * 3. **The reminder** 30 days before the last day, when the product asks for
 *    it, the card holds something and the buyer left an address; once per
 *    last day (`gift_card.reminded_for`), so an extended card is reminded again.
 *
 * Every step is idempotent and skips rows another transaction holds; what it
 * misses is found on the next run.
 */

export const GIFT_CARD_REMINDER_DAYS = 30;

export interface GiftCardSweepLine {
  organisationId: string;
  locationId: string;
  redeemed: number;
  released: number;
  expired: number;
  reminded: number;
}

interface SweepLocation {
  organisationId: string;
  locationId: string;
  timeZone: string;
}

const SYSTEM = { actor_type: 'system', actor_id: null } as const;

export async function giftCardSweep(
  db: Database,
  queue: JobQueue | null,
  now: Date,
  logger: Logger,
): Promise<GiftCardSweepLine[]> {
  const { rows } = await sql<{ organisation_id: string; location_id: string; timezone: string }>`
    SELECT organisation_id, location_id, timezone FROM app_gift_card_locations()`.execute(db);
  const planner = new NotificationPlanner(queue);
  const lines: GiftCardSweepLine[] = [];
  for (const row of rows) {
    const location: SweepLocation = {
      organisationId: row.organisation_id,
      locationId: row.location_id,
      timeZone: row.timezone,
    };
    const scope = { organisationId: location.organisationId, locationId: location.locationId };
    const line = await withTenantContext(db, scope, async (trx) => {
      const today = await currentBusinessDate(trx, location.locationId, location.timeZone, now);
      const claims = await settleClaims(trx, location, today, now);
      const expired = await expireCards(trx, location, today, now);
      const reminded = await remind(trx, location, planner, today, now);
      return { ...scope, ...claims, expired, reminded };
    });
    if (line.redeemed + line.released + line.expired + line.reminded > 0) {
      logger.info('gift card sweep', { operation: 'gift_card.sweep', outcome: 'changed', ...line });
    }
    lines.push(line);
  }
  return lines;
}

/** The card's balance and last entry number, under a row lock on the card (as every ledger write). */
async function lockCard(trx: Transaction<DB>, cardId: string) {
  return trx
    .selectFrom('gift_card as c')
    .select(['c.id', 'c.status', 'c.organisation_id', 'c.location_id'])
    .select(
      sql<number>`(SELECT e.seq FROM gift_card_entry e WHERE e.gift_card_id = c.id ORDER BY e.seq DESC LIMIT 1)`.as(
        'seq',
      ),
    )
    .select(
      sql<number>`(SELECT e.balance_after_cents FROM gift_card_entry e WHERE e.gift_card_id = c.id
                   ORDER BY e.seq DESC LIMIT 1)`.as('balance'),
    )
    .where('c.id', '=', cardId)
    .forUpdate()
    .skipLocked()
    .executeTakeFirst();
}

async function settleClaims(
  trx: Transaction<DB>,
  location: SweepLocation,
  today: string,
  now: Date,
): Promise<{ redeemed: number; released: number }> {
  const due = await trx
    .selectFrom('reservation_gift_card as g')
    .innerJoin('reservation as r', 'r.id', 'g.reservation_id')
    .select(['g.id', 'g.gift_card_id', 'g.reservation_id', 'r.booking_status', 'r.visit_status'])
    .where('g.location_id', '=', location.locationId)
    .where('g.status', '=', 'reserved')
    .where((eb) =>
      eb.or([
        eb('r.booking_status', '=', 'cancelled'),
        eb.and([eb('r.booking_status', '=', 'confirmed'), eb('r.visit_status', 'in', ['arrived', 'seated', 'done'])]),
      ]),
    )
    .orderBy('g.id')
    .execute();
  let redeemed = 0;
  let released = 0;
  for (const claim of due) {
    const card = await lockCard(trx, claim.gift_card_id);
    if (!card) continue; // held by a staff action: the next run
    const arrived = claim.booking_status === 'confirmed';
    // A card cancelled or spent meanwhile has nothing left to redeem: the claim is released.
    if (arrived && card.status === 'active' && Number(card.balance) > 0) {
      const amount = Number(card.balance);
      const entry = await trx
        .insertInto('gift_card_entry')
        .values({
          organisation_id: location.organisationId,
          location_id: location.locationId,
          gift_card_id: card.id,
          seq: Number(card.seq) + 1,
          kind: 'redeem',
          amount_cents: -amount,
          balance_after_cents: 0,
          business_date: today,
          reservation_id: claim.reservation_id,
          actor_user_id: null,
          occurred_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('gift_card')
        .set((eb) => ({ status: 'used', updated_at: now, version: eb('version', '+', 1) }))
        .where('id', '=', card.id)
        .execute();
      await trx
        .updateTable('reservation_gift_card')
        .set({ status: 'redeemed', entry_id: entry.id, updated_at: now })
        .where('id', '=', claim.id)
        .execute();
      await audit(trx, location, card.id, 'gift_card.claim_redeem', now, {
        reservationId: claim.reservation_id,
        amountCents: amount,
        balanceAfterCents: 0,
      });
      redeemed += 1;
    } else {
      await trx
        .updateTable('reservation_gift_card')
        .set({ status: 'released', updated_at: now })
        .where('id', '=', claim.id)
        .execute();
      await audit(trx, location, card.id, 'gift_card.claim_release', now, {
        reservationId: claim.reservation_id,
        reason: arrived ? 'card_not_usable' : 'booking_cancelled',
      });
      released += 1;
    }
  }
  return { redeemed, released };
}

async function expireCards(trx: Transaction<DB>, location: SweepLocation, today: string, now: Date): Promise<number> {
  const due = await trx
    .selectFrom('gift_card as c')
    .select('c.id')
    .where('c.location_id', '=', location.locationId)
    .where('c.status', '=', 'active')
    .where('c.expires_on', '<', sql<Date>`${today}::date`)
    // A package still reserved for a booking that was not cancelled waits for staff (DR-170).
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('reservation_gift_card as g')
            .innerJoin('reservation as r', 'r.id', 'g.reservation_id')
            .select('g.id')
            .whereRef('g.gift_card_id', '=', 'c.id')
            .where('g.status', '=', 'reserved')
            .where('r.booking_status', '<>', 'cancelled'),
        ),
      ),
    )
    .orderBy('c.id')
    .execute();
  let expired = 0;
  for (const { id } of due) {
    const card = await lockCard(trx, id);
    if (!card || card.status !== 'active') continue;
    const left = Number(card.balance);
    await trx
      .insertInto('gift_card_entry')
      .values({
        organisation_id: location.organisationId,
        location_id: location.locationId,
        gift_card_id: id,
        seq: Number(card.seq) + 1,
        kind: 'expire',
        amount_cents: -left,
        balance_after_cents: 0,
        business_date: today,
        actor_user_id: null,
        occurred_at: now,
      })
      .execute();
    await trx
      .updateTable('gift_card')
      .set((eb) => ({ status: 'expired', updated_at: now, version: eb('version', '+', 1) }))
      .where('id', '=', id)
      .execute();
    await audit(trx, location, id, 'gift_card.expire', now, { amountCents: left, businessDate: today });
    expired += 1;
  }
  return expired;
}

async function remind(
  trx: Transaction<DB>,
  location: SweepLocation,
  planner: NotificationPlanner,
  today: string,
  now: Date,
): Promise<number> {
  const due = await trx
    .selectFrom('gift_card as c')
    .innerJoin('gift_card_product as p', 'p.id', 'c.product_id')
    .select(['c.id', 'c.language', 'c.buyer_email', 'c.expires_on'])
    .where('c.location_id', '=', location.locationId)
    .where('c.status', '=', 'active')
    .where('p.expiry_reminder', '=', true)
    .where('c.buyer_email', 'is not', null)
    .where('c.expires_on', '>=', sql<Date>`${today}::date`)
    .where('c.expires_on', '<=', sql<Date>`${today}::date + ${GIFT_CARD_REMINDER_DAYS}::int`)
    .where((eb) => eb.or([eb('c.reminded_for', 'is', null), eb('c.reminded_for', '<>', eb.ref('c.expires_on'))]))
    .where(
      sql<boolean>`(SELECT e.balance_after_cents FROM gift_card_entry e WHERE e.gift_card_id = c.id
                    ORDER BY e.seq DESC LIMIT 1) > 0`,
    )
    .orderBy('c.id')
    .forUpdate('c')
    .skipLocked()
    .execute();
  for (const card of due) {
    await planner.voucher(
      trx,
      { organisationId: location.organisationId, locationId: location.locationId },
      { giftCardId: card.id, language: card.language as Locale, email: card.buyer_email },
      now,
      'gift_card_expiry_reminder',
    );
    // A system field: not versioned, so staff with the card open are not made stale.
    await trx.updateTable('gift_card').set({ reminded_for: card.expires_on }).where('id', '=', card.id).execute();
  }
  return due.length;
}

async function audit(
  trx: Transaction<DB>,
  location: SweepLocation,
  cardId: string,
  action: string,
  now: Date,
  after: Record<string, unknown>,
): Promise<void> {
  await trx
    .insertInto('audit_event')
    .values({
      organisation_id: location.organisationId,
      location_id: location.locationId,
      ...SYSTEM,
      occurred_at: now,
      action,
      entity_type: 'gift_card',
      entity_id: cardId,
      before_json: null,
      after_json: JSON.stringify(after),
      reason: null,
      correlation_id: currentCorrelationId() ?? null,
    })
    .execute();
}
