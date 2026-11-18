import { deflateSync } from 'node:zlib';

/**
 * Small, valid test files built byte by byte (block B30): images carrying
 * metadata that must not survive (an EXIF block with a fake GPS marker, XMP,
 * comments, text chunks), a PDF, and files that are not allowed. Shared by
 * the unit, integration and security tests.
 */

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A 1×1 PNG; `seed` changes one pixel so files differ. */
export function png(seed = 0): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(Buffer.from([0, seed & 0xff, 0x80, 0x40]))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function pngWithText(): Buffer {
  const plain = png();
  const iend = plain.length - 12;
  return Buffer.concat([
    plain.subarray(0, iend),
    pngChunk('tEXt', Buffer.from('Comment\0GPS-SECRET 52.09,5.12', 'latin1')),
    pngChunk('eXIf', Buffer.from('MM\0*GPS-SECRET', 'latin1')),
    pngChunk('tIME', Buffer.from([0x07, 0xea, 11, 5, 14, 12, 0])),
    plain.subarray(iend),
  ]);
}

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function exifPayload(orientation: number): Buffer {
  // Little-endian TIFF with two IFD0 entries: Orientation and a GPS-like ASCII tag.
  const text = Buffer.from('GPS-SECRET 52.0907,5.1214\0', 'latin1');
  const tiff = Buffer.alloc(8 + 2 + 24 + 4);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  tiff.writeUInt16LE(0x8825, 22); // GPSInfo pointer tag, here pointing at text
  tiff.writeUInt16LE(2, 24);
  tiff.writeUInt32LE(text.length, 26);
  tiff.writeUInt32LE(tiff.length, 30);
  tiff.writeUInt32LE(0, 34);
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, text]);
}

/** A structurally valid JPEG (markers only; the scan data is a placeholder) with EXIF, XMP and a comment. */
export function jpegWithExif(options: { orientation?: number; seed?: number } = {}): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    jpegSegment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    jpegSegment(0xe1, exifPayload(options.orientation ?? 6)),
    jpegSegment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta GPS-SECRET/>', 'latin1')),
    jpegSegment(0xfe, Buffer.from('a comment', 'latin1')),
    jpegSegment(0xdb, Buffer.alloc(65, 1)),
    jpegSegment(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0x34, options.seed ?? 0, 0xff, 0xd9]),
  ]);
}

function riffChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

/** An extended WebP (VP8X) with EXIF and XMP chunks. */
export function webpWithExif(): Buffer {
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0x08 | 0x04; // EXIF and XMP present
  const body = Buffer.concat([
    riffChunk('VP8X', vp8x),
    riffChunk('VP8L', Buffer.from([0x2f, 0, 0, 0, 0x10, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0])),
    riffChunk('EXIF', Buffer.from('MM\0*GPS-SECRET', 'latin1')),
    riffChunk('XMP ', Buffer.from('<x:xmpmeta GPS-SECRET/>', 'latin1')),
  ]);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length + 4, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

export function pdf(seed = 0): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\n% ${seed}\ntrailer<</Root 1 0 R>>\n%%EOF\n`,
    'latin1',
  );
}

/** The standard antivirus test file (EICAR): harmless, but every scanner reports it. */
export function eicar(): Buffer {
  return Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*', 'latin1');
}

export const heic = () => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic\0\0\0\0mif1heic')]);
export const svg = () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
export const html = () => Buffer.from('<!doctype html><script>alert(1)</script>');

/** A well-formed PDF that carries the EICAR test string: passes the type check, so only the scan can stop it. */
export function pdfWithEicar(): Buffer {
  return Buffer.concat([pdf(99).subarray(0, -6), Buffer.from('% '), eicar(), Buffer.from('\n%%EOF\n')]);
}

/**
 * A scanner double for tests without ClamAV. It reports the EICAR string
 * anywhere in a file (ClamAV only at the start), so a PDF can carry it
 * through the upload checks to the scan.
 */
export const EICAR_SIGNATURE = 'Eicar-Test-Signature';
export function fakeScanner(): {
  scan: (bytes: Uint8Array) => Promise<{ clean: true } | { clean: false; signature: string }>;
  scanned: number;
} {
  const scanner = {
    scanned: 0,
    scan(bytes: Uint8Array) {
      scanner.scanned += 1;
      return Promise.resolve(
        Buffer.from(bytes).includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')
          ? ({ clean: false, signature: EICAR_SIGNATURE } as const)
          : ({ clean: true } as const),
      );
    },
  };
  return scanner;
}
