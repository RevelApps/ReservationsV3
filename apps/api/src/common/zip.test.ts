import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { csv } from './csv';
import { zip } from './zip';

/** Reads a ZIP through its central directory, the way an archive tool does. */
function read(archive: Buffer): Map<string, Buffer> {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(-1);
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(archive.readUInt32LE(at)).toBe(0x02014b50);
    const crc = archive.readUInt32LE(at + 16);
    const size = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const local = archive.readUInt32LE(at + 42);
    const name = archive.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    expect(archive.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const data = inflateRawSync(archive.subarray(start, start + size));
    expect(crc32(data) >>> 0).toBe(crc);
    files.set(name, data);
    at += 46 + nameLength;
  }
  return files;
}

describe('zip (block B28b: the organisation export)', () => {
  it('writes deflated files with UTF-8 names that read back byte for byte', () => {
    const big = Buffer.from('reservering;'.repeat(10_000));
    const archive = zip([
      { name: 'guest.csv', data: Buffer.from('naam\r\nJosé\r\n') },
      { name: 'café/leeg.csv', data: Buffer.alloc(0) },
      { name: 'big.csv', data: big },
    ]);
    const files = read(archive);
    expect([...files.keys()]).toEqual(['guest.csv', 'café/leeg.csv', 'big.csv']);
    expect(files.get('guest.csv')!.toString()).toBe('naam\r\nJosé\r\n');
    expect(files.get('café/leeg.csv')!.length).toBe(0);
    expect(files.get('big.csv')!.equals(big)).toBe(true);
    expect(archive.length).toBeLessThan(big.length / 10);
  });

  it('is accepted by an independent archive reader when one is installed', () => {
    let python = true;
    try {
      execFileSync('python3', ['--version'], { stdio: 'ignore' });
    } catch {
      python = false;
    }
    if (!python) return; // the structural test above already reads the archive
    const dir = mkdtempSync(join(tmpdir(), 'zip-'));
    try {
      writeFileSync(join(dir, 'a.zip'), zip([{ name: 'tafel.csv', data: Buffer.from('label\r\nT1\r\n') }]));
      const out = execFileSync('python3', [
        '-I',
        '-c',
        'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;sys.stdout.write(z.read("tafel.csv").decode())',
        join(dir, 'a.zip'),
      ]).toString();
      expect(out).toBe('label\r\nT1\r\n');
      expect(readFileSync(join(dir, 'a.zip')).subarray(0, 2).toString()).toBe('PK');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('csv (block B28b)', () => {
  it('quotes, keeps accents with a byte-order mark and guards spreadsheet formulas', () => {
    const out = csv(
      ['name', 'note', 'party', 'at', 'tags', 'empty'],
      [
        {
          name: '=HYPERLINK("x")',
          note: 'tafel bij het raam, "graag"\nlet op',
          party: 4,
          at: new Date('2026-12-01T18:00:00Z'),
          tags: ['vip'],
          empty: null,
        },
        { name: '+31 6', note: '@home', party: -1, at: null, tags: null, empty: undefined },
      ],
    ).toString('utf8');
    expect(out.startsWith('\uFEFFname,note,party,at,tags,empty\r\n')).toBe(true);
    const [, first, second] = out.slice(1).split('\r\n');
    expect(first).toBe(
      `"'=HYPERLINK(""x"")","tafel bij het raam, ""graag""\nlet op",4,2026-12-01T18:00:00.000Z,"[""vip""]",`,
    );
    // Text that looks like a formula is defused; a real negative number stays a number.
    expect(second).toBe(`'+31 6,'@home,-1,,,`);
  });
});
