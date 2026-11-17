// A minimal SMTP mail catcher for the end-to-end tests (block B37): it accepts
// every message on 127.0.0.1:<port> and appends it, raw, as one JSON line to
// <file>. It stands in for the Mailpit container of docker-compose.yml on
// machines without Docker. Test data only: it never relays anything.
//
//   node mail-catcher.mjs <port> <file>
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:net';

const [port, file] = process.argv.slice(2);
if (!port || !file) throw new Error('usage: mail-catcher.mjs <port> <file>');

createServer((socket) => {
  socket.setEncoding('utf8');
  let buffer = '';
  let data = null; // the message text while in DATA mode
  let to = [];
  const reply = (line) => socket.write(`${line}\r\n`);
  reply('220 guestit-e2e mail catcher');
  socket.on('data', (chunk) => {
    buffer += chunk;
    for (;;) {
      if (data !== null) {
        const end = buffer.indexOf('\r\n.\r\n');
        if (end === -1) return;
        data += buffer.slice(0, end);
        buffer = buffer.slice(end + 5);
        const raw = data.replace(/^\.\./gm, '.');
        appendFileSync(file, `${JSON.stringify({ to, raw, at: new Date().toISOString() })}\n`);
        data = null;
        to = [];
        reply('250 OK queued');
        continue;
      }
      const newline = buffer.indexOf('\r\n');
      if (newline === -1) return;
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 2);
      const verb = line.slice(0, 4).toUpperCase();
      if (verb === 'EHLO' || verb === 'HELO') reply('250 guestit-e2e');
      else if (verb === 'MAIL') reply('250 OK');
      else if (verb === 'RCPT') {
        to.push(line.replace(/^RCPT TO:\s*<?([^>]*)>?.*$/i, '$1'));
        reply('250 OK');
      } else if (verb === 'DATA') {
        data = '';
        reply('354 End data with <CR><LF>.<CR><LF>');
      } else if (verb === 'RSET') {
        to = [];
        reply('250 OK');
      } else if (verb === 'QUIT') {
        reply('221 Bye');
        socket.end();
        return;
      } else reply('250 OK');
    }
  });
  socket.on('error', () => undefined);
}).listen(Number(port), '127.0.0.1');
