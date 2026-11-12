import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { suiteInclude, suiteExclude } from '../../scripts/vitest-suites.mjs';

// SWC emits decorator metadata, which NestJS dependency injection needs.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: suiteInclude('src'),
    exclude: suiteExclude(),
    environment: 'node',
    // Tests that inspect log output pass their own in-memory logger.
    env: { LOG_LEVEL: 'silent' },
  },
});
