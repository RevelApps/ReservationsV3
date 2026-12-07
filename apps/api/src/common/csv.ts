/**
 * CSV for spreadsheets (block B28b; the organisation export): RFC 4180
 * quoting, a UTF-8 byte-order mark so Excel reads accents, and formula
 * injection guarded — a text cell that starts with = + - @ or a control
 * character gets a leading apostrophe (OWASP CSV injection). `headers` is the
 * header row as people read it (FEAT-019: the staff language); the column keys
 * by default.
 */
export function csv(columns: string[], rows: Record<string, unknown>[], headers: string[] = columns): Buffer {
  const lines = [headers.map(cell).join(',')];
  for (const row of rows) lines.push(columns.map((column) => cell(row[column])).join(','));
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text: string;
  if (value instanceof Date) text = value.toISOString();
  else if (typeof value === 'object') text = JSON.stringify(value);
  else text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
