import { IMPORT_LIMITS, type InferredType, type SourceColumn, type SourceSchema } from '@guestit/contracts';
import { cellReader } from './dictionary.ts';
import type { SourceDocument } from './source.ts';

/**
 * Schema discovery (block B23; AIMIG-001; AI-MIGRATION-ARCHITECTURE § 3):
 * per column an inferred type, a few samples, the share of empty and of
 * distinct values. Deterministic: the same file gives the same schema.
 */

const BOOLEAN_WORDS = new Set([
  'true',
  'false',
  'yes',
  'no',
  'ja',
  'nee',
  'y',
  'n',
  'j',
  'waar',
  'onwaar',
  'x',
  'oui',
  'non',
]);
const EMAIL = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[A-Za-z]{2,}$/;
const PHONE_CHARS = /^\+?[\d\s\-()./]{8,22}$/;
const INTEGER = /^[+-]?\d{1,15}$/;
const DECIMAL = /^[+-]?\d{1,12}[.,]\d{1,6}$/;
export const DATE_PATTERNS = [
  /^(\d{4})-(\d{1,2})-(\d{1,2})$/,
  /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/,
  /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/,
] as const;
const TIME = /^([01]?\d|2[0-3])[:.]([0-5]\d)(?::([0-5]\d))?$/;
const DATETIME = /^(.+?)(?:T|\s+)(\d{1,2}[:.]\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/;

const digitsOf = (value: string) => value.replace(/\D/g, '');

/** Whether a value looks like a phone number: 8–15 digits with a leading +, 0 or a country-length number. */
export function looksLikePhone(value: string): boolean {
  if (!PHONE_CHARS.test(value)) return false;
  const digits = digitsOf(value);
  if (digits.length < 8 || digits.length > 15) return false;
  return value.startsWith('+') || value.startsWith('0') || digits.length >= 9;
}

export function looksLikeDate(value: string): boolean {
  return DATE_PATTERNS.some((pattern) => pattern.test(value));
}

export function inferValueType(raw: string): InferredType {
  const value = raw.trim();
  if (value === '') return 'empty';
  if (BOOLEAN_WORDS.has(value.toLowerCase()) && value.toLowerCase() !== 'x') return 'boolean';
  if (EMAIL.test(value)) return 'email';
  if (INTEGER.test(value)) return looksLikePhone(value) ? 'phone' : 'integer';
  if (looksLikePhone(value)) return 'phone';
  if (DECIMAL.test(value)) return 'decimal';
  if (looksLikeDate(value)) return 'date';
  if (TIME.test(value)) return 'time';
  const datetime = DATETIME.exec(value);
  if (datetime && looksLikeDate(datetime[1]!)) return 'datetime';
  return 'text';
}

/** The column's type: the type of at least 80 % of its non-empty values, a common widening, or text. */
export function columnType(types: InferredType[]): InferredType {
  const filled = types.filter((type) => type !== 'empty');
  if (filled.length === 0) return 'empty';
  const counts = new Map<InferredType, number>();
  for (const type of filled) counts.set(type, (counts.get(type) ?? 0) + 1);
  const [top, topCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  if (topCount / filled.length >= 0.8) return top;
  const kinds = new Set(counts.keys());
  const within = (allowed: InferredType[]) => [...kinds].every((kind) => allowed.includes(kind));
  if (within(['integer', 'decimal'])) return 'decimal';
  if (within(['date', 'datetime'])) return 'datetime';
  if (within(['integer', 'phone'])) return 'phone';
  return 'text';
}

export function discoverSchema(document: SourceDocument): SourceSchema {
  const total = document.rows.length;
  // DR-194: a Zenchef export's empty marker is an empty cell (no sample, no type).
  const readCell = cellReader(document.header);
  const columns: SourceColumn[] = document.header.map((name, index) => {
    const trimmed = document.rows.map((row) => readCell(row[index]));
    const filled = trimmed.filter((value) => value !== '');
    const distinct = new Set(filled);
    const samples: string[] = [];
    for (const value of filled) {
      if (samples.length >= IMPORT_LIMITS.samples) break;
      const short = value.length > 120 ? `${value.slice(0, 117)}...` : value;
      if (!samples.includes(short)) samples.push(short);
    }
    return {
      name,
      inferredType: columnType(trimmed.map(inferValueType)),
      samples,
      nullRatio: total === 0 ? 1 : round((total - filled.length) / total),
      uniqueRatio: filled.length === 0 ? 0 : round(distinct.size / filled.length),
    };
  });
  return {
    sourceType: document.sourceType,
    encoding: document.encoding,
    sheet: document.sheet,
    recordCount: total,
    columns,
    ...(document.serviceList ? { serviceList: document.serviceList.summary } : {}),
  };
}

const round = (value: number) => Math.round(value * 1000) / 1000;
