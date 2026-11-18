import type { AttachmentType } from '@guestit/contracts';

/**
 * What a reservation attachment may contain (block B30; FEAT-005 P3, P7, P12;
 * register DR-91 a, b). Pure: the type is decided by the bytes, never by the
 * name or the declared content type; image metadata (EXIF with GPS, XMP,
 * IPTC, comments, text chunks) is removed before the file is stored; nothing
 * else is read from a file's content.
 */

export type ContentProblem = 'type' | 'malformed';

export type ContentResult = { ok: true; type: AttachmentType; bytes: Buffer } | { ok: false; problem: ContentProblem };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The allowed type the bytes start with, or null (HEIC, GIF, SVG, HTML, Office, executables …). */
export function detectType(bytes: Buffer): AttachmentType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')
    return 'image/webp';
  if (bytes.length >= 5 && bytes.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

/**
 * Validates the bytes and returns what is stored: images without their
 * metadata, a PDF unchanged (it is never interpreted; the malware scan
 * judges it). A file that claims a type but is not well-formed is refused.
 */
export function prepareContent(bytes: Buffer): ContentResult {
  const type = detectType(bytes);
  if (!type) return { ok: false, problem: 'type' };
  try {
    switch (type) {
      case 'image/jpeg':
        return { ok: true, type, bytes: stripJpeg(bytes) };
      case 'image/png':
        return { ok: true, type, bytes: stripPng(bytes) };
      case 'image/webp':
        return { ok: true, type, bytes: stripWebp(bytes) };
      case 'application/pdf':
        return { ok: true, type, bytes };
    }
  } catch {
    return { ok: false, problem: 'malformed' };
  }
}

class Malformed extends Error {}
const need = (condition: boolean) => {
  if (!condition) throw new Malformed();
};

// ---- JPEG ----

/** APP0 (JFIF), APP2 (ICC colour profile) and APP14 (Adobe colour transform) are kept; other APPn and COM go. */
const JPEG_KEPT_APP = new Set([0xe0, 0xe2, 0xee]);

export function stripJpeg(bytes: Buffer): Buffer {
  need(bytes[0] === 0xff && bytes[1] === 0xd8);
  const parts: Buffer[] = [bytes.subarray(0, 2)];
  let orientation: number | null = null;
  let at = 2;
  for (;;) {
    need(at + 4 <= bytes.length && bytes[at] === 0xff);
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      parts.push(bytes.subarray(at, at + 2));
      break;
    }
    const length = bytes.readUInt16BE(at + 2);
    need(length >= 2 && at + 2 + length <= bytes.length);
    const segment = bytes.subarray(at, at + 2 + length);
    if (marker === 0xda) {
      // Start of scan: the compressed image follows to the end; copied as it is.
      if (orientation !== null && orientation !== 1) parts.splice(1, 0, orientationSegment(orientation));
      parts.push(bytes.subarray(at));
      return Buffer.concat(parts);
    }
    const isApp = marker >= 0xe0 && marker <= 0xef;
    if (marker === 0xe1 && orientation === null) orientation = exifOrientation(segment.subarray(4));
    if (marker === 0xfe || (isApp && !JPEG_KEPT_APP.has(marker))) {
      at += 2 + length;
      continue;
    }
    parts.push(segment);
    at += 2 + length;
  }
  if (orientation !== null && orientation !== 1) parts.splice(1, 0, orientationSegment(orientation));
  return Buffer.concat(parts);
}

/** The Orientation tag (0x0112) of an EXIF block, or null; the rest of the EXIF is never kept. */
export function exifOrientation(payload: Buffer): number | null {
  if (payload.length < 14 || payload.toString('latin1', 0, 6) !== 'Exif\0\0') return null;
  const tiff = payload.subarray(6);
  const little = tiff.toString('latin1', 0, 2) === 'II';
  if (!little && tiff.toString('latin1', 0, 2) !== 'MM') return null;
  const u16 = (o: number) => (little ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (little ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  if (tiff.length < 8 || u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** A minimal APP1 EXIF block holding only the orientation, so phone photos are not shown rotated. */
function orientationSegment(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8); // one entry
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(orientation, 18);
  tiff.writeUInt32BE(0, 22); // no next IFD
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

// ---- PNG ----

/** Text, EXIF and time chunks go; image, palette, transparency and colour chunks stay. */
const PNG_DROPPED = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

export function stripPng(bytes: Buffer): Buffer {
  need(bytes.subarray(0, 8).equals(PNG_SIGNATURE));
  const parts: Buffer[] = [bytes.subarray(0, 8)];
  let at = 8;
  let ended = false;
  while (at < bytes.length) {
    need(at + 12 <= bytes.length);
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    need(/^[A-Za-z]{4}$/.test(type) && at + 12 + length <= bytes.length);
    if (!PNG_DROPPED.has(type)) parts.push(bytes.subarray(at, at + 12 + length));
    at += 12 + length;
    if (type === 'IEND') {
      ended = true;
      break;
    }
  }
  need(ended);
  return Buffer.concat(parts);
}

// ---- WebP ----

export function stripWebp(bytes: Buffer): Buffer {
  need(bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP');
  const declared = bytes.readUInt32LE(4);
  need(declared + 8 <= bytes.length && declared >= 4);
  const chunks: Buffer[] = [];
  let at = 12;
  const end = 8 + declared;
  while (at < end) {
    need(at + 8 <= end);
    const type = bytes.toString('latin1', at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    const padded = size + (size % 2);
    need(at + 8 + size <= end);
    const chunk = Buffer.from(bytes.subarray(at, Math.min(at + 8 + padded, end)));
    if (type === 'VP8X') {
      need(size >= 10);
      chunk[8] = chunk[8]! & ~(0x08 | 0x04); // clear the EXIF and XMP flags
    }
    if (type !== 'EXIF' && type !== 'XMP ') chunks.push(chunk);
    at += 8 + padded;
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length + 4, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

// ---- names ----

const EXTENSION: Record<AttachmentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/**
 * The stored file name: the given one without paths or control characters,
 * at most 120 characters, with the extension of the detected type; a pasted
 * screenshot without a name becomes `schermafbeelding-<date>-<time>.png`
 * (FEAT-005 P4) in the location's local time.
 */
export function fileNameFor(given: string | undefined, type: AttachmentType, local: { date: string; time: string }) {
  const base = (given ?? '')
    .split(/[\\/]/)
    .pop()!
    // Control characters (they could split a header or a log line) and characters no file system accepts.
    .replace(/[\p{Cc}"<>|*?:]/gu, '')
    .trim()
    .replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const stem = base.length > 0 ? base.slice(0, 110) : `schermafbeelding-${local.date}-${local.time.replace(':', '')}`;
  return `${stem}.${EXTENSION[type]}`;
}
