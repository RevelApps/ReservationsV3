import type { JobScope, Locale } from '@guestit/contracts';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { JobQueue } from '../jobs/queue.ts';
import type { NotificationPlanner } from '../notifications/intents.ts';
import { locationGuests, marketingSentSince, marketingSettings, parseFilters } from './audience.ts';
import {
  classifyRecipient,
  frequencyCapReached,
  frequencyWindowStart,
  inQuietHours,
  matchesFilter,
  quietHoursEnd,
} from './rules.ts';

/**
 * Sending a campaign (FEAT-026 P1; DR-165, O4, O5). The platform job
 * `marketing.dispatch` claims the campaigns whose next batch is due and
 * enqueues one tenant job `marketing.campaign-send` each, in the claim's
 * transaction. That job, in the campaign's location scope:
 *
 * 1. waits out the quiet hours on the location's wall clock;
 * 2. on its first run takes the snapshot: every guest who matches the
 *    audience gets a recipient row — with the consent event that allows the
 *    e-mail, or the reason they are left out;
 * 3. queues at most `rate_per_minute` e-mails through the one notification
 *    path (NotificationPlanner.marketing, the marketing stream), each after
 *    checking the guest's latest consent and the frequency cap again, under an
 *    organisation lock so two campaigns cannot both pass the cap;
 * 4. sets the next batch a minute on, or marks the campaign sent.
 *
 * Every step is idempotent: a repeated job finds the snapshot taken and the
 * recipients queued. A campaign never touches a reservation.
 */

const BATCH_PAUSE_MS = 60_000;

export async function dispatchMarketingCampaigns(
  db: Database,
  queue: JobQueue,
  now: Date,
  logger: Logger,
  limit = 100,
): Promise<number> {
  const claimed = await db.transaction().execute(async (trx) => {
    const { rows } = await sql<{ organisation_id: string; location_id: string; campaign_id: string }>`
      SELECT organisation_id, location_id, campaign_id FROM app_claim_due_marketing_campaigns(${now}, ${limit})`.execute(
      trx,
    );
    for (const row of rows) {
      await queue.enqueue(trx, 'marketingCampaignSend', {
        payload: { campaignId: row.campaign_id },
        scope: { organisationId: row.organisation_id, locationId: row.location_id },
        singletonKey: row.campaign_id,
      });
    }
    return rows.length;
  });
  if (claimed > 0) {
    logger.info('marketing campaigns dispatched', {
      operation: 'job.marketing.dispatch',
      outcome: 'enqueued',
      count: claimed,
    });
  }
  return claimed;
}

export interface CampaignBatchResult {
  outcome: 'not_due' | 'quiet' | 'batch' | 'finished';
  queued: number;
  skipped: number;
}

export async function sendCampaignBatch(
  db: Database,
  planner: NotificationPlanner,
  scope: JobScope,
  campaignId: string,
  now: Date,
  logger: Logger,
): Promise<CampaignBatchResult> {
  if (!scope.locationId) throw new Error('marketing.campaign-send needs a location scope');
  const tenant = { organisationId: scope.organisationId, locationId: scope.locationId };
  const result = await withTenantContext(db, tenant, (trx) => batch(trx, planner, tenant, campaignId, now));
  if (result.outcome !== 'not_due') {
    logger.info('marketing campaign batch', {
      operation: 'job.marketing.campaign-send',
      outcome: result.outcome,
      queued: result.queued,
      skipped: result.skipped,
    });
  }
  return result;
}

async function batch(
  trx: Transaction<DB>,
  planner: NotificationPlanner,
  tenant: { organisationId: string; locationId: string },
  campaignId: string,
  now: Date,
): Promise<CampaignBatchResult> {
  const campaign = await trx
    .selectFrom('marketing_campaign as c')
    .innerJoin('location as l', 'l.id', 'c.location_id')
    .select(['c.id', 'c.status', 'c.audience_id', 'c.default_language', 'c.scheduled_at', 'l.timezone'])
    .where('c.organisation_id', '=', tenant.organisationId)
    .where('c.location_id', '=', tenant.locationId)
    .where('c.id', '=', campaignId)
    .forUpdate()
    .executeTakeFirst();
  if (!campaign || (campaign.status !== 'scheduled' && campaign.status !== 'sending')) {
    return { outcome: 'not_due', queued: 0, skipped: 0 };
  }
  if (campaign.scheduled_at && new Date(campaign.scheduled_at).getTime() > now.getTime()) {
    await setNext(trx, tenant, campaignId, new Date(campaign.scheduled_at));
    return { outcome: 'not_due', queued: 0, skipped: 0 };
  }
  const settings = await marketingSettings(trx, tenant.organisationId);
  if (inQuietHours(now, campaign.timezone, settings.quietStart, settings.quietEnd)) {
    await setNext(
      trx,
      tenant,
      campaignId,
      quietHoursEnd(now, campaign.timezone, settings.quietStart, settings.quietEnd),
    );
    return { outcome: 'quiet', queued: 0, skipped: 0 };
  }
  let skipped = 0;
  if (campaign.status === 'scheduled') {
    skipped += await snapshot(trx, tenant, campaign, settings.softOptIn, now);
    await trx
      .updateTable('marketing_campaign')
      .set((eb) => ({ status: 'sending', started_at: now, updated_at: now, version: eb('version', '+', 1) }))
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', campaignId)
      .execute();
    await audit(trx, tenant, campaignId, 'marketing_campaign.sending', now);
  }
  // O4: one organisation lock, so two campaigns never both pass a guest's cap.
  const lockKey = `marketing-cap:${tenant.organisationId}`;
  await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);
  const sentSince = await marketingSentSince(
    trx,
    tenant.organisationId,
    frequencyWindowStart(now, settings.frequencyDays),
  );
  const pending = await trx
    .selectFrom('marketing_recipient as r')
    .innerJoin('guest as g', (join) =>
      join.onRef('g.id', '=', 'r.guest_id').onRef('g.organisation_id', '=', 'r.organisation_id'),
    )
    .select([
      'r.id',
      'r.guest_id',
      'r.basis',
      'r.language',
      'g.email',
      'g.merged_into_id',
      'g.anonymised_at',
      sql<boolean | null>`(SELECT c.granted FROM consent_event c
        WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing'
        ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1)`.as('granted'),
    ])
    .where('r.location_id', '=', tenant.locationId)
    .where('r.campaign_id', '=', campaignId)
    .where('r.status', '=', 'pending')
    .orderBy('r.id')
    .limit(settings.ratePerMinute)
    .execute();
  let queued = 0;
  for (const recipient of pending) {
    const guestId = recipient.guest_id!;
    // The consent is checked again: a guest who unsubscribed since the snapshot is not mailed.
    const reason =
      recipient.merged_into_id !== null
        ? 'merged'
        : recipient.anonymised_at !== null
          ? 'anonymised'
          : recipient.granted === false
            ? 'unsubscribed'
            : recipient.basis === 'consent' && recipient.granted !== true
              ? 'no_consent'
              : frequencyCapReached(sentSince.get(guestId) ?? 0, settings.frequencyCap)
                ? 'frequency_cap'
                : null;
    if (reason) {
      await trx
        .updateTable('marketing_recipient')
        .set({ status: 'skipped', skip_reason: reason })
        .where('location_id', '=', tenant.locationId)
        .where('id', '=', recipient.id)
        .execute();
      skipped += 1;
      continue;
    }
    await planner.marketing(
      trx,
      tenant,
      { marketingRecipientId: recipient.id, language: recipient.language as Locale, email: recipient.email },
      now,
    );
    await trx
      .updateTable('marketing_recipient')
      .set({ status: 'queued' })
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', recipient.id)
      .execute();
    sentSince.set(guestId, (sentSince.get(guestId) ?? 0) + 1);
    queued += 1;
  }
  const left = await trx
    .selectFrom('marketing_recipient')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('location_id', '=', tenant.locationId)
    .where('campaign_id', '=', campaignId)
    .where('status', '=', 'pending')
    .executeTakeFirstOrThrow();
  if (Number(left.n) === 0) {
    await trx
      .updateTable('marketing_campaign')
      .set((eb) => ({
        status: 'sent',
        finished_at: now,
        next_batch_at: null,
        updated_at: now,
        version: eb('version', '+', 1),
      }))
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', campaignId)
      .execute();
    await audit(trx, tenant, campaignId, 'marketing_campaign.sent', now);
    return { outcome: 'finished', queued, skipped };
  }
  await setNext(trx, tenant, campaignId, new Date(now.getTime() + BATCH_PAUSE_MS));
  return { outcome: 'batch', queued, skipped };
}

/** The snapshot (FEAT-026 § 3): one row per matching guest, with the proof or the reason; returns the left-out count. */
async function snapshot(
  trx: Transaction<DB>,
  tenant: { organisationId: string; locationId: string },
  campaign: { id: string; audience_id: string | null; default_language: string },
  softOptIn: boolean,
  now: Date,
): Promise<number> {
  const audience = campaign.audience_id
    ? await trx
        .selectFrom('marketing_audience')
        .select('filters')
        .where('location_id', '=', tenant.locationId)
        .where('id', '=', campaign.audience_id)
        .executeTakeFirst()
    : undefined;
  const filters = parseFilters(audience?.filters ?? {});
  const guests = await locationGuests(trx, tenant.organisationId, tenant.locationId);
  let leftOut = 0;
  for (const guest of guests) {
    if (!matchesFilter(filters, guest, now)) continue;
    const decision = classifyRecipient(guest, softOptIn, now);
    const language = guest.language ?? (campaign.default_language as Locale);
    await trx
      .insertInto('marketing_recipient')
      .values({
        organisation_id: tenant.organisationId,
        location_id: tenant.locationId,
        campaign_id: campaign.id,
        guest_id: guest.id,
        language,
        basis: decision.send ? decision.basis : 'none',
        consent_event_id: decision.send ? decision.consentEventId : null,
        status: decision.send ? 'pending' : 'skipped',
        skip_reason: decision.send ? null : decision.reason,
        created_at: now,
        updated_at: now,
      })
      // A repeated first run (a crash after the insert) keeps the first snapshot.
      .onConflict((oc) => oc.columns(['campaign_id', 'guest_id']).where('guest_id', 'is not', null).doNothing())
      .execute();
    if (!decision.send) leftOut += 1;
  }
  return leftOut;
}

async function setNext(
  trx: Transaction<DB>,
  tenant: { organisationId: string; locationId: string },
  campaignId: string,
  at: Date,
): Promise<void> {
  await trx
    .updateTable('marketing_campaign')
    .set({ next_batch_at: at })
    .where('location_id', '=', tenant.locationId)
    .where('id', '=', campaignId)
    .execute();
}

/** A system audit event of the campaign (no recipient, no address, no text). */
async function audit(
  trx: Transaction<DB>,
  tenant: { organisationId: string; locationId: string },
  campaignId: string,
  action: string,
  now: Date,
): Promise<void> {
  await trx
    .insertInto('audit_event')
    .values({
      organisation_id: tenant.organisationId,
      location_id: tenant.locationId,
      actor_type: 'system',
      actor_id: null,
      actor_scope: null,
      occurred_at: now,
      action,
      entity_type: 'marketing_campaign',
      entity_id: campaignId,
      before_json: null,
      after_json: null,
      reason: null,
      correlation_id: currentCorrelationId() ?? null,
    })
    .execute();
}
