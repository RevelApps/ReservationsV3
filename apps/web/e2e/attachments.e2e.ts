import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { type Person, readEnvironment, sql, startWorker, stopWorker } from './support/environment';

// Block B30 end to end (FEAT-005 § 9; register DR-91), against the real api,
// worker and database, with the storage and scanner doubles of
// support/file-doubles.mjs: a pasted screenshot is quarantined, scanned by
// the worker and then viewable inside the panel; a picked PDF carrying the
// EICAR test string is blocked; a renamed HTML file is refused by its
// content; delete asks first and is audited. At 390 px a picked file works
// too, and staff with reservation.read only can look, not change.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
// A day of its own: six days after the B17 flows' day (B18 +2/+3, B20 +4, B21b +5).
const DATE = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
/** A 1×1 PNG. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const EICAR_PDF =
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n' +
  '% X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*\ntrailer<</Root 1 0 R>>\n%%EOF\n';

let worker: number | undefined;
test.beforeAll(() => {
  worker = startWorker(env);
});
test.afterAll(() => {
  if (worker) stopWorker(worker);
});

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

/** Books one reservation through the real API; returns its id. */
async function book(page: Page, name: string, time: string): Promise<string> {
  return page.evaluate(
    async ({ location, date, name, time }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string | null }[] };
      const org = me.memberships.find((m) => m.organisationId)!.organisationId!;
      const base = `/api/orgs/${org}/locations/${location}`;
      const floor = (await (await fetch(`${base}/floor?date=${date}`)).json()) as {
        zones: { id: string }[];
      };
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
          guest: { name },
        }),
      });
      if (res.status !== 201) throw new Error(`booking ${name}: ${res.status}`);
      return ((await res.json()) as { reservation: { id: string } }).reservation.id;
    },
    { location: UTRECHT, date: DATE, name, time },
  );
}

const openEditor = (page: Page, id: string) => page.goto(`/l/${UTRECHT}/reservations?date=${DATE}&r=${id}`);

/**
 * Ctrl/Cmd+V of a screenshot, as the browser delivers it. Firefox replaces the
 * clipboard data of a paste event made by a script with an empty one (a
 * protection; Chromium and WebKit keep it), so the data is also set on the
 * event itself (block B26). The app's handler, upload and scan run as with a
 * real paste; the browser's own clipboard is on the device checklist.
 */
async function pasteScreenshot(page: Page) {
  await page.evaluate((png) => {
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: data });
    document.body.dispatchEvent(event);
  }, PNG);
}

const audits = (reservationId: string) =>
  sql<{ action: string }>(
    env.ownerUrl,
    `SELECT e.action FROM audit_event e JOIN reservation_attachment a ON a.id = e.entity_id
      WHERE a.reservation_id = $1 ORDER BY e.occurred_at, e.action`,
    [reservationId],
  ).then((rows) => rows.map((row) => row.action));

test.describe('reservation attachments', () => {
  test('a pasted screenshot is scanned, viewed inside the panel, then deleted after confirmation', async ({ page }) => {
    await signedIn(page, env.people.manager);
    const id = await book(page, 'Bijlage Bram', '18:00');
    await openEditor(page, id);
    const section = page.getByTestId('attachments');
    await expect(section.getByRole('heading', { name: /Bijlagen/ })).toContainText('0 van 10');

    await pasteScreenshot(page);
    const row = section.getByTestId('attachment-row');
    await expect(row).toContainText(/schermafbeelding-\d{4}-\d{2}-\d{2}-\d{4}\.png/);
    // The worker scans it; the list polls until it is clean.
    await expect(row.getByRole('button', { name: 'Bekijken' })).toBeVisible({ timeout: 30_000 });
    await row.getByRole('button', { name: 'Bekijken' }).click();
    const image = row.getByRole('img');
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
    await expect(row.getByRole('link', { name: 'Openen in nieuw tabblad' })).toHaveAttribute('target', '_blank');

    await row.getByRole('button', { name: /verwijderen$/ }).click();
    await row.getByRole('button', { name: 'Ja, verwijderen' }).click();
    await expect(section.getByText(/is verwijderd\./)).toBeVisible();
    await expect(section.getByTestId('attachment-row')).toHaveCount(0);
    expect(await audits(id)).toEqual(['attachment.uploaded', 'attachment.viewed', 'attachment.deleted']);
  });

  test('a PDF carrying the EICAR test string is blocked; a renamed HTML file is refused by its content', async ({
    page,
  }) => {
    await signedIn(page, env.people.manager);
    const id = await book(page, 'Bijlage Bea', '18:30');
    await openEditor(page, id);
    const section = page.getByTestId('attachments');
    const picker = section.locator('input[type="file"]');
    await picker.setInputFiles({
      name: 'bon.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(EICAR_PDF, 'latin1'),
    });
    const row = section.getByTestId('attachment-row');
    await expect(row).toContainText('bon.pdf');
    await expect(row).toContainText('Geblokkeerd: virus gevonden', { timeout: 30_000 });
    await expect(row.getByRole('button', { name: 'Bekijken' })).toHaveCount(0);

    await picker.setInputFiles({
      name: 'foto.png',
      mimeType: 'image/png',
      buffer: Buffer.from('<!doctype html><script>alert(1)</script>'),
    });
    await expect(section.getByRole('alert')).toContainText('Alleen JPEG-, PNG- en WebP-afbeeldingen en PDF-documenten');
    await expect(section.getByTestId('attachment-row')).toHaveCount(1);
    expect(await audits(id)).toEqual(['attachment.uploaded', 'attachment.rejected']);
  });

  test.describe('at 390 px', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('a picked image uploads and the section fits the screen', async ({ page }) => {
      await signedIn(page, env.people.manager);
      const id = await book(page, 'Bijlage Mobiel', '19:00');
      await openEditor(page, id);
      const section = page.getByTestId('attachments');
      await section.locator('input[type="file"]').setInputFiles({
        name: 'foto.png',
        mimeType: 'image/png',
        buffer: Buffer.from(PNG, 'base64'),
      });
      await expect(section.getByTestId('attachment-row')).toContainText('foto.png');
      await expect(section.getByRole('button', { name: 'Bekijken' })).toBeVisible({ timeout: 30_000 });
      const overflow = await section.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test('Floor Staff (reservation.read only) can look, not add or delete', async ({ page }) => {
      await signedIn(page, env.people.manager);
      const id = await book(page, 'Bijlage Alleen Lezen', '19:30');
      await openEditor(page, id);
      await expect(page.getByTestId('attachments').getByRole('heading', { name: /Bijlagen/ })).toContainText(
        '0 van 10',
      );
      await pasteScreenshot(page);
      await expect(page.getByTestId('attachment-row').getByRole('button', { name: 'Bekijken' })).toBeVisible({
        timeout: 30_000,
      });
      await page.context().clearCookies();

      await signedIn(page, env.people.floorStaff);
      await openEditor(page, id);
      const section = page.getByTestId('attachments');
      await expect(section.getByRole('button', { name: 'Bekijken' })).toBeVisible();
      await expect(section.getByRole('button', { name: 'Plakken uit klembord' })).toHaveCount(0);
      await expect(section.locator('input[type="file"]')).toHaveCount(0);
      await expect(section.getByRole('button', { name: /verwijderen$/ })).toHaveCount(0);
    });
  });
});
