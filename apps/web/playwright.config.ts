import { defineConfig, devices } from '@playwright/test';

// End-to-end tests (block B16): the built web app in preview mode, proxying
// /api to the built api on a throwaway database (e2e/support/environment.ts).
const API_PORT = Number(process.env.E2E_API_PORT ?? 3100);

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  // One api and one database for the run; tests use their own people and contexts, but run one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['junit', { outputFile: 'test-results/e2e-junit.xml' }]] : 'list',
  globalSetup: './e2e/support/global-setup.ts',
  globalTeardown: './e2e/support/global-teardown.ts',
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], locale: 'nl-NL', viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: 'npm run build && npm run preview',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: { API_PROXY_TARGET: `http://localhost:${API_PORT}` },
  },
});
