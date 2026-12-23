import { IMPORT_LIMITS, type ImportNote, type ImportSourceType } from '@guestit/contracts';
import { ImportFileError } from './errors.ts';
import type { ServiceList } from './zenchef-service-list.ts';
import { child, findAll, localName, parseXml, type XmlElement } from './xml.ts';
import { readZip } from './zip.ts';

/**
 * Source analysis (block B23; AIMIG-001; AI-MIGRATION-ARCHITECTURE § 3): any
 * supported file becomes the same intermediate document — a header and rows
 * of strings. Nothing in a file is executed or evaluated: a cell starting
 * with `=` is text, an XLSX formula's cached value is read, never its formula.
 */
export interface SourceDocument {
  sourceType: ImportSourceType;
  encoding: string;
  sheet: string | null;
  header: string[];
  rows: string[][];
  /** FEAT-027: what the reader skipped (codes and counts). */
  notes?: ImportNote[];
  /** FEAT-039: the file is a printed service list; `details` has one entry per row. */
  serviceList?: Pick<ServiceList, 'summary' | 'details'>;
}

export type DetectedFormat = ImportSourceType | 'xls' | 'unknown';

/** The format by the bytes, with the file name's extension as a hint for text files. */
export function detectFormat(bytes: Buffer, filename: string | null): DetectedFormat {
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x504b0304) return 'xlsx';
  if (bytes.length >= 8 && bytes.readUInt32BE(0) === 0xd0cf11e0) return 'xls';
  const ext = (filename ?? '').toLowerCase().split('.').pop() ?? '';
  if (ext === 'xls') return 'xls';
  let text: string;
  try {
    text = decodeText(bytes.subarray(0, 4096)).text;
  } catch {
    return 'unknown';
  }
  // Binary content (NUL bytes after decoding) is never a text source.
  if (text.includes('\u0000')) return 'unknown';
  const start = text.replace(/^\uFEFF/, '').trimStart();
  if (start.startsWith('{') || start.startsWith('[')) return 'json';
  if (start.startsWith('<')) return 'xml';
  if (start.length === 0) return 'unknown';
  return 'csv';
}

/** UTF-8 (with or without BOM), UTF-16 with BOM, otherwise Windows-1252. */
export function decodeText(bytes: Buffer): { text: string; encoding: string } {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' };
  }
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(bom ? bytes.subarray(3) : bytes),
      encoding: 'utf-8',
    };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' };
  }
}

/** The block B23 formats (synchronous). FEAT-027's formats: `readDocument` in formats.ts. */
export function readSource(bytes: Buffer, sourceType: ImportSourceType, part: string | null = null): SourceDocument {
  switch (sourceType) {
    case 'csv':
      return readCsv(bytes);
    case 'json':
      return readJson(bytes);
    case 'xml':
      return readXmlRecords(bytes);
    case 'xlsx':
      return readXlsx(bytes, part);
    default:
      throw new Error(`readSource: ${sourceType} is read by readDocument`);
  }
}

// ---------------------------------------------------------------- shared

const cell = (value: string) =>
  value.length > IMPORT_LIMITS.cellChars ? value.slice(0, IMPORT_LIMITS.cellChars) : value;

/** Unique, non-empty header names: blanks become "Column N", repeats get " (2)". */
export function uniqueHeader(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((name, index) => {
    const base = name.trim().replace(/\s+/g, ' ').slice(0, 200) || `Column ${index + 1}`;
    const count = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

export function finish(
  sourceType: ImportSourceType,
  encoding: string,
  sheet: string | null,
  header: string[],
  rows: string[][],
): SourceDocument {
  if (header.length === 0) throw new ImportFileError('empty');
  if (header.length > IMPORT_LIMITS.columns) throw new ImportFileError('too_many_columns');
  const data = rows.filter((row) => row.some((value) => value.trim() !== ''));
  if (data.length === 0) throw new ImportFileError('no_records');
  if (data.length > IMPORT_LIMITS.rows) throw new ImportFileError('too_many_rows');
  const width = header.length;
  return {
    sourceType,
    encoding,
    sheet,
    header: uniqueHeader(header),
    rows: data.map((row) => Array.from({ length: width }, (_, i) => cell(row[i] ?? ''))),
  };
}

// ---------------------------------------------------------------- CSV

const DELIMITERS = [',', ';', '\t', '|'] as const;

/** The delimiter that splits the first lines most consistently (outside quotes). */
export function detectDelimiter(text: string): string {
  const lines = text
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim() !== '')
    .slice(0, 20);
  let best: string = ',';
  let bestScore = -1;
  for (const delimiter of DELIMITERS) {
    const counts = lines.map((line) => countOutsideQuotes(line, delimiter));
    const first = counts[0] ?? 0;
    if (first === 0) continue;
    const consistent = counts.filter((c) => c === first).length;
    const score = consistent * 1000 + first;
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

function countOutsideQuotes(line: string, delimiter: string): number {
  let quoted = false;
  let count = 0;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (c === delimiter && !quoted) count += 1;
  }
  return count;
}

/** RFC 4180 with any delimiter: quoted fields, doubled quotes, line breaks inside quotes. */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else field += c;
      i += 1;
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      row.push(field);
      rows.push(row);
      if (rows.length > IMPORT_LIMITS.rows + 1) throw new ImportFileError('too_many_rows');
      row = [];
      field = '';
      if (c === '\r' && text[i + 1] === '\n') i += 1;
    } else field += c;
    i += 1;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function readCsv(bytes: Buffer): SourceDocument {
  const { text, encoding } = decodeText(bytes);
  const body = text.replace(/^\uFEFF/, '');
  const rows = parseCsv(body, detectDelimiter(body));
  const headerIndex = rows.findIndex((row) => row.some((value) => value.trim() !== ''));
  if (headerIndex === -1) throw new ImportFileError('empty');
  return finish('csv', encoding, null, rows[headerIndex]!, rows.slice(headerIndex + 1));
}

// ---------------------------------------------------------------- JSON

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const isRecord = (value: Json): value is { [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function scalar(value: Json): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((v) => !isRecord(v) && !Array.isArray(v)))
    return value.map(scalar).join(', ');
  return JSON.stringify(value);
}

/** One record as flat fields: nested objects one level deep become `parent.child`. */
function flatten(record: { [key: string]: Json }, prefix = '', depth = 0, out: Map<string, string> = new Map()) {
  for (const [key, value] of Object.entries(record)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (isRecord(value) && depth < 1) flatten(value, name, depth + 1, out);
    else out.set(name, scalar(value));
  }
  return out;
}

function recordsOf(value: Json[]): { [key: string]: Json }[] {
  return value.filter(isRecord);
}

function readJson(bytes: Buffer): SourceDocument {
  const { text, encoding } = decodeText(bytes);
  let parsed: Json;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, '')) as Json;
  } catch {
    throw new ImportFileError('unreadable');
  }
  // The records: the top-level array, or the largest array of objects one or two levels down.
  let path = '$';
  let records: { [key: string]: Json }[] = [];
  if (Array.isArray(parsed)) records = recordsOf(parsed);
  else if (isRecord(parsed)) {
    const candidates: [string, Json[]][] = [];
    for (const [key, value] of Object.entries(parsed)) {
      if (Array.isArray(value)) candidates.push([`$.${key}`, value]);
      else if (isRecord(value)) {
        for (const [inner, nested] of Object.entries(value)) {
          if (Array.isArray(nested)) candidates.push([`$.${key}.${inner}`, nested]);
        }
      }
    }
    candidates.sort((a, b) => recordsOf(b[1]).length - recordsOf(a[1]).length);
    if (candidates[0]) [path, records] = [candidates[0][0], recordsOf(candidates[0][1])];
  }
  if (records.length === 0) throw new ImportFileError('no_records');
  if (records.length > IMPORT_LIMITS.rows) throw new ImportFileError('too_many_rows');
  const flat = records.map((record) => flatten(record));
  const header: string[] = [];
  const known = new Set<string>();
  for (const fields of flat) {
    for (const key of fields.keys()) {
      if (!known.has(key)) {
        known.add(key);
        header.push(key);
        if (header.length > IMPORT_LIMITS.columns) throw new ImportFileError('too_many_columns');
      }
    }
  }
  return finish(
    'json',
    encoding,
    path,
    header,
    flat.map((fields) => header.map((key) => fields.get(key) ?? '')),
  );
}

// ---------------------------------------------------------------- XML

/** The repeated element that holds the records: the largest group of same-named children, up to three levels down. */
function recordElements(root: XmlElement): { path: string; records: XmlElement[] } {
  let node = root;
  let path = localName(root.name);
  for (let depth = 0; depth < 3; depth += 1) {
    const groups = new Map<string, XmlElement[]>();
    for (const c of node.children) groups.set(c.name, [...(groups.get(c.name) ?? []), c]);
    const largest = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    if (!largest) break;
    const [name, members] = largest;
    if (members.length > 1 || depth === 2 || members[0]!.children.length === 0) {
      return { path: `${path}/${localName(name)}`, records: members };
    }
    node = members[0]!;
    path = `${path}/${localName(name)}`;
  }
  return { path, records: [] };
}

function xmlFields(element: XmlElement, prefix = '', out: Map<string, string> = new Map(), depth = 0) {
  for (const [key, value] of Object.entries(element.attributes)) {
    if (key.startsWith('xmlns')) continue;
    out.set(prefix ? `${prefix}.${localName(key)}` : localName(key), value);
  }
  for (const c of element.children) {
    const name = prefix ? `${prefix}.${localName(c.name)}` : localName(c.name);
    if (c.children.length > 0 && depth < 1) xmlFields(c, name, out, depth + 1);
    else out.set(name, c.children.length > 0 ? c.children.map((g) => g.text.trim()).join(', ') : c.text.trim());
  }
  return out;
}

function readXmlRecords(bytes: Buffer): SourceDocument {
  const { text, encoding } = decodeText(bytes);
  const root = parseXml(text.replace(/^\uFEFF/, ''));
  const { path, records } = recordElements(root);
  if (records.length === 0) throw new ImportFileError('no_records');
  if (records.length > IMPORT_LIMITS.rows) throw new ImportFileError('too_many_rows');
  const flat = records.map((record) => xmlFields(record));
  const header: string[] = [];
  const known = new Set<string>();
  for (const fields of flat) {
    for (const key of fields.keys()) {
      if (!known.has(key)) {
        known.add(key);
        header.push(key);
        if (header.length > IMPORT_LIMITS.columns) throw new ImportFileError('too_many_columns');
      }
    }
  }
  return finish(
    'xml',
    encoding,
    path,
    header,
    flat.map((fields) => header.map((key) => fields.get(key) ?? '')),
  );
}

// ---------------------------------------------------------------- XLSX

/** Built-in number formats that show a date or a time. */
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function isDateFormat(code: string): boolean {
  // Without quoted text, escaped characters, colours and elapsed-time brackets.
  const bare = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
  return /[dmyhs]/i.test(bare) && !/^(General|0|#)/i.test(bare.trim());
}

/** An Excel serial (1900 date system, or 1904) as `YYYY-MM-DD`, `HH:mm` or both. */
export function excelSerial(serial: number, date1904 = false): string {
  const days = Math.floor(serial);
  const fraction = serial - days;
  const minutes = Math.round(fraction * 24 * 60);
  const time = `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  if (days === 0 && !date1904) return time;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const date = new Date(epoch + days * 86_400_000).toISOString().slice(0, 10);
  return minutes === 0 ? date : `${date} ${time}`;
}

function columnIndex(ref: string): number {
  let index = 0;
  for (const c of ref) {
    const code = c.charCodeAt(0);
    if (code < 65 || code > 90) break;
    index = index * 26 + (code - 64);
  }
  return index - 1;
}

const textOf = (element: XmlElement): string =>
  localName(element.name) === 't'
    ? element.text
    : findAll(element, 't')
        .map((t) => t.text)
        .join('');

/** FEAT-027: the names of an XLSX workbook's sheets, in order. */
export function xlsxSheetNames(bytes: Buffer): string[] {
  const entry = readZip(bytes).get('xl/workbook.xml');
  if (!entry) throw new ImportFileError('unreadable');
  const workbook = parseXml(new TextDecoder('utf-8').decode(entry.read()).replace(/^\uFEFF/, ''));
  return findAll(workbook, 'sheet').map((sheet, i) => sheet.attributes.name ?? `Sheet ${i + 1}`);
}

function readXlsx(bytes: Buffer, sheetName: string | null = null): SourceDocument {
  const zip = readZip(bytes);
  const part = (name: string) => {
    const entry = zip.get(name);
    return entry ? parseXml(new TextDecoder('utf-8').decode(entry.read()).replace(/^\uFEFF/, '')) : null;
  };
  const workbook = part('xl/workbook.xml');
  if (!workbook) throw new ImportFileError('unreadable');
  const sheets = findAll(workbook, 'sheet');
  // FEAT-027: one named sheet of a workbook split into parts; otherwise the first.
  const firstSheet = sheetName === null ? sheets[0] : sheets.find((sheet) => sheet.attributes.name === sheetName);
  if (!firstSheet) throw new ImportFileError('no_records');
  const date1904 = ['1', 'true'].includes(findAll(workbook, 'workbookPr')[0]?.attributes.date1904 ?? '');
  const relationId = Object.entries(firstSheet.attributes).find(([key]) => localName(key) === 'id')?.[1];
  const rels = part('xl/_rels/workbook.xml.rels');
  const target = rels
    ? findAll(rels, 'Relationship').find((r) => r.attributes.Id === relationId)?.attributes.Target
    : null;
  const sheetPath = target
    ? target.startsWith('/')
      ? target.slice(1)
      : `xl/${target.replace(/^\.\//, '')}`
    : 'xl/worksheets/sheet1.xml';
  const sheet = part(sheetPath);
  if (!sheet) throw new ImportFileError('unreadable');

  const shared = part('xl/sharedStrings.xml');
  const strings = shared ? shared.children.filter((c) => localName(c.name) === 'si').map(textOf) : [];
  const styles = part('xl/styles.xml');
  const customFormats = new Map<number, string>();
  const xfDate: boolean[] = [];
  if (styles) {
    for (const format of findAll(styles, 'numFmt')) {
      customFormats.set(Number(format.attributes.numFmtId), format.attributes.formatCode ?? '');
    }
    const cellXfs = findAll(styles, 'cellXfs')[0];
    for (const xf of cellXfs ? cellXfs.children.filter((c) => localName(c.name) === 'xf') : []) {
      const id = Number(xf.attributes.numFmtId ?? 0);
      xfDate.push(DATE_FORMAT_IDS.has(id) || (customFormats.has(id) && isDateFormat(customFormats.get(id)!)));
    }
  }

  const rows: string[][] = [];
  const sheetData = child(sheet, 'sheetData');
  for (const row of sheetData ? sheetData.children.filter((c) => localName(c.name) === 'row') : []) {
    const values: string[] = [];
    let next = 0;
    for (const c of row.children.filter((x) => localName(x.name) === 'c')) {
      const index = c.attributes.r ? columnIndex(c.attributes.r) : next;
      next = index + 1;
      if (index < 0 || index >= IMPORT_LIMITS.columns + 1) {
        if (index >= IMPORT_LIMITS.columns + 1) throw new ImportFileError('too_many_columns');
        continue;
      }
      const type = c.attributes.t ?? 'n';
      const v = child(c, 'v')?.text ?? '';
      let value: string;
      if (type === 's') value = strings[Number(v)] ?? '';
      else if (type === 'inlineStr') value = child(c, 'is') ? textOf(child(c, 'is')!) : '';
      else if (type === 'b') value = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : v;
      else if (type === 'e') value = '';
      else if (type === 'n' && v !== '' && xfDate[Number(c.attributes.s ?? 0)] && Number.isFinite(Number(v))) {
        value = excelSerial(Number(v), date1904);
      } else value = v;
      values[index] = value;
    }
    rows.push(Array.from(values, (value) => value ?? ''));
    if (rows.length > IMPORT_LIMITS.rows + 1) throw new ImportFileError('too_many_rows');
  }
  const headerIndex = rows.findIndex((row) => row.some((value) => value.trim() !== ''));
  if (headerIndex === -1) throw new ImportFileError('no_records');
  const header = rows[headerIndex]!;
  // Trailing empty header cells are not columns.
  while (header.length > 0 && header[header.length - 1]!.trim() === '') header.pop();
  return finish('xlsx', 'utf-8', firstSheet.attributes.name ?? null, header, rows.slice(headerIndex + 1));
}
