import {
  DEFAULT_MARKETING_FROM_ADDRESS,
  isMobileNumber,
  type Locale,
  type MarketingChannel,
  type MarketingAudienceFilters,
  type MarketingLeftOutReason,
  type MarketingSender,
  type MarketingSenderWarning,
} from '@guestit/contracts';
import { randomBytes } from 'node:crypto';
import { sha256 } from '../links/links.ts';
import { addDays, boundaryInstant, minutesOf, type Occurrence, resolveLocal, toLocal } from '../time/time.ts';

/**
 * The pure rules of marketing campaigns (FEAT-026 P1; registers DR-165,
 * DR-166, DR-175), shared by the api (counts, preview, scheduling) and the
 * worker (snapshot, batches). Each rule exists here once.
 */

const DAY = 86_400_000;

/** O2 (DR-165): soft opt-in needs a visit within the last 24 months. */
export const SOFT_OPT_IN_MONTHS = 24;
export const SOFT_OPT_IN_DAYS = 730;

// ── Audience filter ─────────────────────────────────────────────────────────

/** What the server knows of one guest at the location, for the filter and the consent decision. */
/** A marketing consent event as the decision reads it. */
export interface MarketingEvent {
  id: string;
  granted: boolean;
  source: string;
  address?: boolean;
  number?: boolean;
}

/** The consent facts of a guest that the marketing decision reads (audience.ts, consentFacts). */
export interface ConsentFacts {
  /**
   * The latest marketing consent event; null = never asked or answered. `address` and `number` (absent = true):
   * is the event for the profile's current address or number (DR-194 (j), Codex review of 221fb1e3, point 2)?
   */
  consent: MarketingEvent | null;
  /**
   * DR-194 (j), Codex review of 0fb2c210, point 3: the latest marketing consent event other than a
   * `contact_changed` withdrawal, which SMS reads (an e-mail change withdraws e-mail only); absent = `consent`.
   */
  consentForSms?: MarketingEvent | null;
  /**
   * P2: the marketing-SMS consent: no when the latest `marketing_sms` event (the SMS opt-out link, DR-176
   * 2026-12-12) or the latest `sms` event (a STOP reply) is a no; else the latest `sms` event; null = none.
   */
  smsConsent: { granted: boolean } | null;
  /**
   * DR-189: the latest `marketing_sms` event when it is a yes for the current
   * number (today only an import writes one: a source's marketing-SMS opt-in);
   * null = none, a no, or a yes for another number.
   */
  smsMarketingConsent?: { id: string } | null;
  /**
   * DR-194 (j): the guest's e-mail address opted out of marketing on any profile of the organisation (archived
   * and merged too), not before the guest's own latest marketing event (audience.ts, addressOptedOut).
   */
  addressOptedOut?: boolean;
  /** DR-194 (j): the same for the guest's number and marketing SMS (`marketing_sms`, `sms`; numberOptedOut). */
  numberOptedOut?: boolean;
  /**
   * DR-194 (j), Codex review of 221fb1e3, point 4: the number's latest STOP-kind (`sms`) event, of this profile or
   * of any profile with the number, is a no (as the sender's smsOptedOut reads it for every SMS).
   */
  numberStopped?: boolean;
}

export interface GuestFacts extends ConsentFacts {
  visits: number;
  /** The start of the last visit at the location (a finished reservation); null = never came. */
  lastVisitAt: Date | null;
  language: Locale | null;
  /** The guest's tags and the location's tags of the guest. */
  tags: readonly string[];
  email: string | null;
  /** P2: the guest's phone number (E.164), if any. */
  phone: string | null;
  mergedIntoId: string | null;
  anonymisedAt: Date | null;
  blocked: boolean;
}

/** Does the guest match the audience's filter (consent aside)? */
export function matchesFilter(filters: MarketingAudienceFilters, guest: GuestFacts, now: Date): boolean {
  if (filters.minVisits !== undefined && guest.visits < filters.minVisits) return false;
  if (filters.maxVisits !== undefined && guest.visits > filters.maxVisits) return false;
  const since = guest.lastVisitAt ? now.getTime() - guest.lastVisitAt.getTime() : Number.POSITIVE_INFINITY;
  if (filters.lastVisitWithinDays !== undefined && !(since <= filters.lastVisitWithinDays * DAY)) return false;
  if (filters.noVisitForDays !== undefined && !(since >= filters.noVisitForDays * DAY)) return false;
  if (filters.languages?.length && !(guest.language && filters.languages.includes(guest.language))) return false;
  if (filters.tags?.length) {
    const own = new Set(guest.tags.map((tag) => tag.toLowerCase()));
    if (!filters.tags.some((tag) => own.has(tag.toLowerCase()))) return false;
  }
  return true;
}

// ── Consent decision ────────────────────────────────────────────────────────

export type ConsentDecision =
  | { send: true; basis: 'consent'; consentEventId: string }
  | { send: true; basis: 'soft_opt_in'; consentEventId: null }
  | { send: false; reason: Exclude<MarketingLeftOutReason, 'frequency_cap' | 'cancelled'> };

/**
 * May this guest get a marketing message (FEAT-026 § 3)? In this order: a
 * merged or anonymised profile never; a blocked guest never; no address no
 * (for SMS: no mobile number); the latest marketing consent event decides —
 * "yes" sends (the event is the proof), "no" is an unsubscribe; for SMS also a
 * withdrawn SMS consent (STOP, the SMS opt-out link) is an unsubscribe; for SMS
 * a marketing yes recorded by an import does not count (marketingYesCounts),
 * and a marketing-SMS yes (DR-189, an imported opt-in) sends as well; without
 * any event only soft opt-in (on, e-mail only, a visit within 24 months) sends.
 * An opt-out of the guest's address (e-mail) or number (SMS) on any profile of
 * the organisation, not older than the guest's own latest event, is an
 * unsubscribe too (DR-194 (j)).
 */
export function classifyRecipient(
  guest: GuestFacts,
  softOptIn: boolean,
  now: Date,
  channel: MarketingChannel = 'email',
): ConsentDecision {
  if (guest.mergedIntoId) return { send: false, reason: 'merged' };
  if (guest.anonymisedAt) return { send: false, reason: 'anonymised' };
  if (guest.blocked) return { send: false, reason: 'blocked' };
  if (channel === 'email' ? !guest.email : !isMobileNumber(guest.phone)) return { send: false, reason: 'no_address' };
  const decision = mayMarket(guest, channel);
  if (decision.ok) return { send: true, basis: 'consent', consentEventId: decision.consentEventId };
  if (decision.reason === 'unsubscribed') return { send: false, reason: 'unsubscribed' };
  if (
    channel === 'email' &&
    softOptIn &&
    guest.lastVisitAt !== null &&
    now.getTime() - guest.lastVisitAt.getTime() <= SOFT_OPT_IN_DAYS * DAY
  ) {
    return { send: true, basis: 'soft_opt_in', consentEventId: null };
  }
  return { send: false, reason: 'no_consent' };
}

export type MarketingConsent =
  { ok: true; consentEventId: string } | { ok: false; reason: 'unsubscribed' | 'no_consent' };

/**
 * The consent part of the marketing decision, one rule for the audience, the
 * campaign batch and the delivery worker (DR-194 (j), Codex review of
 * 221fb1e3, point 4). In this order: for SMS a withdrawn SMS consent (STOP,
 * the opt-out link; a STOP of the number on any profile) is an unsubscribe; an opt-out of the address (e-mail) or
 * number (SMS) on any profile, not older than the profile's own yes, is one
 * too; the latest marketing event decides (for SMS not an e-mail change's
 * withdrawal): a yes for the profile's current contact of the channel that
 * counts on it (marketingYesCounts) is consent, a no an unsubscribe; for SMS a
 * marketing-SMS yes for the current number is consent too. Otherwise no
 * consent (soft opt-in aside, which classifyRecipient decides). A yes for an
 * earlier contact counts for nothing (point 2).
 */
export function mayMarket(guest: ConsentFacts, channel: MarketingChannel): MarketingConsent {
  if (channel === 'sms' && (guest.smsConsent?.granted === false || guest.numberStopped)) {
    return { ok: false, reason: 'unsubscribed' };
  }
  if (channel === 'email' ? guest.addressOptedOut : guest.numberOptedOut) return { ok: false, reason: 'unsubscribed' };
  const consent = channel === 'sms' && guest.consentForSms !== undefined ? guest.consentForSms : guest.consent;
  const forContact = consent && (channel === 'email' ? consent.address : consent.number) !== false;
  if (consent?.granted && forContact && marketingYesCounts(consent.source, channel)) {
    return { ok: true, consentEventId: consent.id };
  }
  if (consent && !consent.granted) return { ok: false, reason: 'unsubscribed' };
  if (channel === 'sms' && guest.smsMarketingConsent) return { ok: true, consentEventId: guest.smsMarketingConsent.id };
  return { ok: false, reason: 'no_consent' };
}

/**
 * DR-187/DR-189 (review 2026-12-19): does the latest marketing yes count as consent on this channel? A yes an
 * import recorded (source `import`) is the file's newsletter consent: e-mail only. An imported guest gets an SMS
 * only with a marketing-SMS yes of its own (kind `marketing_sms`). A yes from any other source keeps counting for
 * SMS as DR-176 (a) says. The batch checks the same rule again at send (campaign-send.ts).
 */
export function marketingYesCounts(source: string | null | undefined, channel: MarketingChannel): boolean {
  return channel === 'email' || source !== 'import';
}

/** The counts the composer and the audience screen show for a list of guests. */
export function countAudience(
  guests: readonly GuestFacts[],
  filters: MarketingAudienceFilters,
  softOptIn: boolean,
  now: Date,
  channel: MarketingChannel = 'email',
) {
  const counts = {
    matched: 0,
    reachable: 0,
    softOptIn: 0,
    leftOut: { noConsent: 0, unsubscribed: 0, noAddress: 0, mergedOrAnonymised: 0, blocked: 0 },
  };
  for (const guest of guests) {
    if (!matchesFilter(filters, guest, now)) continue;
    counts.matched += 1;
    const decision = classifyRecipient(guest, softOptIn, now, channel);
    if (decision.send) {
      counts.reachable += 1;
      if (decision.basis === 'soft_opt_in') counts.softOptIn += 1;
      continue;
    }
    switch (decision.reason) {
      case 'no_consent':
        counts.leftOut.noConsent += 1;
        break;
      case 'unsubscribed':
        counts.leftOut.unsubscribed += 1;
        break;
      case 'no_address':
        counts.leftOut.noAddress += 1;
        break;
      case 'merged':
      case 'anonymised':
        counts.leftOut.mergedOrAnonymised += 1;
        break;
      case 'blocked':
        counts.leftOut.blocked += 1;
        break;
    }
  }
  return counts;
}

// ── Frequency cap (O4) ──────────────────────────────────────────────────────

/** True when the guest already had `cap` campaign e-mails in the window: the next one is skipped. */
export function frequencyCapReached(sentInWindow: number, cap: number): boolean {
  return sentInWindow >= cap;
}

export function frequencyWindowStart(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY);
}

// ── Quiet hours (O4), in the location's zone (ADR 0016) ─────────────────────

/** "21:00" or "21:00:00" → minutes after midnight. */
function clockMinutes(value: string): number {
  return minutesOf(value.slice(0, 5));
}

/** Is this instant within the quiet hours on the location's wall clock? The window may cross midnight. */
export function inQuietHours(instant: Date, zone: string, start: string, end: string): boolean {
  const now = clockMinutes(toLocal(instant, zone).time);
  const from = clockMinutes(start);
  const to = clockMinutes(end);
  if (from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/**
 * The first instant at or after `instant` that is outside the quiet hours: the
 * instant itself when it is not quiet, else the end of the window on the right
 * local date (a quiet end in a spring gap becomes the first instant after it).
 */
export function quietHoursEnd(instant: Date, zone: string, start: string, end: string): Date {
  if (!inQuietHours(instant, zone, start, end)) return instant;
  const local = toLocal(instant, zone);
  const endTime = end.slice(0, 5);
  // Before the end on this date (early morning), or else the end on the next date.
  const date = clockMinutes(local.time) < clockMinutes(endTime) ? local.date : addDays(local.date, 1);
  return boundaryInstant(date, endTime, zone);
}

// ── Scheduling (ADR 0016) ───────────────────────────────────────────────────

export type ScheduleResolution =
  { kind: 'ok'; instant: Date } | { kind: 'nonexistent' } | { kind: 'ambiguous' } | { kind: 'past' };

/** A local date and time of the location: refused when it does not exist or has passed; needs the occurrence when it is twice. */
export function resolveSchedule(
  date: string,
  time: string,
  zone: string,
  occurrence: Occurrence | undefined,
  now: Date,
): ScheduleResolution {
  const resolved = resolveLocal(date, time, zone, occurrence);
  if (resolved.kind === 'nonexistent') return { kind: 'nonexistent' };
  if (resolved.kind === 'ambiguous') return { kind: 'ambiguous' };
  if (resolved.instant.getTime() <= now.getTime()) return { kind: 'past' };
  return { kind: 'ok', instant: resolved.instant };
}

// ── Unsubscribe token ───────────────────────────────────────────────────────

/** A 128-bit link token (base64url) and the hash that is stored; the token itself only exists in the e-mail. */
export function mintMarketingToken(): { token: string; hash: Buffer } {
  const token = randomBytes(16).toString('base64url');
  return { token, hash: sha256(token) };
}

/** A token as it may appear in a URL: 22 base64url characters; anything else is not looked up. */
export function isMarketingToken(value: string): boolean {
  return /^[A-Za-z0-9_-]{22}$/.test(value);
}

export function marketingTokenHash(token: string): Buffer {
  return sha256(token);
}

// ── Attribution (FEAT-026 § 8) ──────────────────────────────────────────────

/** Is a reservation made at `createdAt` within the window that starts when the campaign was sent? */
export function withinAttribution(createdAt: Date, startedAt: Date | null, days: number): boolean {
  if (!startedAt) return false;
  const from = startedAt.getTime();
  return createdAt.getTime() >= from && createdAt.getTime() < from + days * DAY;
}

/** The `source_detail` of a booking through a campaign's button: the campaign id. */
export function campaignSourceDetail(ref: string | undefined, campaignId: string | undefined): string | null {
  return ref === 'campaign' && campaignId ? campaignId.toLowerCase() : null;
}

// ── Placeholders ────────────────────────────────────────────────────────────

/** The values of a campaign text: the guest's first name (or nothing), the restaurant, the location. */
export function marketingValues(guest: { firstName: string | null; name: string | null }, restaurant: string) {
  const first = guest.firstName?.trim() || guest.name?.trim().split(/\s+/)[0] || '';
  return { firstname: first, restaurant, location: restaurant };
}

// ── Sender (DR-175) ─────────────────────────────────────────────────────────

/** Domains a restaurant cannot send from as its own: free mail (no DKIM of ours) and Guestit's own. */
const FREEMAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'hotmail.nl',
  'outlook.com',
  'outlook.nl',
  'live.com',
  'live.nl',
  'msn.com',
  'yahoo.com',
  'yahoo.nl',
  'icloud.com',
  'me.com',
  'ziggo.nl',
  'kpnmail.nl',
  'planet.nl',
  'home.nl',
  'gmx.com',
  'gmx.de',
  'web.de',
  'proton.me',
  'protonmail.com',
]);

export function domainOf(address: string): string {
  return address
    .slice(address.lastIndexOf('@') + 1)
    .trim()
    .toLowerCase();
}

/** Why an own sender address is refused, or null when it may be connected. */
export function ownAddressProblem(address: string, defaultAddress: string): 'freemail' | 'guestit' | null {
  const domain = domainOf(address);
  const guestit = domainOf(defaultAddress);
  if (
    domain === guestit ||
    domain.endsWith(`.${guestit}`) ||
    domain === 'guestit.nl' ||
    domain.endsWith('.guestit.nl')
  ) {
    return 'guestit';
  }
  return FREEMAIL.has(domain) ? 'freemail' : null;
}

export interface SenderSettings {
  ownFromAddress: string | null;
  ownDomainStatus: string;
  replyTo: string | null;
}

/**
 * Who the e-mail is from (DR-175): the organisation's own address only once
 * its domain is verified, shown with the restaurant's name; otherwise
 * Guestit's default address with "<restaurant> via Guestit". The warning:
 * `no_reply` (default, no reply-to: replies are lost), `replies_to` (default
 * with a reply-to), `none` (own address).
 */
export function selectSender(
  settings: SenderSettings,
  restaurant: string,
  defaultAddress: string,
  viaGuestit: string,
): MarketingSender {
  const clean = (name: string) => name.replace(/["\r\n<>]/g, '');
  if (settings.ownFromAddress && settings.ownDomainStatus === 'verified') {
    return {
      mode: 'own',
      fromName: clean(restaurant),
      fromAddress: settings.ownFromAddress,
      replyTo: settings.replyTo,
      warning: 'none',
    };
  }
  const warning: MarketingSenderWarning = settings.replyTo ? 'replies_to' : 'no_reply';
  return {
    mode: 'default',
    fromName: clean(viaGuestit),
    fromAddress: defaultAddress,
    replyTo: settings.replyTo,
    warning,
  };
}

/** MARKETING_FROM_ADDRESS, or book@guestit.nl. A value that is not an address is refused at start. */
export function marketingFromAddress(env: Record<string, string | undefined>): string {
  const value = env.MARKETING_FROM_ADDRESS?.trim();
  if (!value) return DEFAULT_MARKETING_FROM_ADDRESS;
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(value)) {
    throw new Error('MARKETING_FROM_ADDRESS must be an e-mail address');
  }
  return value;
}

/** RFC 8058 one-click headers of a campaign e-mail. */
export function unsubscribeHeaders(oneClickUrl: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${oneClickUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

// ── SMS budget and price (P2; DR-166, DR-176) ───────────────────────────────

/**
 * The default price of one SMS segment, in thousandths of a euro: € 0.09. A
 * placeholder until CM.com's quote is in (DR-166: cost plus margin, billed
 * monthly by hand, decision B18); MARKETING_SMS_PRICE_MILLIS overrides it, and
 * Guestit can set a price per organisation (marketing_settings.sms_price_millis).
 */
export const DEFAULT_SMS_PRICE_MILLIS = 90;

/** MARKETING_SMS_PRICE_MILLIS (1-10000), or the default. Anything else is refused at start. */
export function smsPriceMillisFromEnv(env: Record<string, string | undefined>): number {
  const value = env.MARKETING_SMS_PRICE_MILLIS?.trim();
  if (!value) return DEFAULT_SMS_PRICE_MILLIS;
  if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 10_000) {
    throw new Error('MARKETING_SMS_PRICE_MILLIS must be a whole number of thousandths of a euro (1-10000)');
  }
  return Number(value);
}

/** The first instant of the UTC month of `instant`: the budget month is the usage ledger's month. */
export function smsBudgetMonthStart(instant: Date): Date {
  return new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), 1));
}

/** The first instant of the next UTC month. */
export function smsBudgetMonthEnd(instant: Date): Date {
  return new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth() + 1, 1));
}

/** May `extra` more segments go out this month, with `used` already queued or sent, within the budget? */
export function smsBudgetAllows(budgetCents: number, usedSegments: number, extraSegments: number, priceMillis: number) {
  return (usedSegments + extraSegments) * priceMillis <= budgetCents * 10;
}

/** What is left of the budget in cents (never below 0), with `used` segments queued or sent. */
export function smsBudgetRemainingCents(budgetCents: number, usedSegments: number, priceMillis: number): number {
  return Math.max(0, Math.floor((budgetCents * 10 - usedSegments * priceMillis) / 10));
}
