import {
  type Locale,
  MARKETING_AUTOMATION_CATCH_UP_DAYS,
  type MarketingAutomationChannel,
  type MarketingAutomationKind,
  type MarketingChannel,
} from '@guestit/contracts';
import { currentCorrelationId, type Logger } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { JobQueue } from '../jobs/queue.ts';
import { addDays, localDateAt, minutesOf, toLocal } from '../time/time.ts';
import { locationGuests, marketingSettings, type MarketingGuest } from './audience.ts';
import { classifyRecipient, type ConsentDecision } from './rules.ts';

/**
 * Marketing automations (FEAT-026 P3; registers DR-165, DR-177). The hourly
 * platform job `marketing.automation-sweep` lists the locations with an
 * automation on and enqueues one tenant job `marketing.automation-run` each,
 * in the same transaction. That job evaluates each automation of the location
 * once per local date, inside its send window (the location's wall clock,
 * ADR 0016):
 *
 * 1. finds the guests whose moment falls in the due range — from the later of
 *    the switch-on date and two days back (a missed run catches up) to today;
 *    an automation never messages the backlog of before it was switched on;
 * 2. decides the channel per guest with the campaign consent rules
 *    (`classifyRecipient`): e-mail, SMS, or e-mail else SMS;
 * 3. creates the day's run — a marketing_campaign row with automation_id,
 *    status `sending`, due now — per channel, and one recipient row per guest
 *    per automation per occurrence (unique: a second evaluation, or a later
 *    run, adds nothing for the same occurrence).
 *
 * The run is then sent by the campaign pipeline (`marketing.dispatch` →
 * `marketing.campaign-send`): consent checked again, quiet hours, the
 * organisation's frequency cap (automations count towards it) and the
 * location's SMS budget, through the one notification path. Nothing here
 * touches a reservation.
 */

/** Thank-you is sent once per guest and location: its occurrence is fixed. */
export const THANK_YOU_OCCURRENCE = 'first';

/** The local dates an automation reacts to on `today`: from the later of its switch-on date and the catch-up. */
export function automationDueRange(today: string, enabledDate: string): { from: string; to: string } {
  const catchUp = addDays(today, -MARKETING_AUTOMATION_CATCH_UP_DAYS);
  return { from: enabledDate > catchUp ? enabledDate : catchUp, to: today };
}

/** Is a local time ("HH:MM") within the window [start, end)? */
export function inSendWindow(time: string, start: string, end: string): boolean {
  const now = minutesOf(time.slice(0, 5));
  return now >= minutesOf(start.slice(0, 5)) && now < minutesOf(end.slice(0, 5));
}

/**
 * The channel and consent decision for one guest (FEAT-026 § 3 via
 * classifyRecipient): `email_or_sms` takes e-mail when the guest may be
 * e-mailed, else SMS when the guest may get an SMS — one message, never both.
 * SMS is not considered while no SMS provider is configured.
 */
export function automationChannelFor(
  channel: MarketingAutomationChannel,
  guest: MarketingGuest,
  softOptIn: boolean,
  now: Date,
  smsAvailable: boolean,
): { channel: MarketingChannel; decision: Extract<ConsentDecision, { send: true }> } | null {
  const order: MarketingChannel[] = channel === 'email' ? ['email'] : channel === 'sms' ? ['sms'] : ['email', 'sms'];
  for (const candidate of order) {
    if (candidate === 'sms' && !smsAvailable) continue;
    const decision = classifyRecipient(guest, softOptIn, now, candidate);
    if (decision.send) return { channel: candidate, decision };
  }
  return null;
}

/** A guest whose moment falls in the due range, and why (the occurrence). */
export interface AutomationCandidate {
  guestId: string;
  occurrence: string;
}

/**
 * Win-back: guests whose last finished visit at the location was `days` days
 * before a date in the range (the occurrence is that visit's business date),
 * who have no later booking at the location that is not cancelled.
 */
export async function winBackCandidates(
  trx: Transaction<DB>,
  locationId: string,
  days: number,
  range: { from: string; to: string },
): Promise<AutomationCandidate[]> {
  const from = addDays(range.from, -days);
  const to = addDays(range.to, -days);
  const { rows } = await sql<{ guest_id: string; last_date: string }>`
    WITH last_visit AS (
      SELECT r.guest_id, max(r.business_date) AS last_date
      FROM reservation r
      WHERE r.location_id = ${locationId} AND r.guest_id IS NOT NULL AND r.visit_status = 'done'
      GROUP BY r.guest_id)
    SELECT v.guest_id, to_char(v.last_date, 'YYYY-MM-DD') AS last_date
    FROM last_visit v
    WHERE v.last_date BETWEEN ${from}::date AND ${to}::date
      AND NOT EXISTS (
        SELECT 1 FROM reservation x
        WHERE x.location_id = ${locationId} AND x.guest_id = v.guest_id
          AND x.business_date > v.last_date AND x.cancelled_at IS NULL)
    ORDER BY v.guest_id`.execute(trx);
  return rows.map((row) => ({ guestId: row.guest_id, occurrence: row.last_date }));
}

/** Thank-you: guests whose first finished visit at the location was `days` days before a date in the range. */
export async function thankYouCandidates(
  trx: Transaction<DB>,
  locationId: string,
  days: number,
  range: { from: string; to: string },
): Promise<AutomationCandidate[]> {
  const from = addDays(range.from, -days);
  const to = addDays(range.to, -days);
  const { rows } = await sql<{ guest_id: string }>`
    WITH first_visit AS (
      SELECT r.guest_id, min(r.business_date) AS first_date
      FROM reservation r
      WHERE r.location_id = ${locationId} AND r.guest_id IS NOT NULL AND r.visit_status = 'done'
      GROUP BY r.guest_id)
    SELECT f.guest_id FROM first_visit f
    WHERE f.first_date BETWEEN ${from}::date AND ${to}::date
    ORDER BY f.guest_id`.execute(trx);
  return rows.map((row) => ({ guestId: row.guest_id, occurrence: THANK_YOU_OCCURRENCE }));
}

export interface AutomationOptions {
  /** Whether an SMS provider is configured (MESSAGING_PROVIDER); without one only e-mail is considered. */
  smsAvailable: boolean;
}

/** Platform job `marketing.automation-sweep` (hourly): one tenant job per location with an automation on. */
export async function sweepMarketingAutomations(
  db: Database,
  queue: JobQueue,
  now: Date,
  logger: Logger,
): Promise<number> {
  const count = await db.transaction().execute(async (trx) => {
    const { rows } = await sql<{ organisation_id: string; location_id: string }>`
      SELECT organisation_id, location_id FROM app_marketing_automation_locations()`.execute(trx);
    for (const row of rows) {
      await queue.enqueue(trx, 'marketingAutomationRun', {
        payload: {},
        scope: { organisationId: row.organisation_id, locationId: row.location_id },
        singletonKey: row.location_id,
      });
    }
    return rows.length;
  });
  if (count > 0) {
    logger.info('marketing automations swept', {
      operation: 'job.marketing.automation-sweep',
      outcome: 'enqueued',
      count,
    });
  }
  return count;
}

export interface AutomationRunLine {
  kind: MarketingAutomationKind;
  outcome: 'outside_window' | 'done_today' | 'evaluated';
  recipients: number;
}

/** Tenant job `marketing.automation-run`: evaluates the location's automations that are on. Idempotent per local date. */
export async function runMarketingAutomations(
  db: Database,
  scope: { organisationId: string; locationId?: string | null },
  now: Date,
  logger: Logger,
  options: AutomationOptions,
): Promise<AutomationRunLine[]> {
  if (!scope.locationId) throw new Error('marketing.automation-run needs a location scope');
  const tenant = { organisationId: scope.organisationId, locationId: scope.locationId };
  const lines = await withTenantContext(db, tenant, (trx) => evaluate(trx, tenant, now, options));
  const created = lines.filter((line) => line.recipients > 0);
  if (created.length > 0) {
    logger.info('marketing automations run', {
      operation: 'job.marketing.automation-run',
      outcome: 'queued',
      count: created.reduce((sum, line) => sum + line.recipients, 0),
    });
  }
  return lines;
}

async function evaluate(
  trx: Transaction<DB>,
  tenant: { organisationId: string; locationId: string },
  now: Date,
  options: AutomationOptions,
): Promise<AutomationRunLine[]> {
  const automations = await trx
    .selectFrom('marketing_automation as a')
    .innerJoin('location as l', 'l.id', 'a.location_id')
    .selectAll('a')
    .select(['l.timezone', sql<string | null>`to_char(a.last_run_date, 'YYYY-MM-DD')`.as('last_run')])
    .where('a.organisation_id', '=', tenant.organisationId)
    .where('a.location_id', '=', tenant.locationId)
    .where('a.status', '=', 'on')
    .orderBy('a.kind')
    .forUpdate('a')
    .execute();
  const lines: AutomationRunLine[] = [];
  let guests: Map<string, MarketingGuest> | null = null;
  let softOptIn: boolean | null = null;
  for (const automation of automations) {
    const kind = automation.kind as MarketingAutomationKind;
    const local = toLocal(now, automation.timezone);
    if (automation.last_run === local.date) {
      lines.push({ kind, outcome: 'done_today', recipients: 0 });
      continue;
    }
    if (!inSendWindow(local.time, String(automation.window_start), String(automation.window_end))) {
      lines.push({ kind, outcome: 'outside_window', recipients: 0 });
      continue;
    }
    const enabledDate = localDateAt(new Date(automation.enabled_at!), automation.timezone);
    const range = automationDueRange(local.date, enabledDate);
    const candidates =
      kind === 'win_back'
        ? await winBackCandidates(trx, tenant.locationId, automation.days, range)
        : await thankYouCandidates(trx, tenant.locationId, automation.days, range);
    let recipients = 0;
    if (candidates.length > 0) {
      guests ??= new Map(
        (await locationGuests(trx, tenant.organisationId, tenant.locationId)).map((guest) => [guest.id, guest]),
      );
      softOptIn ??= (await marketingSettings(trx, tenant.organisationId)).softOptIn;
      const byChannel = new Map<
        MarketingChannel,
        { guest: MarketingGuest; consentEventId: string | null; basis: string; occurrence: string }[]
      >();
      for (const candidate of candidates) {
        const guest = guests.get(candidate.guestId);
        if (!guest) continue;
        const picked = automationChannelFor(
          automation.channel as MarketingAutomationChannel,
          guest,
          softOptIn,
          now,
          options.smsAvailable,
        );
        if (!picked) continue;
        const list = byChannel.get(picked.channel) ?? [];
        list.push({
          guest,
          basis: picked.decision.basis,
          consentEventId: picked.decision.consentEventId,
          occurrence: candidate.occurrence,
        });
        byChannel.set(picked.channel, list);
      }
      // A guest who already had this occurrence's message (an earlier run) is not a recipient again. The
      // automation's row lock serialises evaluations; the unique occurrence key below is the backstop.
      const done = await alreadyMessaged(trx, tenant.locationId, automation.id, candidates);
      for (const [channel, all] of byChannel) {
        const list = all.filter((entry) => !done.has(`${entry.guest.id}|${entry.occurrence}`));
        if (list.length === 0) continue;
        const runId = await createRun(trx, tenant, automation, channel, local.date, now);
        let added = 0;
        for (const entry of list) {
          const inserted = await trx
            .insertInto('marketing_recipient')
            .values({
              organisation_id: tenant.organisationId,
              location_id: tenant.locationId,
              campaign_id: runId,
              guest_id: entry.guest.id,
              automation_id: automation.id,
              occurrence: entry.occurrence,
              language: entry.guest.language ?? (automation.default_language as Locale),
              basis: entry.basis,
              consent_event_id: entry.consentEventId,
              status: 'pending',
              created_at: now,
              updated_at: now,
            })
            // One message per guest per automation per occurrence, whatever the run.
            .onConflict((oc) =>
              oc
                .columns(['automation_id', 'guest_id', 'occurrence'])
                .where('automation_id', 'is not', null)
                .doNothing(),
            )
            .returning('id')
            .executeTakeFirst();
          if (inserted) added += 1;
        }
        if (added === 0) await finishEmptyRun(trx, tenant, runId, now);
        recipients += added;
      }
    }
    await trx
      .updateTable('marketing_automation')
      .set({ last_run_date: local.date })
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', automation.id)
      .execute();
    await audit(trx, tenant, automation.id, now, { kind, date: local.date, recipients });
    lines.push({ kind, outcome: 'evaluated', recipients });
  }
  return lines;
}

/** The candidates (guest|occurrence) that already have a recipient row of this automation. */
async function alreadyMessaged(
  trx: Transaction<DB>,
  locationId: string,
  automationId: string,
  candidates: readonly AutomationCandidate[],
): Promise<Set<string>> {
  const rows = await trx
    .selectFrom('marketing_recipient')
    .select(['guest_id', 'occurrence'])
    .where('location_id', '=', locationId)
    .where('automation_id', '=', automationId)
    .where(
      'guest_id',
      'in',
      candidates.map((candidate) => candidate.guestId),
    )
    .execute();
  return new Set(rows.map((row) => `${row.guest_id}|${row.occurrence}`));
}

/**
 * The day's run of one channel: created due now (status `sending`), or the
 * one already there — reopened for sending if it had finished or was
 * cancelled (switched off and on again the same day; its skipped guests stay
 * skipped). Only called with at least one new recipient.
 */
async function createRun(
  trx: Transaction<DB>,
  tenant: { organisationId: string; locationId: string },
  automation: {
    id: string;
    kind: string;
    default_language: string;
    content: unknown;
    sms_content: unknown;
    sms_sender: string | null;
    image_asset_id: string | null;
    cta: unknown;
  },
  channel: MarketingChannel,
  date: string,
  now: Date,
): Promise<string> {
  const sms = channel === 'sms';
  const created = await trx
    .insertInto('marketing_campaign')
    .values({
      organisation_id: tenant.organisationId,
      location_id: tenant.locationId,
      name: `${automation.kind} ${date} ${channel}`,
      status: 'sending',
      channel,
      audience_id: null,
      default_language: automation.default_language,
      content: JSON.stringify(sms ? {} : automation.content),
      image_asset_id: sms ? null : automation.image_asset_id,
      cta: JSON.stringify(automation.cta),
      sms_sender: sms ? automation.sms_sender : null,
      sms_content: sms ? JSON.stringify(automation.sms_content) : null,
      scheduled_at: now,
      started_at: now,
      next_batch_at: now,
      automation_id: automation.id,
      automation_run_date: date,
      created_at: now,
      updated_at: now,
    })
    .onConflict((oc) =>
      oc
        .columns(['automation_id', 'automation_run_date', 'channel'])
        .where('automation_id', 'is not', null)
        .doNothing(),
    )
    .returning('id')
    .executeTakeFirst();
  if (created) return created.id;
  const existing = await trx
    .selectFrom('marketing_campaign')
    .select(['id', 'status'])
    .where('location_id', '=', tenant.locationId)
    .where('automation_id', '=', automation.id)
    .where('automation_run_date', '=', sql<Date>`${date}::date`)
    .where('channel', '=', channel)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (existing.status !== 'sending') {
    await trx
      .updateTable('marketing_campaign')
      .set((eb) => ({
        status: 'sending',
        finished_at: null,
        cancelled_at: null,
        next_batch_at: now,
        updated_at: now,
        version: eb('version', '+', 1),
      }))
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', existing.id)
      .execute();
  }
  return existing.id;
}

/** A run left with nothing pending (the unique key turned every insert away) is finished at once. */
async function finishEmptyRun(
  trx: Transaction<DB>,
  tenant: { organisationId: string; locationId: string },
  runId: string,
  now: Date,
): Promise<void> {
  const pending = await trx
    .selectFrom('marketing_recipient')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('location_id', '=', tenant.locationId)
    .where('campaign_id', '=', runId)
    .where('status', '=', 'pending')
    .executeTakeFirstOrThrow();
  if (Number(pending.n) > 0) return;
  await trx
    .updateTable('marketing_campaign')
    .set((eb) => ({ status: 'sent', finished_at: now, next_batch_at: null, version: eb('version', '+', 1) }))
    .where('location_id', '=', tenant.locationId)
    .where('id', '=', runId)
    .where('status', '=', 'sending')
    .execute();
}

/** A system audit event of the evaluation: the kind, the local date and how many guests; never who. */
async function audit(
  trx: Transaction<DB>,
  tenant: { organisationId: string; locationId: string },
  automationId: string,
  now: Date,
  after: { kind: string; date: string; recipients: number },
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
      action: 'marketingautomation.run',
      entity_type: 'marketing_automation',
      entity_id: automationId,
      before_json: null,
      after_json: JSON.stringify(after),
      reason: null,
      correlation_id: currentCorrelationId() ?? null,
    })
    .execute();
}
