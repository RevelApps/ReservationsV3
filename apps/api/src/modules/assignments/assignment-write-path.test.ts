import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// ADR 0004: the assignment service is the only code that writes table
// assignments and table occupancy. Any other insert, update or delete fails here.

const SRC = join(__dirname, '..', '..');
const ALLOWED = 'modules/assignments/assignment.service.ts';
const WRITE = /(insertInto|updateTable|deleteFrom)\(\s*'(table_assignment|table_occupancy)'/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });
}

describe('one write path for table assignments (ADR 0004)', () => {
  it('only the assignment service writes table_assignment and table_occupancy', () => {
    const writers = files(SRC)
      .filter((path) => WRITE.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path));
    expect(writers).toEqual([ALLOWED]);
  });
});
