import type { ImportFailure } from '@guestit/contracts';

/** A file that cannot be analysed (block B23): recorded on the job, never retried. */
export class ImportFileError extends Error {
  constructor(readonly failure: ImportFailure) {
    super(`import file: ${failure}`);
    this.name = 'ImportFileError';
  }
}
