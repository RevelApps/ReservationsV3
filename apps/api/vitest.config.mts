import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { suiteExclude, suiteFileParallelism, suiteInclude } from '../../scripts/vitest-suites.mjs';

// SWC emits decorator metadata, which NestJS dependency injection needs.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: suiteInclude('src'),
    exclude: suiteExclude(),
    // Performance files run one at a time (register DR-90).
    fileParallelism: suiteFileParallelism(),
    environment: 'node',
    // Tests that inspect log output pass their own in-memory logger.
    env: { LOG_LEVEL: 'silent' },
  },
});
