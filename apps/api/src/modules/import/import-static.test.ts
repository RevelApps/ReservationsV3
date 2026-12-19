import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Block B23, acceptance 1 (static half; threat T17): no code path lets model
// output execute a query. The AI answer is read in exactly one place
// (`validateProposal`); the modules that parse files and AI answers cannot
// reach the database at all; and the import code builds no SQL from text.
// The behavioural half — malicious proposals rejected whole — is in
// packages/backend/src/imports/imports.test.ts and
// test/imports/imports.integration.test.ts.

const BACKEND = join(__dirname, '../../../../../packages/backend/src/imports');
const read = (path: string) => readFileSync(path, 'utf8');
/** The code only: without comments and the text of single-quoted strings. */
const code = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''");

/** The modules that handle file content or the AI answer: pure, no database. */
const PURE = [
  'ai.ts',
  'mapping.ts',
  'masking.ts',
  'normalise.ts',
  'schema.ts',
  'source.ts',
  'xml.ts',
  'zip.ts',
  'errors.ts',
  'templates.ts',
  // FEAT-027 part 4–5: the new readers and pure helpers.
  'formats.ts',
  'extraction.ts',
  'batch-link.ts',
  'categories.ts',
];
/** Ways to turn text into SQL in Kysely or pg. */
const DYNAMIC_SQL = /sql\.(raw|lit|ref|id|table|join)\b|\.query\(|new Function\(|\beval\(/;

describe('model output never reaches a query (acceptance 1, static)', () => {
  it.each(PURE)('%s imports no database, no query builder, no process or network access', (file) => {
    const source = read(join(BACKEND, file));
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    for (const path of imports) {
      expect(path, `${file} imports ${path}`).not.toMatch(
        /kysely|^pg$|database|child_process|node:net|node:http|undici|node:fs/,
      );
    }
    expect(source).not.toMatch(/\bsql`/);
    expect(source).not.toMatch(DYNAMIC_SQL);
  });

  it('the analysis job reads the AI answer only through validateProposal and builds no SQL', () => {
    const source = code(read(join(BACKEND, 'analyze.ts')));
    expect(source).not.toMatch(/\bsql`/);
    expect(source).not.toMatch(DYNAMIC_SQL);
    // `answer` is declared, assigned from the provider, and passed to validateProposal — nothing else.
    const uses = [...source.matchAll(/\banswer\b/g)].map((m) =>
      source.slice(Math.max(0, m.index! - 40), m.index! + 40),
    );
    expect(uses).toHaveLength(3);
    expect(uses[0]).toMatch(/let answer: unknown/);
    // FEAT-027: a second argument, the usage meter (tokens only), may follow; the window shows 40 characters.
    expect(uses[1]).toMatch(/answer = await deps\.ai\.propose\(request(\)|, )/);
    expect(uses[2]).toMatch(/validateProposal\(answer, names, document\.header\)/);
  });

  it('the import API builds no SQL from text; its one raw statement takes no input', () => {
    const source = read(join(__dirname, 'import.service.ts'));
    expect(source).not.toMatch(DYNAMIC_SQL);
    const templates = [...source.matchAll(/\bsql<[^>]*>`([^`]*)`|\bsql`([^`]*)`/g)].map((m) => m[1] ?? m[2]);
    expect(templates).toEqual(['SELECT app_uuid_v7() AS id']);
  });

  it('block B25: the commit builds no SQL from text; its raw statements are the row savepoints only', () => {
    for (const file of ['import-commit.service.ts', 'import-commit.records.ts']) {
      const source = read(join(__dirname, file));
      expect(source, file).not.toMatch(DYNAMIC_SQL);
      const templates = [...source.matchAll(/\bsql<[^>]*>`([^`]*)`|\bsql`([^`]*)`/g)].map((m) => m[1] ?? m[2]);
      expect(new Set(templates), file).toEqual(
        file === 'import-commit.service.ts'
          ? new Set(['SAVEPOINT import_row', 'RELEASE SAVEPOINT import_row', 'ROLLBACK TO SAVEPOINT import_row'])
          : new Set(),
      );
    }
  });

  it('a target field reaches the database only after the allowlist (TargetField) — typed, never a string from the model', () => {
    const mapping = read(join(BACKEND, 'mapping.ts'));
    expect(mapping).toMatch(
      /if \(!ALLOWED\.has\(mapping\.targetField\)\) return \{ ok: false, rejection: 'unknown_field' \}/,
    );
  });
});
