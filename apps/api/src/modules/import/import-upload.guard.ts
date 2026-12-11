import { createHash } from 'node:crypto';
import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { IMPORT_LIMITS } from '@guestit/contracts';
import type { Request } from 'express';
import { ApiError } from '../../common/api-error';
import { readBody } from '../files/raw-upload.guard';

/**
 * What the browser may declare for an import file; the bytes decide what it
 * really is. Not `application/json`: the JSON body parser would read that
 * body first — the web client sends every file as octet-stream.
 */
const UPLOAD_TYPES = new Set([
  'application/octet-stream',
  'text/csv',
  'text/plain',
  'text/tab-separated-values',
  'application/xml',
  'text/xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  // FEAT-025 (DR-164 c, e): the declared type is only a label; the bytes decide.
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'text/html',
  'application/sql',
  'application/x-sql',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/zip',
  'application/x-zip-compressed',
]);

/** FEAT-025: AI_IMPORT_MAX_FILE_SIZE_MB (1–200; default 50 MB, IMPORT_LIMITS.fileBytes). */
export function importFileBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = env.AI_IMPORT_MAX_FILE_SIZE_MB?.trim();
  if (!raw) return IMPORT_LIMITS.fileBytes;
  const mb = Number(raw);
  if (!Number.isInteger(mb) || mb < 1 || mb > 200) {
    throw new Error('AI_IMPORT_MAX_FILE_SIZE_MB must be a whole number of megabytes between 1 and 200');
  }
  return mb * 1024 * 1024;
}

const IMPORT_UPLOAD = Symbol('guestit.importUpload');

export function importTooLarge(): ApiError {
  return new ApiError(
    HttpStatus.PAYLOAD_TOO_LARGE,
    'validation',
    'IMPORT_TOO_LARGE',
    `An import file can be at most ${importFileBytes() / (1024 * 1024)} MB.`,
    [{ field: 'file', code: 'IMPORT_TOO_LARGE' }],
  );
}

/**
 * Reads an import upload's raw bytes (block B23), after the access guard and
 * before the idempotency interceptor, like the attachment upload (block B30):
 * the body becomes the file's SHA-256, size and name.
 */
@Injectable()
export class ImportUploadGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { [IMPORT_UPLOAD]?: Buffer }>();
    const declared = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (!UPLOAD_TYPES.has(declared)) {
      throw new ApiError(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'validation',
        'IMPORT_TYPE',
        'This kind of file cannot be imported.',
        [{ field: 'file', code: 'IMPORT_TYPE' }],
      );
    }
    const bytes = await readBody(request, importFileBytes(), importTooLarge);
    request[IMPORT_UPLOAD] = bytes;
    request.body = {
      sha256: createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
      filename: typeof request.query.filename === 'string' ? request.query.filename : null,
    };
    return true;
  }
}

export function importBytes(request: Request & { [IMPORT_UPLOAD]?: Buffer }): Buffer {
  const bytes = request[IMPORT_UPLOAD];
  if (!bytes) throw new Error('the import upload guard did not run');
  return bytes;
}
