import type { ImportSourceType } from '@guestit/contracts';
import { z } from 'zod';
import type { ObjectStore } from '../files/object-store.ts';
import { ImportFileError } from './errors.ts';
import { readDocument } from './formats.ts';
import { finish, type SourceDocument } from './source.ts';

/**
 * One job's data as the analysis, the mapping check and the dry run read it
 * (FEAT-027): the stored file (or its part), or — for a document the AI layer
 * read — the table it produced, kept privately next to the file, so every
 * step reads exactly the same rows and the model is called once.
 */
export interface StoredSource {
  file_ref: string;
  source_type: string;
  part: string | null;
  extracted_ref: string | null;
}

const Extracted = z.object({ header: z.array(z.string()), rows: z.array(z.array(z.string())) });

/** Null when the stored file is gone. Throws ImportFileError or NeedsExtractionError like the readers. */
export async function loadDocument(store: ObjectStore, source: StoredSource): Promise<SourceDocument | null> {
  const type = source.source_type as ImportSourceType;
  if (source.extracted_ref) {
    const stored = await store.get('quarantine', source.extracted_ref);
    if (!stored) return null;
    const parsed = Extracted.safeParse(JSON.parse(stored.toString('utf8')));
    if (!parsed.success) throw new ImportFileError('extraction_failed');
    return finish(type, 'utf-8', null, parsed.data.header, parsed.data.rows);
  }
  const bytes = await store.get('quarantine', source.file_ref);
  if (!bytes) return null;
  return readDocument(bytes, type, source.part);
}

/** The key of a document's extracted table, next to its file. */
export const extractedKey = (fileRef: string) => `${fileRef}.extracted.json`;
