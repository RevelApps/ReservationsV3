import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// ADR 0004: the assignment service is the only code that writes table
// assignments and table occupancy. Any other insert, update or delete fails here.

const SRC = join(__dirname, '..', '..');
const BACKEND = join(SRC, '..', '..', '..', 'packages', 'backend', 'src');
const ALLOWED = 'modules/assignments/assignment.service.ts';
// Kysely writes, and raw SQL writes (block B13 shortens and restores occupancy in SQL).
const WRITE =
  /(insertInto|updateTable|deleteFrom)\(\s*'(table_assignment|table_occupancy)'|(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(table_assignment|table_occupancy)\b/i;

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

  it('no shared backend code (the worker) writes them either', () => {
    const writers = files(BACKEND).filter((path) => WRITE.test(readFileSync(path, 'utf8')));
    expect(writers).toEqual([]);
  });

  it('lock, unlock and finalising are called only by the reservation domain (block B18, acceptance 5)', () => {
    const callers = files(SRC)
      .filter((path) => /assignments\.(setLock|finalise)\(/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path));
    expect(callers).toEqual(['modules/reservations/reservations.service.ts']);
  });

  it('recognises both write styles', () => {
    expect(WRITE.test(`trx.updateTable('table_occupancy')`)).toBe(true);
    expect(WRITE.test('UPDATE table_occupancy o SET occupied = x')).toBe(true);
    expect(WRITE.test('SELECT * FROM table_occupancy')).toBe(false);
  });
});
