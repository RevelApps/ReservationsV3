import { describe, expect, it } from 'vitest';
import { stackTable } from './stackTable';

function table(html: string) {
  const el = document.createElement('table');
  el.innerHTML = html;
  document.body.append(el);
  return el;
}

describe('stackTable (FEAT-011)', () => {
  it('labels each cell with its column header and keeps the table roles', () => {
    const el = table(
      '<thead><tr><th>Time</th><th>Guest</th><th>Party</th></tr></thead>' +
        '<tbody><tr><td>18:00</td><td>Jansen</td><td>4</td></tr><tr><td colspan="3">Empty</td></tr></tbody>',
    );
    const stop = stackTable(el)!;
    const [first, span] = [...el.tBodies[0]!.rows];
    expect([...first!.cells].map((c) => c.dataset.label)).toEqual(['Time', 'Guest', 'Party']);
    expect(span!.cells[0]!.dataset.label).toBe('');
    expect(el.getAttribute('role')).toBe('table');
    expect(el.tHead!.rows[0]!.cells[0]!.getAttribute('role')).toBe('columnheader');
    expect(first!.cells[0]!.getAttribute('role')).toBe('cell');
    stop();
    el.remove();
  });

  it('follows column spans, new rows and a language change in the header', async () => {
    const el = table(
      '<thead><tr><th>Time</th><th>Guest</th><th>Party</th></tr></thead>' +
        '<tbody><tr><td colspan="2">18:00 Jansen</td><td>4</td></tr></tbody>',
    );
    const stop = stackTable(el)!;
    expect(el.tBodies[0]!.rows[0]!.cells[1]!.dataset.label).toBe('Party');
    el.tBodies[0]!.insertAdjacentHTML('beforeend', '<tr><td>19:00</td><td>Vos</td><td>2</td></tr>');
    el.tHead!.rows[0]!.cells[1]!.textContent = 'Gast';
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(el.tBodies[0]!.rows[1]!.cells[1]!.dataset.label).toBe('Gast');
    expect(el.tBodies[0]!.rows[1]!.getAttribute('role')).toBe('row');
    stop();
    el.remove();
  });

  it('does nothing for a detached ref', () => {
    expect(stackTable(null)).toBeUndefined();
  });
});
