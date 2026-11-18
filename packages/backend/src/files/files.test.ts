import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { clamdScanner, parseClamdReply, ScannerUnavailableError, scannerUrlFromEnv } from './malware-scanner.ts';
import { attachmentKey, memoryObjectStore, objectStoreConfigFromEnv } from './object-store.ts';

// Block B30 (decision T12; ADR 0018): the clamd INSTREAM framing and its
// fail-closed answers against a local stand-in; the real ClamAV with the
// EICAR test file is in apps/api/test/attachments (it needs the scanner).

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

/** A stand-in clamd: collects the framed stream, then answers with `reply` (or nothing). */
function fakeClamd(reply: string | null): Promise<{ url: URL; received: () => Buffer }> {
  let received = Buffer.alloc(0);
  return new Promise((resolve) => {
    server = createServer((socket) => {
      let buffer = Buffer.alloc(0);
      socket.on('data', (data: Buffer) => {
        buffer = Buffer.concat([buffer, data]);
        const command = 'zINSTREAM\0';
        if (buffer.length < command.length) return;
        expect(buffer.subarray(0, command.length).toString('latin1')).toBe(command);
        let at = command.length;
        const parts: Buffer[] = [];
        while (at + 4 <= buffer.length) {
          const size = buffer.readUInt32BE(at);
          if (size === 0) {
            received = Buffer.concat(parts);
            if (reply !== null) socket.end(`${reply}\0`);
            return;
          }
          if (at + 4 + size > buffer.length) return;
          parts.push(buffer.subarray(at + 4, at + 4 + size));
          at += 4 + size;
        }
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server!.address() as { port: number }).port;
      resolve({ url: new URL(`tcp://127.0.0.1:${port}`), received: () => received });
    });
  });
}

describe('the clamd scanner (fail closed)', () => {
  it('streams the bytes in framed chunks and reads a clean answer', async () => {
    const clamd = await fakeClamd('stream: OK');
    const bytes = Buffer.alloc(200_000, 7); // more than one 64 KiB chunk
    await expect(clamdScanner(clamd.url).scan(bytes)).resolves.toEqual({ clean: true });
    expect(clamd.received().equals(bytes)).toBe(true);
  });

  it('a finding names the signature', async () => {
    const clamd = await fakeClamd('stream: Eicar-Test-Signature FOUND');
    await expect(clamdScanner(clamd.url).scan(Buffer.from('x'))).resolves.toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
  });

  it('an error reply, a refused connection and a timeout are errors, never a clean verdict', async () => {
    const limit = await fakeClamd('INSTREAM size limit exceeded. ERROR');
    await expect(clamdScanner(limit.url).scan(Buffer.from('x'))).rejects.toBeInstanceOf(ScannerUnavailableError);
    await new Promise<void>((done) => server!.close(() => done()));
    server = undefined;
    await expect(clamdScanner(limit.url).scan(Buffer.from('x'))).rejects.toBeInstanceOf(ScannerUnavailableError);
    const silent = await fakeClamd(null);
    await expect(clamdScanner(silent.url, { timeoutMs: 200 }).scan(Buffer.from('x'))).rejects.toThrow(/timeout/);
  });

  it('only exact answers count', () => {
    expect(parseClamdReply('stream: OK\0')).toEqual({ clean: true });
    expect(() => parseClamdReply('')).toThrow(ScannerUnavailableError);
    expect(() => parseClamdReply('stream: OK but not really')).toThrow(ScannerUnavailableError);
  });

  it('MALWARE_SCANNER_URL must be tcp://host:port', () => {
    expect(scannerUrlFromEnv({})).toBeNull();
    expect(scannerUrlFromEnv({ MALWARE_SCANNER_URL: 'tcp://localhost:3310' })!.port).toBe('3310');
    expect(() => scannerUrlFromEnv({ MALWARE_SCANNER_URL: 'http://localhost:3310' })).toThrow();
  });
});

describe('object storage configuration and keys', () => {
  it('needs both buckets and credentials; keys carry the tenant path', () => {
    expect(objectStoreConfigFromEnv({ OBJECT_STORAGE_BUCKET_CLEAN: 'c' })).toBeNull();
    expect(
      objectStoreConfigFromEnv({
        OBJECT_STORAGE_BUCKET_QUARANTINE: 'q',
        OBJECT_STORAGE_BUCKET_CLEAN: 'c',
        OBJECT_STORAGE_ACCESS_KEY: 'a',
        OBJECT_STORAGE_SECRET_KEY: 's',
      }),
    ).toMatchObject({ buckets: { quarantine: 'q', clean: 'c' }, region: 'eu-central-1', endpoint: undefined });
    expect(attachmentKey({ organisationId: 'o', locationId: 'l', reservationId: 'r', attachmentId: 'a' })).toBe(
      'org/o/loc/l/res/r/a',
    );
  });

  it('the in-memory store used by unit tests copies between areas', async () => {
    const store = memoryObjectStore();
    await store.put('quarantine', 'k', Buffer.from('x'), 'image/png');
    await store.copy('quarantine', 'clean', 'k');
    await store.remove('quarantine', 'k');
    expect(await store.get('clean', 'k')).toEqual(Buffer.from('x'));
    expect(await store.exists('quarantine', 'k')).toBe(false);
  });
});
