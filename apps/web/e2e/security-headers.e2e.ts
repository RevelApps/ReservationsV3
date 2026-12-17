import { expect, type Page, test } from '@playwright/test';
import { signIn } from './support/actions';
import { readEnvironment, sql } from './support/environment';

// Block B26 (SECURITY-PLAN.md § API security; register DR-108): the pages are
// served under the production security headers (the preview server reads the
// web image's nginx include), and the main screens of the staff app and the
// public booking page run under the Content-Security-Policy without a single
// violation — no inline script or style, no request to another origin.

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;

/** Collects every CSP violation the page reports, from before its first script runs. */
async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __cspViolations: string[] }).__cspViolations = seen;
    document.addEventListener('securitypolicyviolation', (event) =>
      seen.push(`${event.violatedDirective} ${event.blockedURI} ${event.sourceFile}:${event.lineNumber}`),
    );
  });
  const console: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) console.push(message.text());
  });
  return async () => [
    ...(await page.evaluate(() => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [])),
    ...console,
  ];
}

test('the staff app answers with the security headers, and nothing may frame it (DR-108)', async ({ page }) => {
  const response = await page.goto('/');
  const headers = response!.headers();
  expect(headers['content-security-policy']).toContain("default-src 'self'");
  expect(headers['content-security-policy']).toContain("script-src 'self'");
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).not.toContain('unsafe-inline');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['strict-transport-security']).toContain('max-age=31536000');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  // The staff app may use the camera for the voucher QR scan (FEAT-025; DR-171 f); nothing else.
  expect(headers['permissions-policy']).toContain('camera=(self)');
  expect(headers['permissions-policy']).toContain('microphone=()');
});

test('the main staff screens run under the policy without a violation', async ({ page }) => {
  const violations = await watchViolations(page);
  await signIn(page, env.people.manager);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
  const base = `/l/${UTRECHT}`;
  for (const [path, ready] of [
    [`${base}/reservations?date=${env.dates.flow}`, page.locator('#day-title')],
    [`${base}/reservations?date=${env.dates.flow}&view=matrix`, page.locator('#day-title')],
    [`${base}/assign`, page.getByRole('heading', { level: 1 })],
    [`${base}/floor`, page.getByRole('heading', { level: 1 })],
    [`${base}/waitlist`, page.getByRole('heading', { level: 1 })],
    [`${base}/reports`, page.getByRole('heading', { level: 1 })],
    [`${base}/settings/general`, page.getByRole('heading', { level: 1 })],
    [`${base}/account`, page.getByRole('heading', { level: 1 })],
  ] as const) {
    await page.goto(path);
    await expect(ready.first()).toBeVisible();
  }
  expect(await violations()).toEqual([]);
});

test('the public booking page runs under the policy without a violation, and nothing may frame it', async ({
  browser,
}) => {
  const [location] = await sql<{ public_slug: string }>(
    env.ownerUrl,
    'SELECT public_slug FROM location WHERE id = $1',
    [UTRECHT],
  );
  const context = await browser.newContext({
    locale: 'nl-NL',
    extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.226' },
  });
  const page = await context.newPage();
  const violations = await watchViolations(page);
  const response = await page.goto(`/book/${location!.public_slug}`);
  expect(response!.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(response!.headers()['permissions-policy']).toContain('camera=()');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  expect(await violations()).toEqual([]);
  await context.close();
});
