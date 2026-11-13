import { defineConfig } from 'tsup';

// Dual ESM + CJS build for api and worker. Runtime dependencies stay external,
// so both apps share one copy of kysely, pg and pg-boss.
export default defineConfig({
  entry: ['src/index.ts', 'src/db.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2023',
  external: ['@guestit/contracts', '@guestit/observability', 'kysely', 'nodemailer', 'pg', 'pg-boss', 'zod'],
});
