#!/usr/bin/env node
// The end-to-end suite once per browser (block B26; TEST-STRATEGY.md §
// Browsers and devices): each run has its own throwaway database. Usage:
//   node scripts/e2e-browsers.mjs [chromium,firefox,webkit,chrome,msedge]
// Default: chromium, firefox and webkit, plus chrome and msedge when installed
// on this machine. Prints one summary line per browser; exits 1 if any failed.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const BRANDED = {
  chrome: [
    '/Applications/Google Chrome.app',
    '/opt/google/chrome/chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ],
  msedge: [
    '/Applications/Microsoft Edge.app',
    '/opt/microsoft/msedge/msedge',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ],
};

const requested = process.argv[2]
  ?.split(',')
  .map((name) => name.trim())
  .filter(Boolean);
const browsers = requested ?? [
  'chromium',
  'firefox',
  'webkit',
  ...Object.entries(BRANDED)
    .filter(([, paths]) => paths.some((path) => existsSync(path)))
    .map(([name]) => name),
];
const missing = requested ? [] : Object.keys(BRANDED).filter((name) => !browsers.includes(name));

const results = [];
for (const browser of browsers) {
  console.log(`\n=== end-to-end suite on ${browser} ===`);
  const run = spawnSync('node', ['scripts/run-suite.mjs', 'e2e'], {
    stdio: 'inherit',
    env: { ...process.env, E2E_BROWSERS: browser },
  });
  results.push([browser, run.status === 0 ? 'PASS' : 'FAIL']);
}
console.log('\nBrowsers:');
for (const [browser, outcome] of results) console.log(`  ${outcome}  ${browser}`);
for (const browser of missing) console.log(`  NOT RUN  ${browser} (not installed on this machine)`);
process.exit(results.some(([, outcome]) => outcome === 'FAIL') ? 1 : 0);
