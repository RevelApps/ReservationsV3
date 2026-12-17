import {
  AiSourceRecognition,
  IMPORT_LIMITS,
  type ImportNote,
  type ImportSourceType,
  TARGET_FIELD_KEYS,
  type TargetField,
} from '@guestit/contracts';
import { z } from 'zod';
import type { AiExtractionPart, AiExtractionRequest } from './ai.ts';
import { ImportFileError } from './errors.ts';
import { decodeText, finish, type SourceDocument } from './source.ts';

/**
 * Document extraction (FEAT-027; DR-178 b): a PDF without a text table, a scan,
 * a photo or prose is read by the AI layer — only with the person's consent
 * for this import, only while AI_IMPORT_DOCUMENTS is on and, in production,
 * the provider is verified. The answer is untrusted input like every AI
 * answer: parsed strictly, every field against the allowlist, values cut to
 * the cell limit. What it finds becomes an ordinary table (one column per
 * target field plus the page) and goes through the same review, dry run and
 * commit as any file. Nothing is written without the person's confirmation.
 */

/** Claude reads at most 32 MB and 100 pages of a PDF in one request. */
const PDF_BYTES = 32 * 1024 * 1024;

export const PAGE_COLUMN = 'Page';

export const EXTRACTION_INSTRUCTIONS =
  'Extract the guests and reservations in this document. Return one record per reservation, or per guest when ' +
  'the document only lists guests. Use only the listed target fields; put each value exactly ' +
  'as written (do not translate, correct or complete it); give the page it is on and your confidence between 0 ' +
  'and 1. Leave out anything you cannot read with certainty. List the kinds of information the document holds ' +
  'that fit no target field (for example "loyalty points") in "unsupported", without personal details. Also say ' +
  'which reservation system the document probably comes from in "source", or null when unsure.';

const AiExtractionAnswer = z.strictObject({
  records: z
    .array(
      z.strictObject({
        page: z.number().min(0).max(10_000).nullable(),
        confidence: z.number().min(0).max(1),
        fields: z
          .array(z.strictObject({ field: z.string().max(60), value: z.string().max(IMPORT_LIMITS.cellChars) }))
          .max(60),
      }),
    )
    .max(IMPORT_LIMITS.rows),
  unsupported: z.array(z.string()).max(100),
  source: z.unknown().optional(),
});

const ALLOWED = new Set<string>(TARGET_FIELD_KEYS);

export interface ExtractedDocument {
  document: SourceDocument;
  /** The average confidence per target field (the mapping's confidence). */
  confidence: Map<TargetField, number>;
  unsupported: string[];
  notes: ImportNote[];
  records: number;
  source: AiSourceRecognition | null;
}

/** The answer as a table; null when it is not a valid answer or holds no record. */
export function documentFromExtraction(answer: unknown, sourceType: ImportSourceType): ExtractedDocument | null {
  const parsed = AiExtractionAnswer.safeParse(answer);
  if (!parsed.success) return null;
  const sums = new Map<TargetField, { total: number; count: number }>();
  const unknownFields = new Set<string>();
  const records = parsed.data.records.flatMap((record) => {
    const values = new Map<TargetField, string>();
    for (const { field, value } of record.fields) {
      if (!ALLOWED.has(field)) {
        unknownFields.add(field);
        continue;
      }
      if (value.trim() === '' || values.has(field as TargetField)) continue;
      values.set(field as TargetField, value);
      const sum = sums.get(field as TargetField) ?? { total: 0, count: 0 };
      sums.set(field as TargetField, { total: sum.total + record.confidence, count: sum.count + 1 });
    }
    return values.size > 0 ? [{ page: record.page, values }] : [];
  });
  if (records.length === 0) return null;
  // Target-field order, so the same document always gives the same columns.
  const fields = TARGET_FIELD_KEYS.filter((field) => sums.has(field));
  const header = [PAGE_COLUMN, ...fields];
  const rows = records.map((record) => [
    record.page === null ? '' : String(Math.round(record.page)),
    ...fields.map((field) => record.values.get(field) ?? ''),
  ]);
  let document: SourceDocument;
  try {
    document = finish(sourceType, 'utf-8', null, header, rows);
  } catch (error) {
    if (error instanceof ImportFileError) return null;
    throw error;
  }
  const confidence = new Map(
    fields.map((field) => {
      const sum = sums.get(field)!;
      return [field, Math.round((sum.total / sum.count) * 1000) / 1000] as const;
    }),
  );
  const unsupported = [...new Set(parsed.data.unsupported.map((text) => text.replace(/\s+/g, ' ').trim()))]
    .filter((text) => text !== '')
    .map((text) => text.slice(0, 100))
    .slice(0, 20);
  const notes: ImportNote[] =
    unknownFields.size > 0 ? [{ code: 'extraction_field_unsupported', count: unknownFields.size }] : [];
  const source = AiSourceRecognition.safeParse(parsed.data.source);
  return {
    document,
    confidence,
    unsupported,
    notes,
    records: records.length,
    source: source.success ? source.data : null,
  };
}

/** What is sent for one document: the PDF itself, the image, or the text. */
export function extractionRequest(
  bytes: Buffer,
  sourceType: ImportSourceType,
  targetFields: readonly TargetField[],
): AiExtractionRequest {
  const parts: AiExtractionPart[] = [];
  if (sourceType === 'pdf') {
    if (bytes.length > PDF_BYTES) throw new ImportFileError('extraction_failed');
    parts.push({ kind: 'pdf', data: bytes });
  } else if (sourceType === 'image') {
    parts.push({ kind: 'image', page: 1, mediaType: imageType(bytes), data: bytes });
  } else {
    const text = decodeText(bytes).text.replace(/^\uFEFF/, '');
    parts.push({ kind: 'text', page: 1, text: text.slice(0, 400_000) });
  }
  return { instructions: EXTRACTION_INSTRUCTIONS, targetFields, parts };
}

function imageType(bytes: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' {
  if (bytes[0] === 0x89) return 'image/png';
  if (bytes[0] === 0xff) return 'image/jpeg';
  if (bytes.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  return 'image/webp';
}
