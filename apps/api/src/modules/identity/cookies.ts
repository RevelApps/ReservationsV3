import { CSRF_COOKIE, DEVICE_COOKIE, SESSION_COOKIE } from '@guestit/contracts';
import type { Request, Response } from 'express';

/**
 * Cookies (docs/security/AUTHENTICATION.md § Sessions). The session and device
 * cookies are HttpOnly; the CSRF cookie is readable by the app (double
 * submit). All are Secure (browsers accept Secure cookies on localhost) and
 * SameSite: Lax for the session, Strict for the device.
 */
export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** SESSION_COOKIE_NAME may rename the session cookie; it must keep the __Host- prefix. */
export function sessionCookieName(env: NodeJS.ProcessEnv = process.env): string {
  const name = env.SESSION_COOKIE_NAME?.trim();
  if (!name) return SESSION_COOKIE;
  if (!/^__Host-[A-Za-z0-9_-]+$/.test(name)) {
    throw new Error('SESSION_COOKIE_NAME must start with __Host- and contain only letters, digits, _ and -');
  }
  return name;
}

// __Host- cookies: Secure, Path=/, no Domain.
const base = { secure: true, path: '/' } as const;

export function setSessionCookies(
  response: Response,
  token: string,
  csrfToken: string,
  expires: Date | undefined,
): void {
  response.cookie(sessionCookieName(), token, { ...base, httpOnly: true, sameSite: 'lax', expires });
  response.cookie(CSRF_COOKIE, csrfToken, { ...base, httpOnly: false, sameSite: 'lax', expires });
}

export function clearSessionCookies(response: Response): void {
  response.clearCookie(sessionCookieName(), { ...base, httpOnly: true, sameSite: 'lax' });
  response.clearCookie(CSRF_COOKIE, { ...base, httpOnly: false, sameSite: 'lax' });
}

export function setDeviceCookie(response: Response, token: string, maxAgeMs: number): void {
  response.cookie(DEVICE_COOKIE, token, { ...base, httpOnly: true, sameSite: 'strict', maxAge: maxAgeMs });
}

export interface ClientMeta {
  ip: string | null;
  userAgent: string | null;
}

export function clientMeta(request: Request): ClientMeta {
  const agent = request.header('user-agent');
  return { ip: request.ip ?? null, userAgent: agent ? agent.slice(0, 500) : null };
}
