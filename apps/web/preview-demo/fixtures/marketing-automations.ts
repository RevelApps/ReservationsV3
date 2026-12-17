/**
 * DEMO ONLY — automations (FEAT-026 P3; DR-177) in the clickable preview: the
 * win-back message, saved and on, with made-up results of its runs, and the
 * thank-you message, never saved (the defaults, off). Saving, switching and
 * previewing only change the made-up state of this browser tab; nothing is sent.
 */
import {
  MARKETING_AUTOMATION_DAYS,
  MARKETING_AUTOMATION_WINDOW,
  MarketingAutomation,
  type MarketingAutomationKind,
  MarketingAutomationList,
  MarketingPreview,
  MarketingResults,
  type UpdateMarketingAutomationRequest,
} from '@guestit/contracts';
import { error, ok, route, SEG, type Route } from '../router';
import { persisted } from '../store';
import { nowIso, rel } from './ids';

const AUTO = `/orgs/${SEG}/locations/${SEG}/marketing/automations`;
const KINDS: MarketingAutomationKind[] = ['win_back', 'thank_you'];

function defaults(kind: MarketingAutomationKind): MarketingAutomation {
  return {
    kind,
    status: 'off',
    channel: 'email',
    days: MARKETING_AUTOMATION_DAYS[kind].default,
    windowStart: MARKETING_AUTOMATION_WINDOW.start,
    windowEnd: MARKETING_AUTOMATION_WINDOW.end,
    defaultLanguage: 'nl',
    content: {},
    sms: null,
    imageAssetId: null,
    cta: { kind: 'booking' },
    enabledAt: null,
    submittedAt: null,
    lastRunDate: null,
    version: 0,
    updatedAt: null,
    summary: { sent: 0, reservations: 0 },
  };
}

const state = persisted('marketing-automations', () => ({
  items: [
    {
      ...defaults('win_back'),
      status: 'on',
      content: {
        nl: {
          subject: 'We missen je, {firstname}',
          previewText: 'Tijd voor een nieuw bezoek?',
          heading: 'Lang niet gezien!',
          body: 'Hallo {firstname},\n\nHet is alweer even geleden dat je bij {restaurant} was. We zetten graag weer een tafel voor je klaar.',
          buttonLabel: 'Reserveer een tafel',
        },
      },
      enabledAt: `${rel(-40)}T09:00:00.000Z`,
      lastRunDate: rel(0),
      version: 3,
      updatedAt: `${rel(-40)}T09:00:00.000Z`,
      summary: { sent: 38, reservations: 6 },
    },
    defaults('thank_you'),
  ] as MarketingAutomation[],
}));

const find = (kind: string | undefined) => state.items.find((a) => a.kind === kind);
const stale = (found: MarketingAutomation, version: unknown) => found.version !== version;

function change(kind: string | undefined, version: unknown, apply: (a: MarketingAutomation) => string | null) {
  const found = find(kind);
  if (!found) return error(404, 'NOT_FOUND');
  if (stale(found, version)) return error(409, 'STALE_VERSION');
  const refused = apply(found);
  if (refused) return error(409, refused);
  found.version += 1;
  found.updatedAt = nowIso();
  return ok(found);
}

const RESULTS_WIN_BACK: MarketingResults = {
  recipients: 44,
  sent: 38,
  delivered: 37,
  bounced: 1,
  failed: 0,
  skipped: 6,
  unsubscribed: 1,
  clicked: 11,
  reservations: 6,
  guests: 6,
  attributionDays: 14,
  opened: null,
  leftOut: {
    no_consent: 0,
    unsubscribed: 2,
    no_address: 0,
    merged: 0,
    anonymised: 0,
    blocked: 0,
    frequency_cap: 4,
    cancelled: 0,
    budget: 0,
  },
  sms: null,
};

export const automationRoutes: Route[] = [
  route('GET', AUTO, () => ok({ items: KINDS.map((k) => find(k)!) }), MarketingAutomationList),
  route(
    'PUT',
    `${AUTO}/${SEG}`,
    (ctx) => {
      const body = ctx.body as UpdateMarketingAutomationRequest;
      return change(ctx.params[2], body.version, (a) => {
        if (a.status !== 'off') return 'MARKETING_AUTOMATION_NOT_OFF';
        Object.assign(a, {
          channel: body.channel,
          days: body.days,
          windowStart: body.windowStart,
          windowEnd: body.windowEnd,
          defaultLanguage: body.defaultLanguage,
          content: body.content,
          sms: body.sms,
          imageAssetId: body.imageAssetId,
          cta: body.cta,
        });
        return null;
      });
    },
    MarketingAutomation,
  ),
  route(
    'POST',
    `${AUTO}/${SEG}/enable`,
    (ctx) =>
      change(ctx.params[2], (ctx.body as { version: number }).version, (a) => {
        if (a.status !== 'off') return 'MARKETING_AUTOMATION_NOT_OFF';
        if (a.version === 0) return 'MARKETING_AUTOMATION_NOT_SAVED';
        a.status = 'on';
        a.enabledAt = nowIso();
        return null;
      }),
    MarketingAutomation,
  ),
  route(
    'POST',
    `${AUTO}/${SEG}/approve`,
    (ctx) =>
      change(ctx.params[2], (ctx.body as { version: number }).version, (a) => {
        if (a.status !== 'awaiting_approval') return 'MARKETING_NOT_AWAITING_APPROVAL';
        a.status = 'on';
        a.enabledAt = nowIso();
        return null;
      }),
    MarketingAutomation,
  ),
  route(
    'POST',
    `${AUTO}/${SEG}/disable`,
    (ctx) =>
      change(ctx.params[2], (ctx.body as { version: number }).version, (a) => {
        if (a.status === 'off') return 'MARKETING_AUTOMATION_OFF';
        a.status = 'off';
        a.enabledAt = null;
        return null;
      }),
    MarketingAutomation,
  ),
  route(
    'GET',
    `${AUTO}/${SEG}/preview`,
    (ctx) => {
      const found = find(ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      if (found.version === 0) return error(409, 'MARKETING_AUTOMATION_NOT_SAVED');
      const text = found.content[found.defaultLanguage];
      const body = (text?.body ?? '').replaceAll('{firstname}', 'Sanne').replaceAll('{restaurant}', 'De Gouden Lepel');
      return ok({
        language: found.defaultLanguage,
        channel: 'email',
        subject: (text?.subject ?? '').replaceAll('{firstname}', 'Sanne'),
        previewText: text?.previewText ?? null,
        html: '',
        text: `${body}\n\n${text?.buttonLabel ?? ''}`,
        sender: {
          mode: 'default',
          fromName: 'De Gouden Lepel via Guestit',
          fromAddress: 'book@guestit.nl',
          replyTo: null,
          warning: 'no_reply',
        },
        sms: null,
      });
    },
    MarketingPreview,
  ),
  route(
    'GET',
    `${AUTO}/${SEG}/results`,
    (ctx) => {
      const found = find(ctx.params[2]);
      if (!found) return error(404, 'NOT_FOUND');
      return ok(
        found.kind === 'win_back'
          ? RESULTS_WIN_BACK
          : {
              ...RESULTS_WIN_BACK,
              recipients: 0,
              sent: 0,
              delivered: 0,
              bounced: 0,
              skipped: 0,
              unsubscribed: 0,
              clicked: 0,
              reservations: 0,
              guests: 0,
              leftOut: { ...RESULTS_WIN_BACK.leftOut, unsubscribed: 0, frequency_cap: 0 },
            },
      );
    },
    MarketingResults,
  ),
];
