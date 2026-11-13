// ESLint flat config for the production code only. Reference material
// (prototype/, archive/, reviews/, docs/) is never linted or changed.
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/test-results/**',
      '**/playwright-report/**',
      'packages/contracts/openapi/**',
      'packages/backend/src/database/db.generated.ts',
      'prototype/**',
      'archive/**',
      'reviews/**',
      'docs/**',
      'index.html',
    ],
  },
  {
    files: ['**/*.{ts,tsx,mjs}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // NestJS resolves constructor parameters from emitted type metadata, so
    // injected classes must stay value imports.
    files: ['apps/api/**/*.ts', 'apps/worker/**/*.ts'],
    rules: { '@typescript-eslint/consistent-type-imports': 'off' },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: { ...globals.browser } },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  {
    // The public booking bundle must never contain staff code (decision DR-30).
    files: ['apps/web/src/public/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['**/staff/**'], message: 'Public pages must not import staff code (DR-30).' }] },
      ],
    },
  },
  {
    // Build and generation scripts may print.
    files: ['scripts/**/*.mjs', 'packages/contracts/src/openapi/generate.ts'],
    rules: { 'no-console': 'off' },
  },
);
