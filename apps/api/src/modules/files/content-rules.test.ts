import { describe, expect, it } from 'vitest';
import {
  detectType,
  exifOrientation,
  fileNameFor,
  prepareContent,
  stripJpeg,
  stripPng,
  stripWebp,
} from './content-rules';
import { heic, html, jpegWithExif, pdf, pngWithText, svg, webpWithExif } from './test-files';

// Block B30 (FEAT-005 P3, P7; register DR-91 a, b): the type comes from the
// bytes only, and image metadata never reaches storage.

describe('the type is decided by the bytes', () => {
  it('JPEG, PNG, WebP and PDF are allowed', () => {
    expect(detectType(jpegWithExif())).toBe('image/jpeg');
    expect(detectType(pngWithText())).toBe('image/png');
    expect(detectType(webpWithExif())).toBe('image/webp');
    expect(detectType(pdf())).toBe('application/pdf');
  });

  it('HEIC, SVG, HTML, an empty file and random bytes are refused, whatever the name says', () => {
    for (const bytes of [heic(), svg(), html(), Buffer.alloc(0), Buffer.from('MZ\x90\x00 executable')]) {
      expect(detectType(bytes)).toBeNull();
      expect(prepareContent(bytes)).toEqual({ ok: false, problem: 'type' });
    }
  });

  it('a file that starts like an image but is cut off is refused as malformed', () => {
    expect(prepareContent(pngWithText().subarray(0, 40))).toEqual({ ok: false, problem: 'malformed' });
    expect(prepareContent(jpegWithExif().subarray(0, 30))).toEqual({ ok: false, problem: 'malformed' });
    const webp = webpWithExif();
    webp.writeUInt32LE(webp.length * 2, 4); // a RIFF size beyond the end
    expect(prepareContent(webp)).toEqual({ ok: false, problem: 'malformed' });
  });
});

describe('image metadata is removed before storing (acceptance 7)', () => {
  it('JPEG: the EXIF with its GPS position, XMP and comments go; only the orientation stays', () => {
    const original = jpegWithExif({ orientation: 6 });
    expect(original.includes(Buffer.from('GPS-SECRET'))).toBe(true);
    const stripped = stripJpeg(original);
    expect(stripped.includes(Buffer.from('GPS-SECRET'))).toBe(false);
    expect(stripped.includes(Buffer.from('http://ns.adobe.com/xap'))).toBe(false);
    expect(stripped.includes(Buffer.from('a comment'))).toBe(false);
    // JFIF stays, the image data is copied unchanged, the photo keeps its rotation.
    expect(stripped.includes(Buffer.from('JFIF\0'))).toBe(true);
    expect(stripped.subarray(-6).equals(original.subarray(-6))).toBe(true);
    const app1 = stripped.indexOf(Buffer.from('Exif\0\0'));
    expect(exifOrientation(stripped.subarray(app1))).toBe(6);
    expect(prepareContent(original)).toMatchObject({ ok: true, type: 'image/jpeg' });
  });

  it('JPEG with the normal orientation keeps no EXIF at all', () => {
    expect(stripJpeg(jpegWithExif({ orientation: 1 })).includes(Buffer.from('Exif\0\0'))).toBe(false);
  });

  it('PNG: text, EXIF and time chunks go; the image chunks stay', () => {
    const stripped = stripPng(pngWithText());
    for (const gone of ['tEXt', 'eXIf', 'tIME', 'GPS-SECRET']) expect(stripped.includes(Buffer.from(gone))).toBe(false);
    for (const kept of ['IHDR', 'IDAT', 'IEND']) expect(stripped.includes(Buffer.from(kept))).toBe(true);
  });

  it('WebP: the EXIF and XMP chunks go, their flags are cleared and the RIFF size is right', () => {
    const stripped = stripWebp(webpWithExif());
    expect(stripped.includes(Buffer.from('GPS-SECRET'))).toBe(false);
    expect(stripped.includes(Buffer.from('EXIF'))).toBe(false);
    expect(stripped.readUInt32LE(4)).toBe(stripped.length - 8);
    const vp8x = stripped.indexOf(Buffer.from('VP8X'));
    expect(stripped[vp8x + 8]! & 0x0c).toBe(0);
  });

  it('stripping is deterministic, so the same file pasted twice has the same checksum', () => {
    expect(stripJpeg(jpegWithExif()).equals(stripJpeg(jpegWithExif()))).toBe(true);
  });

  it('a PDF is stored unchanged: it is never interpreted', () => {
    const file = pdf();
    expect(prepareContent(file)).toEqual({ ok: true, type: 'application/pdf', bytes: file });
  });
});

describe('file names', () => {
  const local = { date: '2026-11-05', time: '14:12' };
  it('a pasted screenshot gets schermafbeelding-<date>-<time>.png (FEAT-005 P4)', () => {
    expect(fileNameFor(undefined, 'image/png', local)).toBe('schermafbeelding-2026-11-05-1412.png');
    expect(fileNameFor('  ', 'image/png', local)).toBe('schermafbeelding-2026-11-05-1412.png');
  });

  it('paths, control characters and a lying extension are removed; the detected type names the extension', () => {
    expect(fileNameFor('C:\\Users\\x\\factuur.png', 'application/pdf', local)).toBe('factuur.pdf');
    expect(fileNameFor('../../etc/pass"wd\u0000.jpg', 'image/jpeg', local)).toBe('passwd.jpg');
    expect(fileNameFor('x'.repeat(300), 'image/webp', local)).toHaveLength(110 + 5);
  });
});
