import { writeFileSync } from 'node:fs';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { chooseLanguage, signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// FEAT-018 AC-1: the screen audit. Every staff screen, the guest booking page and
// the sign-in page, at every supported size, in all four languages, against the
// real api and the demo data. A finding is any of (item 5, item 6):
// - a script error;
// - the page scrolls sideways;
// - something sticks out of the screen outside an intentional scroll area;
// - a table wider than its container without a scroll area of its own;
// - a clipped label on a button, tab or menu entry;
// - on a very wide screen, the workspace stopping short of the right edge (FEAT-024, DR-161 ak:
//   the full width with the page margin; the 1680 px cap of DR-149 e is withdrawn).
// The product's own audit; the prototype's tests/audit.js only showed the checks.

const env = readEnvironment();

/** FEAT-018 item 4: phones (FEAT-017), iPads both ways, 4:3, laptops, 15", 21" and 24". */
const SIZES = [
  [320, 640],
  [390, 844],
  [430, 932],
  [1133, 744],
  [744, 1133],
  [1080, 810],
  [810, 1080],
  [1180, 820],
  [820, 1180],
  [1024, 768],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1512, 982],
  [1920, 1080],
  [1920, 1200],
  [2560, 1440],
] as const;

const LANGUAGES = ['Nederlands', 'English', 'Deutsch', 'Français'] as const;

/**
 * Truncation by design, each with the whole text elsewhere: the location name in
 * the top bar (the location menu lists it), a guest name in a time-grid block
 * (its width is the booking's duration; the panel shows it), and the date on a
 * phone (DR-70).
 */
const DESIGNED_TRUNCATION = '.g1s-chooser, .mx-blk, .datebox';

/** Areas that scroll sideways on purpose (FEAT-011): time grid, figure tables, filters. */
const SCROLL_AREAS = '.mx-wrap, .zoneseg, .bars, .reporttable, .hqweek';

interface Finding {
  kind: string;
  what: string;
}

async function findings(page: Page, wide: boolean): Promise<Finding[]> {
  return page.evaluate(
    ({ designed, scrollAreas, wide }) => {
      const out: { kind: string; what: string }[] = [];
      const root = document.documentElement;
      const vw = root.clientWidth;
      const name = (el: Element) =>
        `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList]
          .slice(0, 2)
          .map((c) => `.${c}`)
          .join('')} "${(el.textContent ?? '').trim().slice(0, 30)}"`;
      const shown = (el: Element) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
        return !el.closest('[aria-hidden="true"], [inert]');
      };
      // Only the outermost element of a problem is reported (its children follow it), at most 25 per kind.
      const reported = new Set<Element>();
      const add = (kind: string, el: Element | null, what: string) => {
        if (el) {
          for (let a = el.parentElement; a; a = a.parentElement) if (reported.has(a)) return reported.add(el);
          reported.add(el);
        }
        if (out.filter((f) => f.kind === kind).length < 25) out.push({ kind, what });
      };
      /** Inside a box that scrolls sideways on purpose, or one that clips it on purpose (screen-reader text). */
      const contained = (el: Element) => {
        if (el.closest(scrollAreas)) return true;
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
          if (a.matches('.work-main, .workspace, .work, .cms-body, .shell')) continue;
          const style = getComputedStyle(a);
          if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clipPath === 'inset(50%)') return true;
          if (['auto', 'scroll'].includes(style.overflowX)) return true;
        }
        return false;
      };

      if (root.scrollWidth > vw + 1) out.push({ kind: 'page scrolls sideways', what: `${root.scrollWidth} > ${vw}` });

      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if ((r.right <= vw + 1 && r.left >= -1) || !shown(el)) continue;
        if (el.parentElement && reported.has(el.parentElement)) reported.add(el);
        else if (!contained(el)) add('sticks out', el, name(el));
      }

      for (const table of document.querySelectorAll('table')) {
        if (!shown(table) || contained(table)) continue;
        const parent = table.parentElement!;
        if (table.getBoundingClientRect().width > parent.clientWidth + 1)
          add('table wider than its container', null, name(table));
      }

      const labels = document.querySelectorAll(
        'button, [role="button"], [role="tab"], [role^="menuitem"], a.g1s-row, a.g1s-tile, .btn-primary, .btn-secondary, button *, a.g1s-row *',
      );
      for (const el of labels) {
        if (!shown(el) || el.closest(designed)) continue;
        const style = getComputedStyle(el);
        const clips = style.overflowX !== 'visible' || style.textOverflow === 'ellipsis';
        if (clips && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) add('clipped label', null, name(el));
      }

      if (wide) {
        const main = document.querySelector('main');
        const gap = main ? document.documentElement.clientWidth - main.getBoundingClientRect().right : 0;
        if (main && gap > 32)
          out.push({
            kind: 'stops short of the right edge',
            what: `main leaves ${Math.round(gap)} px`,
          });
      }
      return out;
    },
    { designed: DESIGNED_TRUNCATION, scrollAreas: SCROLL_AREAS, wide },
  );
}

/** The page is settled: requests done, no loading state left. */
async function settled(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

/** Runs every size over the open page; the layout follows each resize as on a real device. */
async function auditSizes(page: Page, screen: string, language: string, all: string[]) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    for (const f of await findings(page, width >= 1920))
      all.push(`${language} ${width}×${height} ${screen}: ${f.kind}: ${f.what}`);
  }
}

/** Every page the workspace menu offers this user, plus the list view of the day and the Log tab. */
async function staffScreens(page: Page): Promise<string[]> {
  const base = `/l/${env.locations.utrecht}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/reservations`);
  await settled(page);
  // The list view of the day, and Reports → Log (FEAT-016), a tab of a page the rail opens.
  const screens = new Set<string>([`${base}/reservations`, `${base}/reservations?view=list`, `${base}/reports/log`]);
  // OS-002: the panel's direct destinations, then every group's destinations in its popover (compact panel).
  const panel = page.locator('nav.g1s-panel');
  for (const tile of await panel.locator('a.g1s-tile').all()) screens.add((await tile.getAttribute('href'))!);
  const groups = panel.locator('button.g1s-tile[aria-haspopup]');
  for (let i = 0; i < (await groups.count()); i++) {
    const group = groups.nth(i);
    await group.click();
    await expect(group).toHaveAttribute('aria-expanded', 'true');
    const popover = page.getByRole('group', { name: (await group.getAttribute('aria-label'))! }).first();
    await expect(popover.locator('a.g1s-child').first()).toBeVisible();
    for (const link of await popover.locator('a.g1s-child').all()) screens.add((await link.getAttribute('href'))!);
    await page.keyboard.press('Escape');
  }
  return [...screens];
}

function report(all: string[]) {
  // One line per finding, so the CI log says what to fix; the whole list is attached to the result.
  if (all.length) writeFileSync(test.info().outputPath('findings.txt'), all.join('\n'));
  expect(all, all.slice(0, 40).join('\n')).toEqual([]);
}

async function guestContext(browser: Browser) {
  const context = await browser.newContext({
    locale: 'nl-NL',
    extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.180' },
  });
  return context.newPage();
}

for (const language of LANGUAGES) {
  test(`screen audit, staff screens in ${language}`, async ({ page }) => {
    test.setTimeout(20 * 60_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await signIn(page, env.people.admin);
    const screens = await staffScreens(page);
    expect(screens.length).toBeGreaterThan(15);
    test
      .info()
      .annotations.push({ type: 'audited', description: `${screens.length} staff screens × ${SIZES.length} sizes` });
    const all: string[] = [];
    try {
      if (language !== 'Nederlands') {
        const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/locale'));
        await chooseLanguage(page, language);
        await saved;
      }
      for (const screen of screens) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(screen);
        await settled(page);
        await auditSizes(page, screen.replace(/^\/l\/[^/]+/, ''), language, all);
      }
    } finally {
      // The admin is shared with the other specs, which expect Dutch.
      if (language !== 'Nederlands') {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`/l/${env.locations.utrecht}/account`);
        await chooseLanguage(page, 'Nederlands');
      }
    }
    for (const error of errors) all.push(`${language}: script error: ${error}`);
    report(all);
  });

  test(`screen audit, booking and sign-in pages in ${language}`, async ({ browser }) => {
    test.setTimeout(5 * 60_000);
    const [row] = await sql<{ public_slug: string }>(env.ownerUrl, 'SELECT public_slug FROM location WHERE id = $1', [
      env.locations.utrecht,
    ]);
    const page = await guestContext(browser);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const all: string[] = [];
    for (const screen of [`/book/${row!.public_slug}`, '/login']) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(screen);
      await settled(page);
      await chooseLanguage(page, language);
      await settled(page);
      await auditSizes(page, screen.startsWith('/book') ? '/book' : screen, language, all);
    }
    for (const error of errors) all.push(`${language}: script error: ${error}`);
    await page.context().close();
    report(all);
  });
}
