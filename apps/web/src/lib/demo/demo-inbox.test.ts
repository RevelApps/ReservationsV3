import { describe, expect, it } from 'vitest';
import { type CaughtMail, latestLoginCode } from './demo-inbox';

const SUBJECTS = ['Je inlogcode voor Guestit Book', 'Your Guestit Book sign-in code'];
const mail = (to: string, subject: string, body: string, at: string, qp = true): CaughtMail => ({
  to: [to],
  at,
  raw: [
    'From: no-reply@localhost',
    `To: ${to}`,
    `Subject: ${subject}`,
    `Content-Transfer-Encoding: ${qp ? 'quoted-printable' : '7bit'}`,
    '',
    body,
  ].join('\r\n'),
});

describe('demo inbox (DR-120)', () => {
  it('finds the newest sign-in code for the address, after the request time', () => {
    const mails = [
      mail('a@test.invalid', SUBJECTS[0]!, 'Je code is:\r\n\r\n111111\r\n\r\nGuestit', '2026-11-24T10:00:00Z'),
      mail('b@test.invalid', SUBJECTS[1]!, 'Your code is:\r\n\r\n222222\r\n', '2026-11-24T10:01:00Z'),
      mail(
        'A@test.invalid',
        SUBJECTS[1]!,
        'Your code is:\r\n\r\n333333\r\n\r\nworks for up=\r\n to 10 minutes',
        '2026-11-24T10:02:00Z',
      ),
    ];
    expect(latestLoginCode(mails, 'a@test.invalid', new Date('2026-11-24T09:59:00Z'), SUBJECTS)).toEqual({
      code: '333333',
      at: '2026-11-24T10:02:00Z',
    });
    expect(latestLoginCode(mails, 'a@test.invalid', new Date('2026-11-24T10:03:00Z'), SUBJECTS)).toBeNull();
  });

  it('ignores other mails with six digits, such as a booking reminder', () => {
    const mails = [
      mail('a@test.invalid', 'Herinnering: je reservering', 'Boekingsnummer\r\n\r\n123456\r\n', '2026-11-24T10:00:00Z'),
    ];
    expect(latestLoginCode(mails, 'a@test.invalid', new Date(0), SUBJECTS)).toBeNull();
  });

  it('reads an encoded subject', () => {
    const mails = [
      mail(
        'a@test.invalid',
        '=?utf-8?Q?Je_inlogcode_voor_Guestit_Book?=',
        '\r\n444444\r\n',
        '2026-11-24T10:00:00Z',
        false,
      ),
    ];
    expect(latestLoginCode(mails, 'a@test.invalid', new Date(0), SUBJECTS)?.code).toBe('444444');
  });
});
