import { defineConfig, devices } from '@playwright/test';

/**
 * DEMO ONLY — the smoke check of the clickable gift card preview (FEAT-025).
 * It starts the preview server itself (or reuses one already on its port;
 * PREVIEW_DEMO_PORT, default 4190):
 *
 *   npm -w @guestit/web exec -- playwright test -c preview-demo/playwright.config.ts
 */
const PORT = Number(process.env.PREVIEW_DEMO_PORT ?? 4190);

export default defineConfig({
  testDir: '.',
  testMatch: 'smoke.spec.ts',
  outputDir: '../test-results/preview-demo/artifacts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'nl-NL',
    timezoneId: 'Europe/Amsterdam',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx vite --config vite.preview-demo.config.ts --host 127.0.0.1 --port ${PORT} --strictPort`,
    cwd: '..',
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
