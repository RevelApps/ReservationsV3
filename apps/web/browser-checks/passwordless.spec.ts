import { expect, test } from '@playwright/test';

// Presentation-only HTTP doubles. Real verification is covered by email-code.security.test.ts and staff.e2e.ts.
for (const width of [1440, 768, 390, 320]) {
  test(`passwordless login ${width}: stable card, input, errors, loading, language and reduced motion`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/client-config', (route) => route.fulfill({ json: { errorMonitoringDsn: null } }));
    await page.route('**/api/me', (route) =>
      route.fulfill({ status: 401, json: { error: { type: 'auth', code: 'UNAUTHENTICATED', message: 'Sign in' } } }),
    );
    let release: (() => void) | undefined;
    await page.route('**/api/auth/email-code/request', async (route) => {
      expect(route.request().postDataJSON()).toEqual({ email: 'manager@example.nl', remember: true });
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.fulfill({
        status: 202,
        json: {
          challengeId: '0192f0a0-0000-7000-8000-00000000c001',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          resendAt: new Date(Date.now() + 60_000).toISOString(),
        },
      });
    });
    await page.route('**/api/auth/email-code/verify', (route) =>
      route.fulfill({ status: 401, json: { error: { type: 'auth', code: 'CODE_INVALID', message: 'Invalid code' } } }),
    );
    await page.goto('/login');
    await page.evaluate(() => document.fonts.ready);
    const geometry = () =>
      page.locator('.auth-card').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height };
      });
    const inputGeometry = () =>
      page.locator('.login-input-slot input').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height };
      });
    let initial = await geometry();
    await page.screenshot({ path: info.outputPath(`welcome-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: /Inloggen Je hebt/ }).focus();
    await page.keyboard.press('Enter');
    const field = page.getByLabel('E-mailadres');
    await expect(field).toBeFocused();
    if (width < 761) {
      // Phones: the welcome step ends after its two choices (owner 2026-11-26), so
      // it is shorter; it keeps its top and width, and the later steps all match.
      const email = await geometry();
      expect({ x: email.x, y: email.y, width: email.width }).toEqual({
        x: initial.x,
        y: initial.y,
        width: initial.width,
      });
      expect(email.height).toBeGreaterThan(initial.height);
      initial = email;
    }
    expect(await geometry()).toEqual(initial);
    const position = await inputGeometry();
    await field.fill('manager@example.nl');
    await page.getByRole('checkbox').check();
    await page.screenshot({ path: info.outputPath(`email-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Doorgaan met e-mail' }).click();
    await expect(page.getByRole('button', { name: 'Even geduld…' })).toBeDisabled();
    expect(await inputGeometry()).toEqual(position);
    expect(await geometry()).toEqual(initial);
    await expect.poll(() => !!release).toBe(true);
    release!();
    const code = page.getByLabel('Code van 6 cijfers');
    await expect(code).toBeFocused();
    // guestit. one (OS-003): from 761 px the form slides to the other half for the code step, on the same
    // line and with the same size; on a phone it stays where it was.
    const codePosition = width >= 761 ? { ...position, x: (await inputGeometry()).x } : position;
    if (width >= 761) expect(codePosition.x).toBeGreaterThan(position.x);
    expect(await inputGeometry()).toEqual(codePosition);
    expect(await geometry()).toEqual(initial);
    await code.fill('123456');
    await page.getByRole('button', { name: 'Inloggen met code' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(code).toHaveValue('');
    expect(await inputGeometry()).toEqual(codePosition);
    expect(await geometry()).toEqual(initial);
    await page.screenshot({ path: info.outputPath(`code-error-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await expect(page.getByLabel('6-digit code')).toBeVisible();
    expect(await inputGeometry()).toEqual(codePosition);
    expect(await geometry()).toEqual(initial);
    expect(
      await page
        .locator('.login-orbit')
        .first()
        .evaluate((el) => getComputedStyle(el).animationName),
    ).toBe('none');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

// The registration form fits the height of a desktop or tablet screen (register DR-131); a phone scrolls.
for (const [width, height, fits] of [
  [1920, 950, true],
  [1720, 847, true],
  [1440, 700, true],
  [1280, 600, true],
  [1133, 674, true],
  [1024, 690, true],
  [820, 1110, true],
  [768, 950, true],
  [744, 1060, true],
  [390, 740, false],
] as const) {
  test(`registration ${width} × ${height}: ${fits ? 'the whole form fits' : 'nothing sticks out'}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.route('**/api/client-config', (route) => route.fulfill({ json: { errorMonitoringDsn: null } }));
    await page.route('**/api/me', (route) =>
      route.fulfill({ status: 401, json: { error: { type: 'auth', code: 'UNAUTHENTICATED', message: 'Sign in' } } }),
    );
    await page.route('**/api/onboarding/settings', (route) =>
      route.fulfill({ json: { captcha: { provider: 'unconfigured' }, countries: ['NL', 'BE', 'DE', 'GB', 'FR'] } }),
    );
    await page.goto('/signup');
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByLabel('Naam van het restaurant')).toBeVisible();
    for (const [lang, name] of [
      ['nl', 'Registreren'],
      ['en', 'Register'],
    ] as const) {
      await page.locator(`button[lang="${lang}"]`).click();
      const submit = page.getByRole('button', { name, exact: true });
      await expect(submit).toBeVisible();
      const over = await page.evaluate(() => {
        const s = document.scrollingElement!;
        return { x: s.scrollWidth - innerWidth, y: s.scrollHeight - innerHeight };
      });
      expect(over.x).toBeLessThanOrEqual(0);
      if (!fits) continue;
      expect(over.y).toBeLessThanOrEqual(0);
      await expect(submit).toBeInViewport({ ratio: 1 });
      const [link, languages] = await Promise.all([
        page.locator('.auth-links a').boundingBox(),
        page.locator('.auth-languages .seg').boundingBox(),
      ]);
      const apart =
        link!.x + link!.width <= languages!.x ||
        link!.y + link!.height <= languages!.y ||
        languages!.y + languages!.height <= link!.y;
      expect(apart).toBe(true);
    }
  });
}
