import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type Locale,
  type MarketingSmsSettings,
  SMS_LIMITS,
  SMS_LINK_TOKEN_SAMPLE,
  SUPPORTED_LOCALES,
  smsCostCents,
  type UpdateMarketingSmsSettingsRequest,
  type UpdateMarketingTestNumberRequest,
} from '@guestit/contracts';
import {
  campaignSmsSegments,
  classifyRecipient,
  locationGuests,
  locationSmsBudget,
  lockSmsBudget,
  marketingSettings,
  type MarketingSettingsRow,
  maskPhone,
  matchesFilter,
  parseFilters,
  smsBudgetAllows,
  smsBudgetMonthEnd,
  smsBudgetMonthStart,
  smsContentFor,
  smsOptOutLine,
  smsOptOutUrl,
  smsPriceFor,
  smsSegmentsReserved,
  smsSegmentsUsed,
} from '@guestit/backend';
import type { Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { MARKETING_SMS, type MarketingSmsConfig } from './marketing.config';

/** At most this many SMS tests per staff member in 24 hours (toll fraud, THREAT-MODEL; DR-176). */
export const SMS_TESTS_PER_DAY = 5;

/**
 * The SMS side of a location's marketing (FEAT-026 P2; registers DR-166,
 * DR-176): the monthly budget (UTC month, as the usage ledger; no row = 0 =
 * no SMS campaigns), what has been used and reserved this month, the price
 * per segment, and the signed-in staff member's own number for test SMS. The
 * budget is changed with `marketing.settings`, version-checked and audited;
 * the test number is the staff member's own and audited masked.
 */
@Injectable()
export class MarketingSmsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(MARKETING_SMS) private readonly sms: MarketingSmsConfig,
  ) {
    super(database);
  }

  get(scope: TenantContext, actor: AuditActor): Promise<MarketingSmsSettings> {
    return this.inScope(scope, (trx) => this.settings(trx, scope, actor.actorId));
  }

  updateBudget(
    scope: TenantContext,
    body: UpdateMarketingSmsSettingsRequest,
    actor: AuditActor,
  ): Promise<MarketingSmsSettings> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const before = await locationSmsBudget(trx, location, true);
      if (before.version !== body.version) {
        throw ApiError.conflict('STALE_VERSION', 'The SMS budget was changed by someone else; reload and try again.');
      }
      const now = this.clock.now();
      if (before.version === 0) {
        const inserted = await trx
          .insertInto('marketing_location_settings')
          .values({
            location_id: location,
            organisation_id: scope.organisationId,
            sms_budget_cents: body.budgetCents,
            updated_at: now,
            updated_by: actor.actorId,
          })
          .onConflict((oc) => oc.column('location_id').doNothing())
          .returning('version')
          .executeTakeFirst();
        // Someone else saved the first budget at the same moment.
        if (!inserted) throw ApiError.conflict('STALE_VERSION', 'The SMS budget was changed by someone else.');
      } else {
        await trx
          .updateTable('marketing_location_settings')
          .set((eb) => ({
            sms_budget_cents: body.budgetCents,
            updated_at: now,
            updated_by: actor.actorId,
            version: eb('version', '+', 1),
          }))
          .where('location_id', '=', location)
          .execute();
      }
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: location,
          ...actor,
          action: 'marketinglocationsettings.update',
          entityType: 'marketing_location_settings',
          entityId: location,
          before: { budgetCents: before.budgetCents, version: before.version },
          after: { budgetCents: body.budgetCents, version: before.version + 1 },
        },
        now,
      );
      return this.settings(trx, scope, actor.actorId);
    });
  }

  /** The staff member's own number for SMS tests (DR-176): saved on their own account, audited masked. */
  updateTestNumber(
    scope: TenantContext,
    body: UpdateMarketingTestNumberRequest,
    actor: AuditActor,
  ): Promise<MarketingSmsSettings> {
    if (!actor.actorId) throw ApiError.forbidden();
    const userId = actor.actorId;
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const before = await trx
        .selectFrom('user_')
        .select('mobile_phone')
        .where('id', '=', userId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const phone = body.phone;
      await trx.updateTable('user_').set({ mobile_phone: phone }).where('id', '=', userId).execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: scope.locationId ?? null,
          ...actor,
          action: 'user.mobile_phone.update',
          entityType: 'user',
          entityId: userId,
          before: { mobilePhone: before.mobile_phone ? maskPhone(before.mobile_phone) : null },
          after: { mobilePhone: phone ? maskPhone(phone) : null },
        },
        this.clock.now(),
      );
      return this.settings(trx, scope, userId);
    });
  }

  private async settings(
    trx: Transaction<DB>,
    scope: TenantContext,
    userId: string | null,
  ): Promise<MarketingSmsSettings> {
    const location = locationOf(scope);
    const place = await trx
      .selectFrom('location')
      .select('name')
      .where('organisation_id', '=', scope.organisationId)
      .where('id', '=', location)
      .executeTakeFirst();
    if (!place) throw ApiError.notFound();
    const now = this.clock.now();
    const org = await marketingSettings(trx, scope.organisationId);
    const priceMillis = smsPriceFor(org, this.sms.priceMillis);
    const budget = await locationSmsBudget(trx, location);
    const from = smsBudgetMonthStart(now);
    const to = smsBudgetMonthEnd(now);
    const used = await smsSegmentsUsed(trx, location, from, to);
    const reserved = await smsSegmentsReserved(trx, location, from, to, null);
    const url = smsOptOutUrl(this.sms.publicBaseUrl, SMS_LINK_TOKEN_SAMPLE);
    const user = userId
      ? await trx.selectFrom('user_').select('mobile_phone').where('id', '=', userId).executeTakeFirst()
      : undefined;
    return {
      available: this.sms.available,
      stopReply: this.sms.replyCapable,
      restaurant: place.name,
      budgetCents: budget.budgetCents,
      priceMillis,
      month: from.toISOString().slice(0, 7),
      usedSegments: used,
      usedCents: smsCostCents(used, priceMillis),
      reservedSegments: reserved,
      reservedCents: smsCostCents(reserved, priceMillis),
      optOutLines: Object.fromEntries(
        SUPPORTED_LOCALES.map((locale) => [locale, smsOptOutLine(locale, url, this.sms.replyCapable)]),
      ) as Record<Locale, string>,
      optOutLinesNamed: Object.fromEntries(
        SUPPORTED_LOCALES.map((locale) => [locale, smsOptOutLine(locale, url, false)]),
      ) as Record<Locale, string>,
      testNumberMasked: user?.mobile_phone ? maskPhone(user.mobile_phone) : null,
      version: budget.version,
    };
  }
}

// ── Shared by the campaign service (P2; DR-176) ─────────────────────────────

export function smsUnavailable(): ApiError {
  return ApiError.conflict('MARKETING_SMS_UNAVAILABLE', 'SMS cannot be sent: no SMS provider is configured.');
}

export function smsTooLong(language: Locale): ApiError {
  return new ApiError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'validation',
    'MARKETING_SMS_TOO_LONG',
    `An SMS may use at most ${SMS_LIMITS.maxSegments} segments with its opt-out line.`,
    [{ field: `sms.content.${language}.text`, code: 'MARKETING_SMS_TOO_LONG' }],
  );
}

export function budgetExceeded(): ApiError {
  return ApiError.conflict(
    'MARKETING_SMS_BUDGET_EXCEEDED',
    "The campaign does not fit this month's SMS budget of the location; raise the budget or narrow the audience.",
  );
}

/**
 * The segments an SMS campaign needs (DR-176): for every guest of the audience
 * who may get it (mobile number, marketing consent, SMS not withdrawn), the
 * text in their language with their first name, the restaurant's name and the
 * opt-out line. The frequency cap is not applied, so it is an upper bound;
 * the batch counts again and holds to the budget whatever this said.
 */
export async function estimateCampaignSms(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  campaign: {
    audience_id: string | null;
    default_language: string;
    sms_content: unknown;
    sms_sender: string | null;
  },
  settings: MarketingSettingsRow,
  config: MarketingSmsConfig,
  now: Date,
): Promise<{ recipients: number; segments: number }> {
  const audience = campaign.audience_id
    ? await trx
        .selectFrom('marketing_audience')
        .select('filters')
        .where('location_id', '=', scope.locationId)
        .where('id', '=', campaign.audience_id)
        .executeTakeFirst()
    : undefined;
  const filters = parseFilters(audience?.filters ?? {});
  const place = await trx
    .selectFrom('location')
    .select('name')
    .where('id', '=', scope.locationId)
    .executeTakeFirstOrThrow();
  const guests = await locationGuests(trx, scope.organisationId, scope.locationId);
  const fallback = campaign.default_language as Locale;
  let recipients = 0;
  let segments = 0;
  for (const guest of guests) {
    if (!matchesFilter(filters, guest, now)) continue;
    if (!classifyRecipient(guest, settings.softOptIn, now, 'sms').send) continue;
    const content = smsContentFor(campaign.sms_content, guest.language ?? fallback, fallback);
    if (!content) continue;
    recipients += 1;
    segments += campaignSmsSegments(
      {
        locale: content.language,
        text: content.text,
        restaurant: place.name,
        guest: { firstName: guest.firstName, name: guest.name },
        sender: campaign.sms_sender,
        test: false,
      },
      config,
    ).segments;
  }
  return { recipients, segments };
}

/**
 * Takes the location's budget lock and refuses (409) when `segments` more do
 * not fit the month of `at`: what was queued or sent that month plus the
 * estimates of the other campaigns scheduled in it (acceptance 5).
 */
export async function holdSmsBudget(
  trx: Transaction<DB>,
  locationId: string,
  at: Date,
  segments: number,
  priceMillis: number,
  exceptCampaignId: string | null,
): Promise<void> {
  await lockSmsBudget(trx, locationId);
  const { budgetCents } = await locationSmsBudget(trx, locationId);
  const from = smsBudgetMonthStart(at);
  const to = smsBudgetMonthEnd(at);
  const used = await smsSegmentsUsed(trx, locationId, from, to);
  const reserved = await smsSegmentsReserved(trx, locationId, from, to, exceptCampaignId);
  if (!smsBudgetAllows(budgetCents, used + reserved, segments, priceMillis)) throw budgetExceeded();
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw ApiError.notFound();
  return scope.locationId;
}

async function ownLocation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
  const row = await trx
    .selectFrom('location')
    .select('id')
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', locationOf(scope))
    .executeTakeFirst();
  if (!row) throw ApiError.notFound();
}
