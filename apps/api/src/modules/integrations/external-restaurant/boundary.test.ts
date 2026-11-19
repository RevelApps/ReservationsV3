import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Block B34 — EXTERNAL-RESTAURANT-DATA.md acceptance 7 (ADR 0015): no code
// outside the adapter calls the third-party API. The provider is reached only
// through the port in packages/backend/src/integrations/external-restaurant/;
// outside it, only this api module (search, onboarding's record) and the
// worker's wiring may hold a provider. Domain modules import the normalised
// models of @guestit/contracts, never the provider. No HTTP client exists for
// the provider yet (DR-02); when one is added it must live in the adapter.

const ROOT = join(__dirname, '..', '..', '..', '..', '..', '..');
const SOURCES = ['apps/api/src', 'apps/worker/src', 'apps/web/src', 'packages/backend/src', 'packages/contracts/src'];
const ADAPTER = 'packages/backend/src/integrations/external-restaurant/';
const ALLOWED = [
  ADAPTER,
  'apps/api/src/modules/integrations/external-restaurant/',
  // Wiring only: builds the provider from the environment and hands it to the sync job.
  'apps/worker/src/jobs/job-runner.ts',
];
// Holding or building a provider, or calling one of its methods.
const PROVIDER =
  /\b(ExternalRestaurantProvider|externalProviderFromEnv|simulatedProvider)\b|\bprovider\(\)\.(search|restaurant|products|revenue)\(/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === 'dist') return [];
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) ? [path] : [];
  });
}

describe('the provider stays inside the adapter (acceptance 7)', () => {
  it('only the adapter, its api module and the worker wiring reach the provider', () => {
    const users = SOURCES.flatMap((dir) => files(join(ROOT, dir)))
      .map((path) => relative(ROOT, path))
      .filter((path) => PROVIDER.test(readFileSync(join(ROOT, path), 'utf8')));
    expect(users.length).toBeGreaterThan(0);
    expect(users.filter((path) => !ALLOWED.some((allowed) => path.startsWith(allowed)))).toEqual([]);
  });

  it('the port has no write method (inbound only, decisions B6, T8)', () => {
    const port = readFileSync(join(ROOT, ADAPTER, 'provider.ts'), 'utf8');
    const body = /export interface ExternalRestaurantProvider \{([\s\S]*?)\n\}/.exec(port)?.[1] ?? '';
    const methods = [...body.matchAll(/^\s+(\w+)\(/gm)].map((m) => m[1]);
    expect(methods).toEqual(['search', 'restaurant', 'products', 'revenue']);
  });

  it('recognises a provider reference', () => {
    expect(PROVIDER.test('constructor(private readonly p: ExternalRestaurantProvider) {}')).toBe(true);
    expect(PROVIDER.test('await this.provider().products(id, null)')).toBe(true);
    expect(PROVIDER.test("import { ExternalProductModel } from '@guestit/contracts';")).toBe(false);
  });
});
