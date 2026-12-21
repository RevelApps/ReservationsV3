import { expect, test, type Page } from '@playwright/test';

// FEAT-026 P1: the campaign list, the composer with the no-reply warning
// (DR-175), the sender settings and the public unsubscribe page, on the built
// app with contract-shaped synthetic responses — not a backend or integration
// claim. No sideways scroll at any width. A phone offers Today, Bookings,
// Messages and Reports only (register DR-142), so the staff screens are
// checked at 768, 1024 and 1440 px; the guest's unsubscribe page, opened from
// an e-mail on a phone, at 390, 768 and 1440 px. P2 (DR-176): the SMS composer
// with its live counter and cost estimate, the SMS budget tab, and the short
// SMS opt-out link /u/<token>. P3 (DR-177): the Automations tab with its
// cards, the editor and the results of an automation.
const ORG = '0192f0a0-0000-7000-8000-0000000000a1';
const LOC = '0192f0a0-0000-7000-8000-0000000000b1';
const API = `/orgs/${ORG}/locations/${LOC}`;
const DRAFT = '0192f0a0-0000-7000-8000-0000000c0001';
const SENT = '0192f0a0-0000-7000-8000-0000000c0002';
const AUDIENCE = '0192f0a0-0000-7000-8000-0000000a0101';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const AT = '2026-12-01T10:00:00Z';

const content = {
  nl: {
    subject: 'Ons kerstmenu staat klaar',
    previewText: 'Vijf gangen, vanaf 18 december',
    heading: 'Kerst bij Brasserie Demo Haven',
    body: 'Beste {firstname},\n\nOns kerstmenu staat klaar. Reserveer op tijd: de avonden lopen snel vol.',
    buttonLabel: 'Reserveer een tafel',
  },
};
const campaign = (overrides: Record<string, unknown> = {}) => ({
  id: DRAFT,
  name: 'Kerstmenu 2026',
  status: 'draft',
  channel: 'email',
  audienceId: AUDIENCE,
  defaultLanguage: 'nl',
  content,
  imageAssetId: null,
  cta: { kind: 'booking' },
  sms: null,
  scheduledAt: null,
  startedAt: null,
  finishedAt: null,
  submittedAt: null,
  approvedAt: null,
  cancelledAt: null,
  version: 2,
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});
const sent = campaign({
  id: SENT,
  name: 'Najaarskaart',
  status: 'sent',
  startedAt: '2026-11-10T09:00:00Z',
  finishedAt: '2026-11-10T09:04:00Z',
  version: 5,
});
const sender = {
  mode: 'default',
  fromName: 'Brasserie Demo Haven via Guestit',
  fromAddress: 'book@guestit.nl',
  replyTo: null,
  warning: 'no_reply',
};
const settings = {
  sender,
  defaultFromAddress: 'book@guestit.nl',
  ownAddress: {
    address: 'nieuws@demohaven.example',
    domain: 'demohaven.example',
    status: 'pending',
    checkedAt: null,
    verifiedAt: null,
    records: [
      {
        purpose: 'spf',
        type: 'TXT',
        host: 'demohaven.example',
        value: 'v=spf1 include:spf.mail-provider.example ~all',
        required: true,
      },
      {
        purpose: 'dkim',
        type: 'CNAME',
        host: 'gst1._domainkey.demohaven.example',
        value: 'gst1.dkim.mail-provider.example',
        required: true,
      },
      {
        purpose: 'return_path',
        type: 'CNAME',
        host: 'bounce.demohaven.example',
        value: 'bounces.mail-provider.example',
        required: true,
      },
      {
        purpose: 'dmarc',
        type: 'TXT',
        host: '_dmarc.demohaven.example',
        value: 'v=DMARC1; p=none; rua=mailto:dmarc@demohaven.example',
        required: false,
      },
    ],
  },
  verificationAvailable: true,
  replyTo: null,
  footerAddress: 'Havenstraat 1, 3511 AB Utrecht',
  quietStart: '21:00',
  quietEnd: '09:00',
  frequencyCap: 4,
  frequencyDays: 30,
  ratePerMinute: 200,
  attributionDays: 14,
  approvalRequired: false,
  softOptIn: false,
  openTracking: false,
  version: 3,
};
const preview = {
  language: 'nl',
  subject: content.nl.subject,
  previewText: content.nl.previewText,
  html: '<!doctype html><html><body style="font-family:Georgia,serif;background:#f6f5f0;margin:0;padding:24px"><div style="max-width:560px;margin:auto;background:#fff;padding:24px;border-radius:12px"><h1 style="font-size:22px">Kerst bij Brasserie Demo Haven</h1><p>Beste Anna,</p><p>Ons kerstmenu staat klaar. Reserveer op tijd: de avonden lopen snel vol.</p><p><a style="display:inline-block;background:#7d7b57;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none" href="#">Reserveer een tafel</a></p><p style="font-size:12px;color:#777">Havenstraat 1, 3511 AB Utrecht · Afmelden</p></div></body></html>',
  text: 'Beste Anna',
  sender,
  channel: 'email',
  sms: null,
};
const LINK = `https://book.guestit.nl/u/${'x'.repeat(22)}`;
const smsSettings = {
  available: true,
  stopReply: true,
  restaurant: 'Brasserie Demo Haven',
  budgetCents: 5000,
  priceMillis: 90,
  month: '2026-12',
  usedSegments: 120,
  usedCents: 1080,
  reservedSegments: 0,
  reservedCents: 0,
  optOutLines: {
    nl: `Afmelden: ${LINK} of antwoord STOP`,
    en: `Unsubscribe: ${LINK} or reply STOP`,
    de: `Abmelden: ${LINK} oder antworten Sie STOP`,
    fr: `Désinscription : ${LINK} ou répondez STOP`,
  },
  optOutLinesNamed: {
    nl: `Afmelden: ${LINK}`,
    en: `Unsubscribe: ${LINK}`,
    de: `Abmelden: ${LINK}`,
    fr: `Désinscription : ${LINK}`,
  },
  testNumberMasked: null,
  version: 1,
};
const location = {
  id: LOC,
  organisationId: ORG,
  name: 'Brasserie Demo Haven',
  slug: 'demo-haven',
  publicSlug: 'demo-haven',
  timezone: 'Europe/Amsterdam',
  address: { line: null, postalCode: null, town: 'Utrecht', country: 'NL' },
  phone: null,
  email: null,
  defaultLanguage: 'nl',
  hidePhoneInGuestMessages: false,
  openingHours: [],
  vatNumber: null,
  cocNumber: null,
  externallyOwned: false,
  version: 1,
  createdAt: '2026-09-20T10:00:00Z',
  updatedAt: '2026-09-20T10:00:00Z',
  archivedAt: null,
};
const me = (scope: 'location' | 'organisation') => ({
  user: { id: '0192f0a0-0000-7000-8000-0000000000d1', email: 'mila@example.invalid', name: 'Mila', locale: 'nl' },
  session: {
    id: '0192f0a0-0000-7000-8000-0000000000c1',
    authMethod: 'password',
    activeOrganisationId: null,
    activeLocationId: null,
    trustedDeviceId: null,
    stepUpUntil: null,
    idleExpiresAt: '2099-01-01T00:00:00Z',
    absoluteExpiresAt: '2099-01-02T00:00:00Z',
  },
  memberships: [
    {
      membershipId: '0192f0a0-0000-7000-8000-0000000000e1',
      scope,
      organisationId: ORG,
      locationId: scope === 'location' ? LOC : null,
      role:
        scope === 'location'
          ? { key: 'location_manager', name: 'Location manager' }
          : { key: 'organisation_admin', name: 'Organisation admin' },
      permissions: [
        'location.read',
        'reservation.read',
        'settings.modify',
        'marketing.read',
        'marketing.edit',
        'marketing.send',
        ...(scope === 'organisation' ? ['marketing.settings'] : []),
      ],
    },
  ],
});

const automation = (kind: 'win_back' | 'thank_you', overrides: Record<string, unknown> = {}) => ({
  kind,
  status: 'off',
  channel: 'email',
  days: kind === 'win_back' ? 120 : 1,
  windowStart: '10:00',
  windowEnd: '18:00',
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
  ...overrides,
});
const winBack = automation('win_back', {
  status: 'on',
  content: { nl: { ...content.nl, subject: 'We missen je, {firstname}' } },
  enabledAt: '2026-11-01T09:00:00Z',
  lastRunDate: '2026-12-01',
  version: 3,
  updatedAt: '2026-11-01T09:00:00Z',
  summary: { sent: 38, reservations: 6 },
});

async function scenario(page: Page, scope: 'location' | 'organisation' = 'location') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    let body: unknown;
    // The composer's preview frame loads the server's page (with its own CSP in production).
    if (path === `${API}/marketing/campaigns/${DRAFT}/preview/page`)
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: preview.html });
    if (path === '/client-config') body = { errorMonitoring: { enabled: false } };
    else if (path === '/me') body = me(scope);
    else if (path === `/orgs/${ORG}/locations`) body = { items: [location] };
    else if (path === API) body = location;
    else if (path === `${API}/marketing/campaigns`)
      body = {
        items: [
          {
            id: DRAFT,
            name: 'Kerstmenu 2026',
            status: 'draft',
            channel: 'email',
            audienceName: 'Vaste gasten',
            subject: content.nl.subject,
            scheduledAt: null,
            finishedAt: null,
            recipients: null,
            updatedAt: AT,
          },
          {
            id: '0192f0a0-0000-7000-8000-0000000c0003',
            name: 'Valentijnsdiner',
            status: 'scheduled',
            channel: 'email',
            audienceName: null,
            subject: 'Een avond voor twee',
            scheduledAt: '2027-02-01T09:00:00Z',
            finishedAt: null,
            recipients: null,
            updatedAt: AT,
          },
          {
            id: SENT,
            name: 'Najaarskaart',
            status: 'sent',
            channel: 'email',
            audienceName: 'Vaste gasten',
            subject: 'De najaarskaart is er',
            scheduledAt: null,
            finishedAt: '2026-11-10T09:04:00Z',
            recipients: 412,
            updatedAt: AT,
          },
        ],
      };
    else if (path === `${API}/marketing/campaigns/${DRAFT}`) body = campaign();
    else if (path === `${API}/marketing/campaigns/${SENT}`) body = sent;
    else if (path === `${API}/marketing/campaigns/${DRAFT}/preview`) body = preview;
    else if (path === `${API}/marketing/campaigns/${SENT}/results`)
      body = {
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
    else if (path === `${API}/marketing/audiences`)
      body = {
        items: [
          { id: AUDIENCE, name: 'Vaste gasten', filters: { minVisits: 3 }, version: 1, createdAt: AT, updatedAt: AT },
        ],
      };
    else if (path === `${API}/marketing/audiences/preview`)
      body = {
        matched: 655,
        reachable: 412,
        softOptIn: 0,
        leftOut: { noConsent: 190, unsubscribed: 19, noAddress: 33, mergedOrAnonymised: 0, blocked: 1 },
      };
    else if (path === `${API}/marketing/settings`) body = settings;
    else if (path === `${API}/marketing/sms`) body = smsSettings;
    else if (path === `/orgs/${ORG}/marketing/settings`) body = settings;
    else if (path === `${API}/marketing/images`) body = { items: [] };
    else if (path === `${API}/marketing/automations`) body = { items: [winBack, automation('thank_you')] };
    else if (path === `${API}/marketing/automations/win_back/results`)
      body = {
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
    else if (/\/(offers|tags|reservation-types)$/.test(path)) body = { items: [] };
    else {
      await route.fulfill({ status: 404, json: { error: { type: 'not_found', code: 'NOT_FOUND', message: path } } });
      return;
    }
    await route.fulfill({ json: body });
  });
  return {
    check() {
      expect(errors).toEqual([]);
    },
  };
}

async function settled(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const width of [768, 1024, 1440]) {
  test(`Marketing ${width}: campaign list, composer with the no-reply warning, results`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    const api = await scenario(page);
    await page.goto(`/l/${LOC}/marketing`);
    await expect(page.getByRole('heading', { name: 'Marketing', level: 1 })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Campagnes' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Kerstmenu 2026')).toBeVisible();
    await expect(page.getByTestId('mkt-sender-warning')).toContainText('no-reply-adres');
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`list-${width}.png`), fullPage: true });

    await page.getByRole('button', { name: 'Kerstmenu 2026' }).click();
    const panel = page.getByRole('dialog', { name: 'Campagne' });
    await expect(panel.getByTestId('mkt-sender-warning')).toBeVisible();
    await expect(panel.getByTestId('mkt-count')).toContainText('412 van 655');
    await settled(page);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`composer-${width}.png`), fullPage: true });

    await panel.getByRole('tab', { name: 'Voorbeeld en test' }).click();
    await expect(panel.getByTitle('Voorbeeld van de e-mail')).toBeVisible();
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`preview-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Najaarskaart' }).click();
    const results = page.getByRole('dialog', { name: 'Campagne' });
    await expect(results.locator('[data-result="reservations"]')).toContainText('18');
    await settled(page);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`results-${width}.png`), fullPage: true });
    api.check();
  });

  test(`Marketing SMS ${width}: composer with the live counter and cost, and the budget tab`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    const api = await scenario(page);
    await page.goto(`/l/${LOC}/marketing`);
    await page.getByRole('button', { name: /Nieuwe campagne/ }).click();
    const panel = page.getByRole('dialog', { name: 'Campagne' });
    await panel.getByRole('radio', { name: 'Sms' }).click();
    await expect(panel.getByTestId('mkt-sender-warning')).toHaveCount(0);
    await panel.getByLabel(/^Naam/).fill('Oesteravond');
    await panel.getByLabel(/^Sms-tekst/).fill('Hallo {firstname}, vrijdag is het oesteravond. Reserveer snel!');
    await expect(panel.getByTestId('mkt-sms-counter')).toContainText('1 deel');
    await expect(panel.getByTestId('mkt-sms-optout')).toContainText('of antwoord STOP');
    await expect(panel.getByTestId('mkt-sms-cost')).toContainText('412 gasten × 1 deel');
    // An emoji switches the whole text to Unicode (70/67 per part).
    await panel.getByLabel(/^Sms-tekst/).fill('Hallo {firstname}, vrijdag is het oesteravond 🦪 Reserveer snel!');
    await expect(panel.getByTestId('mkt-sms-counter')).toContainText('emoji');
    await settled(page);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`sms-composer-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');

    await page.getByRole('tab', { name: 'Sms' }).click();
    await expect(page.getByTestId('mkt-sms-budget')).toContainText('Sms-budget');
    // A location manager without marketing.settings reads the budget; only the organisation edits it.
    await expect(page.getByTestId('mkt-sms-budget')).toContainText('Alleen wie de marketinginstellingen beheert');
    await expect(page.getByLabel(/^Budget per maand/)).toHaveCount(0);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`sms-budget-${width}.png`), fullPage: true });
    api.check();
  });

  test(`Marketing automations ${width}: cards, the editor and the results`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    const api = await scenario(page);
    await page.goto(`/l/${LOC}/marketing`);
    await page.getByRole('tab', { name: 'Automatisch' }).click();
    await expect(page.getByText('Geen bezoek sinds 120 dagen')).toBeVisible();
    await expect(page.getByText('1 dag na het eerste bezoek, vanaf 10:00')).toBeVisible();
    await expect(page.getByText(/geen geboortedatum/)).toBeVisible();
    await settled(page);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`automations-${width}.png`), fullPage: true });

    // The thank-you message was never saved: it cannot be switched on yet, and the editor is open.
    await page.getByRole('button', { name: 'Openen' }).nth(1).click();
    const thanks = page.getByRole('dialog', { name: 'Bedankt na eerste bezoek' });
    await expect(thanks.getByRole('button', { name: 'Aanzetten' })).toBeDisabled();
    await expect(thanks.getByLabel('Dagen na het eerste bezoek')).toHaveValue('1');
    await thanks.getByRole('radio', { name: 'E-mail, anders sms' }).click();
    await expect(thanks.getByText('Nooit allebei.', { exact: false })).toBeVisible();
    await settled(page);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`automation-editor-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');

    // The win-back message is on: locked for editing; its results are every run together.
    await page.getByRole('button', { name: 'Resultaten' }).click();
    const panel = page.getByRole('dialog', { name: 'Terugkom-bericht' });
    await expect(panel.locator('[data-result="sent"]')).toContainText('38');
    await panel.getByRole('tab', { name: 'Instellen' }).click();
    await expect(panel.getByText('Zet het automatische bericht uit om het te wijzigen.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Wijzigingen opslaan' })).toHaveCount(0);
    await noOverflow(page);
    api.check();
  });

  test(`Marketing sender settings ${width}: warning, DNS records and Verify`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    const api = await scenario(page, 'organisation');
    await page.goto(`/l/${LOC}/settings/mkt`);
    await expect(page.getByRole('heading', { name: 'Afzender marketing', level: 1 })).toBeVisible();
    await expect(page.getByTestId('mkt-sender-warning')).toContainText('no-reply-adres');
    await expect(page.getByTestId('mkt-domain')).toContainText('gst1._domainkey.demohaven.example');
    await expect(page.getByRole('button', { name: 'Verifiëren' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`settings-${width}.png`), fullPage: true });
    api.check();
  });
}

for (const width of [390, 768, 1440]) {
  test(`Unsubscribe page ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let posts = 0;
    const body = (state: string) => ({
      restaurant: 'De Gouden Lepel',
      addressMasked: 'a***@e***.nl',
      language: 'nl',
      channel: 'email',
      state,
    });
    await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
      if (path === '/client-config') return route.fulfill({ json: { errorMonitoring: { enabled: false } } });
      if (path === `/public/unsubscribe/${TOKEN}` && route.request().method() === 'GET') {
        return route.fulfill({ json: body(posts > 0 ? 'unsubscribed' : 'subscribed') });
      }
      if (path === `/public/unsubscribe/${TOKEN}` && route.request().method() === 'POST') {
        posts += 1;
        return route.fulfill({ json: body('unsubscribed') });
      }
      return route.fulfill({ status: 404, json: { error: { type: 'not_found', code: 'NOT_FOUND', message: path } } });
    });
    await page.goto(`/unsubscribe/${TOKEN}`);
    // DR-175 (i), changed 2026-12-12: opening only shows the page; link scanners must not unsubscribe anyone.
    const confirm = page.getByRole('button', { name: 'Afmelden bevestigen' });
    await expect(confirm).toBeVisible();
    await expect(page.getByText('Dit gaat over a***@e***.nl.')).toBeVisible();
    expect(posts).toBe(0);
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`unsubscribe-confirm-${width}.png`), fullPage: true });
    await confirm.click();
    await expect(page.getByRole('heading', { name: 'Je bent afgemeld' })).toBeVisible();
    await expect(page.getByText('E-mails over je eigen reserveringen blijven komen.')).toBeVisible();
    expect(posts).toBe(1);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`unsubscribe-${width}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}

for (const width of [390, 1440]) {
  test(`SMS opt-out page /u/ ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let posts = 0;
    const body = (state: string) => ({
      restaurant: 'De Gouden Lepel',
      addressMasked: '+31 6 ****5678',
      language: 'nl',
      channel: 'sms',
      state,
    });
    await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
      if (path === '/client-config') return route.fulfill({ json: { errorMonitoring: { enabled: false } } });
      if (path === `/public/unsubscribe/${TOKEN}` && route.request().method() === 'GET')
        return route.fulfill({ json: body(posts > 0 ? 'unsubscribed' : 'subscribed') });
      if (path === `/public/unsubscribe/${TOKEN}` && route.request().method() === 'POST') {
        posts += 1;
        return route.fulfill({ json: body('unsubscribed') });
      }
      return route.fulfill({ status: 404, json: { error: { type: 'not_found', code: 'NOT_FOUND', message: path } } });
    });
    await page.goto(`/u/${TOKEN}`);
    await expect(page.getByRole('heading', { name: 'Afmelden voor sms' })).toBeVisible();
    expect(posts).toBe(0);
    // DR-176 (product owner decision 2026-12-12): the link stops marketing SMS only; booking SMS keep coming.
    await expect(page.getByText("Sms'jes over je eigen reserveringen blijven komen.")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath(`sms-optout-confirm-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Afmelden bevestigen' }).click();
    await expect(
      page.getByText('Je krijgt geen nieuws en aanbiedingen meer per sms van De Gouden Lepel.'),
    ).toBeVisible();
    expect(posts).toBe(1);
    await noOverflow(page);
    expect(errors).toEqual([]);
  });
}
