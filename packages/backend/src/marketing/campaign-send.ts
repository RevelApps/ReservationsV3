import type { JobScope, Locale } from '@guestit/contracts';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { JobQueue } from '../jobs/queue.ts';
import type { NotificationPlanner } from '../notifications/intents.ts';
import {
  addressNoes,
  addressOptedOut,
  locationGuests,
  numberNoes,
  numberOptedOut,
  locationSmsBudget,
  lockSmsBudget,
  marketingSentSince,
  marketingSettings,
  parseFilters,
  smsPriceFor,
  smsSegmentsUsed,
} from './audience.ts';
import { campaignSmsSegments, smsContentFor, type SmsCountContext } from './message.ts';
import {
  classifyRecipient,
  frequencyCapReached,
  marketingYesCounts,
  frequencyWindowStart,
  inQuietHours,
  matchesFilter,
  quietHoursEnd,
  DEFAULT_SMS_PRICE_MILLIS,
  smsBudgetAllows,
  smsBudgetMonthEnd,
  smsBudgetMonthStart,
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
 *
 * P2 (DR-176): an SMS campaign takes the same steps on channel `sms` — only
 * guests with a mobile number and marketing consent whose SMS consent is not
 * withdrawn; a marketing yes an import recorded does not count for SMS, a
 * marketing-SMS yes does (DR-187/DR-189) — and under the location's budget lock queues an SMS only while
 * the month's marketing segments (queued or sent) plus its own stay within
 * the location's monthly budget; the rest is left out as `budget`.
 */

/** What a batch needs to count SMS segments and their cost (P2). */
export interface CampaignSmsOptions extends SmsCountContext {
  /** MARKETING_SMS_PRICE_MILLIS: the default price per segment. */
  priceMillis: number;
}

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
  sms: CampaignSmsOptions = { publicBaseUrl: '', replyCapable: true, priceMillis: DEFAULT_SMS_PRICE_MILLIS },
): Promise<CampaignBatchResult> {
  if (!scope.locationId) throw new Error('marketing.campaign-send needs a location scope');
  const tenant = { organisationId: scope.organisationId, locationId: scope.locationId };
  const result = await withTenantContext(db, tenant, (trx) => batch(trx, planner, tenant, campaignId, now, sms));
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
  sms: CampaignSmsOptions,
): Promise<CampaignBatchResult> {
  const campaign = await trx
    .selectFrom('marketing_campaign as c')
    .innerJoin('location as l', 'l.id', 'c.location_id')
    .select([
      'c.id',
      'c.status',
      'c.audience_id',
      'c.default_language',
      'c.scheduled_at',
      'c.channel',
      'c.sms_content',
      'c.sms_sender',
      'l.timezone',
      'l.name as restaurant',
    ])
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
    skipped += await snapshot(
      trx,
      tenant,
      campaign,
      settings.softOptIn,
      now,
      campaign.channel === 'sms' ? 'sms' : 'email',
    );
    await trx
      .updateTable('marketing_campaign')
      .set((eb) => ({ status: 'sending', started_at: now, updated_at: now, version: eb('version', '+', 1) }))
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', campaignId)
      .execute();
    await audit(trx, tenant, campaignId, 'marketingcampaign.sending', now);
  }
  // O4: one organisation lock, so two campaigns never both pass a guest's cap.
  const lockKey = `marketing-cap:${tenant.organisationId}`;
  await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);
  const sentSince = await marketingSentSince(
    trx,
    tenant.organisationId,
    frequencyWindowStart(now, settings.frequencyDays),
  );
  const isSms = campaign.channel === 'sms';
  // DR-194 (j), Codex review of 0fb2c210, point 3: an e-mail change's withdrawal is no SMS opt-out.
  const marketingEvent = isSms ? sql`AND c.source <> 'contact_changed'` : sql``;
  const pending = await trx
    .selectFrom('marketing_recipient as r')
    .innerJoin('guest as g', (join) =>
      join.onRef('g.id', '=', 'r.guest_id').onRef('g.organisation_id', '=', 'r.organisation_id'),
    )
    .leftJoin(addressNoes(tenant.organisationId), (join) => join.onRef('address_no.key', '=', 'g.email_key'))
    .leftJoin(numberNoes(tenant.organisationId), (join) => join.onRef('number_no.key', '=', 'g.phone'))
    .select([
      'r.id',
      'r.guest_id',
      'r.basis',
      'r.language',
      'g.email',
      'g.phone',
      'g.first_name',
      'g.name',
      'g.merged_into_id',
      'g.anonymised_at',
      'g.archived_at',
      sql<boolean | null>`(SELECT c.granted FROM consent_event c
        WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing' ${marketingEvent}
        ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1)`.as('granted'),
      // DR-187/DR-189 (review 2026-12-19): who recorded that event; an imported yes is no consent for SMS.
      sql<string | null>`(SELECT c.source FROM consent_event c
        WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing' ${marketingEvent}
        ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1)`.as('granted_source'),
      // DR-176 (2026-12-12): the opt-out link's `marketing_sms` no, or a STOP reply's `sms` no, withholds.
      sql<boolean | null>`COALESCE(
        (SELECT CASE WHEN c.granted THEN NULL ELSE false END FROM consent_event c
          WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing_sms'
          ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1),
        (SELECT c.granted FROM consent_event c
          WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'sms'
          ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1))`.as('sms_granted'),
      // DR-189: a marketing-SMS yes (an imported opt-in) is the consent of an SMS recipient.
      sql<boolean | null>`(SELECT c.granted FROM consent_event c
        WHERE c.organisation_id = g.organisation_id AND c.guest_id = g.id AND c.kind = 'marketing_sms'
        ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1)`.as('sms_marketing'),
      // DR-194 (j): an opt-out of the address or number on any profile of the organisation (classifyRecipient).
      addressOptedOut.as('address_opted_out'),
      numberOptedOut.as('number_opted_out'),
    ])
    .where('r.location_id', '=', tenant.locationId)
    .where('r.campaign_id', '=', campaignId)
    .where('r.status', '=', 'pending')
    .orderBy('r.id')
    .limit(settings.ratePerMinute)
    .execute();
  // P2 (DR-176): one budget lock per location; the month's marketing segments so far, queued or sent.
  const budget = isSms ? await smsBudgetState(trx, tenant, now, smsPriceFor(settings, sms.priceMillis)) : null;
  let queued = 0;
  for (const recipient of pending) {
    const guestId = recipient.guest_id!;
    // The consent is checked again: a guest who unsubscribed since the snapshot is not mailed. A marketing yes
    // counts on this channel only as classifyRecipient says (an imported yes is e-mail only: marketingYesCounts).
    const marketingYes =
      recipient.granted === true && marketingYesCounts(recipient.granted_source, isSms ? 'sms' : 'email');
    const reason =
      recipient.merged_into_id !== null
        ? 'merged'
        : recipient.anonymised_at !== null
          ? 'anonymised'
          : // DR-187 (review 2026-12-19): only the rollback of an import archives a profile; that import's consent
            // is no consent any more. The audience reads live profiles only; this covers a snapshot taken before.
            recipient.archived_at !== null
            ? 'no_consent'
            : recipient.granted === false || (isSms ? recipient.number_opted_out : recipient.address_opted_out)
              ? 'unsubscribed'
              : recipient.basis === 'consent' && !marketingYes && !(isSms && recipient.sms_marketing === true)
                ? 'no_consent'
                : isSms && recipient.sms_granted === false
                  ? 'unsubscribed'
                  : isSms && recipient.basis !== 'consent'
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
    let segments: number | undefined;
    if (budget) {
      const content = smsContentFor(
        campaign.sms_content,
        recipient.language as Locale,
        campaign.default_language as Locale,
      );
      segments = content
        ? campaignSmsSegments(
            {
              locale: content.language,
              text: content.text,
              restaurant: campaign.restaurant,
              guest: { firstName: recipient.first_name, name: recipient.name },
              sender: campaign.sms_sender,
              test: false,
            },
            sms,
          ).segments
        : 1;
      if (!smsBudgetAllows(budget.budgetCents, budget.used, segments, budget.priceMillis)) {
        await trx
          .updateTable('marketing_recipient')
          .set({ status: 'skipped', skip_reason: 'budget' })
          .where('location_id', '=', tenant.locationId)
          .where('id', '=', recipient.id)
          .execute();
        skipped += 1;
        continue;
      }
      budget.used += segments;
    }
    await planner.marketing(
      trx,
      tenant,
      {
        marketingRecipientId: recipient.id,
        language: recipient.language as Locale,
        email: recipient.email,
        ...(isSms ? { channel: 'sms' as const, phone: recipient.phone, ...(segments ? { segments } : {}) } : {}),
      },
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
    await audit(trx, tenant, campaignId, 'marketingcampaign.sent', now);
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
  channel: 'email' | 'sms',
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
    const decision = classifyRecipient(guest, softOptIn, now, channel);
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

/** The location's SMS budget for this UTC month, taken under its lock (P2; acceptance 5). */
async function smsBudgetState(
  trx: Transaction<DB>,
  tenant: { organisationId: string; locationId: string },
  now: Date,
  priceMillis: number,
): Promise<{ budgetCents: number; used: number; priceMillis: number }> {
  await lockSmsBudget(trx, tenant.locationId);
  const { budgetCents } = await locationSmsBudget(trx, tenant.locationId);
  const used = await smsSegmentsUsed(trx, tenant.locationId, smsBudgetMonthStart(now), smsBudgetMonthEnd(now));
  return { budgetCents, used, priceMillis };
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
