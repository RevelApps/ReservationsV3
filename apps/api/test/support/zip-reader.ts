import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inflateRawSync } from 'node:zlib';
import type { Browser } from './auth-client';

/** Downloads a binary answer with a browser's cookies (supertest leaves application/zip unparsed). */
export async function download(app: INestApplication, browser: Browser, path: string) {
  let req = request(app.getHttpServer()).get(path);
  if (browser.cookies.size > 0) {
    req = req.set('Cookie', [...browser.cookies].map(([name, value]) => `${name}=${value}`).join('; '));
  }
  return req.buffer(true).parse((res, done) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  });
}

/** The files of a ZIP, read through its central directory (block B28b: the organisation export). */
export function unzip(archive: Buffer): Map<string, string> {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a zip archive');
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    const size = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const local = archive.readUInt32LE(at + 42);
    const name = archive.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    files.set(
      name,
      inflateRawSync(archive.subarray(start, start + size))
        .toString('utf8')
        .replace(/^\uFEFF/, ''),
    );
    at += 46 + nameLength;
  }
  return files;
}
