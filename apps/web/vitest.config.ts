import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { suiteInclude, suiteExclude } from '../../scripts/vitest-suites.mjs';

export default defineConfig({
  plugins: [react()],
  test: {
    include: suiteInclude('src'),
    exclude: suiteExclude(),
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
});
