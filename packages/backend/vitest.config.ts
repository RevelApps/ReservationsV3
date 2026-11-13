import { defineConfig } from 'vitest/config';
import { suiteInclude, suiteExclude } from '../../scripts/vitest-suites.mjs';

export default defineConfig({
  test: {
    include: suiteInclude('src'),
    exclude: suiteExclude(),
    environment: 'node',
  },
});
