/**
 * DEMO ONLY — e-mail campaigns (FEAT-026 P1) in the clickable preview: a draft
 * (the Christmas menu), a scheduled campaign and a sent one with results, two
 * audiences, and the organisation's sender settings with the no-reply warning
 * (DR-175). Nothing is sent: a test send, sending and Verify only change the
 * made-up state of this browser tab. P2 (DR-176): an SMS draft, the location's
 * monthly SMS budget and the short opt-out link /u/<token>.
 */
import {
  MarketingAudience,
  MarketingAudienceList,
  MarketingAudiencePreview,
  type MarketingAudienceFilters,
  MarketingCampaign,
  type MarketingChannel,
  MarketingCampaignList,
  type MarketingCampaignStatus,
  type MarketingContentByLanguage,
  type MarketingCta,
  MarketingPreview,
  MarketingResults,
  type MarketingSender,
  MarketingSettings,
  type MarketingSms,
  MarketingSmsSettings,
  MarketingTestQueued,
  PublicUnsubscribe,
  smsCostCents,
  smsCount,
  SUPPORTED_LOCALES,
} from '@guestit/contracts';
import { error, ok, route, SEG, type Route } from '../router';
import { persisted } from '../store';
import { demoId, freshId, nowIso, relAt } from './ids';
import { demoMailHtml, KERST_MAIL } from './marketing-mail';

const LOC = `/orgs/${SEG}/locations/${SEG}/marketing`;
const ORG_SCOPE = `/orgs/${SEG}/marketing`;

export const CAMPAIGN_KERST = demoId(0xc0, 1);
export const CAMPAIGN_VALENTIJN = demoId(0xc0, 2);
export const CAMPAIGN_NAJAAR = demoId(0xc0, 3);
export const CAMPAIGN_SMS = demoId(0xc0, 4);
const AUDIENCE_VAST = demoId(0xc1, 1);
const AUDIENCE_SLAPERS = demoId(0xc1, 2);
/** The token of the unsubscribe link in the preview's made-up e-mail. */
export const DEMO_UNSUBSCRIBE_TOKEN = 'DemoAfmeldToken0123456789';
/** The token of the short opt-out link /u/<token> in the preview's made-up SMS (P2). */
export const DEMO_SMS_TOKEN = 'DemoSmsAfmeldToken012345';

interface StoredCampaign {
  id: string;
  name: string;
  status: MarketingCampaignStatus;
  channel?: MarketingChannel;
  sms?: MarketingSms | null;
  audienceId: string | null;
  defaultLanguage: 'nl' | 'en' | 'de' | 'fr';
  content: MarketingContentByLanguage;
  imageAssetId: string | null;
  cta: MarketingCta;
  scheduledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

interface StoredAudience {
  id: string;
  name: string;
  filters: MarketingAudienceFilters;
  archived: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

const content = (subject: string, previewText: string, heading: string, body: string, buttonLabel: string) => ({
  nl: { subject, previewText, heading, body, buttonLabel },
});

function campaign(overrides: Partial<StoredCampaign> & Pick<StoredCampaign, 'id' | 'name'>): StoredCampaign {
  const at = relAt(-6, '10:00');
  return {
    status: 'draft',
    audienceId: AUDIENCE_VAST,
    defaultLanguage: 'nl',
    content: content(
      'Ons kerstmenu staat klaar',
      'Vijf gangen, vanaf 18 december',
      KERST_MAIL.heading ?? '',
      KERST_MAIL.body,
      KERST_MAIL.buttonLabel,
    ),
    imageAssetId: null,
    cta: { kind: 'booking' },
    scheduledAt: null,
    startedAt: null,
    finishedAt: null,
    submittedAt: null,
    approvedAt: null,
    cancelledAt: null,
    version: 1,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

const state = persisted('marketing', () => ({
  campaigns: [
    campaign({ id: CAMPAIGN_KERST, name: 'Kerstmenu 2026', version: 2 }),
    campaign({
      id: CAMPAIGN_VALENTIJN,
      name: 'Valentijnsdiner',
      status: 'scheduled',
      audienceId: null,
      content: content(
        'Een avond voor twee',
        'Ons valentijnsmenu, alleen op 14 februari',
        'Valentijn bij De Gouden Lepel',
        'Beste {firstname},\n\nOp 14 februari serveren we een menu voor twee. Er zijn twintig tafels.',
        'Reserveer voor twee',
      ),
      scheduledAt: relAt(21, '10:00'),
      version: 3,
    }),
    campaign({
      id: CAMPAIGN_SMS,
      name: 'Oesteravond (sms)',
      channel: 'sms',
      content: {},
      sms: {
        sender: null,
        content: {
          nl: { text: 'Hallo {firstname}, vrijdag oesteravond!' },
        },
      },
    }),
    campaign({
      id: CAMPAIGN_NAJAAR,
      name: 'Najaarskaart',
      status: 'sent',
      content: content(
        'De najaarskaart is er',
        'Wild, paddenstoelen en pompoen',
        'De najaarskaart',
        'Beste {firstname},\n\nDe najaarskaart staat op tafel: wild, paddenstoelen en pompoen.',
        'Bekijk en reserveer',
      ),
      scheduledAt: relAt(-30, '10:00'),
      startedAt: relAt(-30, '10:00'),
      finishedAt: relAt(-30, '10:04'),
      version: 5,
    }),
  ] as StoredCampaign[],
  audiences: [
    {
      id: AUDIENCE_VAST,
      name: 'Vaste gasten',
      filters: { minVisits: 3 },
      archived: false,
      version: 1,
      createdAt: relAt(-60, '09:00'),
      updatedAt: relAt(-60, '09:00'),
    },
    {
      id: AUDIENCE_SLAPERS,
      name: 'Lang niet geweest',
      filters: { minVisits: 1, noVisitForDays: 180 },
      archived: false,
      version: 1,
      createdAt: relAt(-40, '09:00'),
      updatedAt: relAt(-40, '09:00'),
    },
  ] as StoredAudience[],
  settings: {
    replyTo: null as string | null,
    footerAddress: 'Oudegracht 1, 3511 AA Utrecht' as string | null,
    ownFromAddress: null as string | null,
    ownStatus: 'none' as 'none' | 'pending' | 'verified' | 'failed',
    verifiedAt: null as string | null,
    checkedAt: null as string | null,
    quietStart: '21:00',
    quietEnd: '09:00',
    frequencyCap: 4,
    frequencyDays: 30,
    attributionDays: 14,
    approvalRequired: false,
    softOptIn: false,
    version: 1,
  },
  unsubscribed: false,
  smsUnsubscribed: false,
  sms: { budgetCents: 5000, version: 1, testNumber: null as string | null, tests: 0 },
}));

// ── SMS (P2; DR-176) ──
const SMS_PRICE_MILLIS = 90;
const SMS_LINK = `https://book.guestit.nl/u/${'x'.repeat(22)}`;
const optOut = (locale: string, stop: boolean): string => {
  const lines: Record<string, [string, string]> = {
    nl: ['Afmelden: {link}', 'Afmelden: {link} of antwoord STOP'],
    en: ['Unsubscribe: {link}', 'Unsubscribe: {link} or reply STOP'],
    de: ['Abmelden: {link}', 'Abmelden: {link} oder antworten Sie STOP'],
    fr: ['Désinscription : {link}', 'Désinscription : {link} ou répondez STOP'],
  };
  return lines[locale]![stop ? 1 : 0].replace('{link}', SMS_LINK);
};
const smsText = (text: string, sender: string | null, language: string) => {
  const body = text.replace('{firstname}', 'Anna').replace(/\{(restaurant|location)\}/g, 'De Gouden Lepel');
  return `${sender ? body : `De Gouden Lepel: ${body}`}\n${optOut(language, sender === null)}`;
};
/** The segments of the campaigns "sent" this month in the preview: the scheduled ones count as reserved. */
const SMS_USED_SEGMENTS = 120;

function smsSettings(): MarketingSmsSettings {
  const used = smsCostCents(SMS_USED_SEGMENTS, SMS_PRICE_MILLIS);
  return {
    available: true,
    stopReply: true,
    restaurant: 'De Gouden Lepel',
    budgetCents: state.sms.budgetCents,
    priceMillis: SMS_PRICE_MILLIS,
    month: nowIso().slice(0, 7),
    usedSegments: SMS_USED_SEGMENTS,
    usedCents: used,
    reservedSegments: 0,
    reservedCents: 0,
    optOutLines: Object.fromEntries(
      SUPPORTED_LOCALES.map((l) => [l, optOut(l, true)]),
    ) as MarketingSmsSettings['optOutLines'],
    optOutLinesNamed: Object.fromEntries(
      SUPPORTED_LOCALES.map((l) => [l, optOut(l, false)]),
    ) as MarketingSmsSettings['optOutLines'],
    testNumberMasked: state.sms.testNumber
      ? `${state.sms.testNumber.slice(0, 5)} ****${state.sms.testNumber.slice(-4)}`
      : null,
    version: state.sms.version,
  };
}

const DEFAULT_FROM = 'book@guestit.nl';

function sender(): MarketingSender {
  const s = state.settings;
  if (s.ownFromAddress && s.ownStatus === 'verified')
    return {
      mode: 'own',
      fromName: 'De Gouden Lepel',
      fromAddress: s.ownFromAddress,
      replyTo: s.replyTo,
      warning: 'none',
    };
  return {
    mode: 'default',
    fromName: 'De Gouden Lepel via Guestit',
    fromAddress: DEFAULT_FROM,
    replyTo: s.replyTo,
    warning: s.replyTo ? 'replies_to' : 'no_reply',
  };
}

function settings(): MarketingSettings {
  const s = state.settings;
  const domain = s.ownFromAddress?.split('@')[1] ?? null;
  return {
    sender: sender(),
    defaultFromAddress: DEFAULT_FROM,
    ownAddress:
      s.ownFromAddress && domain
        ? {
            address: s.ownFromAddress,
            domain,
            status: s.ownStatus,
            checkedAt: s.checkedAt,
            verifiedAt: s.verifiedAt,
            // Provider-neutral placeholders, as the simulated e-mail adapter gives them.
            records: [
              {
                purpose: 'spf',
                type: 'TXT',
                host: domain,
                value: 'v=spf1 include:spf.mail-provider.example ~all',
                required: true,
              },
              {
                purpose: 'dkim',
                type: 'CNAME',
                host: `gst1._domainkey.${domain}`,
                value: 'gst1.dkim.mail-provider.example',
                required: true,
              },
              {
                purpose: 'return_path',
                type: 'CNAME',
                host: `bounce.${domain}`,
                value: 'bounces.mail-provider.example',
                required: true,
              },
              {
                purpose: 'dmarc',
                type: 'TXT',
                host: `_dmarc.${domain}`,
                value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`,
                required: false,
              },
            ],
          }
        : null,
    verificationAvailable: true,
    replyTo: s.replyTo,
    footerAddress: s.footerAddress,
    quietStart: s.quietStart,
    quietEnd: s.quietEnd,
    frequencyCap: s.frequencyCap,
    frequencyDays: s.frequencyDays,
    ratePerMinute: 200,
    attributionDays: s.attributionDays,
    approvalRequired: s.approvalRequired,
    softOptIn: s.softOptIn,
    openTracking: false,
    version: s.version,
  };
}

const FREEMAIL = /@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|ziggo|kpnmail|guestit)\./i;

const view = (c: StoredCampaign): MarketingCampaign => ({ ...c, channel: c.channel ?? 'email', sms: c.sms ?? null });

function audienceView(a: StoredAudience): MarketingAudience {
  return {
    id: a.id,
    name: a.name,
    filters: a.filters,
    version: a.version,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

/** A made-up count that moves with the filter, so the live count visibly reacts. */
function countFor(
  filters: MarketingAudienceFilters | undefined,
  channel: MarketingChannel = 'email',
): MarketingAudiencePreview {
  let matched = 1240;
  if (filters?.minVisits) matched = Math.round(matched / (1 + filters.minVisits * 0.35));
  if (filters?.maxVisits !== undefined) matched = Math.round(matched * 0.7);
  if (filters?.lastVisitWithinDays) matched = Math.round(matched * Math.min(1, filters.lastVisitWithinDays / 365));
  if (filters?.noVisitForDays) matched = Math.round(matched * 0.4);
  if (filters?.languages?.length) matched = Math.round(matched * (filters.languages.includes('nl') ? 0.85 : 0.12));
  if (filters?.tags?.length) matched = Math.round(matched * 0.2);
  const noConsent = Math.round(matched * 0.29);
  const unsubscribed = Math.round(matched * 0.03);
  // An SMS needs a mobile number: far fewer guests have one on file (DR-176).
  const noAddress = Math.round(matched * (channel === 'sms' ? 0.38 : 0.05));
  const blocked = matched > 50 ? 1 : 0;
  return {
    matched,
    reachable: Math.max(0, matched - noConsent - unsubscribed - noAddress - blocked),
    softOptIn: 0,
    leftOut: { noConsent, unsubscribed, noAddress, mergedOrAnonymised: 0, blocked },
  };
}

function find(id: string | undefined): StoredCampaign | undefined {
  return state.campaigns.find((c) => c.id === id);
}

function touch(c: StoredCampaign) {
  c.version += 1;
  c.updatedAt = nowIso();
}

interface CampaignBody {
  name: string;
  channel?: MarketingChannel;
  sms?: MarketingSms | null;
  audienceId: string | null;
  defaultLanguage: StoredCampaign['defaultLanguage'];
  content: MarketingContentByLanguage;
  imageAssetId: string | null;
  cta: MarketingCta;
  version?: number;
}

const RESULTS_NAJAAR: MarketingResults = {
  recipients: 412,
  sent: 409,
  delivered: 401,
  bounced: 8,
  failed: 0,
  skipped: 3,
  unsubscribed: 4,
  clicked: 57,
  reservations: 18,
  guests: 16,
  attributionDays: 14,
  opened: null,
  leftOut: {
    no_consent: 233,
    unsubscribed: 19,
    no_address: 41,
    merged: 0,
    anonymised: 0,
    blocked: 1,
    frequency_cap: 3,
    cancelled: 0,
    budget: 0,
  },
  sms: null,
};

export const marketingRoutes: Route[] = [
  // ── Audiences ──
  route(
    'GET',
    `${LOC}/audiences`,
    () => ok({ items: state.audiences.filter((a) => !a.archived).map(audienceView) }),
    MarketingAudienceList,
  ),
  route(
    'POST',
    `${LOC}/audiences/preview`,
    (ctx) => {
      const body = ctx.body as { filters?: MarketingAudienceFilters; channel?: MarketingChannel };
      return ok(countFor(body.filters, body.channel ?? 'email'));
    },
    MarketingAudiencePreview,
  ),
  route(
    'POST',
    `${LOC}/audiences`,
    (ctx) => {
      const body = ctx.body as { name: string; filters: MarketingAudienceFilters };
      const at = nowIso();
      const made: StoredAudience = {
        id: freshId(0xc1),
        name: body.name,
        filters: body.filters,
        archived: false,
        version: 1,
        createdAt: at,
        updatedAt: at,
      };
      state.audiences.push(made);
      return { status: 201, body: audienceView(made) };
    },
    MarketingAudience,
  ),
  route(
    'PUT',
    `${LOC}/audiences/${SEG}`,
    (ctx) => {
      const found = state.audiences.find((a) => a.id === ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      const body = ctx.body as { name: string; filters: MarketingAudienceFilters };
      Object.assign(found, { name: body.name, filters: body.filters, version: found.version + 1, updatedAt: nowIso() });
      return ok(audienceView(found));
    },
    MarketingAudience,
  ),
  route('POST', `${LOC}/audiences/${SEG}/archive`, (ctx) => {
    const found = state.audiences.find((a) => a.id === ctx.params[2]);
    if (!found) return error(404, 'NOT_FOUND');
    found.archived = true;
    return ok();
  }),

  // ── Campaigns ──
  route(
    'GET',
    `${LOC}/campaigns`,
    () =>
      ok({
        items: [...state.campaigns]
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map((c) => ({
            id: c.id,
            name: c.name,
            status: c.status,
            channel: c.channel ?? 'email',
            audienceName: state.audiences.find((a) => a.id === c.audienceId)?.name ?? null,
            subject:
              c.channel === 'sms'
                ? (c.sms?.content[c.defaultLanguage]?.text.slice(0, 60) ?? null)
                : (c.content[c.defaultLanguage]?.subject ?? null),
            scheduledAt: c.scheduledAt,
            finishedAt: c.finishedAt,
            recipients: c.id === CAMPAIGN_NAJAAR ? RESULTS_NAJAAR.recipients : c.startedAt ? 287 : null,
            updatedAt: c.updatedAt,
          })),
      }),
    MarketingCampaignList,
  ),
  route(
    'POST',
    `${LOC}/campaigns`,
    (ctx) => {
      const body = ctx.body as CampaignBody;
      const made = campaign({ id: freshId(0xc0), name: body.name, createdAt: nowIso(), updatedAt: nowIso() });
      Object.assign(made, {
        audienceId: body.audienceId,
        defaultLanguage: body.defaultLanguage,
        content: body.content,
        imageAssetId: body.imageAssetId,
        cta: body.cta,
        channel: body.channel ?? 'email',
        sms: body.sms ?? null,
      });
      state.campaigns.push(made);
      return { status: 201, body: view(made) };
    },
    MarketingCampaign,
  ),
  route(
    'GET',
    `${LOC}/campaigns/${SEG}`,
    (ctx) => {
      const found = find(ctx.params[2]);
      return found ? ok(view(found)) : error(404, 'NOT_FOUND');
    },
    MarketingCampaign,
  ),
  route(
    'PUT',
    `${LOC}/campaigns/${SEG}`,
    (ctx) => {
      const found = find(ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      if (found.status !== 'draft') return error(409, 'MARKETING_CAMPAIGN_NOT_DRAFT');
      const body = ctx.body as CampaignBody;
      Object.assign(found, {
        name: body.name,
        audienceId: body.audienceId,
        defaultLanguage: body.defaultLanguage,
        content: body.content,
        imageAssetId: body.imageAssetId,
        cta: body.cta,
        channel: body.channel ?? 'email',
        sms: body.sms ?? null,
      });
      touch(found);
      return ok(view(found));
    },
    MarketingCampaign,
  ),
  route(
    'GET',
    `${LOC}/campaigns/${SEG}/preview`,
    (ctx) => {
      const found = find(ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      const language = (ctx.query.get('language') ?? found.defaultLanguage) as StoredCampaign['defaultLanguage'];
      if (found.channel === 'sms' && found.sms) {
        const own = found.sms.content[language] ?? found.sms.content[found.defaultLanguage]!;
        const text = smsText(own.text, found.sms.sender, language);
        const count = smsCount(text);
        return ok({
          language,
          channel: 'sms',
          subject: '',
          previewText: null,
          html: '',
          text,
          sender: sender(),
          sms: {
            text,
            sender: found.sms.sender,
            stopReply: found.sms.sender === null,
            encoding: count.encoding,
            characters: count.characters,
            segments: count.segments,
          },
        });
      }
      const text = found.content[language] ?? found.content[found.defaultLanguage]!;
      return ok({
        language,
        channel: 'email',
        sms: null,
        subject: text.subject,
        previewText: text.previewText,
        html: demoMailHtml(text),
        text: text.body,
        sender: sender(),
      });
    },
    MarketingPreview,
  ),
  route(
    'POST',
    `${LOC}/campaigns/${SEG}/test`,
    (ctx) => {
      const found = find(ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      const language = (ctx.body as { language: 'nl' }).language;
      if (found.channel === 'sms') {
        if (!state.sms.testNumber) return error(409, 'MARKETING_SMS_NO_TEST_NUMBER');
        if (state.sms.tests >= 5) return error(429, 'MARKETING_SMS_TEST_LIMIT');
        state.sms.tests += 1;
        return ok({ notificationId: freshId(0xc2), toMasked: smsSettings().testNumberMasked!, language });
      }
      return ok({ notificationId: freshId(0xc2), toMasked: 's***@degoudenlepel.example', language });
    },
    MarketingTestQueued,
  ),
  route(
    'POST',
    `${LOC}/campaigns/${SEG}/schedule`,
    (ctx) => {
      const found = find(ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      if (found.status !== 'draft') return error(409, 'MARKETING_CAMPAIGN_NOT_DRAFT');
      const body = ctx.body as { when: 'now' } | { when: 'later'; date: string; time: string };
      if (found.channel === 'sms' && found.sms) {
        // The budget check (DR-176): reachable guests × parts × price against what is left this month.
        const reachable = countFor(state.audiences.find((a) => a.id === found.audienceId)?.filters, 'sms').reachable;
        const own = found.sms.content[found.defaultLanguage]!;
        const parts = smsCount(smsText(own.text, found.sms.sender, found.defaultLanguage)).segments;
        const settings = smsSettings();
        if (smsCostCents(reachable * parts, SMS_PRICE_MILLIS) > settings.budgetCents - settings.usedCents)
          return error(409, 'MARKETING_SMS_BUDGET_EXCEEDED');
      }
      if (body.when === 'now') {
        Object.assign(found, { status: 'sending', scheduledAt: nowIso(), startedAt: nowIso() });
      } else {
        const at = new Date(`${body.date}T${body.time}:00`);
        if (at.getTime() <= Date.now())
          return error(422, 'MARKETING_TIME_PAST', [{ field: 'time', code: 'MARKETING_TIME_PAST' }]);
        Object.assign(found, { status: 'scheduled', scheduledAt: at.toISOString() });
      }
      touch(found);
      return ok(view(found));
    },
    MarketingCampaign,
  ),
  route(
    'POST',
    `${LOC}/campaigns/${SEG}/approve`,
    (ctx) => {
      const found = find(ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      if (found.status !== 'awaiting_approval') return error(409, 'MARKETING_NOT_AWAITING_APPROVAL');
      Object.assign(found, { status: 'scheduled', approvedAt: nowIso() });
      touch(found);
      return ok(view(found));
    },
    MarketingCampaign,
  ),
  route(
    'POST',
    `${LOC}/campaigns/${SEG}/cancel`,
    (ctx) => {
      const found = find(ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      if (!['awaiting_approval', 'scheduled', 'sending'].includes(found.status))
        return error(409, 'MARKETING_NOT_CANCELLABLE');
      Object.assign(found, { status: 'cancelled', cancelledAt: nowIso() });
      touch(found);
      return ok(view(found));
    },
    MarketingCampaign,
  ),
  route(
    'GET',
    `${LOC}/campaigns/${SEG}/results`,
    (ctx) => {
      const found = find(ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      if (found.id === CAMPAIGN_NAJAAR) return ok(RESULTS_NAJAAR);
      const sent = found.startedAt ? 287 : 0;
      const sms =
        found.channel === 'sms' && found.sms
          ? (() => {
              const own = found.sms.content[found.defaultLanguage]!;
              const segments = sent * smsCount(smsText(own.text, found.sms.sender, found.defaultLanguage)).segments;
              return { segments, costCents: smsCostCents(segments, SMS_PRICE_MILLIS), priceMillis: SMS_PRICE_MILLIS };
            })()
          : null;
      return ok({
        ...RESULTS_NAJAAR,
        recipients: sent,
        sent,
        delivered: sent ? sent - 2 : 0,
        bounced: sent ? 2 : 0,
        skipped: 0,
        unsubscribed: 0,
        clicked: 0,
        reservations: 0,
        guests: 0,
        // The preview's provider reports no delivery for an SMS, like CM.com today (DR-176).
        ...(sms ? { delivered: 0, bounced: 0, clicked: 0 } : {}),
        sms,
      });
    },
    MarketingResults,
  ),
  route('GET', `${LOC}/images`, () => ok({ items: [] })),
  route('GET', `${LOC}/settings`, () => ok(settings()), MarketingSettings),

  // ── The location's SMS budget and the user's own test number (P2; DR-176) ──
  route('GET', `${LOC}/sms`, () => ok(smsSettings()), MarketingSmsSettings),
  route(
    'PUT',
    `${LOC}/sms`,
    (ctx) => {
      const body = ctx.body as { budgetCents: number; version: number };
      if (body.version !== state.sms.version) return error(409, 'STALE_VERSION');
      Object.assign(state.sms, { budgetCents: body.budgetCents, version: state.sms.version + 1 });
      return ok(smsSettings());
    },
    MarketingSmsSettings,
  ),
  route(
    'PUT',
    `${LOC}/sms/test-number`,
    (ctx) => {
      const phone = (ctx.body as { phone: string | null }).phone;
      const clean = phone?.replace(/[\s-]/g, '') ?? null;
      if (clean !== null && !/^\+316\d{8}$|^\+(?!31)[1-9]\d{7,14}$/.test(clean))
        return error(422, 'VALIDATION_FAILED', [{ field: 'phone', code: 'MARKETING_MOBILE_INVALID' }]);
      state.sms.testNumber = clean;
      return ok(smsSettings());
    },
    MarketingSmsSettings,
  ),

  // ── The organisation's sender settings (DR-175) ──
  route('GET', `${ORG_SCOPE}/settings`, () => ok(settings()), MarketingSettings),
  route(
    'PUT',
    `${ORG_SCOPE}/settings`,
    (ctx) => {
      const body = ctx.body as {
        replyTo: string | null;
        footerAddress: string | null;
        ownFromAddress: string | null;
        quietStart: string;
        quietEnd: string;
        frequencyCap: number;
        frequencyDays: number;
        attributionDays: number;
        approvalRequired: boolean;
        softOptIn: boolean;
      };
      if (body.ownFromAddress && FREEMAIL.test(body.ownFromAddress))
        return error(422, 'VALIDATION_FAILED', [{ field: 'ownFromAddress', code: 'MARKETING_FREEMAIL_DOMAIN' }]);
      const s = state.settings;
      const changedAddress = body.ownFromAddress !== s.ownFromAddress;
      Object.assign(s, {
        replyTo: body.replyTo,
        footerAddress: body.footerAddress,
        ownFromAddress: body.ownFromAddress,
        quietStart: body.quietStart,
        quietEnd: body.quietEnd,
        frequencyCap: body.frequencyCap,
        frequencyDays: body.frequencyDays,
        attributionDays: body.attributionDays,
        approvalRequired: body.approvalRequired,
        softOptIn: body.softOptIn,
        version: s.version + 1,
      });
      if (changedAddress)
        Object.assign(s, { ownStatus: body.ownFromAddress ? 'pending' : 'none', verifiedAt: null, checkedAt: null });
      return ok(settings());
    },
    MarketingSettings,
  ),
  route(
    'POST',
    `${ORG_SCOPE}/settings/verify`,
    () => {
      const s = state.settings;
      if (!s.ownFromAddress) return error(409, 'MARKETING_NO_OWN_ADDRESS');
      // The preview's "DNS" is always in order.
      Object.assign(s, { ownStatus: 'verified', verifiedAt: nowIso(), checkedAt: nowIso(), version: s.version + 1 });
      return ok(settings());
    },
    MarketingSettings,
  ),

  // ── The guest's unsubscribe page ──
  route(
    'GET',
    `/public/unsubscribe/${SEG}`,
    (ctx) =>
      ctx.params[0] === DEMO_UNSUBSCRIBE_TOKEN
        ? ok({
            restaurant: 'De Gouden Lepel',
            addressMasked: 'a***@e***.nl',
            language: 'nl',
            channel: 'email',
            state: state.unsubscribed ? 'unsubscribed' : 'subscribed',
          })
        : ctx.params[0] === DEMO_SMS_TOKEN
          ? ok({
              restaurant: 'De Gouden Lepel',
              addressMasked: '+31 6 ****5678',
              language: 'nl',
              channel: 'sms',
              state: state.smsUnsubscribed ? 'unsubscribed' : 'subscribed',
            })
          : error(404, 'NOT_FOUND'),
    PublicUnsubscribe,
  ),
  route(
    'POST',
    `/public/unsubscribe/${SEG}`,
    (ctx) => {
      if (ctx.params[0] === DEMO_SMS_TOKEN) {
        state.smsUnsubscribed = true;
        return ok({
          restaurant: 'De Gouden Lepel',
          addressMasked: '+31 6 ****5678',
          language: 'nl',
          channel: 'sms',
          state: 'unsubscribed',
        });
      }
      if (ctx.params[0] !== DEMO_UNSUBSCRIBE_TOKEN) return error(404, 'NOT_FOUND');
      state.unsubscribed = true;
      return ok({
        restaurant: 'De Gouden Lepel',
        addressMasked: 'a***@e***.nl',
        language: 'nl',
        channel: 'email',
        state: 'unsubscribed',
      });
    },
    PublicUnsubscribe,
  ),
];
