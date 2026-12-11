import { defineConfig, devices } from '@playwright/test';

/**
 * DEMO ONLY — the smoke check of the clickable gift card preview (FEAT-025).
 * It starts the preview server itself (or reuses one already on port 4190):
 *
 *   npm -w @guestit/web exec -- playwright test -c preview-demo/playwright.config.ts
 */
export default defineConfig({
  testDir: '.',
  testMatch: 'smoke.spec.ts',
  outputDir: '../test-results/preview-demo/artifacts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4190',
    locale: 'nl-NL',
    timezoneId: 'Europe/Amsterdam',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npx vite --config vite.preview-demo.config.ts --host 127.0.0.1 --port 4190 --strictPort',
    cwd: '..',
    url: 'http://127.0.0.1:4190/',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
