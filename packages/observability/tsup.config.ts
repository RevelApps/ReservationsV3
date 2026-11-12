import { defineConfig } from 'tsup';

// Dual ESM + CJS build. `.` is safe in the browser (web); `./node` holds the
// pino logger and AsyncLocalStorage context for api and worker.
export default defineConfig({
  entry: ['src/index.ts', 'src/node.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2023',
  external: ['@guestit/contracts', 'pino'],
});
