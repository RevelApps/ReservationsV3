/**
 * A ref for a `<table className="tbl rowcards">`: on a narrow screen the stylesheet
 * shows each row as a card (styles/responsive.css), with every cell labelled by
 * its column header. This copies the visible header text into `data-label` on
 * each cell, so the labels follow the language without extra locale keys, and
 * keeps the table roles explicit, so a screen reader still hears a table when
 * the rows are laid out as blocks. Re-applied whenever rows change.
 */
export function stackTable(table: HTMLTableElement | null): (() => void) | void {
  if (!table) return;
  const apply = () => {
    const headers = [...table.querySelectorAll<HTMLTableCellElement>('thead th')].map((th) =>
      (th.textContent ?? '').trim(),
    );
    table.setAttribute('role', 'table');
    for (const group of table.querySelectorAll(':scope > thead, :scope > tbody, :scope > tfoot'))
      group.setAttribute('role', 'rowgroup');
    for (const row of table.rows) {
      row.setAttribute('role', 'row');
      let column = 0;
      for (const cell of row.cells) {
        const header = cell.tagName === 'TH' && cell.closest('thead');
        const role = header ? 'columnheader' : cell.tagName === 'TH' ? 'rowheader' : 'cell';
        if (cell.getAttribute('role') !== role) cell.setAttribute('role', role);
        if (!header) {
          // A cell that spans the whole row (an empty state, a group heading) gets no label.
          const label = cell.colSpan >= headers.length ? '' : (headers[column] ?? '');
          if (cell.dataset.label !== label) cell.dataset.label = label;
        }
        column += cell.colSpan;
      }
    }
  };
  apply();
  const observer = new MutationObserver(apply);
  observer.observe(table, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}
