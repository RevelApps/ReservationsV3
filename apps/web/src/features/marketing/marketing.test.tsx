import type {
  MarketingAudience,
  MarketingAutomation,
  MarketingCampaign,
  MarketingCampaignSummary,
  MarketingSettings,
  MarketingSmsSettings,
} from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { openMenuGroup } from '../../test/menu';
import { renderPublic } from '../../test/public-kit';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// FEAT-026 P1 (DR-165, DR-166, DR-175): the Marketing menu with Campaigns as
// its first tab, the composer with the live count and the no-reply warning,
// sending (or submitting for approval), the results, Settings → Marketing
// sender, and the public one-click unsubscribe page. The server decides; these
// tests check what the screens show and what they send.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MKT = ['marketing.read', 'marketing.edit', 'marketing.send'];
const OWNER = [...ALL_PERMISSIONS, 'settings.modify', ...MKT, 'marketing.settings'];
const EDITOR = [...ALL_PERMISSIONS, 'marketing.read', 'marketing.edit'];
const CAMPAIGN_ID = '00000000-0000-7000-8000-0000000c0001';
const SENT_ID = '00000000-0000-7000-8000-0000000c0002';
const AUDIENCE_ID = '00000000-0000-7000-8000-0000000a0101';
const AT = '2026-12-01T10:00:00.000Z';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function settings(overrides: Partial<MarketingSettings> = {}): MarketingSettings {
  return {
    sender: {
      mode: 'default',
      fromName: 'Noord Utrecht via Guestit',
      fromAddress: 'book@guestit.nl',
      replyTo: null,
      warning: 'no_reply',
    },
    defaultFromAddress: 'book@guestit.nl',
    ownAddress: null,
    verificationAvailable: false,
    replyTo: null,
    footerAddress: null,
    quietStart: '21:00',
    quietEnd: '09:00',
    frequencyCap: 4,
    frequencyDays: 30,
    ratePerMinute: 200,
    attributionDays: 14,
    approvalRequired: false,
    softOptIn: false,
    openTracking: false,
    version: 0,
    ...overrides,
  };
}

function campaign(overrides: Partial<MarketingCampaign> = {}): MarketingCampaign {
  return {
    id: CAMPAIGN_ID,
    name: 'Kerstmenu',
    status: 'draft',
    channel: 'email',
    audienceId: null,
    defaultLanguage: 'nl',
    content: {
      nl: {
        subject: 'Ons kerstmenu',
        previewText: null,
        heading: null,
        body: 'Hallo {firstname}',
        buttonLabel: 'Reserveer',
      },
    },
    imageAssetId: null,
    cta: { kind: 'booking' },
    sms: null,
    scheduledAt: null,
    startedAt: null,
    finishedAt: null,
    submittedAt: null,
    approvedAt: null,
    cancelledAt: null,
    version: 1,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

const summary = (c: MarketingCampaign, extra: Partial<MarketingCampaignSummary> = {}): MarketingCampaignSummary => ({
  id: c.id,
  name: c.name,
  status: c.status,
  channel: c.channel,
  audienceName: null,
  subject: c.content.nl?.subject ?? null,
  scheduledAt: c.scheduledAt,
  finishedAt: c.finishedAt,
  recipients: null,
  updatedAt: c.updatedAt,
  ...extra,
});

const audience: MarketingAudience = {
  id: AUDIENCE_ID,
  name: 'Vaste gasten',
  filters: { minVisits: 3 },
  version: 1,
  createdAt: AT,
  updatedAt: AT,
};

const count = {
  matched: 120,
  reachable: 80,
  softOptIn: 0,
  leftOut: { noConsent: 30, unsubscribed: 6, noAddress: 4, mergedOrAnonymised: 0, blocked: 0 },
};

const LINK = 'https://book.guestit.nl/u/xxxxxxxxxxxxxxxxxxxxxx';
function smsSettings(overrides: Partial<MarketingSmsSettings> = {}): MarketingSmsSettings {
  const lines = (stop: boolean) => ({
    nl: `Afmelden: ${LINK}${stop ? ' of antwoord STOP' : ''}`,
    en: `Unsubscribe: ${LINK}${stop ? ' or reply STOP' : ''}`,
    de: `Abmelden: ${LINK}${stop ? ' oder antworten Sie STOP' : ''}`,
    fr: `Désinscription : ${LINK}${stop ? ' ou répondez STOP' : ''}`,
  });
  return {
    available: true,
    stopReply: true,
    restaurant: 'Noord Utrecht',
    budgetCents: 5000,
    priceMillis: 90,
    month: '2026-12',
    usedSegments: 100,
    usedCents: 900,
    reservedSegments: 0,
    reservedCents: 0,
    optOutLines: lines(true),
    optOutLinesNamed: lines(false),
    testNumberMasked: null,
    version: 1,
    ...overrides,
  };
}

const sent = campaign({ id: SENT_ID, name: 'Najaar', status: 'sent', startedAt: AT, finishedAt: AT, version: 3 });

function setup(handlers: Record<string, Handler> = {}, permissions = OWNER) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/marketing/campaigns`]: () => ok({ items: [summary(campaign()), summary(sent, { recipients: 80 })] }),
    [`GET ${BASE}/marketing/campaigns/${CAMPAIGN_ID}`]: () => ok(campaign()),
    [`GET ${BASE}/marketing/campaigns/${SENT_ID}`]: () => ok(sent),
    [`GET ${BASE}/marketing/audiences`]: () => ok({ items: [audience] }),
    [`POST ${BASE}/marketing/audiences/preview`]: () => ok(count),
    [`GET ${BASE}/marketing/settings`]: () => ok(settings()),
    [`GET ${BASE}/marketing/images`]: () => ok({ items: [] }),
    [`GET /orgs/${ORG}/marketing/settings`]: () => ok(settings()),
    [`GET ${BASE}/marketing/sms`]: () => ok(smsSettings()),
    ...handlers,
  });
}

describe('the Marketing menu (FEAT-026 P1)', () => {
  it('opens on Campaigns, lists the campaigns and warns that replies to the no-reply address are lost', async () => {
    setup();
    renderApp(`/l/${LOC_A}/marketing`);
    expect(await screen.findByRole('heading', { name: 'Marketing', level: 1 })).toBeInTheDocument();
    const tabs = screen.getByRole('tablist', { name: 'Marketing' });
    const all = within(tabs).getAllByRole('tab');
    expect(all[0]).toHaveTextContent('Campagnes');
    expect(all[0]).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Kerstmenu')).toBeInTheDocument();
    expect(screen.getByText('Concept')).toBeInTheDocument();
    expect(screen.getByText('Verstuurd')).toBeInTheDocument();
    const warning = await screen.findByTestId('mkt-sender-warning');
    expect(warning).toHaveAttribute('data-warning', 'no_reply');
    expect(warning).toHaveTextContent('Noord Utrecht via Guestit <book@guestit.nl>');
    expect(warning).toHaveTextContent(/no-reply-adres/);
    // OS-002: in the menu group Gasten.
    expect(within((await openMenuGroup('Gasten'))!).getByRole('link', { name: 'Campagnes' })).toBeInTheDocument();
  });

  it('is not there without marketing.read', async () => {
    setup({}, ALL_PERMISSIONS);
    renderApp(`/l/${LOC_A}/marketing`);
    expect(await screen.findByRole('heading', { level: 1 })).not.toHaveTextContent('Marketing');
    const group = await openMenuGroup('Gasten');
    expect(group && within(group).queryByRole('link', { name: 'Marketing' })).toBeNull();
  });

  it('says where replies go once a reply-to is set', async () => {
    setup({
      [`GET ${BASE}/marketing/settings`]: () =>
        ok(
          settings({
            replyTo: 'info@noord.example',
            sender: {
              mode: 'default',
              fromName: 'Noord Utrecht via Guestit',
              fromAddress: 'book@guestit.nl',
              replyTo: 'info@noord.example',
              warning: 'replies_to',
            },
          }),
        ),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    const warning = await screen.findByTestId('mkt-sender-warning');
    expect(warning).toHaveTextContent('Antwoorden van gasten gaan naar info@noord.example.');
  });
});

describe('the composer (FEAT-026 § 4)', () => {
  it('shows the live count with consent applied and saves a draft with one Idempotency-Key', async () => {
    const api = setup({
      [`POST ${BASE}/marketing/campaigns`]: () => ok(campaign({ id: CAMPAIGN_ID })),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('button', { name: /Nieuwe campagne/ }));
    const panel = await screen.findByRole('dialog', { name: 'Campagne' });
    expect(await within(panel).findByTestId('mkt-sender-warning')).toHaveAttribute('data-warning', 'no_reply');
    await waitFor(() =>
      expect(within(panel).getByTestId('mkt-count')).toHaveTextContent('80 van 120 passende gasten mogen mail krijgen'),
    );
    fireEvent.change(within(panel).getByLabelText(/^Naam/), { target: { value: 'Kerstmenu' } });
    fireEvent.change(within(panel).getByLabelText(/^Doelgroep/), { target: { value: AUDIENCE_ID } });
    fireEvent.change(within(panel).getByLabelText(/^Onderwerp/), { target: { value: 'Ons kerstmenu' } });
    fireEvent.change(within(panel).getByLabelText(/^Bericht/), { target: { value: 'Hallo {firstname}' } });
    fireEvent.change(within(panel).getByLabelText(/^Tekst op de knop/), { target: { value: 'Reserveer' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Concept opslaan' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/marketing/campaigns`)).toBe(1));
    const call = api.calls.find((c) => c.key === `POST ${BASE}/marketing/campaigns`)!;
    expect(call.body).toEqual({
      name: 'Kerstmenu',
      channel: 'email',
      audienceId: AUDIENCE_ID,
      defaultLanguage: 'nl',
      content: {
        nl: {
          subject: 'Ons kerstmenu',
          previewText: null,
          heading: null,
          body: 'Hallo {firstname}',
          buttonLabel: 'Reserveer',
        },
      },
      imageAssetId: null,
      cta: { kind: 'booking' },
      sms: null,
    });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    // The audience's filters are what is counted.
    const counted = api.calls.filter((c) => c.key === `POST ${BASE}/marketing/audiences/preview`).map((c) => c.body);
    expect(counted).toContainEqual({ filters: { minVisits: 3 }, channel: 'email' });
  });

  it('submits for approval when the user may not send (DR-165)', async () => {
    const api = setup(
      {
        [`POST ${BASE}/marketing/campaigns/${CAMPAIGN_ID}/schedule`]: () =>
          ok(campaign({ status: 'awaiting_approval', submittedAt: AT, version: 2 })),
      },
      EDITOR,
    );
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('button', { name: 'Kerstmenu' }));
    const panel = await screen.findByRole('dialog', { name: 'Campagne' });
    fireEvent.click(await within(panel).findByRole('tab', { name: 'Versturen' }));
    expect(within(panel).getByText(/ter goedkeuring naar een collega/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Ter goedkeuring aanbieden' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/marketing/campaigns/${CAMPAIGN_ID}/schedule`)).toBe(1));
    const call = api.calls.find((c) => c.key === `POST ${BASE}/marketing/campaigns/${CAMPAIGN_ID}/schedule`)!;
    expect(call.body).toEqual({ when: 'now', version: 1 });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
  });

  it('schedules at a local time and explains a time that does not exist', async () => {
    const api = setup({
      [`POST ${BASE}/marketing/campaigns/${CAMPAIGN_ID}/schedule`]: () =>
        error(422, 'nonexistent-local-time', [{ field: 'time', code: 'nonexistent-local-time' }]),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('button', { name: 'Kerstmenu' }));
    const panel = await screen.findByRole('dialog', { name: 'Campagne' });
    fireEvent.click(await within(panel).findByRole('tab', { name: 'Versturen' }));
    fireEvent.click(within(panel).getByRole('radio', { name: 'Later' }));
    fireEvent.change(within(panel).getByLabelText('Datum'), { target: { value: '2027-03-28' } });
    fireEvent.change(within(panel).getByLabelText('Tijd'), { target: { value: '02:30' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Inplannen' }));
    expect(await within(panel).findByText(/Deze tijd bestaat niet op die datum/)).toBeInTheDocument();
    const call = api.calls.find((c) => c.key === `POST ${BASE}/marketing/campaigns/${CAMPAIGN_ID}/schedule`)!;
    expect(call.body).toEqual({ when: 'later', date: '2027-03-28', time: '02:30', version: 1 });
  });

  it('sends a test to the user’s own address and says so, with the sender warning', async () => {
    const api = setup({
      [`GET ${BASE}/marketing/campaigns/${CAMPAIGN_ID}/preview`]: () =>
        ok({
          language: 'nl',
          channel: 'email',
          subject: 'Ons kerstmenu',
          previewText: null,
          html: '<p>Hallo Anna</p>',
          text: 'Hallo Anna',
          sender: settings().sender,
          sms: null,
        }),
      [`POST ${BASE}/marketing/campaigns/${CAMPAIGN_ID}/test`]: () =>
        ok({ notificationId: '00000000-0000-7000-8000-0000000e0009', toMasked: 'j***@example.test', language: 'nl' }),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('button', { name: 'Kerstmenu' }));
    const panel = await screen.findByRole('dialog', { name: 'Campagne' });
    fireEvent.click(await within(panel).findByRole('tab', { name: 'Voorbeeld en test' }));
    const frame = await within(panel).findByTitle('Voorbeeld van de e-mail');
    expect(frame.getAttribute('src')).toContain(`/marketing/campaigns/${CAMPAIGN_ID}/preview/page?language=nl`);
    expect(within(panel).getByTestId('mkt-sender-warning')).toHaveAttribute('data-warning', 'no_reply');
    fireEvent.click(within(panel).getByRole('button', { name: /Stuur test naar mij/ }));
    expect(await within(panel).findByText('Test-e-mail verstuurd naar j***@example.test.')).toBeInTheDocument();
    expect(api.calls.find((c) => c.key === `POST ${BASE}/marketing/campaigns/${CAMPAIGN_ID}/test`)!.body).toEqual({
      language: 'nl',
    });
  });

  it('opens a sent campaign on its results, with the reservations of the attribution window', async () => {
    setup({
      [`GET ${BASE}/marketing/campaigns/${SENT_ID}/results`]: () =>
        ok({
          recipients: 80,
          sent: 78,
          delivered: 75,
          bounced: 3,
          failed: 0,
          skipped: 2,
          unsubscribed: 1,
          clicked: 12,
          reservations: 5,
          guests: 4,
          attributionDays: 14,
          opened: null,
          leftOut: {
            no_consent: 30,
            unsubscribed: 0,
            no_address: 0,
            merged: 0,
            anonymised: 0,
            blocked: 0,
            frequency_cap: 2,
            cancelled: 0,
            budget: 0,
          },
          sms: null,
        }),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('button', { name: 'Najaar' }));
    const panel = await screen.findByRole('dialog', { name: 'Campagne' });
    await within(panel).findByText('Reserveringen');
    const reservations = panel.querySelector('[data-result="reservations"]') as HTMLElement;
    expect(reservations).toHaveTextContent('5');
    expect(reservations).toHaveTextContent('binnen 14 dagen');
    expect(panel.querySelector('[data-result="clicked"]')).toHaveTextContent('12');
    expect(within(panel).getByText(/Maximum per gast bereikt/)).toBeInTheDocument();
  });
});

describe('audiences (FEAT-026 § 3)', () => {
  it('counts live while the filters change; consent always applies', async () => {
    const api = setup({
      [`POST ${BASE}/marketing/audiences`]: () => ok({ ...audience, id: '00000000-0000-7000-8000-0000000a0102' }),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Doelgroepen' }));
    fireEvent.click(await screen.findByRole('button', { name: /Nieuwe doelgroep/ }));
    const panel = await screen.findByRole('dialog', { name: 'Doelgroep' });
    fireEvent.change(within(panel).getByLabelText(/^Naam/), { target: { value: 'Engelstalig' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'English' }));
    await waitFor(() =>
      expect(
        api.calls.filter((c) => c.key === `POST ${BASE}/marketing/audiences/preview`).map((c) => c.body),
      ).toContainEqual({ filters: { languages: ['en'] }, channel: 'email' }),
    );
    expect(within(panel).getByTestId('mkt-audience-count')).toHaveTextContent('30 zonder toestemming');
    fireEvent.click(within(panel).getByRole('button', { name: 'Doelgroep opslaan' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/marketing/audiences`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/marketing/audiences`)!.body).toEqual({
      name: 'Engelstalig',
      filters: { languages: ['en'] },
    });
  });
});

describe('Settings → Marketing sender (DR-175)', () => {
  it('warns about the no-reply default, saves a reply-to and shows the DNS records of an own address', async () => {
    const own = settings({
      version: 1,
      verificationAvailable: true,
      ownAddress: {
        address: 'news@noord.example',
        domain: 'noord.example',
        status: 'pending',
        checkedAt: null,
        verifiedAt: null,
        records: [
          {
            purpose: 'spf',
            type: 'TXT',
            host: 'noord.example',
            value: 'v=spf1 include:mail.provider.example ~all',
            required: true,
          },
          { purpose: 'dmarc', type: 'TXT', host: '_dmarc.noord.example', value: 'v=DMARC1; p=none', required: false },
        ],
      },
    });
    const api = setup({
      [`PUT /orgs/${ORG}/marketing/settings`]: () => ok(own),
      [`POST /orgs/${ORG}/marketing/settings/verify`]: () =>
        ok({ ...own, ownAddress: { ...own.ownAddress!, status: 'verified' }, version: 2 }),
    });
    renderApp(`/l/${LOC_A}/settings/mkt`);
    expect(await screen.findByRole('heading', { name: 'Afzender marketing', level: 1 })).toBeInTheDocument();
    expect(await screen.findByTestId('mkt-sender-warning')).toHaveAttribute('data-warning', 'no_reply');
    fireEvent.change(screen.getByLabelText('Antwoordadres'), { target: { value: 'info@noord.example' } });
    fireEvent.change(screen.getByLabelText('Je eigen afzenderadres'), { target: { value: 'news@noord.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    await waitFor(() => expect(api.count(`PUT /orgs/${ORG}/marketing/settings`)).toBe(1));
    const call = api.calls.find((c) => c.key === `PUT /orgs/${ORG}/marketing/settings`)!;
    expect(call.body).toMatchObject({
      replyTo: 'info@noord.example',
      ownFromAddress: 'news@noord.example',
      quietStart: '21:00',
      quietEnd: '09:00',
      frequencyCap: 4,
      approvalRequired: false,
      softOptIn: false,
      version: 0,
    });
    const domain = await screen.findByTestId('mkt-domain');
    expect(within(domain).getByText('Nog niet geverifieerd')).toBeInTheDocument();
    expect(within(domain).getByText('v=spf1 include:mail.provider.example ~all')).toBeInTheDocument();
    expect(within(domain).getByText('Aanbevolen')).toBeInTheDocument();
    fireEvent.click(within(domain).getByRole('button', { name: 'Verifiëren' }));
    expect(await screen.findByText('Geverifieerd')).toBeInTheDocument();
    expect(api.calls.find((c) => c.key === `POST /orgs/${ORG}/marketing/settings/verify`)!.body).toEqual({
      version: 1,
    });
  });

  it('refuses a free mail address in the words of the screen', async () => {
    setup({
      [`PUT /orgs/${ORG}/marketing/settings`]: () => error(422, 'MARKETING_FREEMAIL_ADDRESS'),
    });
    renderApp(`/l/${LOC_A}/settings/mkt`);
    fireEvent.change(await screen.findByLabelText('Je eigen afzenderadres'), { target: { value: 'me@gmail.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    expect(await screen.findByText(/Een adres bij een gratis maildienst kan niet/)).toBeInTheDocument();
  });
});

describe('SMS campaigns (FEAT-026 P2; DR-176)', () => {
  it('counts characters and parts live, with the opt-out line, and estimates the cost against the budget', async () => {
    const api = setup({
      [`POST ${BASE}/marketing/campaigns`]: () => ok(campaign({ id: CAMPAIGN_ID })),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('button', { name: /Nieuwe campagne/ }));
    const panel = await screen.findByRole('dialog', { name: 'Campagne' });
    fireEvent.click(await within(panel).findByRole('radio', { name: 'Sms' }));
    // The SMS count: consent and a mobile number, never soft opt-in.
    await waitFor(() =>
      expect(within(panel).getByTestId('mkt-count')).toHaveTextContent(
        '80 van 120 passende gasten mogen een sms krijgen (4 zonder mobiel nummer)',
      ),
    );
    // No image, no button, no e-mail sender warning.
    expect(within(panel).queryByTestId('mkt-sender-warning')).toBeNull();
    expect(within(panel).queryByLabelText(/^Onderwerp/)).toBeNull();
    fireEvent.change(within(panel).getByLabelText(/^Naam/), { target: { value: 'Kerst sms' } });
    fireEvent.change(within(panel).getByLabelText(/^Sms-tekst/), {
      target: { value: 'Hallo {firstname}, ons kerstmenu staat klaar!' },
    });
    // "Noord Utrecht: Hallo Alexandria, ons kerstmenu staat klaar!\n" + the 75-character opt-out line.
    const counter = await within(panel).findByTestId('mkt-sms-counter');
    expect(counter).toHaveTextContent('135 tekens · 1 deel (standaardtekens, 160 per deel)');
    expect(within(panel).getByTestId('mkt-sms-optout')).toHaveTextContent(`Afmelden: ${LINK} of antwoord STOP`);
    expect(within(panel).getByTestId('mkt-sms-cost')).toHaveTextContent(/80 gasten × 1 deel × €\s?0,09 = €\s?7,20/);
    expect(within(panel).getByTestId('mkt-sms-cost')).toHaveTextContent(
      /Nog €\s?41,00 over van het budget van €\s?50,00/,
    );
    // An emoji switches to Unicode: 70 per part, so this text needs 3 parts.
    fireEvent.change(within(panel).getByLabelText(/^Sms-tekst/), {
      target: { value: 'Hallo {firstname}, ons kerstmenu staat klaar! 🎄' },
    });
    expect(counter).toHaveTextContent(/bijzondere tekens of emoji, 67 per deel/);
    expect(counter).toHaveTextContent('3 delen');
    // A sender name: no STOP, so the shorter opt-out line.
    fireEvent.change(within(panel).getByLabelText(/^Afzendernaam/), { target: { value: 'Noord' } });
    expect(within(panel).getByTestId('mkt-sms-optout')).not.toHaveTextContent('STOP');
    fireEvent.click(within(panel).getByRole('button', { name: 'Concept opslaan' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/marketing/campaigns`)).toBe(1));
    const call = api.calls.find((c) => c.key === `POST ${BASE}/marketing/campaigns`)!;
    expect(call.body).toEqual({
      name: 'Kerst sms',
      channel: 'sms',
      audienceId: null,
      defaultLanguage: 'nl',
      content: {},
      imageAssetId: null,
      cta: { kind: 'booking' },
      sms: { sender: 'Noord', content: { nl: { text: 'Hallo {firstname}, ons kerstmenu staat klaar! 🎄' } } },
    });
    const counted = api.calls.filter((c) => c.key === `POST ${BASE}/marketing/audiences/preview`).map((c) => c.body);
    expect(counted).toContainEqual({ filters: {}, channel: 'sms' });
  });

  it('refuses a sender name that is not 1-11 letters, digits or spaces', async () => {
    setup();
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('button', { name: /Nieuwe campagne/ }));
    const panel = await screen.findByRole('dialog', { name: 'Campagne' });
    fireEvent.click(await within(panel).findByRole('radio', { name: 'Sms' }));
    fireEvent.change(within(panel).getByLabelText(/^Naam/), { target: { value: 'Kerst sms' } });
    fireEvent.change(within(panel).getByLabelText(/^Sms-tekst/), { target: { value: 'Hallo' } });
    fireEvent.change(within(panel).getByLabelText(/^Afzendernaam/), { target: { value: '12345' } });
    expect(await within(panel).findByText(/minstens één letter/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Concept opslaan' })).toBeDisabled();
  });

  it("shows the month's budget, use and price, and saves a new budget version-checked", async () => {
    const api = setup({
      [`PUT ${BASE}/marketing/sms`]: () => ok(smsSettings({ budgetCents: 7500, version: 2 })),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Sms' }));
    const card = await screen.findByTestId('mkt-sms-budget');
    expect(card).toHaveTextContent(/Verbruikt€\s?9,00 · 100 delen/);
    expect(card).toHaveTextContent(/Over€\s?41,00/);
    fireEvent.change(within(card).getByLabelText(/^Budget per maand/), { target: { value: '75' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Budget opslaan' }));
    expect(await within(card).findByText('Budget opgeslagen.')).toBeInTheDocument();
    const call = api.calls.find((c) => c.key === `PUT ${BASE}/marketing/sms`)!;
    expect(call.body).toEqual({ budgetCents: 7500, version: 1 });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
  });

  it('explains a campaign over budget (409) in its own words', async () => {
    setup({
      [`GET ${BASE}/marketing/campaigns/${CAMPAIGN_ID}`]: () =>
        ok(campaign({ channel: 'sms', content: {}, sms: { sender: null, content: { nl: { text: 'Hallo' } } } })),
      [`POST ${BASE}/marketing/campaigns/${CAMPAIGN_ID}/schedule`]: () => error(409, 'MARKETING_SMS_BUDGET_EXCEEDED'),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('button', { name: 'Kerstmenu' }));
    const panel = await screen.findByRole('dialog', { name: 'Campagne' });
    fireEvent.click(await within(panel).findByRole('tab', { name: 'Versturen' }));
    fireEvent.click(await within(panel).findByRole('button', { name: 'Nu versturen' }));
    expect(await within(panel).findByText(/past niet in het sms-budget/)).toBeInTheDocument();
  });
});

function automation(overrides: Partial<MarketingAutomation> = {}): MarketingAutomation {
  return {
    kind: 'win_back',
    status: 'off',
    channel: 'email',
    days: 120,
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
  };
}

const savedWinBack = automation({
  content: {
    nl: {
      subject: 'We missen je',
      previewText: null,
      heading: null,
      body: 'Hallo {firstname}',
      buttonLabel: 'Reserveer',
    },
  },
  version: 2,
  updatedAt: AT,
  summary: { sent: 12, reservations: 3 },
});

describe('automations (FEAT-026 P3; DR-177)', () => {
  const autoList =
    (winBack: MarketingAutomation = automation()) =>
    () =>
      ok({ items: [winBack, automation({ kind: 'thank_you', days: 1 })] });

  it('shows a card per automation, off by default, and explains birthday and the gift card reminder', async () => {
    setup({ [`GET ${BASE}/marketing/automations`]: autoList(savedWinBack) });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Automatisch' }));
    expect(await screen.findByText('Terugkom-bericht')).toBeInTheDocument();
    expect(screen.getByText('Geen bezoek sinds 120 dagen')).toBeInTheDocument();
    expect(screen.getByText('1 dag na het eerste bezoek, vanaf 10:00')).toBeInTheDocument();
    expect(screen.getAllByText('Uit')).toHaveLength(2);
    expect(screen.getByTestId('mkt-auto-summary-win_back')).toHaveTextContent('12 verstuurd, 3 reserveringen');
    expect(screen.getByText(/geen geboortedatum/)).toBeInTheDocument();
    expect(screen.getByText(/herinnering voordat hun cadeaubon verloopt/)).toBeInTheDocument();
  });

  it('saves the win-back while off with the version and an Idempotency-Key; it cannot be switched on before', async () => {
    const api = setup({
      [`GET ${BASE}/marketing/automations`]: autoList(),
      [`PUT ${BASE}/marketing/automations/win_back`]: () => ok(savedWinBack),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Automatisch' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Openen' }))[0]!);
    const panel = await screen.findByRole('dialog', { name: 'Terugkom-bericht' });
    expect(within(panel).getByRole('button', { name: 'Aanzetten' })).toBeDisabled();
    expect(within(panel).getByText(/Sla het bericht eerst op/)).toBeInTheDocument();
    fireEvent.change(within(panel).getByLabelText('Dagen zonder bezoek'), { target: { value: '90' } });
    fireEvent.change(within(panel).getByLabelText(/^Onderwerp/), { target: { value: 'We missen je' } });
    fireEvent.change(within(panel).getByLabelText(/^Bericht/), { target: { value: 'Hallo {firstname}' } });
    fireEvent.change(within(panel).getByLabelText(/^Tekst op de knop/), { target: { value: 'Reserveer' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Wijzigingen opslaan' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/marketing/automations/win_back`)).toBe(1));
    const call = api.calls.find((c) => c.key === `PUT ${BASE}/marketing/automations/win_back`)!;
    expect(call.body).toEqual({
      channel: 'email',
      days: 90,
      windowStart: '10:00',
      windowEnd: '18:00',
      defaultLanguage: 'nl',
      content: {
        nl: {
          subject: 'We missen je',
          previewText: null,
          heading: null,
          body: 'Hallo {firstname}',
          buttonLabel: 'Reserveer',
        },
      },
      sms: null,
      imageAssetId: null,
      cta: { kind: 'booking' },
      version: 0,
    });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
  });

  it('refuses days outside the kind’s range and a window that ends before it starts', async () => {
    setup({ [`GET ${BASE}/marketing/automations`]: autoList(savedWinBack) });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Automatisch' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Openen' }))[0]!);
    const panel = await screen.findByRole('dialog', { name: 'Terugkom-bericht' });
    const save = within(panel).getByRole('button', { name: 'Wijzigingen opslaan' });
    expect(save).toBeEnabled();
    fireEvent.change(within(panel).getByLabelText('Dagen zonder bezoek'), { target: { value: '7' } });
    expect(save).toBeDisabled();
    fireEvent.change(within(panel).getByLabelText('Dagen zonder bezoek'), { target: { value: '120' } });
    fireEvent.change(within(panel).getByLabelText('Versturen tot'), { target: { value: '09:00' } });
    expect(within(panel).getByText('De eindtijd moet na de begintijd liggen.')).toBeInTheDocument();
    expect(save).toBeDisabled();
  });

  it('switches on with marketing.send; without it the switch submits for approval (DR-165)', async () => {
    const api = setup({
      [`GET ${BASE}/marketing/automations`]: autoList(savedWinBack),
      [`POST ${BASE}/marketing/automations/win_back/enable`]: () => ok({ ...savedWinBack, status: 'on', version: 3 }),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Automatisch' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Openen' }))[0]!);
    const panel = await screen.findByRole('dialog', { name: 'Terugkom-bericht' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Aanzetten' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/marketing/automations/win_back/enable`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/marketing/automations/win_back/enable`)!.body).toEqual({
      version: 2,
    });
  });

  it('offers "submit for approval" to an editor, and locks the editor while the automation is on', async () => {
    setup(
      {
        [`GET ${BASE}/marketing/automations`]: () =>
          ok({ items: [{ ...savedWinBack, status: 'on' }, automation({ kind: 'thank_you', days: 1 })] }),
      },
      EDITOR,
    );
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Automatisch' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Openen' }))[1]!);
    const thanks = await screen.findByRole('dialog', { name: 'Bedankt na eerste bezoek' });
    expect(within(thanks).getByRole('button', { name: 'Ter goedkeuring aanbieden' })).toBeInTheDocument();
    fireEvent.click(within(thanks).getByRole('button', { name: 'Sluiten' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Openen' }))[0]!);
    const panel = await screen.findByRole('dialog', { name: 'Terugkom-bericht' });
    expect(within(panel).getByText('Zet het automatische bericht uit om het te wijzigen.')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Wijzigingen opslaan' })).toBeNull();
    expect(within(panel).getByRole('button', { name: 'Uitzetten' })).toBeInTheDocument();
  });

  it('shows the results of every run together', async () => {
    setup({
      [`GET ${BASE}/marketing/automations`]: autoList(savedWinBack),
      [`GET ${BASE}/marketing/automations/win_back/results`]: () =>
        ok({
          recipients: 14,
          sent: 12,
          delivered: 11,
          bounced: 1,
          failed: 0,
          skipped: 2,
          unsubscribed: 0,
          clicked: 4,
          reservations: 3,
          guests: 3,
          attributionDays: 14,
          opened: null,
          leftOut: {
            no_consent: 0,
            unsubscribed: 0,
            no_address: 0,
            merged: 0,
            anonymised: 0,
            blocked: 0,
            frequency_cap: 2,
            cancelled: 0,
            budget: 0,
          },
          sms: null,
        }),
    });
    renderApp(`/l/${LOC_A}/marketing`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Automatisch' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resultaten' }));
    const panel = await screen.findByRole('dialog', { name: 'Terugkom-bericht' });
    await waitFor(() => expect(panel.querySelector('[data-result="sent"] .tv')).toHaveTextContent('12'));
    expect(panel.querySelector('[data-result="reservations"] .tv')).toHaveTextContent('3');
  });
});

describe('the public unsubscribe page /unsubscribe/<token> (DR-166; DR-175 i, changed 2026-12-12)', () => {
  const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
  const page = (state: 'subscribed' | 'unsubscribed') => ({
    restaurant: 'De Gouden Lepel',
    addressMasked: 'a***@e***.nl',
    language: 'nl',
    channel: 'email',
    state,
  });

  it('opening the link only shows the page: no POST until the guest confirms (link scanners)', async () => {
    const api = fakeApi({
      [`GET /public/unsubscribe/${TOKEN}`]: () => ok(page('subscribed')),
      [`POST /public/unsubscribe/${TOKEN}`]: () => ok(page('unsubscribed')),
    });
    renderPublic(`/unsubscribe/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Afmelden voor nieuws en aanbiedingen' })).toBeInTheDocument();
    expect(screen.getByText(/aanbiedingen meer ontvangen van De Gouden Lepel/)).toBeInTheDocument();
    expect(screen.getByText('Dit gaat over a***@e***.nl.')).toBeInTheDocument();
    expect(api.count(`GET /public/unsubscribe/${TOKEN}`)).toBe(1);
    expect(api.count(`POST /public/unsubscribe/${TOKEN}`)).toBe(0);
  });

  // Codex review of 14851207 (the lead, 2026-12-21): after an address change the page names no address.
  it('without a masked address the page says "your e-mail address" (or "your phone number")', async () => {
    fakeApi({ [`GET /public/unsubscribe/${TOKEN}`]: () => ok({ ...page('subscribed'), addressMasked: null }) });
    const { unmount } = renderPublic(`/unsubscribe/${TOKEN}`);
    expect(await screen.findByText('Dit gaat over je e-mailadres.')).toBeInTheDocument();
    unmount();
    fakeApi({
      [`GET /public/unsubscribe/${TOKEN}`]: () => ok({ ...page('subscribed'), channel: 'sms', addressMasked: null }),
    });
    renderPublic(`/unsubscribe/${TOKEN}`);
    expect(await screen.findByText('Dit gaat over je telefoonnummer.')).toBeInTheDocument();
  });

  it('the confirm button unsubscribes once and says booking e-mails keep coming', async () => {
    const api = fakeApi({
      [`GET /public/unsubscribe/${TOKEN}`]: () => ok(page('subscribed')),
      [`POST /public/unsubscribe/${TOKEN}`]: () => ok(page('unsubscribed')),
    });
    renderPublic(`/unsubscribe/${TOKEN}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Afmelden bevestigen' }));
    expect(await screen.findByRole('heading', { name: 'Je bent afgemeld' })).toBeInTheDocument();
    expect(screen.getByText(/meer per e-mail van De Gouden Lepel/)).toBeInTheDocument();
    expect(screen.getByText('E-mails over je eigen reserveringen blijven komen.')).toBeInTheDocument();
    expect(api.count(`POST /public/unsubscribe/${TOKEN}`)).toBe(1);
  });

  it('an address already unsubscribed sees that, without a button and without a POST', async () => {
    const api = fakeApi({ [`GET /public/unsubscribe/${TOKEN}`]: () => ok(page('unsubscribed')) });
    renderPublic(`/unsubscribe/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Je bent afgemeld' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Afmelden bevestigen' })).not.toBeInTheDocument();
    expect(api.count(`POST /public/unsubscribe/${TOKEN}`)).toBe(0);
  });

  // DR-176 (product owner decision 2026-12-12): the link stops marketing SMS only, so the page now promises that
  // booking SMS keep coming (this test expected the opposite before that decision).
  it('the short SMS link /u/<token> opens the same page, about marketing text messages; booking SMS keep coming', async () => {
    const api = fakeApi({
      [`GET /public/unsubscribe/${TOKEN}`]: () =>
        ok({ ...page('subscribed'), channel: 'sms', addressMasked: '+31 6 ****5678' }),
      [`POST /public/unsubscribe/${TOKEN}`]: () => ok({ ...page('unsubscribed'), channel: 'sms' }),
    });
    renderPublic(`/u/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Afmelden voor sms' })).toBeInTheDocument();
    expect(api.count(`POST /public/unsubscribe/${TOKEN}`)).toBe(0);
    expect(screen.getByText("Sms'jes over je eigen reserveringen blijven komen.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Afmelden bevestigen' }));
    expect(
      await screen.findByText('Je krijgt geen nieuws en aanbiedingen meer per sms van De Gouden Lepel.'),
    ).toBeInTheDocument();
    expect(screen.getByText("Sms'jes over je eigen reserveringen blijven komen.")).toBeInTheDocument();
    expect(api.count(`POST /public/unsubscribe/${TOKEN}`)).toBe(1);
  });

  it('reads an unknown link as not found', async () => {
    fakeApi({ [`GET /public/unsubscribe/${TOKEN}`]: () => error(404, 'NOT_FOUND') });
    renderPublic(`/unsubscribe/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Deze link werkt niet' })).toBeInTheDocument();
  });
});
