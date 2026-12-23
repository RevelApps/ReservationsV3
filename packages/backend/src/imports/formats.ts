import { IMPORT_LIMITS, type ImportNote, type ImportSourceType } from '@guestit/contracts';
import { parse as parseHtml } from 'parse5';
import * as XLSX from 'xlsx';
import { ImportFileError, NeedsExtractionError } from './errors.ts';
import {
  decodeText,
  detectDelimiter,
  finish,
  parseCsv,
  readSource,
  type SourceDocument,
  xlsxSheetNames,
} from './source.ts';
import { findAll, localName, parseXml, type XmlElement } from './xml.ts';
import { type PdfItem, readServiceList } from './zenchef-service-list.ts';
import { readZip } from './zip.ts';

/**
 * FEAT-027 readers (DR-178 c, e): every format becomes the same intermediate
 * document as in block B23 — a header and rows of strings. Nothing in a file
 * is executed: SQL is parsed as data and never run, spreadsheet formulas are
 * read as their cached values, HTML scripts and PDF actions are ignored. A
 * document without a table throws NeedsExtractionError: only the AI layer can
 * read it, with the person's consent (DR-178 b).
 */

export type UploadKind = ImportSourceType | 'zip' | 'doc' | 'unknown';

const ext = (filename: string | null) => (filename ?? '').toLowerCase().split('.').pop() ?? '';

/** The format by the bytes; the extension only tells text formats and OLE files apart. */
export function detectUpload(bytes: Buffer, filename: string | null): UploadKind {
  const extension = ext(filename);
  if (bytes.length >= 5 && bytes.toString('latin1', 0, 5) === '%PDF-') return 'pdf';
  if (bytes.length >= 8 && bytes.readUInt32BE(0) === 0x89504e47) return 'image';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')
    return 'image';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return 'image';
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x504b0304) return zipKind(bytes);
  if (bytes.length >= 8 && bytes.readUInt32BE(0) === 0xd0cf11e0) return extension === 'doc' ? 'doc' : 'xls';
  if (extension === 'doc') return 'doc';
  let text: string;
  try {
    text = decodeText(bytes.subarray(0, 8192)).text;
  } catch {
    return 'unknown';
  }
  if (text.includes('\u0000')) return 'unknown';
  const start = text.replace(/^\uFEFF/, '').trimStart();
  if (start.length === 0) return 'unknown';
  if (start.startsWith('{') || start.startsWith('[')) return 'json';
  if (/^<(!doctype html|html[\s>]|table[\s>]|body[\s>]|head[\s>])/i.test(start)) return 'html';
  if (start.startsWith('<')) return /<table[\s>]/i.test(text) && !start.startsWith('<?xml') ? 'html' : 'xml';
  if (
    extension === 'sql' ||
    /^(--|\/\*|insert\s+into|create\s+table|set\s|copy\s|begin|lock\s|use\s|drop\s)/i.test(start)
  ) {
    if (/\binsert\s+into\b|\bcopy\s+[\w".]+/i.test(text) || extension === 'sql') return 'sql';
  }
  if (extension === 'tsv' || extension === 'tab') return 'tsv';
  if (extension === 'txt') return 'txt';
  return 'csv';
}

function zipKind(bytes: Buffer): UploadKind {
  let entries: Map<string, { read(): Buffer }>;
  try {
    entries = readZip(bytes);
  } catch {
    // A container that cannot be opened is kept as a workbook: its analysis fails as `unreadable`
    // with the job in the history (block B23 behaviour), instead of a refusal without a trace.
    return 'xlsx';
  }
  if (entries.has('xl/workbook.xml')) return 'xlsx';
  if (entries.has('word/document.xml')) return 'docx';
  const mimetype = entries.get('mimetype');
  if (mimetype) {
    const type = mimetype.read().toString('latin1').trim();
    if (type === 'application/vnd.oasis.opendocument.spreadsheet') return 'ods';
    return 'unknown';
  }
  return 'zip';
}

// ---------------------------------------------------------------- ZIP

export interface ZipFile {
  name: string;
  bytes: Buffer;
}

/** The files of a ZIP archive to import: no folders, hidden files or nested archives (noted instead). */
export function expandZip(bytes: Buffer): { files: ZipFile[]; notes: ImportNote[] } {
  const files: ZipFile[] = [];
  let skipped = 0;
  let nested = 0;
  for (const entry of readZip(bytes).values()) {
    const name = entry.name.replace(/\\/g, '/');
    const base = name.split('/').pop() ?? '';
    if (name.endsWith('/') || base === '' || base.startsWith('.') || name.startsWith('__MACOSX/')) continue;
    // A path that climbs out is never used: only the entry's own name is kept.
    if (name.split('/').includes('..')) {
      skipped += 1;
      continue;
    }
    const data = entry.read();
    if (data.length === 0) continue;
    if (data.length >= 4 && data.readUInt32BE(0) === 0x504b0304 && zipKind(data) === 'zip') {
      nested += 1;
      continue;
    }
    if (files.length >= IMPORT_LIMITS.parts) {
      skipped += 1;
      continue;
    }
    files.push({ name: name.slice(0, 200), bytes: data });
  }
  const notes: ImportNote[] = [];
  if (skipped > 0) notes.push({ code: 'zip_entry_skipped', count: skipped });
  if (nested > 0) notes.push({ code: 'zip_nested_skipped', count: nested });
  return { files, notes };
}

// ---------------------------------------------------------------- parts

/**
 * The parts one file splits into — sheets with data, tables, SQL tables —
 * or null for a file read as one. At most IMPORT_LIMITS.parts.
 */
export async function partsOf(bytes: Buffer, type: ImportSourceType): Promise<string[] | null> {
  let parts: string[];
  switch (type) {
    case 'xlsx':
      parts = xlsxSheetNames(bytes).filter((name) => hasRecords(() => readSource(bytes, 'xlsx', name)));
      break;
    case 'xls':
    case 'ods':
      parts = sheetJsBook(bytes).SheetNames.filter((name) => hasRecords(() => readSheetJs(bytes, type, name)));
      break;
    case 'html':
      parts = htmlTables(bytes).map((t) => t.label);
      break;
    case 'docx':
      parts = docxTables(bytes).map((t) => t.label);
      break;
    case 'sql':
      parts = [...parseSql(decodeText(bytes).text).tables.keys()];
      break;
    default:
      return null;
  }
  return parts.length > 1 ? parts.slice(0, IMPORT_LIMITS.parts) : null;
}

function hasRecords(read: () => SourceDocument): boolean {
  try {
    return read().rows.length > 0;
  } catch {
    return false;
  }
}

/** Reads one job's data: the whole file or its `part`. */
export async function readDocument(
  bytes: Buffer,
  type: ImportSourceType,
  part: string | null = null,
): Promise<SourceDocument> {
  switch (type) {
    case 'csv':
    case 'json':
    case 'xml':
    case 'xlsx':
      return readSource(bytes, type, part);
    case 'tsv': {
      const { text, encoding } = decodeText(bytes);
      return tableOf('tsv', encoding, null, parseCsv(text.replace(/^\uFEFF/, ''), '\t'));
    }
    case 'txt':
      return readText(bytes);
    case 'xls':
    case 'ods':
      return readSheetJs(bytes, type, part);
    case 'html': {
      const tables = htmlTables(bytes);
      const table = part === null ? tables[0] : tables.find((t) => t.label === part);
      if (!table) throw new NeedsExtractionError('no_table');
      return tableOf('html', 'utf-8', table.label, table.rows);
    }
    case 'docx': {
      const tables = docxTables(bytes);
      const table = part === null ? tables[0] : tables.find((t) => t.label === part);
      if (!table) throw new NeedsExtractionError('no_table');
      return tableOf('docx', 'utf-8', table.label, table.rows);
    }
    case 'sql':
      return readSql(bytes, part);
    case 'pdf':
      return readPdf(bytes);
    case 'image':
      throw new NeedsExtractionError('image');
  }
}

/** Header = the first non-empty row; trailing empty header cells are not columns. */
function tableOf(type: ImportSourceType, encoding: string, sheet: string | null, rows: string[][]): SourceDocument {
  const headerIndex = rows.findIndex((row) => row.some((value) => value.trim() !== ''));
  if (headerIndex === -1) throw new ImportFileError('empty');
  const header = [...rows[headerIndex]!];
  while (header.length > 0 && header[header.length - 1]!.trim() === '') header.pop();
  return finish(type, encoding, sheet, header, rows.slice(headerIndex + 1));
}

// ---------------------------------------------------------------- text

/** A delimited text is a table; prose (no consistent delimiter) needs extraction. */
function readText(bytes: Buffer): SourceDocument {
  const { text, encoding } = decodeText(bytes);
  const body = text.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(body);
  const rows = parseCsv(body, delimiter).filter((row) => row.some((v) => v.trim() !== ''));
  const width = rows[0]?.length ?? 0;
  const consistent = rows.filter((row) => row.length === width).length;
  if (width < 2 || rows.length < 2 || consistent / rows.length < 0.8) throw new NeedsExtractionError('no_table');
  return tableOf('txt', encoding, null, rows);
}

// ---------------------------------------------------------------- XLS / ODS (SheetJS)

function sheetJsBook(bytes: Buffer): XLSX.WorkBook {
  try {
    return XLSX.read(bytes, {
      type: 'buffer',
      dense: true,
      cellFormula: false,
      cellHTML: false,
      cellNF: true,
      cellText: false,
      cellStyles: false,
      cellDates: false,
      bookVBA: false,
      sheetRows: IMPORT_LIMITS.rows + 2,
    });
  } catch {
    throw new ImportFileError('unreadable');
  }
}

function readSheetJs(bytes: Buffer, type: 'xls' | 'ods', part: string | null): SourceDocument {
  const book = sheetJsBook(bytes);
  const name = part ?? book.SheetNames[0];
  const sheet = name ? book.Sheets[name] : undefined;
  if (!sheet || !sheet['!ref']) throw new ImportFileError('no_records');
  const range = XLSX.utils.decode_range(sheet['!ref']);
  if (range.e.c - range.s.c + 1 > IMPORT_LIMITS.columns + 1) throw new ImportFileError('too_many_columns');
  const date1904 = Boolean(book.Workbook?.WBProps?.date1904);
  const data = (sheet['!data'] ?? []) as (XLSX.CellObject | undefined)[][];
  const rows: string[][] = [];
  for (let r = range.s.r; r <= range.e.r; r += 1) {
    const line = data[r] ?? [];
    const values: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c += 1) values.push(cellText(line[c], date1904));
    rows.push(values);
  }
  return tableOf(type, 'utf-8', name ?? null, rows);
}

function cellText(cell: XLSX.CellObject | undefined, date1904: boolean): string {
  if (!cell || cell.v === undefined || cell.v === null || cell.t === 'e') return '';
  if (cell.t === 'n' && typeof cell.v === 'number' && cell.z && XLSX.SSF.is_date(String(cell.z))) {
    return excelDate(cell.v, date1904);
  }
  if (cell.t === 'b') return cell.v ? 'TRUE' : 'FALSE';
  if (cell.v instanceof Date) return cell.v.toISOString().slice(0, 19);
  return String(cell.v);
}

/** An Excel serial date as ISO text, without the server's time zone. */
function excelDate(serial: number, date1904: boolean): string {
  const days = Math.floor(serial) + (date1904 ? 1462 : 0);
  const ms = Math.round((serial - Math.floor(serial)) * 86_400_000);
  const date = new Date(Date.UTC(1899, 11, 30) + days * 86_400_000 + ms);
  const iso = date.toISOString();
  return ms === 0 ? iso.slice(0, 10) : iso.slice(0, 16);
}

// ---------------------------------------------------------------- HTML tables

interface Table {
  label: string;
  rows: string[][];
}

type HtmlNode = { nodeName: string; childNodes?: HtmlNode[]; value?: string; tagName?: string };

function htmlTables(bytes: Buffer): Table[] {
  const { text } = decodeText(bytes);
  const document = parseHtml(text) as unknown as HtmlNode;
  const tables: Table[] = [];
  const textOf = (node: HtmlNode): string => {
    if (node.nodeName === '#text') return node.value ?? '';
    if (node.nodeName === 'script' || node.nodeName === 'style' || node.nodeName === 'template') return '';
    return (node.childNodes ?? []).map(textOf).join(node.nodeName === 'br' ? ' ' : '');
  };
  const walk = (node: HtmlNode) => {
    if (node.nodeName === 'table') {
      const rows: string[][] = [];
      let caption = '';
      const collect = (n: HtmlNode) => {
        for (const child of n.childNodes ?? []) {
          if (child.nodeName === 'caption') caption = textOf(child).trim();
          else if (child.nodeName === 'tr') {
            rows.push(
              (child.childNodes ?? [])
                .filter((c) => c.nodeName === 'td' || c.nodeName === 'th')
                .map((c) => textOf(c).replace(/\s+/g, ' ').trim()),
            );
          } else if (['thead', 'tbody', 'tfoot'].includes(child.nodeName)) collect(child);
        }
      };
      collect(node);
      if (rows.filter((row) => row.some((v) => v !== '')).length >= 2) {
        tables.push({ label: (caption || `Table ${tables.length + 1}`).slice(0, 200), rows });
      }
    }
    for (const child of node.childNodes ?? []) walk(child);
  };
  walk(document);
  return uniqueLabels(tables);
}

function uniqueLabels(tables: Table[]): Table[] {
  const seen = new Map<string, number>();
  return tables.map((table) => {
    const count = (seen.get(table.label) ?? 0) + 1;
    seen.set(table.label, count);
    return count === 1 ? table : { ...table, label: `${table.label} (${count})` };
  });
}

// ---------------------------------------------------------------- Word tables

function docxTables(bytes: Buffer): Table[] {
  const entry = readZip(bytes).get('word/document.xml');
  if (!entry) throw new ImportFileError('unreadable');
  const root = parseXml(new TextDecoder('utf-8').decode(entry.read()).replace(/^\uFEFF/, ''));
  const tables: Table[] = [];
  const cellText = (cell: XmlElement) =>
    findAll(cell, 'p')
      .map((p) =>
        findAll(p, 't')
          .map((t) => t.text)
          .join(''),
      )
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  const walk = (node: XmlElement) => {
    for (const child of node.children) {
      if (localName(child.name) === 'tbl') {
        const rows = child.children
          .filter((c) => localName(c.name) === 'tr')
          .map((tr) => tr.children.filter((c) => localName(c.name) === 'tc').map(cellText));
        if (rows.filter((row) => row.some((v) => v !== '')).length >= 2) {
          tables.push({ label: `Table ${tables.length + 1}`, rows });
        }
      } else walk(child);
    }
  };
  walk(root);
  return tables;
}

// ---------------------------------------------------------------- SQL (data only, never executed)

export interface SqlData {
  tables: Map<string, { columns: string[]; rows: string[][] }>;
  skipped: number;
  unsupported: number;
}

const SQL_CONSTRAINTS = /^(primary|key|unique|constraint|index|foreign|check|fulltext|spatial|exclude|period)\b/i;

/**
 * A safe reader of SQL dumps (DR-178 e): INSERT … VALUES and PostgreSQL COPY …
 * FROM stdin are read as data; CREATE TABLE only for its column names; every
 * other statement is skipped and counted. Nothing is ever executed or sent to
 * a database. A value that is not a literal (a function call, an expression)
 * makes its statement unsupported.
 */
export function parseSql(text: string): SqlData {
  const tables: SqlData['tables'] = new Map();
  const declared = new Map<string, string[]>();
  let skipped = 0;
  let unsupported = 0;
  let total = 0;
  const table = (name: string) => {
    let entry = tables.get(name);
    if (!entry) {
      if (tables.size >= IMPORT_LIMITS.parts) return null;
      entry = { columns: declared.get(name) ?? [], rows: [] };
      tables.set(name, entry);
    }
    return entry;
  };
  const push = (name: string, columns: string[] | null, rows: string[][]) => {
    const entry = table(name);
    if (!entry) return;
    if (columns && entry.columns.length === 0) entry.columns = columns;
    for (const row of rows) {
      total += 1;
      if (total > IMPORT_LIMITS.rows * 2) throw new ImportFileError('too_many_rows');
      entry.rows.push(row);
    }
  };
  const body = text.replace(/^\uFEFF/, '');
  let i = 0;
  while (i < body.length) {
    const { statement, end } = nextStatement(body, i);
    i = end;
    const sql = statement.trim();
    if (sql === '') continue;
    const insert = /^insert\s+(?:ignore\s+|or\s+\w+\s+)?into\s+/i.exec(sql);
    const copy = /^copy\s+([\w".`]+)\s*(\(([^)]*)\))?\s+from\s+stdin\b/i.exec(sql);
    const create = /^create\s+(?:temporary\s+|temp\s+|unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?/i.exec(sql);
    if (insert) {
      const parsed = parseInsert(sql.slice(insert[0].length));
      if (parsed) push(parsed.table, parsed.columns, parsed.rows);
      else unsupported += 1;
    } else if (copy) {
      // The data lines follow the statement until a line `\.`.
      const stop = body.indexOf('\n\\.', i - 1);
      const block = body.slice(body[i] === '\n' ? i + 1 : i, stop === -1 ? body.length : stop + 1);
      i = stop === -1 ? body.length : stop + 3;
      const columns = copy[3] ? copy[3].split(',').map((c) => unquote(c.trim())) : null;
      const rows = block
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => line.split('\t').map(copyValue));
      push(unquote(copy[1]!), columns, rows);
    } else if (create) {
      const rest = sql.slice(create[0].length);
      const open = rest.indexOf('(');
      if (open > 0) {
        const name = unquote(rest.slice(0, open).trim());
        const inner = rest.slice(open + 1, rest.lastIndexOf(')'));
        const columns = splitTop(inner, ',')
          .map((def) => def.trim())
          .filter((def) => def !== '' && !SQL_CONSTRAINTS.test(def))
          .map((def) => unquote(/^("[^"]+"|`[^`]+`|\[[^\]]+\]|\S+)/.exec(def)![1]!));
        declared.set(name, columns);
        const known = tables.get(name);
        if (known && known.columns.length === 0) known.columns = columns;
      }
    } else skipped += 1;
  }
  for (const [name, entry] of tables) {
    if (entry.rows.length === 0) tables.delete(name);
    else if (entry.columns.length === 0) {
      const width = Math.max(...entry.rows.map((row) => row.length));
      entry.columns = Array.from({ length: width }, (_, k) => `column${k + 1}`);
    }
  }
  return { tables, skipped, unsupported };
}

function readSql(bytes: Buffer, part: string | null): SourceDocument {
  const { text, encoding } = decodeText(bytes);
  const data = parseSql(text);
  const name = part ?? [...data.tables.keys()][0];
  const entry = name ? data.tables.get(name) : undefined;
  if (!entry || !name) throw new ImportFileError('sql_unsupported');
  const document = finish('sql', encoding, name, entry.columns, entry.rows);
  const notes: ImportNote[] = [];
  if (data.skipped > 0) notes.push({ code: 'sql_statement_skipped', count: data.skipped });
  if (data.unsupported > 0) notes.push({ code: 'sql_syntax_unsupported', count: data.unsupported });
  return { ...document, notes };
}

/** The next statement up to a `;` outside quotes and comments. */
function nextStatement(text: string, from: number): { statement: string; end: number } {
  let out = '';
  let i = from;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "'" || c === '"' || c === '`') {
      const end = quoteEnd(text, i, c);
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if ((c === '-' && text[i + 1] === '-') || c === '#') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end;
      out += ' ';
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
      out += ' ';
      continue;
    }
    if (c === ';') return { statement: out, end: i + 1 };
    out += c;
    i += 1;
  }
  return { statement: out, end: text.length };
}

/** The index after a quoted run; doubled quotes and (in single quotes) backslash escapes stay inside. */
function quoteEnd(text: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '\\' && quote === "'") i += 2;
    else if (c === quote) {
      if (text[i + 1] === quote) i += 2;
      else return i + 1;
    } else i += 1;
  }
  return text.length;
}

function unquote(name: string): string {
  const last = name.split('.').pop()!.trim();
  return last.replace(/^["`[]|["`\]]$/g, '').slice(0, 200);
}

/** Splits on `separator` outside quotes and parentheses. */
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "'" || c === '"' || c === '`') {
      const end = quoteEnd(text, i, c);
      current += text.slice(i, end);
      i = end;
      continue;
    }
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (c === separator && depth === 0) {
      parts.push(current);
      current = '';
    } else current += c;
    i += 1;
  }
  parts.push(current);
  return parts;
}

function parseInsert(rest: string): { table: string; columns: string[] | null; rows: string[][] } | null {
  const head = /^([\w".`[\]]+)\s*(\(([^)]*)\))?\s*values\s*/i.exec(rest);
  if (!head) return null;
  const table = unquote(head[1]!);
  const columns = head[3] ? head[3].split(',').map((c) => unquote(c.trim())) : null;
  let body = rest.slice(head[0].length).trim();
  // ON DUPLICATE KEY / ON CONFLICT / RETURNING clauses are not data.
  const tail = /\)\s*(on\s+duplicate|on\s+conflict|returning)\b/i.exec(body);
  if (tail) body = body.slice(0, tail.index + 1);
  const rows: string[][] = [];
  for (const tuple of splitTop(body, ',')) {
    const t = tuple.trim();
    if (!t.startsWith('(') || !t.endsWith(')')) return null;
    const values: string[] = [];
    for (const raw of splitTop(t.slice(1, -1), ',')) {
      const value = literal(raw.trim());
      if (value === undefined) return null;
      values.push(value);
    }
    rows.push(values);
  }
  return rows.length > 0 ? { table, columns, rows } : null;
}

/** A SQL literal as text; undefined for anything that is not a literal. */
function literal(raw: string): string | undefined {
  if (/^null$/i.test(raw)) return '';
  if (/^(true|false)$/i.test(raw)) return raw.toUpperCase();
  if (/^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(raw)) return raw;
  const quoted = /^(?:[nNeE]|_utf8mb4|_utf8)?'([\s\S]*)'$/.exec(raw);
  if (quoted) {
    return quoted[1]!
      .replace(/''/g, "'")
      .replace(/\\(.)/g, (_, c: string) =>
        c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c === '0' ? '' : c,
      );
  }
  return undefined;
}

function copyValue(raw: string): string {
  if (raw === '\\N') return '';
  return raw.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c));
}

// ---------------------------------------------------------------- PDF

/**
 * A PDF with a text table (columns aligned on the page) is read locally;
 * a scan or prose throws NeedsExtractionError. The PDF is never rendered and
 * its scripts never run (pdf.js text layer only; this pdf.js has no eval path).
 */
async function readPdf(bytes: Buffer): Promise<SourceDocument> {
  const pages = await pdfPages(bytes);
  // FEAT-039: a printed service list has its own reader; it never needs the AI layer.
  const list = readServiceList(pages);
  if (list) {
    const document = finish('pdf', 'utf-8', null, list.header, list.rows);
    return { ...document, serviceList: { summary: list.summary, details: list.details } };
  }
  const rows = pdfTable(pages);
  if (!rows) throw new NeedsExtractionError('no_table');
  return tableOf('pdf', 'utf-8', null, rows);
}

/** The text of a PDF, page by page. */
export async function pdfPages(bytes: Buffer): Promise<PdfItem[][]> {
  const { getDocumentProxy, extractTextItems } = await import('unpdf');
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes), { disableFontFace: true });
    const last = Math.min(pdf.numPages, IMPORT_LIMITS.documentPages);
    const result = await extractTextItems(pdf, { pages: Array.from({ length: last }, (_, k) => k + 1) } as never);
    return result.items as unknown as PdfItem[][];
  } catch {
    throw new ImportFileError('unreadable');
  }
}

/** Rows of the page's text lines; a table is ≥ 3 lines with the header's number of cells. */
export function pdfTable(pages: PdfItem[][]): string[][] | null {
  const lines: { cells: { text: string; x: number }[] }[] = [];
  for (const items of pages) {
    const sorted = items.filter((item) => item.str.trim() !== '').sort((a, b) => b.y - a.y || a.x - b.x);
    let current: PdfItem[] = [];
    let y = Number.NaN;
    const flush = () => {
      if (current.length > 0) lines.push({ cells: cellsOf(current.sort((a, b) => a.x - b.x)) });
      current = [];
    };
    for (const item of sorted) {
      if (Number.isNaN(y) || Math.abs(item.y - y) > Math.max(2, item.fontSize * 0.5)) {
        flush();
        y = item.y;
      }
      current.push(item);
    }
    flush();
  }
  const counts = new Map<number, number>();
  for (const line of lines)
    if (line.cells.length >= 2) counts.set(line.cells.length, (counts.get(line.cells.length) ?? 0) + 1);
  const [width] = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [0];
  if (width < 2 || (counts.get(width) ?? 0) < 3) return null;
  const headerAt = lines.findIndex((line) => line.cells.length === width);
  const header = lines[headerAt]!.cells;
  const headerText = header.map((c) => c.text).join('\u0001');
  const rows: string[][] = [header.map((c) => c.text)];
  for (const line of lines.slice(headerAt + 1)) {
    if (line.cells.length < 2 || line.cells.length > width) continue;
    if (line.cells.map((c) => c.text).join('\u0001') === headerText) continue; // repeated on the next page
    const row = Array.from({ length: width }, () => '');
    for (const cell of line.cells) {
      let best = 0;
      for (let k = 1; k < width; k += 1) {
        if (Math.abs(header[k]!.x - cell.x) < Math.abs(header[best]!.x - cell.x)) best = k;
      }
      row[best] = row[best] ? `${row[best]} ${cell.text}` : cell.text;
    }
    rows.push(row);
  }
  return rows.length >= 3 ? rows : null;
}

function cellsOf(items: PdfItem[]): { text: string; x: number }[] {
  const cells: { text: string; x: number; end: number }[] = [];
  for (const item of items) {
    const last = cells[cells.length - 1];
    const gap = last ? item.x - last.end : Number.POSITIVE_INFINITY;
    if (last && gap < item.fontSize * 0.6) {
      last.text += gap > item.fontSize * 0.15 ? ` ${item.str}` : item.str;
      last.end = item.x + item.width;
    } else cells.push({ text: item.str, x: item.x, end: item.x + item.width });
  }
  return cells.map(({ text, x }) => ({ text: text.trim(), x }));
}
