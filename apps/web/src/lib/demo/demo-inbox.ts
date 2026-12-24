/**
 * Demo inbox (owner 2026-11-24, register DR-120 and DR-128): finds the newest
 * sign-in code or registration link in the local mail catcher's file, so a demo
 * can show it on screen.
 * Development only — used by the dev-server middleware in vite.config.ts, which
 * runs only when DEMO_INBOX_FILE is set. Production never reads mail.
 */
export interface CaughtMail {
  to: string[];
  raw: string;
  at: string;
}

/** Decodes RFC 2047 encoded words (=?utf-8?Q?…?= / =?utf-8?B?…?=) in a header. */
function decodeWords(value: string): string {
  return value.replace(/=\?([^?]+)\?([QqBb])\?([^?]*)\?=/g, (_m, _charset: string, kind: string, text: string) => {
    const bytes =
      kind.toUpperCase() === 'B'
        ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
        : Uint8Array.from(
            text
              .replace(/_/g, ' ')
              .replace(/=([0-9A-Fa-f]{2})/g, (_x, hex: string) => String.fromCharCode(parseInt(hex, 16))),
            (c) => c.charCodeAt(0),
          );
    return new TextDecoder().decode(bytes);
  });
}

/** The text part of a multipart e-mail (staff e-mails also have an HTML part), or the e-mail itself. */
function textPart(raw: string): string {
  const boundary = /^Content-Type:\s*multipart\/[^;]+;\s*boundary="?([^"\r\n;]+)"?/im.exec(
    raw.replace(/\r?\n[ \t]+/g, ' '),
  )?.[1];
  if (!boundary) return raw;
  return (
    raw
      .split(`--${boundary}`)
      .slice(1)
      .map((part) => part.replace(/^\r?\n/, ''))
      .find((part) => /^Content-Type:\s*text\/plain/im.test(part)) ?? raw
  );
}

function parse(raw: string): { subject: string; body: string } {
  const head = split(raw).head;
  const part = split(textPart(raw));
  return { subject: decodeWords(field(head, 'Subject')), body: decodeBody(part.head, part.body) };
}

const field = (head: string, name: string) => new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(head)?.[1]?.trim() ?? '';

function split(raw: string): { head: string; body: string } {
  const at = raw.indexOf('\r\n\r\n') >= 0 ? raw.indexOf('\r\n\r\n') : raw.indexOf('\n\n');
  return { head: raw.slice(0, at).replace(/\r?\n[ \t]+/g, ' '), body: raw.slice(at).trim() };
}

function decodeBody(head: string, given: string): string {
  let body = given;
  const encoding = field(head, 'Content-Transfer-Encoding').toLowerCase();
  if (encoding === 'quoted-printable')
    body = body
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9A-Fa-f]{2})/g, (_x, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  else if (encoding === 'base64')
    body = new TextDecoder().decode(Uint8Array.from(atob(body.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
  return body;
}

/**
 * The newest code sent to `email` at or after `since`, among mails whose
 * subject is one of the sign-in code subjects (Dutch and English).
 */
export function latestLoginCode(
  mails: CaughtMail[],
  email: string,
  since: Date,
  subjects: string[],
): { code: string; at: string } | null {
  const address = email.trim().toLowerCase();
  for (const mail of [...mails].reverse()) {
    if (Date.parse(mail.at) < since.getTime()) break;
    if (!mail.to.some((to) => to.toLowerCase() === address)) continue;
    const { subject, body } = parse(mail.raw);
    if (!subjects.includes(subject)) continue;
    const code = /^\s*(\d{6})\s*$/m.exec(body)?.[1];
    if (code) return { code, at: mail.at };
  }
  return null;
}

/**
 * The newest registration link sent to `email` at or after `since`, as a path:
 * the demo may be open on another address than the one in the email. Only the
 * registration email carries such a link; a password or invitation link is
 * never returned.
 */
export function latestRegistrationLink(
  mails: CaughtMail[],
  email: string,
  since: Date,
): { path: string; at: string } | null {
  const address = email.trim().toLowerCase();
  for (const mail of [...mails].reverse()) {
    if (Date.parse(mail.at) < since.getTime()) break;
    if (!mail.to.some((to) => to.toLowerCase() === address)) continue;
    const { body } = parse(mail.raw);
    const path = /^\s*https?:\/\/[^/\s]+(\/signup\/verify#id=[0-9a-f-]{36}&token=[A-Za-z0-9_-]{20,200})\s*$/m.exec(
      body,
    )?.[1];
    if (path) return { path, at: mail.at };
  }
  return null;
}
