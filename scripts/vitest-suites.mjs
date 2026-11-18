// Shared suite selection for every workspace's vitest.config.ts.
// A test file belongs to a suite by its suffix (docs/testing/TEST-STRATEGY.md):
//   *.test.ts(x)                     unit
//   *.<suite>.test.ts(x)             integration, contract, concurrency, security,
//                                    tenant-isolation, migration, performance
// End-to-end tests are Playwright files (*.e2e.ts) and never run under Vitest.

export const VITEST_SUITES = [
  'unit',
  'integration',
  'contract',
  'concurrency',
  'security',
  'tenant-isolation',
  'migration',
  'performance',
];

const SUFFIXED = VITEST_SUITES.filter((s) => s !== 'unit');

export function currentSuite() {
  const suite = process.env.TEST_SUITE ?? 'unit';
  if (!VITEST_SUITES.includes(suite)) {
    throw new Error(`Unknown Vitest suite "${suite}". Known: ${VITEST_SUITES.join(', ')}`);
  }
  return suite;
}

/** Include globs for the current suite, relative to the workspace. */
export function suiteInclude(root = 'src', suite = currentSuite()) {
  if (suite === 'unit') return [`${root}/**/*.test.{ts,tsx}`, `test/**/*.test.{ts,tsx}`];
  return [`${root}/**/*.${suite}.test.{ts,tsx}`, `test/**/*.${suite}.test.{ts,tsx}`];
}

/** Exclude globs: unit excludes every suffixed suite. */
export function suiteExclude(suite = currentSuite()) {
  const base = ['**/node_modules/**', '**/dist/**', '**/*.e2e.ts'];
  if (suite !== 'unit') return base;
  return [...base, ...SUFFIXED.map((s) => `**/*.${s}.test.{ts,tsx}`)];
}

/** True when a file name belongs to the given suite (used by run-suite.mjs). */
export function fileInSuite(name, suite) {
  if (suite === 'e2e') return /\.e2e\.ts$/.test(name);
  if (!/\.test\.tsx?$/.test(name)) return false;
  const tagged = SUFFIXED.find((s) => name.endsWith(`.${s}.test.ts`) || name.endsWith(`.${s}.test.tsx`));
  return suite === 'unit' ? !tagged : tagged === suite;
}

/**
 * Whether the suite's test files may run in parallel. The performance suite
 * runs one file at a time: its budgets are timings, which mean nothing while
 * other files seed and query the same machine (block B21b; register DR-90).
 */
export function suiteFileParallelism(suite = currentSuite()) {
  return suite !== 'performance';
}
