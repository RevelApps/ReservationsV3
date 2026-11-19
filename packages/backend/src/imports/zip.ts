import { inflateRawSync } from 'node:zlib';
import { ImportFileError } from './errors.ts';

/**
 * A minimal, defensive ZIP reader for XLSX files (block B23; DR-101 c): the
 * central directory only, stored or deflated entries, no ZIP64, no
 * encryption. Limits guard against zip bombs: entries, the uncompressed
 * size of each entry and of the whole archive.
 */
export const ZIP_LIMITS = { entries: 2_000, entryBytes: 64 * 1024 * 1024, totalBytes: 128 * 1024 * 1024 } as const;

export interface ZipEntry {
  name: string;
  read(): Buffer;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function readZip(bytes: Buffer): Map<string, ZipEntry> {
  const eocd = findEndOfCentralDirectory(bytes);
  const count = bytes.readUInt16LE(eocd + 10);
  const offset = bytes.readUInt32LE(eocd + 16);
  if (count > ZIP_LIMITS.entries) throw new ImportFileError('zip_unsafe');
  if (offset === 0xffffffff || count === 0xffff) throw new ImportFileError('unreadable'); // ZIP64
  const entries = new Map<string, ZipEntry>();
  let declaredTotal = 0;
  let at = offset;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== CENTRAL) throw new ImportFileError('unreadable');
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    const compressed = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (flags & 0x1) throw new ImportFileError('unreadable'); // encrypted
    if (size > ZIP_LIMITS.entryBytes) throw new ImportFileError('zip_unsafe');
    declaredTotal += size;
    if (declaredTotal > ZIP_LIMITS.totalBytes) throw new ImportFileError('zip_unsafe');
    if (method !== 0 && method !== 8) throw new ImportFileError('unreadable');
    entries.set(name, {
      name,
      read: () => {
        if (local + 30 > bytes.length || bytes.readUInt32LE(local) !== LOCAL) throw new ImportFileError('unreadable');
        const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
        const data = bytes.subarray(start, start + compressed);
        if (data.length !== compressed) throw new ImportFileError('unreadable');
        if (method === 0) return data;
        try {
          // The declared size can lie: inflating stops at the limit either way.
          return inflateRawSync(data, { maxOutputLength: Math.min(size, ZIP_LIMITS.entryBytes) || 1 });
        } catch (error) {
          if (error instanceof RangeError) throw new ImportFileError('zip_unsafe');
          throw new ImportFileError('unreadable');
        }
      },
    });
  }
  return entries;
}

function findEndOfCentralDirectory(bytes: Buffer): number {
  const stop = Math.max(0, bytes.length - 22 - 0xffff);
  for (let at = bytes.length - 22; at >= stop; at -= 1) {
    if (bytes.readUInt32LE(at) === EOCD) return at;
  }
  throw new ImportFileError('unreadable');
}
