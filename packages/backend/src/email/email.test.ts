import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { EMAIL_LOGO_PATH, EMAIL_SIGNATURE, renderStaffEmail } from './layout.ts';
import { EMAIL_LOCALES, emailText, type EmailLocale, type EmailTemplate } from './texts.ts';
import { smtpTransport } from './transport.ts';

// Block B07: email texts come from the locale files in every language (FEAT-019), and
// the SMTP transport really speaks SMTP (a minimal in-process server).

const placeholders = (text: string) => [...text.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]).sort();

describe('email texts (locale files)', () => {
  it('every language has the templates, keys and placeholders of Dutch (FEAT-019)', () => {
    const { nl } = EMAIL_LOCALES;
    for (const [locale, file] of Object.entries(EMAIL_LOCALES)) {
      expect(Object.keys(file).sort(), locale).toEqual(Object.keys(nl).sort());
      for (const template of Object.keys(nl) as (keyof typeof nl)[]) {
        const nlEntry = nl[template] as Record<string, string>;
        const entry = file[template] as Record<string, string>;
        expect(Object.keys(entry).sort(), `${locale}.${template}`).toEqual(Object.keys(nlEntry).sort());
        for (const key of Object.keys(nlEntry)) {
          expect(entry[key]!.trim(), `${locale}.${template}.${key}`).not.toBe('');
          expect(placeholders(entry[key]!), `${locale}.${template}.${key}`).toEqual(placeholders(nlEntry[key]!));
        }
      }
    }
    expect(Object.keys(EMAIL_LOCALES).sort()).toEqual(['de', 'en', 'fr', 'nl']);
  });

  it('fills placeholders and refuses a missing value instead of sending "{link}"', () => {
    const text = emailText('en', 'password_reset', 'body', { name: 'Sam', link: 'https://app/reset#token=x' });
    expect(text).toContain('Hello Sam,');
    expect(text).toContain('https://app/reset#token=x');
    expect(() => emailText('nl', 'password_reset', 'body', { name: 'Sam' })).toThrow(/\{link\}/);
  });
});

describe('the guestit. one layout of staff e-mails', () => {
  const baseUrl = 'https://book.example';
  const values = {
    name: 'Sam',
    code: '482915',
    link: 'https://book.example/login#id=x&code=482915',
    signin: 'https://book.example/login',
    forgot: 'https://book.example/forgot-password',
    organisation: 'Groep',
    restaurant: 'De Proef',
    requester: 'Kim',
    email: 'kim@example.test',
    town: 'Panningen',
    ends: '1 januari',
    graceends: '8 januari',
    deletion: '1 februari',
    days: '7',
  };
  const facts: [string, string][] = [['Restaurant', 'De Proef']];

  it('renders every template in every language: logo, heading, a button per link, no placeholder left', () => {
    for (const [locale, file] of Object.entries(EMAIL_LOCALES)) {
      for (const template of Object.keys(file) as EmailTemplate[]) {
        const mail = renderStaffEmail(locale as EmailLocale, template, values, { baseUrl, facts });
        const name = `${locale}.${template}`;
        expect(mail.html, name).toContain(`src="${baseUrl}${EMAIL_LOGO_PATH}"`);
        expect(mail.html, name).toContain('<h1');
        expect(mail.html, name).not.toMatch(/\{[a-z]+\}/);
        expect(mail.html, name).not.toContain(`>${EMAIL_SIGNATURE}</p>`);
        expect(mail.html.match(/<a href=/g), name).toHaveLength(template === 'registration_exists' ? 2 : 1);
        expect(mail.text.trimEnd().endsWith(EMAIL_SIGNATURE), name).toBe(true);
        expect(mail.fromName).toBe('guestit. one');
      }
    }
  });

  it('shows the code once on its own and links straight to signing in; a confirmation has no link', () => {
    const login = renderStaffEmail('nl', 'login_code', values, { baseUrl });
    expect(login.html).toContain('>482915</div>');
    expect(login.html).toContain('href="https://book.example/login#id=x&amp;code=482915"');
    expect(login.text).toMatch(/^482915$/m);
    const { link: _link, ...withoutLink } = values;
    const confirm = renderStaffEmail('nl', 'login_code', withoutLink, { baseUrl, body: 'body_step_up' });
    expect(confirm.html).toContain('>482915</div>');
    expect(confirm.html).toContain('Je bevestigingscode</h1>');
    expect(confirm.html).not.toContain('<a href=');
  });

  it('escapes every value, and a value that looks like a placeholder never becomes a button', () => {
    const mail = renderStaffEmail(
      'nl',
      'invitation',
      { ...values, name: '<img src=x>', restaurant: '{link}' },
      {
        baseUrl,
        facts: [['Restaurant', '<b>x</b>']],
      },
    );
    expect(mail.html).not.toContain('<img src=x>');
    expect(mail.html).not.toContain('<b>x</b>');
    expect(mail.html.match(/<a href=/g)).toHaveLength(1);
    const unsafe = renderStaffEmail('nl', 'password_reset', { ...values, link: 'javascript:alert(1)' }, { baseUrl });
    expect(unsafe.html).not.toContain('<a href=');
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
