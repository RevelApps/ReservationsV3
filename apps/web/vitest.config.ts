import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { suiteInclude, suiteExclude } from '../../scripts/vitest-suites.mjs';

export default defineConfig({
  plugins: [react()],
  test: {
    include: suiteInclude('src'),
    exclude: suiteExclude(),
    environment: 'jsdom',
    // https, so the __Host- CSRF cookie can be set in tests as in the browser.
    environmentOptions: { jsdom: { url: 'https://localhost/' } },
    setupFiles: ['./src/test/setup.ts'],
  },
});
