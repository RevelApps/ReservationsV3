// End-to-end doubles of the storage emulator and the malware scanner (block
// B30), like the mail catcher: without Docker the browser flow still runs the
// real api and worker against them. The real s3mock and ClamAV are tested in
// apps/api/test/files/attachments.storage.integration.test.ts.
//
//   node file-doubles.mjs <storagePort> <scannerPort>
//
// Storage: path-style S3 in memory — PUT (also CopyObject), GET, HEAD, DELETE;
// no signature check. Scanner: clamd's zINSTREAM; it reports the EICAR test
// string anywhere in a file (ClamAV only at the start), so a PDF can carry it.
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';

const [storagePort, scannerPort] = process.argv.slice(2).map(Number);
const objects = new Map();
const EICAR = 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE';

/** The AWS SDK may send a body as aws-chunked: `<hex size>[;…]\r\n<bytes>\r\n … 0\r\n<trailers>`. */
function decodeChunked(body) {
  const parts = [];
  let at = 0;
  for (;;) {
    const lineEnd = body.indexOf('\r\n', at);
    if (lineEnd < 0) break;
    const size = parseInt(body.subarray(at, lineEnd).toString('latin1').split(';')[0], 16);
    if (!size) break;
    parts.push(body.subarray(lineEnd + 2, lineEnd + 2 + size));
    at = lineEnd + 2 + size + 2;
  }
  return Buffer.concat(parts);
}

function notFound(response, head) {
  response.writeHead(404, { 'Content-Type': 'application/xml' });
  response.end(
    head ? undefined : '<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>',
  );
}

createHttpServer((request, response) => {
  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => {
    const path = decodeURIComponent(new URL(request.url, 'http://storage').pathname);
    const raw = Buffer.concat(chunks);
    const chunked =
      /aws-chunked/.test(request.headers['content-encoding'] ?? '') ||
      /^STREAMING-/.test(request.headers['x-amz-content-sha256'] ?? '');
    if (request.method === 'PUT') {
      const source = request.headers['x-amz-copy-source'];
      if (source) {
        const from = `/${decodeURIComponent(String(source)).replace(/^\//, '').split('?')[0]}`;
        const object = objects.get(from);
        if (!object) return notFound(response, false);
        objects.set(path, object);
        response.writeHead(200, { 'Content-Type': 'application/xml' });
        return response.end(
          `<?xml version="1.0"?><CopyObjectResult><ETag>"e2e"</ETag><LastModified>${new Date().toISOString()}</LastModified></CopyObjectResult>`,
        );
      }
      objects.set(path, {
        bytes: chunked ? decodeChunked(raw) : raw,
        type: request.headers['content-type'] ?? 'application/octet-stream',
      });
      response.writeHead(200, { ETag: '"e2e"' });
      return response.end();
    }
    if (request.method === 'GET' || request.method === 'HEAD') {
      const object = objects.get(path);
      if (!object) return notFound(response, request.method === 'HEAD');
      response.writeHead(200, { 'Content-Type': object.type, 'Content-Length': object.bytes.length, ETag: '"e2e"' });
      return response.end(request.method === 'GET' ? object.bytes : undefined);
    }
    if (request.method === 'DELETE') {
      objects.delete(path);
      response.writeHead(204);
      return response.end();
    }
    response.writeHead(405);
    response.end();
  });
}).listen(storagePort, '127.0.0.1');

createTcpServer((socket) => {
  let buffer = Buffer.alloc(0);
  let started = false;
  const data = [];
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (!started) {
      const end = buffer.indexOf(0);
      if (end < 0) return;
      started = true;
      buffer = buffer.subarray(end + 1);
    }
    while (buffer.length >= 4) {
      const size = buffer.readUInt32BE(0);
      if (size === 0) {
        const found = Buffer.concat(data).includes(EICAR);
        socket.end(found ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
        return;
      }
      if (buffer.length < 4 + size) return;
      data.push(buffer.subarray(4, 4 + size));
      buffer = buffer.subarray(4 + size);
    }
  });
  socket.on('error', () => socket.destroy());
}).listen(scannerPort, '127.0.0.1');
