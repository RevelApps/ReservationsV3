import { describe, expect, it, vi } from 'vitest';
import { CM_ENDPOINT, CmRejectedError, cmNumber, cmSmsTransport, isNumberSender } from './cm-sms.ts';
import { sendErrorCode } from './sender.ts';

// FEAT-026 P2 (DR-166, DR-176): the CM.com adapter against a fake fetch — no
// test ever calls CM.com.

const TOKEN = '00000000-0000-0000-0000-000000000000';
const accepted = (parts = 1) =>
  new Response(
    JSON.stringify({
      details: 'Created 1 message(s)',
      errorCode: 0,
      messages: [
        { to: '0031612345678', status: 'Accepted', reference: 'n-1', parts, messageDetails: null, messageErrorCode: 0 },
      ],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

function fakeFetch(answer: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return Promise.resolve(answer());
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('cmSmsTransport', () => {
  it('posts one message with the product token in the header, the 00-number and our reference', async () => {
    const { impl, calls } = fakeFetch(() => accepted(2));
    const transport = cmSmsTransport({ productToken: TOKEN, sender: '+3197010000000' }, impl);
    const sent = await transport.send({ to: '+31 6 1234 5678', text: 'Hallo', reference: 'n-1' });
    expect(sent).toEqual({ messageId: 'n-1', parts: 2 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(CM_ENDPOINT);
    expect(calls[0]!.init.method).toBe('POST');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers['X-CM-PRODUCTTOKEN']).toBe(TOKEN);
    expect(headers['content-type']).toBe('application/json');
    const body = JSON.parse(String(calls[0]!.init.body)) as {
      messages: { authentication?: unknown; msg: Record<string, unknown>[] };
    };
    // The token travels in the header only (the body field is deprecated).
    expect(body.messages.authentication).toBeUndefined();
    expect(body.messages.msg).toEqual([
      {
        allowedChannels: ['SMS'],
        from: '+3197010000000',
        to: [{ number: '0031612345678' }],
        body: { type: 'auto', content: 'Hallo' },
        reference: 'n-1',
        minimumNumberOfMessageParts: 1,
        maximumNumberOfMessageParts: 8,
      },
    ]);
  });

  it('a campaign sender name replaces the default sender', async () => {
    const { impl, calls } = fakeFetch(() => accepted());
    await cmSmsTransport({ productToken: TOKEN, sender: '+3197010000000' }, impl).send({
      to: '+31612345678',
      text: 'x',
      from: 'De Kade',
      reference: 'n-2',
    });
    const body = JSON.parse(String(calls[0]!.init.body)) as { messages: { msg: { from: string }[] } };
    expect(body.messages.msg[0]!.from).toBe('De Kade');
  });

  it('a number sender is reply-capable (STOP), an alphanumeric one is not', () => {
    expect(cmSmsTransport({ productToken: TOKEN, sender: '+3197010000000' }).replyCapable).toBe(true);
    expect(cmSmsTransport({ productToken: TOKEN, sender: 'Guestit' }).replyCapable).toBe(false);
    expect(isNumberSender('097 010 000 000')).toBe(true);
    expect(cmNumber('+31612345678')).toBe('0031612345678');
  });

  it('a message rejected inside HTTP 200 is a permanent rejection, without number or text in the error', async () => {
    const { impl } = fakeFetch(
      () =>
        new Response(
          JSON.stringify({
            details: 'rejected',
            errorCode: 201,
            messages: [{ to: '0031612345678', status: 'Rejected', reference: 'n-3', parts: 0, messageErrorCode: 303 }],
          }),
          { status: 200 },
        ),
    );
    const error = await cmSmsTransport({ productToken: TOKEN, sender: 'Guestit' }, impl)
      .send({ to: '+31612345678', text: 'Geheime tekst', reference: 'n-3' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CmRejectedError);
    expect(String((error as Error).message)).not.toMatch(/612345678|Geheime/);
    expect(sendErrorCode(error)).toBe('provider_rejected');
  });

  it('a 400 (authentication, balance, malformed) is a rejection; a 5xx or a network failure is retried', async () => {
    const bad = fakeFetch(
      () => new Response(JSON.stringify({ details: 'auth', errorCode: 101, messages: [] }), { status: 400 }),
    );
    await expect(
      cmSmsTransport({ productToken: TOKEN, sender: 'Guestit' }, bad.impl).send({
        to: '+31612345678',
        text: 'x',
        reference: 'r',
      }),
    ).rejects.toBeInstanceOf(CmRejectedError);
    const down = fakeFetch(() => new Response('oops', { status: 503 }));
    const error = await cmSmsTransport({ productToken: TOKEN, sender: 'Guestit' }, down.impl)
      .send({ to: '+31612345678', text: 'x', reference: 'r' })
      .catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(CmRejectedError);
    expect((error as Error).message).toBe('cm.com unavailable');
    const offline = cmSmsTransport({ productToken: TOKEN, sender: 'Guestit' }, (() =>
      Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch);
    await expect(offline.send({ to: '+31612345678', text: 'x', reference: 'r' })).rejects.toThrow('cm.com unavailable');
  });

  it('refuses a message without our reference (status reports match on it)', async () => {
    const { impl, calls } = fakeFetch(() => accepted());
    await expect(
      cmSmsTransport({ productToken: TOKEN, sender: 'Guestit' }, impl).send({ to: '+31612345678', text: 'x' }),
    ).rejects.toThrow('reference');
    expect(calls).toHaveLength(0);
  });
});
