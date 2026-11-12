import { defineConfig } from 'tsup';

// Dual ESM + CJS build: the web app consumes ESM, the NestJS apps CommonJS.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  target: 'es2023',
});
