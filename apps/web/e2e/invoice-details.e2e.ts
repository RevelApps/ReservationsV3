import { expect, type Page, test } from '@playwright/test';
import { signIn, openAdvanced } from './support/actions';
import { type Person, readEnvironment, sql } from './support/environment';

// Block B31 end to end (FEAT-006 § 10, FEAT-004 § 10; register DR-92, DR-93),
// against the real api and database: a counter booking with invoice details
// entered in the editor, found by its description and the filter, marked by
// the paperclip that opens the details at the invoice details; the details
// saved on the guest are offered on that guest's next reservation; Floor
// Staff only read. At 390 × 844 the details use the whole screen (DR-92) and
// the paperclip in the list is a marker.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
// A day of its own: eight days after the B17 flows' day (B18 +2/+3, B20 +4, B21b +5, B30 +6, busy +7).
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 8 * 86_400_000).toISOString().slice(0, 10);
const list = () => `/l/${UTRECHT}/reservations?date=${DATE}&view=list`;

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

/** Books one reservation through the real API; returns its id. */
async function book(
  page: Page,
  guest: { name: string; email?: string },
  time: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  return page.evaluate(
    async ({ location, date, guest, time, extra }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as { zones: { id: string }[] };
      const res = await fetch(`${base}/reservations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          date,
          time,
          partySize: 2,
          channel: 'counter',
          source: 'phone',
          seat: { type: 'zone', id: floor.zones[0]!.id },
          guest,
          ...extra,
        }),
      });
      if (res.status !== 201) throw new Error(`booking ${guest.name}: ${res.status}`);
      return ((await res.json()) as { reservation: { id: string } }).reservation.id;
    },
    { location: UTRECHT, date: DATE, guest, time, extra },
  );
}

const audits = (reservationId: string) =>
  sql<{ action: string; before: unknown; after: unknown }>(
    env.ownerUrl,
    `SELECT action, before_json, after_json FROM audit_event WHERE entity_id = $1 AND action LIKE '%invoice%' ORDER BY occurred_at`,
    [reservationId],
  );

test.describe('invoice details and the paperclip', () => {
  test('entered with a new booking, found by its description and the filter, opened from the paperclip', async ({
    page,
  }) => {
    await signedIn(page, env.people.manager);
    await page.goto(`${list()}&r=new`);
    // FEAT-023: the full editor is behind "E-mail en arrangement" → "Open all options" in the quick panel.
    await page
      .locator('.qp')
      .getByRole('button', { name: /^(E-mail en arrangement|Email and type)/ })
      .click();
    await page.getByRole('button', { name: /^(Alle opties openen|Open all options)$/ }).click();
    // Wait until the floor has loaded and the zone is chosen before typing (see register DR-94).
    await expect(page.getByLabel('Zone zonder tafel')).not.toHaveValue('');
    await page.getByLabel(/^Naam/).first().fill('Factuur Femke');
    // FEAT-024 P5: the contact details are on the Guest tab (prototype).
    await page.getByRole('tab', { name: 'Gast' }).click();
    await page.getByLabel('E-mail', { exact: true }).fill('femke@panningenevents.test');
    await page.getByRole('tab', { name: 'Algemeen' }).click();
    await page.getByRole('button', { name: 'Factuurgegevens', exact: true }).click();
    // Nothing is filled in by itself; one click takes the guest's name and e-mail over.
    await expect(page.getByLabel('Naam (bedrijf)')).toHaveValue('');
    await page.getByRole('button', { name: 'Naam en e-mail van de gast overnemen' }).click();
    await page.getByLabel('Naam (bedrijf)').fill('Panningenevents');
    await page.getByLabel('Btw-nummer').fill('NL12345');
    await expect(page.getByText(/Dit lijkt geen Nederlands btw-nummer/)).toBeVisible();
    await page.getByLabel('Omschrijving').fill('Kerstborrel Haton');
    await page.getByRole('button', { name: 'Opslaan als reservering' }).click();
    await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
    await openAdvanced(page);
    await expect(page.getByTestId('invoice-summary')).toHaveText('Panningenevents · Kerstborrel Haton');
    const id = new URL(page.url()).searchParams.get('r')!;

    // The audit names the fields, never the values.
    const rows = await audits(id);
    expect(rows.map((row) => row.action)).toEqual(['reservation.invoice_details_changed']);
    expect(JSON.stringify(rows)).not.toContain('Panningenevents');

    await page.goto(list());
    const table = page.getByRole('table', { name: 'Reserveringen' });
    // OS-002 § 8.2: the search is an action in Meer opties.
    await page.getByRole('button', { name: /^Meer opties/ }).click();
    await page.getByRole('button', { name: 'Zoek een gast of tafel' }).click();
    await page.getByRole('searchbox', { name: 'Zoek een gast of tafel' }).fill('haton');
    await expect(table.getByRole('row')).toHaveCount(2);
    await expect(table).toContainText('Factuur Femke');
    await page.getByRole('searchbox', { name: 'Zoek een gast of tafel' }).fill('');

    await book(page, { name: 'Zonder Factuur' }, '18:00');
    await page.reload();
    await expect(table).toContainText('Zonder Factuur');
    await page.getByRole('button', { name: /^Meer opties/ }).click();
    await page.getByRole('button', { name: 'Met factuurgegevens' }).click();
    await expect(table).not.toContainText('Zonder Factuur');
    await expect(table).toContainText('Factuur Femke');

    await table.getByRole('button', { name: 'Extra informatie: factuurgegevens' }).click();
    const heading = page.getByRole('button', { name: 'Factuurgegevens', exact: true });
    await expect(heading).toHaveAttribute('aria-expanded', 'true');
    await expect(heading).toBeFocused();
    // Only the panel's body scrolled: the panel itself and the list are where they were.
    expect(await page.locator('.slideover').evaluate((el) => el.scrollTop)).toBe(0);
    await expect(page.locator('.edcard .edbar')).toBeInViewport();
    await expect(page.getByLabel('Omschrijving')).toHaveValue('Kerstborrel Haton');
  });

  test('saved on the guest profile and offered, not filled in, on that guest’s next reservation', async ({ page }) => {
    await signedIn(page, env.people.manager);
    const first = await book(page, { name: 'Profiel Pieter', email: 'pieter@example.test' }, '19:00', {
      invoiceDetails: { name: 'Pieter Advies B.V.', vatNumber: 'NL123456789B01', description: 'Lunch' },
    });
    await page.goto(`${list()}&r=${first}`);
    await openAdvanced(page);
    await page.getByRole('button', { name: 'Factuurgegevens', exact: true }).click();
    await page.getByRole('button', { name: 'Opslaan bij het gastprofiel' }).click();
    await expect(page.getByText('Factuurgegevens opgeslagen bij de gast')).toBeVisible();

    const second = await book(page, { name: 'Profiel Pieter', email: 'pieter@example.test' }, '20:00');
    await page.goto(`${list()}&r=${second}`);
    await openAdvanced(page);
    await page.getByRole('button', { name: 'Factuurgegevens', exact: true }).click();
    await expect(page.getByLabel('Naam (bedrijf)')).toHaveValue('');
    await page.getByRole('button', { name: 'Opgeslagen gegevens van Profiel Pieter gebruiken' }).click();
    await expect(page.getByLabel('Naam (bedrijf)')).toHaveValue('Pieter Advies B.V.');
    // FEAT-024 P5: the set saves itself once the focus leaves the invoice section.
    await page.getByRole('tab', { name: 'Algemeen' }).click();
    await expect(page.locator('.edcard').getByText('Alle wijzigingen opgeslagen')).toBeVisible();
    await expect(page.getByTestId('info-line')).toContainText('Pieter Advies B.V.');
  });

  test('Floor Staff get the simple panel, without the invoice details', async ({ page }) => {
    await signedIn(page, env.people.manager);
    const id = await book(page, { name: 'Lezer Lotte' }, '19:30', {
      invoiceDetails: { name: 'Lotte BV', kvkNumber: '12345678' },
    });
    await page.context().clearCookies();
    await signedIn(page, env.people.floorStaff);
    await page.goto(`${list()}&r=${id}`);
    await expect(page.getByRole('region', { name: 'Lezer Lotte' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Geavanceerd' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Factuurgegevens', exact: true })).toHaveCount(0);
    await expect(page.getByText('12345678')).toHaveCount(0);
  });

  test.describe('at 390 × 844', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the details use the full screen height (DR-92); the list paperclip is a marker; invoice details work', async ({
      page,
    }) => {
      await signedIn(page, env.people.manager);
      const id = await book(page, { name: 'Mobiel Mila' }, '21:00', {
        note: 'Allergie noten',
        invoiceDetails: { name: 'Mila BV', description: 'Teamuitje' },
      });
      await page.goto(list());
      // FEAT-017: on a phone the day is the Bookings list, one card per reservation.
      const row = page.locator(`[data-reservation="${id}"]`);
      await expect(row.getByRole('img', { name: 'Extra informatie: opmerking en factuurgegevens' })).toBeVisible();
      await expect(row.getByRole('button', { name: /Extra informatie/ })).toHaveCount(0);

      await page.goto(`${list()}&r=${id}`);
      await openAdvanced(page);
      const card = page.locator('.edcard');
      // The details replace the whole list screen: the day header makes way, so the body below the
      // guest's header and the tabs gets about 250 px instead of about 60 (DR-92).
      await expect(card).toBeVisible();
      await expect(page.locator('.planhead')).toBeHidden();
      const body = await page.locator('.pbody').evaluate((el) => el.clientHeight);
      expect(body).toBeGreaterThan(240);
      const disclose = page.getByRole('button', { name: 'Factuurgegevens', exact: true });
      await disclose.scrollIntoViewIfNeeded();
      await disclose.click();
      const description = page.getByLabel('Omschrijving');
      await description.scrollIntoViewIfNeeded();
      await description.fill('Teamuitje voorjaar');
      // FEAT-024 P5: the footer stays on screen at the bottom; leaving the section saves the set.
      await expect(page.getByRole('button', { name: 'Toevoegen', exact: true })).toBeInViewport();
      await page.getByRole('tab', { name: 'Algemeen' }).click();
      await expect(card.getByText('Alle wijzigingen opgeslagen')).toBeVisible();
      const overflow = await card.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
});
