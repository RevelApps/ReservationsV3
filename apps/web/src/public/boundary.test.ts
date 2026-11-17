import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Register DR-30 and block B37: the public booking bundle (reserve.guestit.com)
// contains no staff code. Every module the public entry reaches through
// relative imports must stay out of src/staff, src/app and the staff features.

const SRC = resolve(import.meta.dirname, '..');
const ENTRY = join(SRC, 'public', 'main.tsx');
const ALLOWED_FEATURES = new Set(['public-booking', 'manage']);

function resolveImport(from: string, specifier: string): string | null {
  const base = resolve(dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && /\.(ts|tsx)$/.test(candidate)) return candidate;
  }
  return null; // CSS and JSON imports carry no code of another bundle
}

function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(
      /(?:import|export)[^'"]*?from\s+['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/g,
    )) {
      const target = resolveImport(file, (match[1] ?? match[2])!);
      if (target) queue.push(target);
    }
  }
  return seen;
}

describe('the public entry point', () => {
  const files = [...reachable(ENTRY)].map((file) => relative(SRC, file));

  it('reaches the booking and manage pages', () => {
    expect(files).toContain('features/public-booking/BookingPage.tsx');
    expect(files).toContain('features/manage/ManagePage.tsx');
  });

  it('imports nothing from the staff app', () => {
    const offenders = files.filter((file) => {
      if (file.startsWith('staff/') || file.startsWith('app/')) return true;
      const feature = /^features\/([^/]+)\//.exec(file)?.[1];
      return feature !== undefined && !ALLOWED_FEATURES.has(feature);
    });
    expect(offenders).toEqual([]);
  });
});
