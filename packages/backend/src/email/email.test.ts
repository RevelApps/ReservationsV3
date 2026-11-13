import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { EMAIL_LOCALES, emailText } from './texts.ts';
import { smtpTransport } from './transport.ts';

// Block B07: email texts come from the locale files in both languages, and
// the SMTP transport really speaks SMTP (a minimal in-process server).

const placeholders = (text: string) => [...text.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]).sort();

describe('email texts (locale files)', () => {
  it('Dutch and English have the same templates, keys and placeholders', () => {
    const { nl, en } = EMAIL_LOCALES;
    expect(Object.keys(en).sort()).toEqual(Object.keys(nl).sort());
    for (const template of Object.keys(nl) as (keyof typeof nl)[]) {
      const nlEntry = nl[template] as Record<string, string>;
      const enEntry = en[template] as Record<string, string>;
      expect(Object.keys(enEntry).sort(), template).toEqual(Object.keys(nlEntry).sort());
      for (const key of Object.keys(nlEntry)) {
        expect(placeholders(enEntry[key]!), `${template}.${key}`).toEqual(placeholders(nlEntry[key]!));
      }
    }
  });

  it('fills placeholders and refuses a missing value instead of sending "{link}"', () => {
    const text = emailText('en', 'password_reset', 'body', { name: 'Sam', link: 'https://app/reset#token=x' });
    expect(text).toContain('Hello Sam,');
    expect(text).toContain('https://app/reset#token=x');
    expect(() => emailText('nl', 'password_reset', 'body', { name: 'Sam' })).toThrow(/\{link\}/);
  });
});

describe('smtpTransport', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  it('delivers a message over SMTP with sender, recipient, subject and text', async () => {
    const received: string[] = [];
    server = createServer((socket) => {
      let data = false;
      let buffer = '';
      socket.write('220 test ESMTP\r\n');
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let index: number;
        while ((index = buffer.indexOf('\r\n')) >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          if (data) {
            if (line === '.') {
              data = false;
              socket.write('250 queued\r\n');
            } else received.push(line);
            continue;
          }
          const command = line.slice(0, 4).toUpperCase();
          if (command === 'EHLO' || command === 'HELO') socket.write('250 test\r\n');
          else if (command === 'MAIL' || command === 'RCPT') {
            received.push(line);
            socket.write('250 ok\r\n');
          } else if (command === 'DATA') {
            data = true;
            socket.write('354 go\r\n');
          } else if (command === 'QUIT') socket.end('221 bye\r\n');
          else socket.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    await smtpTransport(`smtp://127.0.0.1:${port}`, 'no-reply@guestit.test').send({
      to: 'staff@example.test',
      subject: 'Je wachtwoord opnieuw instellen',
      text: 'Hallo',
    });
    const message = received.join('\n');
    expect(message).toContain('MAIL FROM:<no-reply@guestit.test>');
    expect(message).toContain('RCPT TO:<staff@example.test>');
    expect(message).toMatch(/Subject: .*/);
    expect(message).toContain('Hallo');
  });
});
