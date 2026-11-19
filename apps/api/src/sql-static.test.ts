import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Block B26 (THREAT-MODEL.md T7): SQL is built only with Kysely's builder and
// its tagged `sql` template, whose values are always bound parameters. Across
// the backend code (api, worker, shared backend package; tests excluded):
// no raw SQL text, no driver queries, no eval; dynamic identifiers only where
// the name comes from code constants or the catalogue — listed below with why.

const ROOT = resolve(__dirname, '../../..');
const SOURCES = ['apps/api/src', 'apps/worker/src', 'packages/backend/src'];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
  });
}

const all = SOURCES.flatMap((dir) => files(join(ROOT, dir))).map((path) => ({
  path: relative(ROOT, path),
  text: readFileSync(path, 'utf8'),
}));

/** Where a table or column name is put into SQL, and why it cannot come from a request. */
const IDENTIFIERS: Record<string, string> = {
  'apps/api/src/modules/availability/availability-records.ts': 'fixed table names of the availability fingerprint',
  'apps/api/src/modules/hq/data-export.service.ts': 'EXPORT_TABLES constant; columns read from information_schema',
  'apps/api/src/modules/settings/catalogue.service.ts':
    "table chosen from two literals by a typed 'reservation' | 'guest'",
  'apps/api/src/modules/tenancy/scoped-repository.ts': 'OrganisationScopedTable, a type of table-name literals',
};

describe('SQL is always parameterised (block B26; T7)', () => {
  it('scans the backend code', () => {
    expect(all.length).toBeGreaterThan(100);
  });

  it('no raw SQL text, driver query, unsafe call or eval anywhere', () => {
    const offenders = all
      .filter(({ text }) => /sql\.(raw|lit)\b|\.unsafe\(|\.query\(|new Function\(|\beval\(/.test(text))
      .map(({ path }) => path);
    expect(offenders).toEqual([]);
  });

  it('dynamic table and column names only in the reviewed places', () => {
    const using = all.filter(({ text }) => /sql\.(ref|id|table|join)\(/.test(text)).map(({ path }) => path);
    expect(using.sort()).toEqual(Object.keys(IDENTIFIERS).sort());
  });
});
