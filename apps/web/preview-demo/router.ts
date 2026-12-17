/**
 * DEMO ONLY — the request router of the clickable preview (FEAT-025). Never
 * imported by the app under src/; only the preview's vite config loads it.
 *
 * A route answers one method and path pattern (the path without the /api
 * prefix). When it names a contract schema, every successful answer is checked
 * against it before it leaves, so a fixture that drifts from the contract shows
 * up in the console instead of as a vague error state on screen.
 */

export interface Ctx {
  method: string;
  /** The path without /api and without the query string. */
  path: string;
  query: URLSearchParams;
  /** The parsed JSON body, the raw body for an upload, or undefined. */
  body: unknown;
  headers: Headers;
  /** The capture groups of the route pattern. */
  params: string[];
}

export interface Answer {
  status: number;
  body?: unknown;
  /** Bytes to send instead of JSON (a PDF, an image). */
  raw?: BlobPart;
  contentType?: string;
  headers?: Record<string, string>;
}

interface Schema {
  safeParse(value: unknown): { success: boolean; error?: unknown };
}

export interface Route {
  method: string;
  pattern: RegExp;
  handle: (ctx: Ctx) => Answer;
  schema?: Schema;
}

/** One route; the pattern is anchored to the whole path. */
export function route(method: string, pattern: string | RegExp, handle: (ctx: Ctx) => Answer, schema?: Schema): Route {
  const source = typeof pattern === 'string' ? pattern : pattern.source;
  return { method, pattern: new RegExp(`^${source}$`), handle, ...(schema ? { schema } : {}) };
}

export const ok = (body?: unknown): Answer => ({ status: body === undefined ? 204 : 200, body });

const ERROR_TYPE: Record<number, string> = {
  401: 'auth',
  403: 'auth',
  404: 'not_found',
  409: 'conflict',
  429: 'rate_limit',
};

/** An answer in the API's error envelope (as `error()` in src/test/harness.tsx). */
export function error(status: number, code: string, details?: { field: string; code: string }[]): Answer {
  return {
    status,
    body: {
      error: {
        type: ERROR_TYPE[status] ?? (status >= 500 ? 'server' : 'validation'),
        code,
        message: code,
        ...(details ? { details } : {}),
      },
    },
  };
}

/** The first route that matches, with its capture groups. */
export function find(routes: Route[], method: string, path: string): { route: Route; params: string[] } | null {
  for (const candidate of routes) {
    if (candidate.method !== method) continue;
    const match = candidate.pattern.exec(path);
    if (match) return { route: candidate, params: match.slice(1).map((p) => decodeURIComponent(p ?? '')) };
  }
  return null;
}

/** A path segment: one id or slug. */
export const SEG = '([^/]+)';
