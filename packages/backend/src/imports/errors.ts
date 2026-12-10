import type { ImportFailure } from '@guestit/contracts';

/** A file that cannot be analysed (block B23): recorded on the job, never retried. */
export class ImportFileError extends Error {
  constructor(readonly failure: ImportFailure) {
    super(`import file: ${failure}`);
    this.name = 'ImportFileError';
  }
}

/** The model declined the request (`stop_reason: refusal`, FEAT-025): the mapping stays manual. */
export class AiRefusedError extends Error {
  override readonly name = 'AiRefusedError';
}
