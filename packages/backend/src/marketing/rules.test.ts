import { describe, expect, it } from 'vitest';
import { emailLayout } from '../notifications/email-design.ts';
import { campaignImageUrl, campaignTarget, contentFor, parseCta, renderCampaign } from './message.ts';
import {
  campaignSourceDetail,
  classifyRecipient,
  countAudience,
  domainOf,
  frequencyCapReached,
  frequencyWindowStart,
  type GuestFacts,
  inQuietHours,
  isMarketingToken,
  marketingFromAddress,
  marketingTokenHash,
  marketingValues,
  matchesFilter,
  mayMarket,
  mintMarketingToken,
  ownAddressProblem,
  quietHoursEnd,
  resolveSchedule,
  selectSender,
  unsubscribeHeaders,
  withinAttribution,
} from './rules.ts';
import { noSenderDomainVerifier, simulatedSenderDomainVerifier } from './sender-domain.ts';

// FEAT-026 P1 (DR-165, DR-166, DR-175): every pure rule of e-mail campaigns.

const DAY = 86_400_000;
const NOW = new Date('2027-05-12T10:00:00Z');
const ZONE = 'Europe/Amsterdam';
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

const guest = (overrides: Partial<GuestFacts> = {}): GuestFacts => ({
  visits: 3,
  lastVisitAt: ago(20),
  language: 'nl',
  tags: ['VIP'],
  email: 'anna@example.test',
  phone: '+31612345678',
  mergedIntoId: null,
  anonymisedAt: null,
  blocked: false,
  consent: { id: 'c-1', granted: true, source: 'widget' },
  smsConsent: null,
  ...overrides,
});

describe('audience filter', () => {
  it('an empty filter matches every guest', () => {
    expect(matchesFilter({}, guest(), NOW)).toBe(true);
    expect(matchesFilter({}, guest({ visits: 0, lastVisitAt: null, language: null, tags: [] }), NOW)).toBe(true);
  });

  it('visits are a closed range', () => {
    expect(matchesFilter({ minVisits: 3 }, guest(), NOW)).toBe(true);
    expect(matchesFilter({ minVisits: 4 }, guest(), NOW)).toBe(false);
    expect(matchesFilter({ maxVisits: 3 }, guest(), NOW)).toBe(true);
    expect(matchesFilter({ maxVisits: 2 }, guest(), NOW)).toBe(false);
  });

  it('last visit within N days, or no visit for N days (never came counts as long ago)', () => {
    expect(matchesFilter({ lastVisitWithinDays: 30 }, guest(), NOW)).toBe(true);
    expect(matchesFilter({ lastVisitWithinDays: 10 }, guest(), NOW)).toBe(false);
    expect(matchesFilter({ lastVisitWithinDays: 30 }, guest({ lastVisitAt: null }), NOW)).toBe(false);
    expect(matchesFilter({ noVisitForDays: 10 }, guest(), NOW)).toBe(true);
    expect(matchesFilter({ noVisitForDays: 30 }, guest(), NOW)).toBe(false);
    expect(matchesFilter({ noVisitForDays: 30 }, guest({ lastVisitAt: null }), NOW)).toBe(true);
  });

  it('language must be one of the chosen; an unknown language does not match a language filter', () => {
    expect(matchesFilter({ languages: ['nl', 'en'] }, guest(), NOW)).toBe(true);
    expect(matchesFilter({ languages: ['de'] }, guest(), NOW)).toBe(false);
    expect(matchesFilter({ languages: ['nl'] }, guest({ language: null }), NOW)).toBe(false);
  });

  it('tags: any of them, case-insensitive', () => {
    expect(matchesFilter({ tags: ['vip', 'wine'] }, guest(), NOW)).toBe(true);
    expect(matchesFilter({ tags: ['wine'] }, guest(), NOW)).toBe(false);
  });
});

describe('consent decision', () => {
  it('a "yes" sends, with that event as the proof', () => {
    expect(classifyRecipient(guest(), false, NOW)).toEqual({ send: true, basis: 'consent', consentEventId: 'c-1' });
  });

  it('a "no" (an unsubscribe) never sends, soft opt-in or not', () => {
    const no = guest({ consent: { id: 'c-2', granted: false, source: 'unsubscribe' } });
    expect(classifyRecipient(no, false, NOW)).toEqual({ send: false, reason: 'unsubscribed' });
    expect(classifyRecipient(no, true, NOW)).toEqual({ send: false, reason: 'unsubscribed' });
  });

  it('without any event: no consent while soft opt-in is off (the default)', () => {
    expect(classifyRecipient(guest({ consent: null }), false, NOW)).toEqual({ send: false, reason: 'no_consent' });
  });

  it('soft opt-in on: only with a visit within 24 months', () => {
    expect(classifyRecipient(guest({ consent: null }), true, NOW)).toEqual({
      send: true,
      basis: 'soft_opt_in',
      consentEventId: null,
    });
    expect(classifyRecipient(guest({ consent: null, lastVisitAt: ago(731) }), true, NOW)).toEqual({
      send: false,
      reason: 'no_consent',
    });
    expect(classifyRecipient(guest({ consent: null, lastVisitAt: null }), true, NOW)).toEqual({
      send: false,
      reason: 'no_consent',
    });
  });

  it('DR-189: a marketing-SMS "yes" (an imported opt-in) is consent for SMS only; every "no" still wins', () => {
    const sms = guest({ consent: null, smsMarketingConsent: { id: 's-1' } });
    expect(classifyRecipient(sms, false, NOW, 'sms')).toEqual({ send: true, basis: 'consent', consentEventId: 's-1' });
    expect(classifyRecipient(sms, false, NOW, 'email')).toEqual({ send: false, reason: 'no_consent' });
    // A STOP reply or the opt-out link (smsConsent no) and a marketing "no" stop it.
    expect(classifyRecipient({ ...sms, smsConsent: { granted: false } }, false, NOW, 'sms')).toEqual({
      send: false,
      reason: 'unsubscribed',
    });
    const optedOut = { ...sms, consent: { id: 'c-2', granted: false, source: 'unsubscribe' } };
    expect(classifyRecipient(optedOut, false, NOW, 'sms')).toEqual({ send: false, reason: 'unsubscribed' });
    // Without it, an SMS still needs the marketing "yes".
    expect(classifyRecipient(guest({ consent: null }), true, NOW, 'sms')).toEqual({
      send: false,
      reason: 'no_consent',
    });
  });

  // Review 2026-12-19 (Codex C1): an imported newsletter yes made the guest an SMS recipient.
  it('DR-187/DR-189: an imported marketing "yes" is e-mail consent only; SMS needs the marketing-SMS "yes"', () => {
    const imported = guest({ consent: { id: 'c-3', granted: true, source: 'import' } });
    expect(classifyRecipient(imported, false, NOW, 'email')).toEqual({
      send: true,
      basis: 'consent',
      consentEventId: 'c-3',
    });
    expect(classifyRecipient(imported, false, NOW, 'sms')).toEqual({ send: false, reason: 'no_consent' });
    expect(countAudience([imported], {}, false, NOW, 'sms')).toMatchObject({ reachable: 0, leftOut: { noConsent: 1 } });
    // With its own marketing-SMS yes the SMS goes out, with that event as the proof.
    const both = { ...imported, smsMarketingConsent: { id: 's-2' } };
    expect(classifyRecipient(both, false, NOW, 'sms')).toEqual({ send: true, basis: 'consent', consentEventId: 's-2' });
    // A yes from another source still counts for SMS (DR-176 a).
    expect(classifyRecipient(guest(), false, NOW, 'sms')).toEqual({
      send: true,
      basis: 'consent',
      consentEventId: 'c-1',
    });
  });

  it('DR-194 (j): an opt-out of the address or number on another profile is an unsubscribe, also of soft opt-in', () => {
    expect(classifyRecipient(guest({ addressOptedOut: true }), false, NOW)).toEqual({
      send: false,
      reason: 'unsubscribed',
    });
    expect(classifyRecipient(guest({ consent: null, addressOptedOut: true }), true, NOW)).toEqual({
      send: false,
      reason: 'unsubscribed',
    });
    // The address's opt-out is no SMS opt-out, and the number's no e-mail one.
    expect(classifyRecipient(guest({ addressOptedOut: true }), false, NOW, 'sms')).toMatchObject({ send: true });
    expect(classifyRecipient(guest({ numberOptedOut: true }), false, NOW, 'sms')).toEqual({
      send: false,
      reason: 'unsubscribed',
    });
    expect(classifyRecipient(guest({ numberOptedOut: true }), false, NOW)).toMatchObject({ send: true });
  });

  it('DR-194 (j): a marketing no written because the address changed is no SMS opt-out', () => {
    const changed = guest({
      consent: { id: 'c-2', granted: false, source: 'contact_changed' },
      consentForSms: null,
      smsMarketingConsent: { id: 's-3' },
    });
    expect(classifyRecipient(changed, false, NOW)).toEqual({ send: false, reason: 'unsubscribed' });
    expect(classifyRecipient(changed, false, NOW, 'sms')).toEqual({
      send: true,
      basis: 'consent',
      consentEventId: 's-3',
    });
    // Codex review of 0fb2c210, point 3: the marketing yes before the change keeps counting for SMS.
    const general = guest({
      consent: { id: 'c-2', granted: false, source: 'contact_changed' },
      consentForSms: { id: 'c-1', granted: true, source: 'booking' },
    });
    expect(classifyRecipient(general, false, NOW)).toEqual({ send: false, reason: 'unsubscribed' });
    expect(classifyRecipient(general, false, NOW, 'sms')).toEqual({
      send: true,
      basis: 'consent',
      consentEventId: 'c-1',
    });
  });

  it('DR-194 (j), Codex review of 221fb1e3, point 2: a yes counts only for the contact it was given for', () => {
    const yes = { id: 'c-1', granted: true, source: 'booking' };
    // A yes for the old number: no SMS consent; the address is still its own, so e-mail goes.
    const moved = guest({ consent: { ...yes, address: true, number: false } });
    expect(classifyRecipient(moved, false, NOW, 'sms')).toEqual({ send: false, reason: 'no_consent' });
    expect(classifyRecipient(moved, false, NOW)).toMatchObject({ send: true, consentEventId: 'c-1' });
    // A yes for the old address: no e-mail consent (soft opt-in may still apply), SMS still goes.
    const readdressed = guest({ consent: { ...yes, address: false, number: true } });
    expect(classifyRecipient(readdressed, false, NOW)).toEqual({ send: false, reason: 'no_consent' });
    expect(classifyRecipient(readdressed, false, NOW, 'sms')).toMatchObject({ send: true });
    expect(mayMarket(readdressed, 'email')).toEqual({ ok: false, reason: 'no_consent' });
  });

  it('merged, anonymised, blocked or without an address: never, even with a "yes"', () => {
    expect(classifyRecipient(guest({ mergedIntoId: 'g-2' }), true, NOW)).toEqual({ send: false, reason: 'merged' });
    expect(classifyRecipient(guest({ anonymisedAt: ago(1) }), true, NOW)).toEqual({
      send: false,
      reason: 'anonymised',
    });
    expect(classifyRecipient(guest({ blocked: true }), true, NOW)).toEqual({ send: false, reason: 'blocked' });
    expect(classifyRecipient(guest({ email: null }), true, NOW)).toEqual({ send: false, reason: 'no_address' });
  });

  it('the live count: a guest without consent is never reachable', () => {
    const guests = [
      guest(),
      guest({ consent: null }),
      guest({ consent: { id: 'x', granted: false, source: 'unsubscribe' } }),
      guest({ email: null }),
      guest({ mergedIntoId: 'g' }),
      guest({ blocked: true }),
      guest({ language: 'de' }),
    ];
    expect(countAudience(guests, { languages: ['nl'] }, false, NOW)).toEqual({
      matched: 6,
      reachable: 1,
      softOptIn: 0,
      leftOut: { noConsent: 1, unsubscribed: 1, noAddress: 1, mergedOrAnonymised: 1, blocked: 1 },
    });
    expect(countAudience(guests, { languages: ['nl'] }, true, NOW).reachable).toBe(2);
    expect(countAudience(guests, { languages: ['nl'] }, true, NOW).softOptIn).toBe(1);
  });
});

describe('frequency cap', () => {
  it('the cap-th e-mail in the window was the last one', () => {
    expect(frequencyCapReached(3, 4)).toBe(false);
    expect(frequencyCapReached(4, 4)).toBe(true);
    expect(frequencyCapReached(5, 4)).toBe(true);
  });

  it('the window counts back from now', () => {
    expect(frequencyWindowStart(NOW, 30)).toEqual(ago(30));
  });
});

describe('quiet hours (in the location’s zone)', () => {
  it('a window across midnight: 21:00 to 09:00 local', () => {
    // 2027-05-12 is summer time: UTC+2.
    expect(inQuietHours(new Date('2027-05-12T18:59:00Z'), ZONE, '21:00', '09:00')).toBe(false); // 20:59
    expect(inQuietHours(new Date('2027-05-12T19:00:00Z'), ZONE, '21:00', '09:00')).toBe(true); // 21:00
    expect(inQuietHours(new Date('2027-05-13T06:59:00Z'), ZONE, '21:00', '09:00')).toBe(true); // 08:59
    expect(inQuietHours(new Date('2027-05-13T07:00:00Z'), ZONE, '21:00', '09:00')).toBe(false); // 09:00
  });

  it('a window within the day, and an empty window', () => {
    expect(inQuietHours(new Date('2027-05-12T09:59:00Z'), ZONE, '12:00', '14:00')).toBe(false); // 11:59
    expect(inQuietHours(new Date('2027-05-12T12:00:00Z'), ZONE, '12:00', '14:00')).toBe(false); // 14:00
    expect(inQuietHours(new Date('2027-05-12T10:30:00Z'), ZONE, '12:00', '14:00')).toBe(true); // 12:30
    expect(inQuietHours(new Date('2027-05-12T10:30:00Z'), ZONE, '12:00', '12:00')).toBe(false);
  });

  it('sending waits until the window ends on the right local date', () => {
    const evening = new Date('2027-05-12T20:00:00Z'); // 22:00 local
    expect(quietHoursEnd(evening, ZONE, '21:00', '09:00')).toEqual(new Date('2027-05-13T07:00:00Z'));
    const early = new Date('2027-05-13T03:00:00Z'); // 05:00 local
    expect(quietHoursEnd(early, ZONE, '21:00', '09:00')).toEqual(new Date('2027-05-13T07:00:00Z'));
    const day = new Date('2027-05-12T10:00:00Z');
    expect(quietHoursEnd(day, ZONE, '21:00', '09:00')).toBe(day);
  });

  it('across the switch to winter time the end is still 09:00 local', () => {
    const night = new Date('2027-10-30T22:00:00Z'); // 00:00 local on 31 October (summer time)
    expect(quietHoursEnd(night, ZONE, '21:00', '09:00')).toEqual(new Date('2027-10-31T08:00:00Z'));
  });
});

describe('scheduling (ADR 0016)', () => {
  it('a local time becomes the instant in the location’s zone', () => {
    expect(resolveSchedule('2027-05-14', '10:00', ZONE, undefined, NOW)).toEqual({
      kind: 'ok',
      instant: new Date('2027-05-14T08:00:00Z'),
    });
  });

  it('a time in the spring gap does not exist', () => {
    expect(resolveSchedule('2028-03-26', '02:30', ZONE, undefined, NOW)).toEqual({ kind: 'nonexistent' });
  });

  it('a time in the autumn overlap needs the occurrence', () => {
    expect(resolveSchedule('2027-10-31', '02:30', ZONE, undefined, NOW)).toEqual({ kind: 'ambiguous' });
    expect(resolveSchedule('2027-10-31', '02:30', ZONE, 'first', NOW)).toEqual({
      kind: 'ok',
      instant: new Date('2027-10-31T00:30:00Z'),
    });
    expect(resolveSchedule('2027-10-31', '02:30', ZONE, 'second', NOW)).toEqual({
      kind: 'ok',
      instant: new Date('2027-10-31T01:30:00Z'),
    });
  });

  it('a moment that has passed is refused', () => {
    expect(resolveSchedule('2027-05-12', '11:00', ZONE, undefined, NOW)).toEqual({ kind: 'past' });
    expect(resolveSchedule('2027-05-12', '12:00', ZONE, undefined, NOW)).toEqual({ kind: 'past' });
    expect(resolveSchedule('2027-05-12', '12:01', ZONE, undefined, NOW).kind).toBe('ok');
  });
});

describe('unsubscribe token', () => {
  it('is 128 bits of base64url; only the hash is stored', () => {
    const minted = mintMarketingToken();
    expect(isMarketingToken(minted.token)).toBe(true);
    expect(minted.hash).toEqual(marketingTokenHash(minted.token));
    expect(minted.hash.length).toBe(32);
    expect(minted.hash.toString('utf8')).not.toContain(minted.token);
  });

  it('two tokens are never the same', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => mintMarketingToken().token));
    expect(tokens.size).toBe(200);
  });

  it('anything but 22 base64url characters is not looked up', () => {
    for (const value of [
      '',
      'short',
      'A'.repeat(21),
      'A'.repeat(23),
      'AAAAAAAAAAAAAAAAAAAA+/',
      "AAAAAAAAAAAAAAAAAAAA'x",
    ]) {
      expect(isMarketingToken(value), value).toBe(false);
    }
  });

  it('the e-mail carries the RFC 8058 one-click headers', () => {
    expect(unsubscribeHeaders('https://book.example/api/public/unsubscribe/AAAAAAAAAAAAAAAAAAAAAA')).toEqual({
      'List-Unsubscribe': '<https://book.example/api/public/unsubscribe/AAAAAAAAAAAAAAAAAAAAAA>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });
});

describe('attribution window', () => {
  const started = new Date('2027-05-01T08:00:00Z');

  it('counts reservations made from the send until N days later', () => {
    expect(withinAttribution(started, started, 14)).toBe(true);
    expect(withinAttribution(new Date(started.getTime() + 14 * DAY - 1), started, 14)).toBe(true);
    expect(withinAttribution(new Date(started.getTime() + 14 * DAY), started, 14)).toBe(false);
    expect(withinAttribution(new Date(started.getTime() - 1), started, 14)).toBe(false);
    expect(withinAttribution(started, null, 14)).toBe(false);
  });

  it('a booking through the button carries the campaign id as source_detail', () => {
    const id = '0F8FAD5B-D9CB-469F-A165-70867728950E';
    expect(campaignSourceDetail('campaign', id)).toBe(id.toLowerCase());
    expect(campaignSourceDetail('instagram', id)).toBeNull();
    expect(campaignSourceDetail('campaign', undefined)).toBeNull();
  });

  it('the button leads to the booking page (or the shop for a gift card) with ref=campaign', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(campaignTarget('https://book.example/', 'de-gans', id, { kind: 'booking' })).toBe(
      `https://book.example/book/de-gans?ref=campaign&cid=${id}`,
    );
    expect(campaignTarget('https://book.example', 'de-gans', id, { kind: 'gift_card', id })).toBe(
      `https://book.example/shop/de-gans?ref=campaign&cid=${id}`,
    );
    expect(campaignImageUrl('https://book.example/', id)).toBe(
      `https://book.example/api/public/marketing/campaigns/${id}/image`,
    );
  });
});

describe('placeholders and rendering', () => {
  const layout = emailLayout({
    design: null,
    locale: 'nl',
    template: 'marketing_campaign',
    imageUrl: (id) => `https://book.example/img/${id}`,
    manageLink: null,
  });
  const content = {
    subject: 'Lente bij {restaurant}',
    previewText: 'Hoi {firstname}',
    heading: 'Voor {firstname}',
    body: 'Beste {firstname},\n\nNieuw menu <script>alert(1)</script> & meer. {unknown}',
    buttonLabel: 'Reserveer bij {location}',
  };
  const render = (overrides: Partial<Parameters<typeof renderCampaign>[0]> = {}) =>
    renderCampaign({
      locale: 'nl',
      content,
      restaurant: 'De <Gans>',
      guest: { firstName: 'Anna', name: 'Anna de Vries' },
      layout,
      imageUrl: 'https://book.example/api/public/marketing/campaigns/x/image',
      buttonUrl: 'https://book.example/api/public/marketing/click/AAAAAAAAAAAAAAAAAAAAAA',
      unsubscribeUrl: 'https://book.example/unsubscribe/AAAAAAAAAAAAAAAAAAAAAA',
      footerAddress: 'Dorpsstraat 1, Utrecht',
      test: false,
      ...overrides,
    });

  it('fills first name, restaurant and location; a missing first name falls back to the first word, then nothing', () => {
    expect(marketingValues({ firstName: 'Anna', name: 'X' }, 'De Gans')).toEqual({
      firstname: 'Anna',
      restaurant: 'De Gans',
      location: 'De Gans',
    });
    expect(marketingValues({ firstName: null, name: ' Bram  Jansen ' }, 'R').firstname).toBe('Bram');
    expect(marketingValues({ firstName: null, name: null }, 'R').firstname).toBe('');
  });

  it('escapes everything the restaurant typed and every value: no HTML reaches the guest', () => {
    const html = render().html;
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('De <Gans>');
    expect(html).toContain('De &lt;Gans&gt;');
    expect(html).toContain('{unknown}');
  });

  it('shows the image, the button, the footer address and the unsubscribe link', () => {
    const { html, text, subject } = render();
    expect(subject).toBe('Lente bij De <Gans>');
    expect(html).toContain('https://book.example/api/public/marketing/campaigns/x/image');
    expect(html).toContain('https://book.example/api/public/marketing/click/AAAAAAAAAAAAAAAAAAAAAA');
    expect(html).toContain('https://book.example/unsubscribe/AAAAAAAAAAAAAAAAAAAAAA');
    expect(html).toContain('Dorpsstraat 1, Utrecht');
    expect(text).toContain('https://book.example/unsubscribe/AAAAAAAAAAAAAAAAAAAAAA');
    expect(text).toContain('Reserveer bij De <Gans>');
  });

  it('a test e-mail says so', () => {
    expect(render({ test: true }).html).not.toBe(render().html);
  });

  it('takes the guest’s language, else the campaign’s default language', () => {
    const stored = { nl: content, en: { ...content, subject: 'Spring' } };
    expect(contentFor(stored, 'en', 'nl')?.language).toBe('en');
    expect(contentFor(stored, 'de', 'nl')?.language).toBe('nl');
    expect(contentFor({ en: content }, 'de', 'nl')).toBeNull();
    expect(contentFor('garbage', 'nl', 'nl')).toBeNull();
  });

  it('an unreadable call to action is the booking page', () => {
    expect(parseCta({ kind: 'url', href: 'https://evil.example' })).toEqual({ kind: 'booking' });
    expect(parseCta(null)).toEqual({ kind: 'booking' });
  });
});

describe('sender (DR-175)', () => {
  const none = { ownFromAddress: null, ownDomainStatus: 'none', replyTo: null };

  it('by default: Guestit’s no-reply address with "<restaurant> via Guestit", and the no-reply warning', () => {
    expect(selectSender(none, 'De Gans', 'book@guestit.nl', 'De Gans via Guestit')).toEqual({
      mode: 'default',
      fromName: 'De Gans via Guestit',
      fromAddress: 'book@guestit.nl',
      replyTo: null,
      warning: 'no_reply',
    });
  });

  it('with a reply-to the warning says where replies go', () => {
    const sender = selectSender({ ...none, replyTo: 'info@degans.nl' }, 'De Gans', 'book@guestit.nl', 'v');
    expect(sender.warning).toBe('replies_to');
    expect(sender.replyTo).toBe('info@degans.nl');
    expect(sender.fromAddress).toBe('book@guestit.nl');
  });

  it('an own address is used only once its domain is verified', () => {
    for (const status of ['pending', 'failed', 'none']) {
      const sender = selectSender(
        { ownFromAddress: 'news@degans.nl', ownDomainStatus: status, replyTo: null },
        'De Gans',
        'book@guestit.nl',
        'De Gans via Guestit',
      );
      expect(sender.fromAddress, status).toBe('book@guestit.nl');
      expect(sender.warning, status).toBe('no_reply');
    }
    expect(
      selectSender(
        { ownFromAddress: 'news@degans.nl', ownDomainStatus: 'verified', replyTo: null },
        'De Gans',
        'book@guestit.nl',
        'De Gans via Guestit',
      ),
    ).toEqual({ mode: 'own', fromName: 'De Gans', fromAddress: 'news@degans.nl', replyTo: null, warning: 'none' });
  });

  it('a display name cannot inject a header or an address', () => {
    const sender = selectSender(none, 'X', 'book@guestit.nl', 'Evil" <a@b.c>\r\nBcc: x@y.z');
    expect(sender.fromName).not.toMatch(/["<>\r\n]/);
  });

  it('free mail and Guestit’s own domains cannot be connected as an own address', () => {
    expect(ownAddressProblem('owner@gmail.com', 'book@guestit.nl')).toBe('freemail');
    expect(ownAddressProblem('a@guestit.nl', 'book@guestit.nl')).toBe('guestit');
    expect(ownAddressProblem('a@mail.guestit.nl', 'book@guestit.nl')).toBe('guestit');
    expect(ownAddressProblem('news@degans.nl', 'book@guestit.nl')).toBeNull();
    expect(domainOf('News@DeGans.NL')).toBe('degans.nl');
  });

  it('MARKETING_FROM_ADDRESS defaults to book@guestit.nl and must be an address', () => {
    expect(marketingFromAddress({})).toBe('book@guestit.nl');
    expect(marketingFromAddress({ MARKETING_FROM_ADDRESS: '  ' })).toBe('book@guestit.nl');
    expect(marketingFromAddress({ MARKETING_FROM_ADDRESS: 'news@mail.guestit.nl' })).toBe('news@mail.guestit.nl');
    expect(() => marketingFromAddress({ MARKETING_FROM_ADDRESS: 'not an address' })).toThrow();
  });

  it('the simulated adapter gives placeholder DNS records and never calls a provider', async () => {
    const verifier = simulatedSenderDomainVerifier();
    expect(verifier.available).toBe(true);
    const records = verifier.records('degans.nl', 'tok123');
    expect(records.map((r) => r.purpose)).toEqual(expect.arrayContaining(['spf', 'dkim', 'return_path', 'dmarc']));
    expect(records.find((r) => r.purpose === 'dmarc')?.required).toBe(false);
    expect(await verifier.check('degans.nl', 'tok123')).toBe('verified');
    expect(await verifier.check('pending.degans.nl', 'tok123')).toBe('pending');
    expect(await verifier.check('degans.invalid', 'tok123')).toBe('failed');
    expect(noSenderDomainVerifier.available).toBe(false);
  });
});
