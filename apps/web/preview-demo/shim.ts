/**
 * DEMO ONLY — the clickable preview's stand-in for the API (FEAT-025).
 *
 * The preview's vite config (vite.preview-demo.config.ts) loads this module as
 * the first script of index.html and book.html, before the app starts. It
 * replaces window.fetch for same-origin /api/* requests and answers them from
 * the made-up fixtures in ./fixtures; everything else goes to the real fetch.
 * Nothing under src/ imports it, and the production build never includes it.
 */
import { find, error, type Answer, type Ctx, type Route } from './router';
import { installBanner } from './banner';
import { giftCardRoutes } from './fixtures/gift-cards';
import { marketingRoutes } from './fixtures/marketing';
import { automationRoutes } from './fixtures/marketing-automations';
import { publicRoutes } from './fixtures/public';
import { quietRoutes } from './fixtures/quiet';
import { reportRoutes } from './fixtures/reports';
import { reservationRoutes } from './fixtures/reservations';
import { shopRoutes } from './fixtures/shop';
import { staffRoutes } from './fixtures/staff';
import { saveAll } from './store';

const routes: Route[] = [
  ...staffRoutes,
  ...giftCardRoutes,
  ...marketingRoutes,
  ...automationRoutes,
  ...reservationRoutes,
  ...reportRoutes,
  ...publicRoutes,
  ...shopRoutes,
  // Last: the quiet, empty answers of screens the preview does not show off.
  ...quietRoutes,
];

const realFetch = window.fetch.bind(window);

/** A short wait, so loading states and buttons behave as against a real server. */
const LATENCY_MS = 90;

function urlOf(input: RequestInfo | URL): URL {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return new URL(href, location.href);
}

function bodyOf(init: RequestInit | undefined): unknown {
  const body = init?.body;
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as unknown;
    } catch {
      return body;
    }
  }
  return body ?? undefined;
}

function respond(answer: Answer): Response {
  const headers = new Headers(answer.headers);
  if (answer.raw !== undefined) {
    headers.set('Content-Type', answer.contentType ?? 'application/octet-stream');
    return new Response(new Blob([answer.raw], { type: answer.contentType }), { status: answer.status, headers });
  }
  if (answer.status === 204 || answer.body === undefined) return new Response(null, { status: answer.status, headers });
  headers.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(answer.body), { status: answer.status, headers });
}

/** Warns in the console when a fixture no longer matches its contract schema. */
function checkContract(route: Route, ctx: Ctx, answer: Answer) {
  if (!route.schema || answer.status >= 300 || answer.body === undefined) return;
  const result = route.schema.safeParse(answer.body);
  if (!result.success) {
    const issues = (result.error as { issues?: unknown[] } | undefined)?.issues?.slice(0, 5);
    console.error('[preview] contract mismatch', ctx.method, ctx.path, JSON.stringify(issues));
  }
}

function answer(ctx: Ctx): Answer {
  const found = find(routes, ctx.method, ctx.path);
  if (!found) {
    console.warn('[preview] unhandled', ctx.method, ctx.path);
    return error(404, 'NOT_FOUND');
  }
  const full = { ...ctx, params: found.params };
  try {
    const result = found.route.handle(full);
    checkContract(found.route, full, result);
    return result;
  } catch (failure) {
    console.error('[preview] handler failed', ctx.method, ctx.path, failure);
    return error(500, 'SERVER_ERROR');
  }
}

window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = urlOf(input);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return realFetch(input, init);
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const ctx: Ctx = {
    method,
    path: url.pathname.replace(/^\/api/, ''),
    query: url.searchParams,
    body: bodyOf(init),
    headers: new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)),
    params: [],
  };
  await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
  const result = answer(ctx);
  if (method !== 'GET' && result.status < 300) saveAll();
  return respond(result);
};

installBanner();
