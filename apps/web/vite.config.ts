import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';
import { type CaughtMail, latestLoginCode, latestRegistrationLink } from './src/lib/demo/demo-inbox';

// The API under /api on the same origin, so the session cookies travel
// without CORS (register DR-51). In production the reverse proxy does the
// same: /api/* → the api service with the prefix removed.
const apiProxy: Record<string, ProxyOptions> = {
  '/api': {
    target: process.env.API_PROXY_TARGET ?? 'http://localhost:3000',
    changeOrigin: false,
    rewrite: (path) => path.replace(/^\/api/, '') || '/',
  },
};

/**
 * Serves book.html for /book/*, /manage/*, /embed/* (FEAT-021), /bon/*, /shop/* (FEAT-025), /unsubscribe/* and /u/* (FEAT-026) in
 * dev and preview, like the production web server (DR-30; ADR 0012).
 */
function publicEntry(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (
      req.url &&
      /^\/(book|manage|embed|bon|shop|unsubscribe|u)(\/|$)/.test(req.url) &&
      !req.url.split('?')[0]!.includes('.')
    )
      req.url = '/book.html';
    next();
  };
  return {
    name: 'guestit-public-entry',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

/**
 * The security headers of the web image (block B26; register DR-108), read from
 * the nginx include so the preview server — and with it every end-to-end test —
 * runs under exactly the policy production sends. Not in the dev server: its
 * hot reload needs inline scripts.
 */
export function securityHeaders(file = resolve(import.meta.dirname, 'security-headers.conf')): [string, string][] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => /^add_header\s+([A-Za-z-]+)\s+"([^"]*)"\s+always;$/.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => [match[1]!, match[2]!]);
}

/**
 * Demo inbox (register DR-120, DR-128): GET /__demo/login-code?email=…&since=… and
 * /__demo/registration-link?email=…&since=… answer the newest sign-in code or
 * registration link from the local mail catcher's file. Dev server only
 * (configureServer — never preview or the production build) and only when
 * DEMO_INBOX_FILE names that file; the screen side also needs VITE_DEMO_INBOX=on.
 */
function demoInbox(file = process.env.DEMO_INBOX_FILE): Plugin {
  const locales = resolve(import.meta.dirname, '../../packages/backend/src/email/locales');
  const subjects = ['nl', 'en', 'de', 'fr'].map(
    (lang) =>
      (JSON.parse(readFileSync(resolve(locales, `${lang}.json`), 'utf8')) as { login_code: { subject: string } })
        .login_code.subject,
  );
  return {
    name: 'guestit-demo-inbox',
    configureServer: (server) => {
      if (!file) return;
      const serve = (path: string, find: (mails: CaughtMail[], email: string, since: Date) => object | null) =>
        server.middlewares.use(path, (req, res) => {
          const url = new URL(req.url ?? '', 'http://localhost');
          const email = url.searchParams.get('email') ?? '';
          const since = new Date(url.searchParams.get('since') ?? 0);
          const mails = existsSync(file)
            ? readFileSync(file, 'utf8')
                .split('\n')
                .filter((line) => line.trim())
                .map((line) => JSON.parse(line) as CaughtMail)
            : [];
          const found = email && !Number.isNaN(since.getTime()) ? find(mails, email, since) : null;
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Type', 'application/json');
          res.statusCode = found ? 200 : 404;
          res.end(JSON.stringify(found ?? {}));
        });
      serve('/__demo/login-code', (mails, email, since) => latestLoginCode(mails, email, since, subjects));
      serve('/__demo/registration-link', latestRegistrationLink);
    },
  };
}

/**
 * The preview server sends the image's headers: security-headers.conf, and
 * for /embed/<slug> (FEAT-021 part (b); DR-158) embed-headers.conf with the
 * frame-ancestors the api answers for that slug — what nginx does with
 * auth_request. When the api cannot be asked, the embed page fails closed
 * (500), as in production. The staff app (every other path) gets
 * staff-headers.conf, which allows the camera for the voucher QR scan
 * (FEAT-025; DR-171 f), as nginx's `location /` does.
 */
function previewSecurityHeaders(): Plugin {
  const headers = securityHeaders();
  const staff = securityHeaders(resolve(import.meta.dirname, 'staff-headers.conf'));
  const embed = securityHeaders(resolve(import.meta.dirname, 'embed-headers.conf'));
  const api = process.env.API_PROXY_TARGET ?? 'http://localhost:3000';
  return {
    name: 'guestit-security-headers',
    configurePreviewServer: (server) =>
      void server.middlewares.use((req, res, next) => {
        // The path as asked, before publicEntry rewrites it to /book.html.
        const path = (req as { originalUrl?: string }).originalUrl ?? req.url ?? '';
        const slug = /^\/embed\/([a-z0-9-]{1,63})(?:[/?#]|$)/.exec(path)?.[1];
        if (!path.startsWith('/embed/')) {
          const page = /^\/(book|manage|bon|shop|unsubscribe|u)\//.test(path) ? headers : staff;
          for (const [name, value] of page) res.setHeader(name, value);
          next();
          return;
        }
        void fetch(`${api}/public/frame-policy/${slug ?? '-'}`)
          .then((answer) => {
            const ancestors = answer.status === 204 ? answer.headers.get('x-frame-ancestors') : null;
            if (!ancestors) throw new Error('no frame policy');
            for (const [name, value] of embed) res.setHeader(name, value.replace('$frame_ancestors', ancestors));
            next();
          })
          .catch(() => {
            res.statusCode = 500;
            res.end('frame policy unavailable');
          });
      }),
  };
}

// Two entry points in one app (decision DR-30): the staff app (workspace, HQ,
// Guestit Admin) and the public booking pages (book.guestit.nl/book/<slug>
// and /manage/<token>, block B37). They share ui/, lib/ and the locale files; the public bundle
// never imports staff code.
export default defineConfig({
  plugins: [react(), publicEntry(), previewSecurityHeaders(), demoInbox()],
  server: { port: 5173, strictPort: true, proxy: apiProxy },
  preview: {
    port: 4173,
    strictPort: true,
    proxy: apiProxy,
    // End-to-end tests on WebKit run the preview over HTTPS (block B26; playwright.config.ts).
    ...(process.env.E2E_TLS_CERT && process.env.E2E_TLS_KEY
      ? { https: { cert: readFileSync(process.env.E2E_TLS_CERT), key: readFileSync(process.env.E2E_TLS_KEY) } }
      : {}),
  },
  build: {
    rollupOptions: {
      input: {
        staff: resolve(import.meta.dirname, 'index.html'),
        public: resolve(import.meta.dirname, 'book.html'),
      },
    },
  },
});
