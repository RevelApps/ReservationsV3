import { CSRF_COOKIE, CSRF_HEADER, ErrorEnvelope, IDEMPOTENCY_KEY_HEADER } from '@guestit/contracts';
import type { z } from 'zod';

/**
 * The browser's only way to the API (block B16). Same origin under `/api`
 * (the dev and preview servers proxy it; in production the reverse proxy
 * does — register DR-51), so the session cookies travel without CORS.
 *
 * - The session itself is an HttpOnly cookie; nothing is kept in browser
 *   storage. The CSRF token is read from its (non-HttpOnly) cookie and sent
 *   in a header on every change (double submit).
 * - Every change outside /auth carries a fresh Idempotency-Key (the /auth
 *   routes take none, register DR-42).
 * - Answers are parsed with the contract's Zod schema; errors become ApiError
 *   with the stable code of the error envelope.
 */
export const API_BASE = '/api';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: { field: string; code: string }[] = [],
    /** The two readings of an ambiguous local time (422 ambiguous-local-time; ADR 0016). */
    readonly options: { occurrence: 'first' | 'second'; at: string; offsetMinutes: number }[] = [],
    /** The organisations a new one resembles (409 ORGANISATION_POSSIBLE_DUPLICATE; block B27a). */
    readonly duplicates: NonNullable<ErrorEnvelope['error']['duplicates']> = [],
  ) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
  }

  /** The field-level codes of a validation error, keyed by field. */
  fieldCodes(): Record<string, string> {
    return Object.fromEntries(this.details.map((d) => [d.field, d.code]));
  }
}

/** Raised for network failures, so screens can show "no connection" instead of a server error. */
export class NetworkError extends Error {
  constructor() {
    super('network');
    this.name = 'NetworkError';
  }
}

export interface ApiEvents {
  /** A signed-in request answered 401 UNAUTHENTICATED: the session ended (expired or revoked). */
  onSessionEnded?: () => void;
  /** A change answered 409: the data on screen is stale. */
  onConflict?: (error: ApiError) => void;
}

let events: ApiEvents = {};

/** Installs the app-wide reactions to 401 and 409 (see app/providers). */
export function setApiEvents(next: ApiEvents): void {
  events = next;
}

export function readCookie(name: string, source: string = typeof document === 'undefined' ? '' : document.cookie) {
  for (const part of source.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

export function newIdempotencyKey(): string {
  return randomId();
}

/**
 * A random UUID (version 4). `crypto.randomUUID` exists only in a secure
 * context; the booking widget framed by a restaurant site on plain http is
 * not one (FEAT-021 part (b)), so the same id is then built from
 * `crypto.getRandomValues`, which every context has.
 */
export function randomId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface RequestOptions<T> {
  body?: unknown;
  schema?: z.ZodType<T>;
  /**
   * A request made before anyone is signed in (sign-in, reset, invitation,
   * PIN switch): a 401 is an answer to show, not an ended session.
   */
  anonymous?: boolean;
  /**
   * The Idempotency-Key of one submit (block B17): a form keeps its key until
   * it gets a definite answer, so a double click or a retry is one change.
   */
  idempotencyKey?: string;
  /** Extra request headers, for example the captcha answer of a public booking (block B37). */
  headers?: Record<string, string>;
  /**
   * 409 codes this caller explains itself, beyond ANSWERED_CONFLICTS: no
   * generic "someone changed this" message (block B26, DR-111 e).
   */
  answers?: readonly string[];
  /**
   * Lets the request finish after the page is closed or reloaded (a small
   * body only), for a save made while the user leaves.
   */
  keepalive?: boolean;
  /** Cancels the request (Codex f8bba602: a timed-out sign-in code request must not answer late). */
  signal?: AbortSignal;
}

/** 409 answers the screen explains itself (blocks B27a, B27b): not "someone changed this", no refresh. */
const ANSWERED_CONFLICTS = new Set([
  'ORGANISATION_POSSIBLE_DUPLICATE',
  'SUPPORT_ACCESS_LIVE',
  'SUPPORT_ACCESS_ENDED',
  // Block B27b: link verification and POS records.
  'EXTERNAL_LINK_OPEN',
  'EXTERNAL_RECORD_LINKED',
  'EXTERNAL_LINK_STATE',
  'POS_CONNECTION_EXISTS',
  'POS_CONNECTION_REMOVED',
  // Block B28a: sign-up and trial conversion.
  'REGISTRATION_CLOSED',
  'REGISTRATION_ACCOUNT_EXISTS',
  'TRIAL_NOT_CONVERTIBLE',
]);

export async function apiRequest<T = void>(method: Method, path: string, options: RequestOptions<T> = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') {
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf) headers[CSRF_HEADER] = csrf;
    // Auth and sign-up routes take no key (register DR-42; block B28a).
    if (!path.startsWith('/auth/') && !path.startsWith('/onboarding/')) {
      headers[IDEMPOTENCY_KEY_HEADER] = options.idempotencyKey ?? newIdempotencyKey();
    }
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      ...(options.keepalive ? { keepalive: true } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch {
    throw new NetworkError();
  }

  if (!response.ok) {
    const error = await toApiError(response);
    // Only UNAUTHENTICATED means the session is gone; a wrong password at step-up
    // is also a 401 (INVALID_CREDENTIALS) but the session is still alive.
    if (error.status === 401 && error.code === 'UNAUTHENTICATED' && !options.anonymous) events.onSessionEnded?.();
    const answered = ANSWERED_CONFLICTS.has(error.code) || (options.answers?.includes(error.code) ?? false);
    if (error.status === 409 && method !== 'GET' && !answered) events.onConflict?.(error);
    throw error;
  }
  if (response.status === 204 || !options.schema) return undefined as T;
  return options.schema.parse(await response.json());
}

/** The types the attachment upload declares; anything else travels as octet-stream (the server reads the bytes). */
const UPLOAD_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

/**
 * A file upload as its raw bytes (block B30; FEAT-005): not JSON, not
 * multipart. CSRF and an Idempotency-Key like every other change; errors as
 * apiRequest's.
 */
export async function apiUpload<T>(path: string, file: Blob, schema: { parse: (value: unknown) => T }): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': UPLOAD_TYPES.has(file.type) ? file.type : 'application/octet-stream',
    [IDEMPOTENCY_KEY_HEADER]: newIdempotencyKey(),
  };
  const csrf = readCookie(CSRF_COOKIE);
  if (csrf) headers[CSRF_HEADER] = csrf;
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { method: 'POST', headers, credentials: 'same-origin', body: file });
  } catch {
    throw new NetworkError();
  }
  if (!response.ok) {
    const error = await toApiError(response);
    if (error.status === 401 && error.code === 'UNAUTHENTICATED') events.onSessionEnded?.();
    throw error;
  }
  return schema.parse(await response.json());
}

/**
 * A file download (block B28b: the organisation export). Errors are read and
 * reported like apiRequest's; the file name comes from Content-Disposition.
 */
export async function apiDownload(path: string): Promise<{ blob: Blob; filename: string }> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { method: 'GET', credentials: 'same-origin' });
  } catch {
    throw new NetworkError();
  }
  if (!response.ok) {
    const error = await toApiError(response);
    if (error.status === 401 && error.code === 'UNAUTHENTICATED') events.onSessionEnded?.();
    throw error;
  }
  const match = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '');
  return { blob: await response.blob(), filename: match?.[1] ?? 'data-export.zip' };
}

async function toApiError(response: Response): Promise<ApiError> {
  try {
    const parsed = ErrorEnvelope.safeParse(await response.json());
    if (parsed.success) {
      return new ApiError(
        response.status,
        parsed.data.error.code,
        parsed.data.error.details ?? [],
        parsed.data.error.options ?? [],
        parsed.data.error.duplicates ?? [],
      );
    }
  } catch {
    // Not JSON (a proxy page, for example): fall through to a generic code.
  }
  return new ApiError(response.status, response.status >= 500 ? 'SERVER_ERROR' : 'UNKNOWN');
}
