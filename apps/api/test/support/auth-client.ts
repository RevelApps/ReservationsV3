import type { INestApplication } from '@nestjs/common';
import { CSRF_HEADER, ErrorEnvelope } from '@guestit/contracts';
import request from 'supertest';
import { UserService } from '../../src/modules/identity/user.service';

/**
 * A browser stand-in for block B05 tests: keeps the cookies the API sets
 * (session, CSRF, trusted device) and sends the CSRF header on changes, as
 * the web app will. Supertest's own cookie jar drops Secure cookies over
 * plain HTTP, so cookies are kept here.
 */
export class Browser {
  readonly cookies = new Map<string, string>();
  csrf: string | undefined;
  /** Every response this browser received, for the secret scan (acceptance 8). */
  readonly seen: request.Response[] = [];

  constructor(private readonly app: INestApplication) {}

  async send(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    options: { csrf?: string | null; headers?: Record<string, string> } = {},
  ): Promise<request.Response> {
    let req = request(this.app.getHttpServer())[method](path);
    for (const [name, value] of Object.entries(options.headers ?? {})) req = req.set(name, value);
    if (this.cookies.size > 0) {
      req = req.set('Cookie', [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    }
    const csrf = options.csrf === undefined ? this.csrf : options.csrf;
    if (method !== 'get' && csrf) req = req.set(CSRF_HEADER, csrf);
    const res = body === undefined ? await req : await req.send(body);
    this.remember(res);
    this.seen.push(res);
    return res;
  }

  private remember(res: request.Response): void {
    const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;
    for (const line of setCookie ?? []) {
      const [pair, ...attributes] = line.split(';');
      const index = pair!.indexOf('=');
      const name = pair!.slice(0, index).trim();
      const value = decodeURIComponent(pair!.slice(index + 1).trim());
      const expired = attributes.some((a) => /^\s*expires=Thu, 01 Jan 1970/i.test(a));
      if (expired || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const token = (res.body as { csrfToken?: unknown } | undefined)?.csrfToken;
    if (typeof token === 'string') this.csrf = token;
  }

  async login(email: string, password: string): Promise<request.Response> {
    return this.send('post', '/auth/login', { email, password });
  }
}

export const errorOf = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

let counter = 0;
export const PASSWORD = 'correct horse battery 7';

/** A verified staff user with a password (and optionally a PIN), created as the seed does. */
export async function createStaff(
  app: INestApplication,
  options: { name?: string; pin?: string; verified?: boolean; email?: string } = {},
): Promise<{ id: string; email: string }> {
  counter += 1;
  const email = options.email ?? `staff-${counter}-${Date.now()}@test.invalid`;
  const { id } = await app.get(UserService).create({
    email,
    name: options.name ?? `Staff ${counter}`,
    password: PASSWORD,
    emailVerified: options.verified ?? true,
    ...(options.pin ? { pin: options.pin } : {}),
  });
  return { id, email };
}
