import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment } from './support/environment';

// OS-002 end to end: Book in the guestit. one shell (the product owner's navigation design of 20-12-2026), against the real api.
// Every group of the menu opens, names its destinations and gives the focus back; targets are at least 44 px.
// With AXE_PATH set (a local axe-core build, not a dependency of the app) axe also checks the shell per group.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const GROUPS = ['Planning', 'Gasten', 'Inzichten', 'Beheer'];

async function axeViolations(page: Page): Promise<string[]> {
  if (!process.env.AXE_PATH) return [];
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ path: process.env.AXE_PATH });
  return page.evaluate(async () => {
    const result = await (
      window as unknown as {
        axe: {
          run: (c: unknown, o: unknown) => Promise<{ violations: { id: string; impact: string; nodes: unknown[] }[] }>;
        };
      }
    ).axe.run(
      { include: [['.g1s-top'], ['nav.g1s-panel'], ['.g1s-popover']] },
      { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } },
    );
    return result.violations.map((v) => `${v.impact} ${v.id} (${v.nodes.length})`);
  });
}

async function targetsAtLeast44(page: Page, selector: string) {
  const boxes = await page
    .locator(selector)
    .evaluateAll((els) =>
      els.map((el) => [el.getAttribute('aria-label') ?? el.textContent, el.getBoundingClientRect().toJSON()]),
    );
  for (const [name, box] of boxes as [string, DOMRect][]) {
    expect(box.height, `${name} height`).toBeGreaterThanOrEqual(44);
    expect(box.width, `${name} width`).toBeGreaterThanOrEqual(44);
  }
}

// axe-core is injected as a script; the app's CSP blocks inline scripts, so only this spec bypasses it.
test.use({ bypassCSP: true });

test('the menu: every group opens, names its destinations, gives the focus back; one screenshot per group (OS-002)', async ({
  page,
}) => {
  await signIn(page, env.people.admin);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/l/${UTRECHT}/reservations`);
  const nav = page.getByRole('navigation', { name: 'Hoofdmenu' });
  await expect(nav).toBeVisible();
  const violations: string[] = [];

  // Vandaag is a destination of its own.
  await expect(nav.getByRole('link', { name: 'Vandaag' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('os-002-1-vandaag.png') });
  violations.push(...(await axeViolations(page)).map((v) => `Vandaag: ${v}`));
  await targetsAtLeast44(page, 'nav.g1s-panel .g1s-tile');

  for (const [index, name] of GROUPS.entries()) {
    const button = nav.getByRole('button', { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    const group = page.getByRole('group', { name, exact: true }).first();
    const links = group.getByRole('link');
    expect(await links.count(), `${name} has destinations`).toBeGreaterThan(0);
    // guestit-one 1.4.14: opening a group goes to its first page (Planning is the current group: Boekingen stays).
    await expect(page).toHaveURL(new RegExp(`${await links.first().getAttribute('href')}$`));
    for (const label of await links.allTextContents())
      expect(label.trim(), `${name}: a destination without a name`).not.toBe('');
    await targetsAtLeast44(page, '.g1s-popover a.g1s-child');
    await page.screenshot({ path: test.info().outputPath(`os-002-${index + 2}-${name.toLowerCase()}.png`) });
    violations.push(...(await axeViolations(page)).map((v) => `${name}: ${v}`));
    await page.keyboard.press('Escape');
    await expect(group).toHaveCount(0);
    await expect(button).toBeFocused();
  }

  // The tree: expanded, the current group (Planning) opens itself. The groups above left us on Beheer's first page.
  await page.goto(`/l/${UTRECHT}/reservations`);
  await page.getByRole('button', { name: 'Menu uitklappen' }).click();
  await expect(page.getByRole('button', { name: 'Menu inklappen' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Boekingen' })).toHaveAttribute('aria-current', 'page');
  await page.screenshot({ path: test.info().outputPath('os-002-6-uitgeklapt.png') });
  violations.push(...(await axeViolations(page)).map((v) => `uitgeklapt: ${v}`));
  await page.getByRole('button', { name: 'Menu inklappen' }).click();

  expect(violations, violations.join('\n')).toEqual([]);
});
