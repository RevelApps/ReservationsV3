import type { ImportFailure } from '@guestit/contracts';

/** A file that cannot be analysed (block B23): recorded on the job, never retried. */
export class ImportFileError extends Error {
  constructor(readonly failure: ImportFailure) {
    super(`import file: ${failure}`);
    this.name = 'ImportFileError';
  }
}

/** The model declined the request (`stop_reason: refusal`, FEAT-027): the mapping stays manual. */
export class AiRefusedError extends Error {
  override readonly name = 'AiRefusedError';
}

/**
 * FEAT-027 (DR-178 b): a document without a table — it can only be read by the
 * AI layer, with the person's consent. Not a failure of the file.
 */
export class NeedsExtractionError extends Error {
  override readonly name = 'NeedsExtractionError';
  constructor(readonly reason: 'no_table' | 'image') {
    super(`import document needs extraction: ${reason}`);
  }
}
