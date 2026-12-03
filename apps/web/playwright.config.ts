import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// End-to-end tests (block B16): the built web app in preview mode, proxying
// /api to the built api on a throwaway database (e2e/support/environment.ts).
const API_PORT = Number(process.env.E2E_API_PORT ?? 3100);

// Browsers (block B26; TEST-STRATEGY.md § Browsers and devices): Chromium in
// every pull request; the release run (`npm run test:e2e:browsers`) runs the
// suite once per browser — E2E_BROWSERS=firefox, webkit (Safari's engine),
// chrome or msedge (the installed branded browsers). One browser per run: the
// specs share one throwaway database per run, so a second browser in the same
// run would book into the first one's seats.
const desktop = { locale: 'nl-NL', viewport: { width: 1440, height: 900 } };
const BROWSERS = {
  chromium: { ...devices['Desktop Chrome'], ...desktop },
  firefox: { ...devices['Desktop Firefox'], ...desktop },
  webkit: { ...devices['Desktop Safari'], ...desktop },
  chrome: { ...devices['Desktop Chrome'], channel: 'chrome', ...desktop },
  msedge: { ...devices['Desktop Edge'], channel: 'msedge', ...desktop },
} as const;
type BrowserName = keyof typeof BROWSERS;
const chosen = (process.env.E2E_BROWSERS ?? 'chromium')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);
for (const name of chosen) {
  if (!(name in BROWSERS))
    throw new Error(`E2E_BROWSERS: unknown browser "${name}" (${Object.keys(BROWSERS).join(', ')})`);
}
if (chosen.length !== 1) throw new Error('E2E_BROWSERS: one browser per run (npm run test:e2e:browsers runs them all)');

// HTTPS (block B26): the session cookies are `__Host-` and Secure. Chromium
// and Firefox accept Secure cookies on http://localhost; WebKit does not, as
// Safari would not on plain HTTP. So WebKit (or E2E_HTTPS=1) runs the preview
// over HTTPS with a throwaway self-signed certificate — the cookies stay as in
// production. The setting reaches global setup and the workers through the
// environment (e2e/support/environment.ts reads E2E_HTTPS).
if (chosen[0] === 'webkit') process.env.E2E_HTTPS = '1';
const HTTPS = process.env.E2E_HTTPS === '1';
if (HTTPS && !process.env.E2E_TLS_CERT) {
  const dir = join(tmpdir(), 'guestit-e2e-tls');
  mkdirSync(dir, { recursive: true });
  const [key, cert] = [join(dir, 'localhost.key'), join(dir, 'localhost.crt')];
  if (!existsSync(cert)) {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '30',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost',
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { stdio: 'ignore' },
    );
  }
  process.env.E2E_TLS_KEY = key;
  process.env.E2E_TLS_CERT = cert;
}
// E2E_WEB_PORT moves the preview off 4173 when another app on the machine holds it.
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 4173);
const BASE_URL = `${HTTPS ? 'https' : 'http'}://localhost:${WEB_PORT}`;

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
  use: { baseURL: BASE_URL, trace: 'retain-on-failure', ignoreHTTPSErrors: HTTPS },
  projects: (chosen as BrowserName[]).map((name) => ({ name, use: BROWSERS[name] })),
  webServer: {
    command: `npm run build && npm run preview -- --port ${WEB_PORT}`,
    url: BASE_URL,
    ignoreHTTPSErrors: HTTPS,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      API_PROXY_TARGET: `http://localhost:${API_PORT}`,
      ...(HTTPS ? { E2E_TLS_KEY: process.env.E2E_TLS_KEY!, E2E_TLS_CERT: process.env.E2E_TLS_CERT! } : {}),
    },
  },
});
