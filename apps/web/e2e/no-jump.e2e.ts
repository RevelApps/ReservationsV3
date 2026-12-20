import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { chooseLanguage, signIn } from './support/actions';
import { readEnvironment } from './support/environment';

// The product owner (20-12-2026) asked to check everything for this kind of jumping. Stepping through days, weeks
// and months with ‹ › never moves a control: per page, language and width, every control of the bar keeps its
// x, y and width (at most 1 px), and the date label is never clipped. Stepping starts on 28-12-2026, so the
// steps cross into the next year (a year is then added to the short date).

const env = readEnvironment();
const LANGUAGES = ['Nederlands', 'English', 'Deutsch', 'Français'] as const;
const WIDTHS = [
  [1440, 900],
  [1133, 744],
  [390, 844],
  // the smallest phone (screen audit, next3): the date box keeps its width and the plus stays beside it
  [320, 640],
] as const;
const START = '2026-12-28';
const DAY_PAGES = ['reservations', 'today', 'floor', 'waitlist', 'hq'] as const;
const NAV = '.dayhead-bar .datenav, .todaydate, .pb-date, .screenhead .datenav, .datenav';

interface Box {
  key: string;
  x: number;
  y: number;
  w: number;
  /** a control named by itself (a select, an aria-label, the date label): it must never disappear */
  fixed: boolean;
}
interface Snap {
  label: string;
  boxes: Box[];
  clipped: boolean;
}

/** Every control of the bar that holds the date navigation, outside the date label itself. */
async function snap(page: Page): Promise<Snap | null> {
  return page.evaluate((navSelector) => {
    const nav = [...document.querySelectorAll<HTMLElement>(navSelector)].find((n) => n.getClientRects().length > 0);
    if (!nav) return null;
    const bar = nav.closest<HTMLElement>('.planhead, .screenhead, .todayhead, .pb-head') ?? nav.parentElement!;
    const label = nav.querySelector<HTMLElement>('.datebox');
    const seen = new Map<string, number>();
    const boxes = [...bar.querySelectorAll<HTMLElement>('button, a, select, input:not([type=date]), .datebox')]
      .filter((el) => el.getClientRects().length > 0 && !(label && label !== el && label.contains(el)))
      .map((el) => {
        const r = el.getBoundingClientRect();
        const base =
          el === label
            ? 'datebox'
            : el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 24) || el.className;
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        return {
          key: `${base}#${n}`,
          x: Math.round(r.x * 10) / 10,
          y: Math.round(r.y * 10) / 10,
          w: Math.round(r.width * 10) / 10,
          fixed: el === label || el.tagName === 'SELECT' || el.hasAttribute('aria-label'),
        };
      });
    const text = label?.querySelector<HTMLElement>('time, span[aria-live]') ?? label;
    const clipped =
      !!text &&
      [text, ...text.querySelectorAll<HTMLElement>('*')].some(
        // a screen-reader-only text (1 px, clipped on purpose) is not clipped for the eye
        (el) => el.getClientRects().length > 0 && el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1,
      );
    return { label: (label?.innerText ?? '').replace(/\s+/g, ' ').trim(), boxes, clipped };
  }, NAV);
}

/** Waits until the page is still: data loaded (zones, counts) and two measurements 250 ms apart agree. */
async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  let last = '';
  for (let i = 0; i < 20; i++) {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const now = JSON.stringify(await snap(page));
    if (now === last) return;
    last = now;
    await page.waitForTimeout(250);
  }
}

const MORE = '.dayhead-bar .filterwrap > button[aria-expanded]';

/**
 * The next-button of the navigation (the first button after the date label, not "add guest" at the end). Returns
 * the bar as it stands while the new day still loads (Codex 740360c6: a control must not vanish then either).
 * With `reopen`, Meer opties is opened again after the step (the date button closes it), so its chips are measured.
 */
async function step(page: Page, before: string, reopen = false): Promise<Snap | null> {
  const nav = page.locator(NAV).filter({ visible: true }).first();
  await nav.locator('.datebox ~ button').first().click();
  await expect.poll(async () => ((await snap(page))?.label ?? before) !== before, { timeout: 5000 }).toBe(true);
  const loading = reopen ? null : await snap(page);
  if (reopen && (await page.locator(MORE).getAttribute('aria-expanded')) !== 'true') await page.locator(MORE).click();
  await settle(page);
  if (reopen) await expect(page.locator('.filtermenu')).toBeVisible();
  return loading;
}

/** `presence`: also flag a named control that is gone (not across a period change, where "Vorige dag" is renamed
    "Vorige week"). */
function compare(where: string, first: Snap, now: Snap, out: string[], presence = true) {
  if (now.clipped) out.push(`${where}: label clipped "${now.label}"`);
  for (const a of first.boxes)
    if (presence && a.fixed && !now.boxes.some((b) => b.key === a.key))
      out.push(`${where}: ${a.key} disappeared ("${first.label}" → "${now.label}")`);
  for (const b of now.boxes) {
    const a = first.boxes.find((f) => f.key === b.key);
    if (!a) continue;
    const moved = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w));
    if (moved > 1) out.push(`${where}: ${b.key} moved ${moved.toFixed(1)} px ("${first.label}" → "${now.label}")`);
  }
}

async function walk(page: Page, where: string, steps: number, out: string[], reopen = false) {
  await settle(page);
  const first = await snap(page);
  if (!first) {
    out.push(`${where}: no date navigation`);
    return;
  }
  if (first.clipped) out.push(`${where}: label clipped "${first.label}"`);
  let label = first.label;
  for (let i = 0; i < steps; i++) {
    const loading = await step(page, label, reopen);
    if (loading) {
      // while the day loads only presence counts: the counts in the chips may still be empty
      for (const a of first.boxes)
        if (a.fixed && !loading.boxes.some((b) => b.key === a.key))
          out.push(`${where} loading: ${a.key} disappeared ("${first.label}" → "${loading.label}")`);
    }
    const now = (await snap(page))!;
    compare(where, first, now, out);
    label = now.label;
  }
}

for (const language of LANGUAGES) {
  test(`nothing jumps when stepping through dates in ${language}`, async ({ page }) => {
    test.setTimeout(900_000);
    // A new day's floor answers late, so the bar is also measured while that day loads (Codex 740360c6).
    await page.route(/\/locations\/[^/]+\/floor(\?|$)/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.fallback();
    });
    await signIn(page, env.people.admin);
    const base = `/l/${env.locations.utrecht}`;
    await page.goto(`${base}/reservations`);
    await chooseLanguage(page, language);
    const out: string[] = [];
    try {
      for (const [width, height] of WIDTHS) {
        await page.setViewportSize({ width, height });
        for (const screen of DAY_PAGES) {
          await page.goto(`${base}/${screen}?date=${START}`);
          await page.locator(NAV).filter({ visible: true }).first().waitFor();
          await walk(page, `${language} ${width} ${screen} day`, 8, out);
        }
        if (width >= 900) {
          // Day, week and month share one width (product owner 20-12: choosing Week moved the bar).
          await page.goto(`${base}/reservations?date=${START}`);
          await page.locator(NAV).filter({ visible: true }).first().waitFor();
          await settle(page);
          const day = (await snap(page))!;
          // OS-002 § 8.2: one row of 55 px at 1133 in Dutch. Longer languages (German, French) may wrap by whole
          // groups by design; in every language the height never changes with the period.
          const barHeight = async () => Math.round((await page.locator('.dayhead-bar').boundingBox())!.height);
          const height = await barHeight();
          if (language === 'Nederlands' && height > 60)
            out.push(`${language} ${width} reservations: toolbar ${height} px high`);
          for (const period of ['week', 'month', 'day'] as const) {
            await page.locator('.periodselect select').selectOption(period);
            await settle(page);
            const now = (await snap(page))!;
            compare(`${language} ${width} reservations day→${period}`, day, now, out, false);
            if ((await barHeight()) !== height)
              out.push(`${language} ${width} reservations ${period}: toolbar ${height} → ${await barHeight()} px high`);
          }
          await page.locator('.periodselect select').selectOption('month');
          await walk(page, `${language} ${width} reservations month`, 13, out);
          await page.locator('.periodselect select').selectOption('week');
          await walk(page, `${language} ${width} reservations week`, 6, out);
          // the chips in Meer opties carry the day's counts: stepping days with the menu open moves no chip
          await page.goto(`${base}/reservations?date=2026-12-18`);
          await page.locator(NAV).filter({ visible: true }).first().waitFor();
          // open the menu once the day is loaded (the zone choice is there; the floor answers 700 ms late here, and
          // networkidle does not wait for it); on a first visit no zones are known yet
          await page.locator('.dayhead-bar .zoneselect').waitFor();
          await settle(page);
          await page.locator(MORE).click();
          await expect(page.locator('.filtermenu')).toBeVisible();
          await walk(page, `${language} ${width} reservations more options`, 8, out, true);
        }
      }
    } finally {
      mkdirSync('test-results', { recursive: true });
      writeFileSync(`test-results/no-jump-${language}.txt`, out.join('\n') + '\n');
    }
    expect(out, out.join('\n')).toEqual([]);
  });
}
