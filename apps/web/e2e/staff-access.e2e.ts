import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment } from './support/environment';

// DR-202, both kinds of account against the real api: a host runs the day
// without Management and without advanced options, also by a direct address or
// request; a location manager has everything of the location.

const env = readEnvironment();
const base = `/l/${env.locations.utrecht}`;
const SECTIONS = [
  ...['general', 'hours', 'avail', 'zones', 'stay', 'arrival', 'rules', 'gtags', 'rtags', 'rtypes', 'phases'],
  ...['offers', 'bx', 'gcards', 'menus', 'widget', 'wed', 'emails', 'reviews', 'messages', 'mkt', 'staff'],
  ...['intg', 'google', 'pos', 'more', 'import', 'setup'],
];

/** A request as the signed-in page would send it, past the screens. */
const direct = (page: Page, method: string, path: string, body?: object) =>
  page.evaluate(
    async ([m, p, b, location]) => {
      const me = await (await fetch('/api/me')).json();
      const organisation = me.memberships[0].organisationId;
      const token = document.cookie.match(/guestit_csrf=([^;]+)/)?.[1] ?? '';
      const answer = await fetch(`/api/orgs/${organisation}/locations/${location}${p}`, {
        method: m as string,
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': decodeURIComponent(token),
          'idempotency-key': crypto.randomUUID(),
        },
        ...(b ? { body: JSON.stringify(b) } : {}),
      });
      return { status: answer.status, code: (await answer.json().catch(() => null))?.error?.code ?? null };
    },
    [method, path, body ?? null, env.locations.utrecht] as const,
  );

/** Nobody else books on this day: the manager's booking always finds a table. */
const QUIET = new Date(Date.parse(`${env.dates.flow}T12:00:00Z`) + 17 * 86_400_000).toISOString().slice(0, 10);

async function book(page: Page, name: string, date = env.dates.flow) {
  await page.goto(`${base}/reservations?date=${date}&view=list&r=new`);
  const panel = page.getByRole('dialog', { name: 'Nieuwe reservering' });
  await panel.getByLabel('Naam', { exact: true }).fill(name);
  await panel.getByLabel('Telefoon (optioneel)').fill('0612345678');
  return panel;
}

test('staff: books and changes, without Management and without advanced options', async ({ page }) => {
  await signIn(page, env.people.host);
  const menu = page.getByRole('navigation', { name: 'Hoofdmenu' });
  await expect(menu.getByRole('button', { name: 'Planning' })).toBeVisible();
  await expect(menu.getByRole('button', { name: /^Beheer/ })).toHaveCount(0);

  const panel = await book(page, 'Personeelstest');
  await expect(panel.locator('input[type="file"]')).toHaveCount(0);
  await panel.getByRole('button', { name: /^E-mail en arrangement/ }).click();
  await expect(panel.getByRole('button', { name: 'Alle opties openen' })).toHaveCount(0);
  await panel.getByLabel('Opmerking (optioneel)').fill('Allergie: noten');
  await page.screenshot({ path: 'test-results/access-host-new.png' });
  await panel.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();

  await page.goto(`${base}/reservations?date=${env.dates.flow}&view=list`);
  await page.getByText('Personeelstest').first().click();
  const saved = page.getByRole('region', { name: /Personeelstest/ });
  await expect(saved).toBeVisible();
  await expect(page.getByRole('button', { name: 'Geavanceerd' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/access-host-edit.png' });

  for (const section of ['', ...SECTIONS.map((x) => `/${x}`)]) {
    await page.goto(`${base}/settings${section}`);
    await expect(page.getByRole('heading', { name: 'Pagina niet gevonden' })).toBeVisible();
  }
  for (const [method, path] of [
    ['GET', '/settings'],
    ['GET', '/staff'],
    ['PUT', '/settings'],
    ['PUT', '/widget-design/draft'],
    ['POST', '/tables'],
  ] as const) {
    expect([path, await direct(page, method, path, method === 'GET' ? undefined : {})]).toEqual([
      path,
      { status: 403, code: 'FORBIDDEN' },
    ]);
  }
  const id = '01a00000-0000-7000-8000-000000000000';
  expect((await direct(page, 'POST', `/reservations/${id}/option`, {})).code).toBe('FORBIDDEN');
  const change = { version: 1, patch: { occasion: 'x' } };
  expect((await direct(page, 'PATCH', `/reservations/${id}`, change)).code).toBe('FORBIDDEN');
});

test('manager: has Management and the advanced options', async ({ page }) => {
  await signIn(page, env.people.manager);
  const menu = page.getByRole('navigation', { name: 'Hoofdmenu' });
  await expect(menu.getByRole('button', { name: /^Beheer/ })).toBeVisible();
  const panel = await book(page, 'Beheerderstest', QUIET);
  await expect(panel.locator('input[type="file"]')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/access-manager-new.png' });
  await panel.getByRole('button', { name: 'Opslaan', exact: true }).click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
  await page.goto(`${base}/reservations?date=${QUIET}&view=list`);
  await page.getByText('Beheerderstest').first().click();
  await page.getByRole('button', { name: 'Geavanceerd' }).click();
  await page.screenshot({ path: 'test-results/access-manager-edit.png' });
  const closed: string[] = [];
  for (const section of SECTIONS) {
    await page.goto(`${base}/settings/${section}`);
    await expect(page.getByRole('heading').first()).toBeVisible();
    if (await page.getByRole('heading', { name: 'Pagina niet gevonden' }).count()) closed.push(section);
  }
  // Only the marketing sender is head office's (AUTHORIZATION-MATRIX, `marketing.settings`).
  expect(closed).toEqual(['mkt']);
  expect((await direct(page, 'GET', '/settings')).status).toBe(200);
  expect((await direct(page, 'GET', '/staff')).status).toBe(200);
});
