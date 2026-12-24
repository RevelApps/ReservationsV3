import type { LocationSettings, NotificationLogEntry, NotificationTemplate } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderAdvanced, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, FLOOR_STAFF, reservation } from '../../test/reservation-fixtures';

// Block B22b component tests: the e-mail screen (message settings and texts),
// HQ's texts, the message log, the reservation's Messages tab and the
// automatic-checkout control (SYS-001, SYS-002, SET-005, RES-007; register
// DR-74). The server decides and enforces; these tests check what the
// screens send, show and refuse.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MANAGER = [...ALL_PERMISSIONS, 'settings.modify', 'capacity.modify', 'location.manage'];

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function settings(overrides: Partial<LocationSettings> = {}): LocationSettings {
  const hq = <T,>(value: T) => ({ value, source: 'organisation' as const, organisation: value });
  return {
    locationId: LOC_A,
    inherited: {
      leadMinutes: hq(60),
      horizonDays: hq(90),
      onlineMaxParty: hq(8),
      cancelHours: hq(24),
      widgetStyle: hq('classic'),
      widgetAccent: hq('#7D7B57'),
      widgetHeadings: hq('serif'),
      widgetCorners: hq(12),
    },
    groupRequestsEnabled: true,
    noShowFee: null,
    deposit: null,
    waitlistEnabled: true,
    waitlistQuotedMinutes: null,
    waitlistAnswerMinutes: 15,
    walkinsEnabled: true,
    widgetAskPhone: true,
    widgetAskOccasion: true,
    widgetAskNote: true,
    widgetAskMarketing: false,
    widgetFullerTimesHint: true,
    widgetShowOffers: true,
    widgetAskReservationType: false,
    widgetBookingExperiences: true,
    smsEnabled: false,
    reminderEnabled: true,
    reminderMinDays: 2,
    cancellationEmailEnabled: true,
    waitlistOfferEmailEnabled: true,
    changeEmailEnabled: true,
    reviewRequestEnabled: false,
    reviewLink: null,
    version: 3,
    ...overrides,
  };
}

const KEYS = [
  'confirmation',
  'request_received',
  'request_confirmed',
  'reminder',
  'cancellation',
  'waitlist_offer',
] as const;

function templates(change: (t: NotificationTemplate) => Partial<NotificationTemplate> = () => ({})) {
  return {
    items: KEYS.flatMap((key) =>
      (['nl', 'en'] as const).map((locale) => {
        const base: NotificationTemplate = {
          key,
          locale,
          subject: `${key} ${locale} {restaurant}`,
          body: `Beste {name},\n\nTekst voor ${key}.`,
          source: 'default',
          inherited: { subject: `${key} ${locale} {restaurant}`, body: `Beste {name},\n\nTekst voor ${key}.` },
          placeholders:
            key === 'waitlist_offer'
              ? ['name', 'party', 'time', 'restaurant', 'minutes']
              : ['name', 'party', 'date', 'time', 'restaurant', 'link'],
          version: 0,
        };
        return { ...base, ...change(base) };
      }),
    ),
  };
}

function setup(
  handlers: Record<string, Handler> = {},
  options: { permissions?: string[]; organisation?: boolean } = {},
) {
  return fakeApi({
    'GET /me': () =>
      ok(
        me(
          options.organisation
            ? { permissions: options.permissions ?? MANAGER }
            : { locationId: LOC_A, permissions: options.permissions ?? MANAGER },
        ),
      ),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/settings`]: () => ok(settings()),
    [`GET ${BASE}/notification-templates`]: () => ok(templates()),
    ...handlers,
  });
}

describe('messages to guests', () => {
  // FEAT-024 P9 (DR-161 b): the prototype's list with a switch per message and a docked editor;
  // every change saves on its own with the version (the Save button is gone).
  it('saves the cancellation switch, the reminder threshold and keeps SMS off, each with the version', async () => {
    const api = setup({ [`PUT ${BASE}/settings`]: (body) => ok({ ...settings(), ...(body as object), version: 4 }) });
    renderApp(`/l/${LOC_A}/settings/emails`);
    expect(await screen.findByRole('heading', { level: 1, name: 'E-mails' })).toBeInTheDocument();
    // The confirmation always goes (SYS-001): its switch is on and cannot be changed.
    expect(screen.getByRole('switch', { name: 'Bevestiging wordt altijd verstuurd' })).toBeDisabled();
    fireEvent.click(screen.getByRole('switch', { name: 'Annulering actief' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/settings`)!.body).toMatchObject({
      version: 3,
      cancellationEmailEnabled: false,
      reminderEnabled: true,
      smsEnabled: false,
    });
    fireEvent.click(screen.getByRole('button', { name: /^Herinnering$/ }));
    // SMS is off by default (decision B18), and says that nothing is sent yet.
    expect(await screen.findByRole('switch', { name: 'Sms aan gasten' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(/Tot dan wordt er nooit een sms verstuurd/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '7 dagen' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(2));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/settings`).at(-1)!.body).toMatchObject({
      version: 4,
      reminderMinDays: 7,
      cancellationEmailEnabled: false,
    });
  });

  it('FEAT-019: the change e-mail is on; the review request needs a link before it can be switched on', async () => {
    const api = setup({ [`PUT ${BASE}/settings`]: (body) => ok({ ...settings(), ...(body as object), version: 4 }) });
    renderApp(`/l/${LOC_A}/settings/emails`);
    expect(await screen.findByRole('switch', { name: 'Wijziging actief' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Bedankt & review actief' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Bedankt & review$/ }));
    const link = await screen.findByLabelText(/^Link naar je reviewpagina/);
    fireEvent.change(link, { target: { value: 'g.page/r/abc' } });
    fireEvent.blur(link);
    expect(screen.getByText('Vul eerst een link in die met https:// begint.')).toHaveClass('field-error');
    expect(api.count(`PUT ${BASE}/settings`)).toBe(0);
    fireEvent.change(link, { target: { value: 'https://g.page/r/abc/review' } });
    fireEvent.blur(link);
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/settings`)!.body).toMatchObject({
      version: 3,
      reviewLink: 'https://g.page/r/abc/review',
    });
    const review = screen.getAllByRole('switch', { name: 'Bedankt & review actief' })[0]!;
    await waitFor(() => expect(review).toBeEnabled());
    fireEvent.click(review);
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(2));
    expect(api.calls.filter((c) => c.key === `PUT ${BASE}/settings`).at(-1)!.body).toMatchObject({
      version: 4,
      changeEmailEnabled: true,
      reviewRequestEnabled: true,
    });
  });

  it('with the reminder off, its threshold cannot be changed', async () => {
    setup({ [`GET ${BASE}/settings`]: () => ok(settings({ reminderEnabled: false })) });
    renderApp(`/l/${LOC_A}/settings/emails`);
    fireEvent.click(await screen.findByRole('button', { name: /^Herinnering$/ }));
    expect(await screen.findByRole('button', { name: '2 dagen' })).toBeDisabled();
    // ZC item 4: nor its lead in hours.
    expect(screen.getByRole('button', { name: '4 uur' })).toBeDisabled();
  });

  it('ZC item 4: the list and the editor name the location’s reminder lead, never a fixed 24 hours', async () => {
    setup({ [`GET ${BASE}/settings`]: () => ok(settings({ reminderHours: 4 })) });
    renderApp(`/l/${LOC_A}/settings/emails`);
    const row = (await screen.findByRole('button', { name: /^Herinnering$/ })).closest('tr')!;
    expect(row.textContent).toContain('4 uur van tevoren');
    fireEvent.click(within(row).getByRole('button', { name: /^Herinnering$/ }));
    expect(await screen.findByRole('group', { name: 'Hoe lang vooraf' })).toBeInTheDocument();
    // The list row, the editor's heading line and its moment line.
    expect(screen.getAllByText(/^4 uur van tevoren/).length).toBeGreaterThanOrEqual(3);
    expect(document.body.textContent).not.toContain('24 uur van tevoren');
  });

  it('ZC item 4: a lead set outside the four buttons (6 hours, through the API) still shows, pressed', async () => {
    setup({ [`GET ${BASE}/settings`]: () => ok(settings({ reminderHours: 6 })) });
    renderApp(`/l/${LOC_A}/settings/emails`);
    fireEvent.click(await screen.findByRole('button', { name: /^Herinnering$/ }));
    const group = await screen.findByRole('group', { name: 'Hoe lang vooraf' });
    const pressed = within(group)
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed.map((b) => b.textContent)).toEqual(['6 uur']);
  });

  it('ZC item 4: choosing 4 hours saves the lead with the version', async () => {
    const api = setup({ [`PUT ${BASE}/settings`]: (body) => ok({ ...settings(), ...(body as object), version: 4 }) });
    renderApp(`/l/${LOC_A}/settings/emails`);
    fireEvent.click(await screen.findByRole('button', { name: /^Herinnering$/ }));
    expect(await screen.findByRole('button', { name: '24 uur' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '4 uur' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/settings`)!.body).toMatchObject({
      version: 3,
      reminderHours: 4,
    });
    await waitFor(() => expect(screen.getByRole('button', { name: '4 uur' })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('ZC item 4: "Always" (0 days) saves reminderMinDays 0, so only the hours window counts', async () => {
    const api = setup({ [`PUT ${BASE}/settings`]: (body) => ok({ ...settings(), ...(body as object), version: 4 }) });
    renderApp(`/l/${LOC_A}/settings/emails`);
    fireEvent.click(await screen.findByRole('button', { name: /^Herinnering$/ }));
    const group = await screen.findByRole('group', { name: 'Vanaf hoeveel dagen vooruit geboekt' });
    fireEvent.click(within(group).getByRole('button', { name: 'Altijd (alleen het urenvenster)' }));
    await waitFor(() => expect(api.count(`PUT ${BASE}/settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/settings`)!.body).toMatchObject({
      version: 3,
      reminderMinDays: 0,
    });
    await waitFor(() =>
      expect(within(group).getByRole('button', { name: 'Altijd (alleen het urenvenster)' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
  });

  it('shows own templates and the no-show e-mail as not available, never as working', async () => {
    setup();
    renderApp(`/l/${LOC_A}/settings/emails`);
    expect(await screen.findByText('Nog geen eigen sjablonen')).toBeInTheDocument();
    expect(screen.getByText('Niet komen opdagen').closest('tr')!.textContent).toContain('Nog niet beschikbaar');
  });
});

describe('e-mail texts', () => {
  it('edits the Dutch confirmation with a field, previews it and saves subject, text and version on leaving', async () => {
    const api = setup({
      [`PUT ${BASE}/notification-templates/confirmation/nl`]: (body) =>
        ok({ ...templates().items[0], ...(body as object), source: 'location', version: 1 }),
    });
    renderApp(`/l/${LOC_A}/settings/emails`);
    fireEvent.click(await screen.findByRole('button', { name: /^Bevestiging$/ }));
    const subject = await screen.findByLabelText('Onderwerp');
    fireEvent.change(subject, { target: { value: 'Tot snel bij {restaurant}' } });
    const body = screen.getByLabelText('Tekst');
    fireEvent.change(body, { target: { value: 'Hallo ' } });
    (body as HTMLTextAreaElement).setSelectionRange(6, 6);
    fireEvent.click(screen.getByRole('button', { name: 'Naam' }));
    expect(body).toHaveValue('Hallo {name}');
    // The preview fills the fields with an example.
    const preview = screen.getByRole('region', { name: 'Voorbeeld' });
    expect(within(preview).getByText('Tot snel bij Noord Utrecht')).toBeInTheDocument();
    expect(within(preview).getByText('Hallo Jan Jansen')).toBeInTheDocument();
    await screen.findByText('Tekst opgeslagen');
    const put = api.calls.find((c) => c.key === `PUT ${BASE}/notification-templates/confirmation/nl`)!;
    expect(put.headers['Idempotency-Key']).toBeTruthy();
    expect(put.body).toEqual({ subject: 'Tot snel bij {restaurant}', body: 'Hallo {name}', version: 0 });
  });

  it('refuses a field the message does not offer before sending anything', async () => {
    const api = setup();
    renderApp(`/l/${LOC_A}/settings/emails`);
    fireEvent.click(await screen.findByRole('button', { name: /^Bevestiging$/ }));
    const body = await screen.findByLabelText('Tekst');
    fireEvent.change(body, { target: { value: 'Beste {naam}' } });
    fireEvent.blur(body);
    expect(screen.getByRole('alert')).toHaveTextContent('Dit veld bestaat niet in dit bericht: {naam}');
    expect(api.calls.some((c) => c.key.startsWith('PUT'))).toBe(false);
  });

  it('shows where a text comes from and reverts an own English text to head office’s', async () => {
    const api = setup({
      [`GET ${BASE}/notification-templates`]: () =>
        ok(
          templates((t) =>
            t.key === 'reminder' && t.locale === 'en'
              ? { source: 'location', subject: 'Own reminder', version: 2 }
              : t.key === 'reminder'
                ? { source: 'organisation' }
                : {},
          ),
        ),
      [`DELETE ${BASE}/notification-templates/reminder/en`]: () =>
        ok({ ...templates().items[6], source: 'organisation' }),
    });
    renderApp(`/l/${LOC_A}/settings/emails`);
    fireEvent.click(await screen.findByRole('button', { name: /Herinnering/ }));
    expect(screen.getByText('Van het hoofdkantoor', { selector: '.tpledit .pill' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Engels' }));
    expect(await screen.findByLabelText('Onderwerp')).toHaveValue('Own reminder');
    expect(screen.getByText('Eigen tekst', { selector: '.tpledit .pill' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Eigen tekst verwijderen' }));
    await screen.findByText('Tekst teruggezet');
    expect(api.count(`DELETE ${BASE}/notification-templates/reminder/en`)).toBe(1);
  });

  it('HQ edits the organisation’s texts on the head office screen', async () => {
    const api = setup(
      {
        [`GET /orgs/${ORG}/settings`]: () =>
          ok({
            organisationId: ORG,
            leadMinutes: 60,
            horizonDays: 90,
            onlineMaxParty: 10,
            cancelHours: 24,
            widgetStyle: 'classic',
            widgetAccent: '#7D7B57',
            widgetHeadings: 'serif',
            widgetCorners: 12,
            version: 0,
          }),
        [`GET /orgs/${ORG}/offers`]: () => ok({ items: [] }),
        [`GET /orgs/${ORG}/notification-templates`]: () => ok(templates()),
        [`PUT /orgs/${ORG}/notification-templates/confirmation/nl`]: (body) =>
          ok({ ...templates().items[0], ...(body as object), source: 'organisation', version: 1 }),
      },
      { organisation: true },
    );
    renderApp(`/l/${LOC_A}/settings/hq`);
    expect(await screen.findByText('Geldt voor elke vestiging zonder eigen tekst.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Onderwerp'), { target: { value: 'HQ {restaurant}' } });
    const editor = screen.getByLabelText('Tekst').closest('.tpledit') as HTMLElement;
    fireEvent.click(within(editor).getByRole('button', { name: 'Opslaan' }));
    await screen.findByText('Tekst opgeslagen');
    expect(
      api.calls.find((c) => c.key === `PUT /orgs/${ORG}/notification-templates/confirmation/nl`)!.body,
    ).toMatchObject({
      subject: 'HQ {restaurant}',
      version: 0,
    });
  });
});

const entry = (n: number, overrides: Partial<NotificationLogEntry> = {}): NotificationLogEntry => ({
  id: `0192f0a0-0000-7000-8000-0000000005${String(n).padStart(2, '0')}`,
  createdAt: '2026-09-22T10:00:00.000Z',
  dueAt: '2026-09-22T10:00:00.000Z',
  channel: 'email',
  template: 'confirmation',
  language: 'nl',
  toMasked: 'j***@e***.nl',
  status: 'sent',
  skipReason: null,
  attempts: 1,
  errorCode: null,
  sentAt: '2026-09-22T10:00:05.000Z',
  deliveredAt: null,
  reservationId: reservation(1).id,
  waitlistEntryId: null,
  guestName: 'Jan Jansen',
  ...overrides,
});

describe('the message log', () => {
  it('shows each message with its status, the masked recipient and why it failed or was not sent; a shift lead reads it', async () => {
    setup(
      {
        [`GET ${BASE}/notifications`]: () =>
          ok({
            items: [
              entry(1),
              entry(2, { status: 'failed', errorCode: 'provider_rejected', attempts: 9, sentAt: null }),
              entry(3, { status: 'skipped', skipReason: 'no_address', toMasked: null, sentAt: null, attempts: 0 }),
              entry(4, {
                template: 'reminder',
                status: 'queued',
                attempts: 0,
                sentAt: null,
                dueAt: '2026-09-28T17:00:00.000Z',
              }),
            ],
            next: null,
          }),
      },
      { permissions: [...FLOOR_STAFF, 'capacity.modify'] },
    );
    renderApp(`/l/${LOC_A}/settings/messages`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Berichtenlog' })).toBeInTheDocument();
    const rows = await screen.findAllByRole('row');
    expect(rows).toHaveLength(5);
    expect(rows[1]).toHaveTextContent('Verstuurd');
    expect(rows[1]).toHaveTextContent('j***@e***.nl');
    expect(rows[2]).toHaveTextContent('Mislukt');
    expect(rows[2]).toHaveTextContent('Geweigerd door de mailserver · 9 pogingen');
    expect(rows[3]).toHaveTextContent('Niet verstuurd');
    expect(rows[3]).toHaveTextContent('Geen adres bekend');
    expect(rows[4]).toHaveTextContent('In de wachtrij');
    expect(rows[4]).toHaveTextContent('Gepland voor');
    // A shift lead does not open the e-mail settings.
    expect(screen.queryByRole('link', { name: 'E-mails' })).not.toBeInTheDocument();
  });

  it('shows the provider’s delivery report and the SMS opt-out (block B36)', async () => {
    const sms = { channel: 'sms' as const, toMasked: '+31******678' };
    setup({
      [`GET ${BASE}/notifications`]: () =>
        ok({
          items: [
            entry(1, { status: 'delivered', deliveredAt: '2026-09-22T10:00:09.000Z' }),
            entry(2, { ...sms, status: 'undelivered', errorCode: 'expired', deliveredAt: '2026-09-22T10:05:00.000Z' }),
            entry(3, { ...sms, status: 'skipped', skipReason: 'opted_out', sentAt: null, attempts: 0 }),
            entry(4, { ...sms, status: 'failed', errorCode: 'provider_unavailable', attempts: 9, sentAt: null }),
          ],
          next: null,
        }),
    });
    renderApp(`/l/${LOC_A}/settings/messages`);
    const rows = await screen.findAllByRole('row');
    expect(rows).toHaveLength(5);
    expect(rows[1]).toHaveTextContent('Afgeleverd');
    expect(rows[1]).toHaveTextContent('gemeld');
    expect(rows[2]).toHaveTextContent('Niet afgeleverd');
    expect(rows[2]).toHaveTextContent('· sms ·');
    // A provider's own failure class is shown as its code, without an attempt count.
    expect(rows[2]).toHaveTextContent(/gemeld .* · expired$/);
    expect(rows[3]).toHaveTextContent('Gast heeft zich afgemeld voor sms');
    expect(rows[4]).toHaveTextContent('Sms-provider niet bereikbaar · 9 pogingen');
  });

  it('loads older messages with the cursor the server gives', async () => {
    const api = setup({
      [`GET ${BASE}/notifications`]: () =>
        api.count(`GET ${BASE}/notifications`) === 1
          ? ok({ items: [entry(1)], next: entry(1).id })
          : ok({ items: [entry(2, { guestName: 'Ouder Bericht' })], next: null }),
    });
    renderApp(`/l/${LOC_A}/settings/messages`);
    fireEvent.click(await screen.findByRole('button', { name: 'Meer laden' }));
    expect(await screen.findByText('Ouder Bericht')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Meer laden' })).not.toBeInTheDocument();
  });
});

describe('the reservation’s messages', () => {
  it('shows the guest’s messages in a tab of the reservation', async () => {
    const r = reservation(1);
    const api = setup({
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`GET ${BASE}/reservations`]: () => ok({ items: [r] }),
      [`GET ${BASE}/reservations/${r.id}`]: () => ok(r),
      [`GET ${BASE}/notifications`]: () => ok({ items: [entry(1)], next: null }),
    });
    await renderAdvanced(`/l/${LOC_A}/reservations?date=${DATE}&r=${r.id}`);
    fireEvent.click(await screen.findByRole('tab', { name: 'Berichten' }));
    expect(await screen.findByText('Berichten aan de gast')).toBeInTheDocument();
    expect(await screen.findByText('j***@e***.nl')).toBeInTheDocument();
    await waitFor(() => expect(api.count(`GET ${BASE}/notifications`)).toBe(1));
  });
});

describe('automatic checkout (RES-007)', () => {
  it('is chosen under General → Floor and saved with the service settings', async () => {
    const service = {
      locationId: LOC_A,
      defaultStayMinutes: 120,
      turnMinutes: 15,
      autoCheckoutMinutes: 0,
      partySizeRules: [],
      customRules: [],
      version: 2,
    };
    const api = setup({
      [`GET ${BASE}`]: () => ok(location(LOC_A, 'Noord Utrecht')),
      [`GET ${BASE}/service-settings`]: () => ok(service),
      [`GET ${BASE}/capacity-settings`]: () =>
        ok({
          locationId: LOC_A,
          serviceCap: null,
          arrivalSlotMinutes: 15,
          arrivalMaxPerSlot: null,
          overbookingEnabled: false,
          holdMinutes: 10,
          arrivalWindows: [],
          version: 1,
        }),
      [`PUT ${BASE}/service-settings`]: (body) => ok({ ...service, ...(body as object), version: 3 }),
    });
    // FEAT-024 P8 part 4: as in v48, automatic checkout is under General → Floor & time grid,
    // saved at once (DR-161 b).
    renderApp(`/l/${LOC_A}/settings/general?part=floor`);
    const select = await screen.findByRole('combobox', { name: 'Automatisch uitchecken' });
    expect(select).toHaveValue('0');
    fireEvent.change(select, { target: { value: '30' } });
    await waitFor(() => expect(api.count(`PUT ${BASE}/service-settings`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${BASE}/service-settings`)!.body).toMatchObject({
      autoCheckoutMinutes: 30,
      version: 2,
    });
  });
});
