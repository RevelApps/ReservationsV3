import { defineConfig } from '@playwright/test';

// Presentation checks with explicit synthetic HTTP fixtures. These supplement,
// and do not replace, the real API/database suite in playwright.config.ts.
export default defineConfig({
  testDir: './browser-checks',
  testMatch: '**/*.spec.ts',
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  outputDir: 'test-results/cms-ui',
  use: {
    baseURL: 'http://127.0.0.1:4183',
    locale: 'nl-NL',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
  },
  webServer: {
    // The built app by default; UI_CHECK_SERVER=dev runs the same checks on the dev server (register DR-122).
    command:
      process.env.UI_CHECK_SERVER === 'dev'
        ? 'npm run dev -- --host 127.0.0.1 --port 4183 --strictPort'
        : 'npm run build && npm run preview -- --host 127.0.0.1 --port 4183 --strictPort',
    url: 'http://127.0.0.1:4183',
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
