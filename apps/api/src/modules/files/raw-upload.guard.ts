import { createHash } from 'node:crypto';
import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ATTACHMENT_LIMITS } from '@guestit/contracts';
import type { Request } from 'express';
import { ApiError } from '../../common/api-error';
import { tooLarge } from './attachments.service';

/** What the browser may declare for an upload; JSON and forms are never accepted here. */
const UPLOAD_TYPES = new Set(['application/octet-stream', 'image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

const RAW_UPLOAD = Symbol('guestit.rawUpload');

/**
 * Reads the upload's raw bytes. A route guard runs after the global access
 * guard (authenticated, permitted, in scope: nobody streams 10 MB without
 * that) and before the idempotency interceptor, which fingerprints
 * `request.body`: the body becomes the file's SHA-256, size and name, so a
 * reused Idempotency-Key with another file is refused instead of replayed.
 */
@Injectable()
export class RawUploadGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { [RAW_UPLOAD]?: Buffer }>();
    const declared = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (!UPLOAD_TYPES.has(declared)) {
      throw new ApiError(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'validation',
        'ATTACHMENT_TYPE',
        'Only JPEG, PNG and WebP images and PDF documents can be attached.',
        [{ field: 'file', code: 'ATTACHMENT_TYPE' }],
      );
    }
    const bytes = await readBody(request, ATTACHMENT_LIMITS.fileBytes, tooLarge);
    request[RAW_UPLOAD] = bytes;
    request.body = {
      sha256: createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
      filename: typeof request.query.filename === 'string' ? request.query.filename : null,
    };
    return true;
  }
}

export function uploadedBytes(request: Request & { [RAW_UPLOAD]?: Buffer }): Buffer {
  const bytes = request[RAW_UPLOAD];
  if (!bytes) throw new Error('the upload guard did not run');
  return bytes;
}

/**
 * Reads the raw body, refusing anything over `max` bytes before and while
 * reading (also the import upload, block B23, with its own error).
 */
export function readBody(request: Request, max: number, onTooLarge: () => Error): Promise<Buffer> {
  const declared = Number(request.headers['content-length'] ?? NaN);
  if (Number.isFinite(declared) && declared > max) return Promise.reject(onTooLarge());
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    let done = false;
    request.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > max) {
        done = true;
        request.removeAllListeners('data');
        request.resume();
        reject(onTooLarge());
        return;
      }
      parts.push(chunk);
    });
    request.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(parts));
    });
    request.on('error', (error) => {
      if (done) return;
      done = true;
      reject(error);
    });
  });
}
