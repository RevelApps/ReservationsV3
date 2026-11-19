import { afterEach, describe, expect, it, vi } from 'vitest';
import { error } from '../../test/harness';
import { ApiError, apiRequest, NetworkError, readCookie, setApiEvents } from './client';

function answer(status: number, body?: unknown) {
  const fetchMock = vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setApiEvents({});
});

describe('apiRequest', () => {
  it('sends changes with the CSRF header; Idempotency-Key outside /auth only', async () => {
    document.cookie = '__Host-guestit_csrf=tok%3D1; Secure; Path=/';
    const fetchMock = answer(204);
    await apiRequest('PUT', '/auth/locale', { body: { locale: 'en' } });
    await apiRequest('POST', '/orgs/x/things', { body: {} });
    await apiRequest('GET', '/me');
    const headers = fetchMock.mock.calls
      .map((c) => (c as unknown[])[1] as RequestInit)
      .map((i) => i.headers as Record<string, string>);
    expect(fetchMock.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      '/api/auth/locale',
      '/api/orgs/x/things',
      '/api/me',
    ]);
    expect(headers[0]!['X-CSRF-Token']).toBe('tok=1');
    expect(headers[0]!['Idempotency-Key']).toBeUndefined();
    expect(headers[1]!['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers[2]!['X-CSRF-Token']).toBeUndefined();
  });

  it('401 UNAUTHENTICATED on a signed-in request ends the session; other 401s and anonymous requests do not', async () => {
    const onSessionEnded = vi.fn();
    setApiEvents({ onSessionEnded });
    answer(401, error(401, 'INVALID_CREDENTIALS').body);
    await expect(apiRequest('POST', '/auth/step-up', { body: {} })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    answer(401, error(401, 'UNAUTHENTICATED').body);
    await expect(apiRequest('GET', '/me', { anonymous: true })).rejects.toBeInstanceOf(ApiError);
    expect(onSessionEnded).not.toHaveBeenCalled();
    await expect(apiRequest('GET', '/auth/sessions')).rejects.toBeInstanceOf(ApiError);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it('409 on a change reports a conflict; on a read it does not', async () => {
    const onConflict = vi.fn();
    setApiEvents({ onConflict });
    answer(409, error(409, 'VERSION_CONFLICT').body);
    await expect(apiRequest('GET', '/x')).rejects.toMatchObject({ status: 409 });
    expect(onConflict).not.toHaveBeenCalled();
    await expect(apiRequest('PUT', '/x', { body: {} })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(onConflict).toHaveBeenCalledTimes(1);
  });

  it('a 409 the caller answers itself raises no generic conflict; any other code still does (block B26; DR-111 e)', async () => {
    const onConflict = vi.fn();
    setApiEvents({ onConflict });
    answer(409, error(409, 'CAPACITY_CHANGED').body);
    await expect(apiRequest('PATCH', '/x', { body: {}, answers: ['CAPACITY_CHANGED'] })).rejects.toMatchObject({
      code: 'CAPACITY_CHANGED',
    });
    expect(onConflict).not.toHaveBeenCalled();
    answer(409, error(409, 'STALE_VERSION').body);
    await expect(apiRequest('PATCH', '/x', { body: {}, answers: ['CAPACITY_CHANGED'] })).rejects.toMatchObject({
      code: 'STALE_VERSION',
    });
    expect(onConflict).toHaveBeenCalledTimes(1);
  });

  it('a non-JSON error page and a lost connection become stable errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>bad gateway</html>', { status: 502 })),
    );
    await expect(apiRequest('GET', '/x')).rejects.toMatchObject({ status: 502, code: 'SERVER_ERROR' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(apiRequest('GET', '/x')).rejects.toBeInstanceOf(NetworkError);
  });

  it('reads one cookie by name', () => {
    expect(readCookie('b', 'a=1; b=x%20y; c=3')).toBe('x y');
    expect(readCookie('z', 'a=1')).toBeUndefined();
  });
});
