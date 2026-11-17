import { expect } from '@playwright/test';
import { mailsTo } from './environment';

// The guest messages in the mail catcher (block B37; shared with block B29).

/** The decoded text of the newest message to an address (quoted-printable and base64 parts). */
export function decoded(raw: string): string {
  const qp = raw
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  const base64 = [...raw.matchAll(/\r?\n\r?\n([A-Za-z0-9+/=\r\n]{40,})/g)]
    .map((m) => Buffer.from(m[1]!.replace(/\r?\n/g, ''), 'base64').toString('utf8'))
    .join('\n');
  return Buffer.from(`${qp}\n${base64}`, 'latin1').toString('utf8');
}

export async function confirmationTo(address: string): Promise<string> {
  let text = '';
  await expect
    .poll(
      () => {
        const mails = mailsTo(address);
        text = mails.length ? decoded(mails[mails.length - 1]!) : '';
        return mails.length;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  return text;
}
