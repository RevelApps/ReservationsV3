import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { bytes, imageForPath, PHOTO_PNG, QR_PNG } from './preview-demo/fixtures/images';
import { demoMailHtml, KERST_MAIL } from './preview-demo/fixtures/marketing-mail';

/**
 * DEMO ONLY — a clickable preview of the gift card features (FEAT-025) with
 * made-up data and no backend, for the product owner:
 *
 *   npm -w @guestit/web exec -- vite --config vite.preview-demo.config.ts
 *
 * The real web app (both entries) runs on the dev server; a fetch shim
 * (preview-demo/shim.ts), loaded as the first script of index.html and
 * book.html, answers every /api request from in-memory fixtures. This config is
 * separate from vite.config.ts and is never used for a build; nothing under
 * src/ imports preview-demo.
 */

/**
 * Serves book.html for /book/*, /manage/*, /embed/*, /bon/*, /shop/*, /unsubscribe/* and /u/*, as
 * vite.config.ts does (its plugin is not exported, so the rule is repeated here).
 */
function publicEntry(): Plugin {
  return {
    name: 'preview-demo-public-entry',
    configureServer: (server) =>
      void server.middlewares.use((req, _res, next) => {
        if (
          req.url &&
          /^\/(book|manage|embed|bon|shop|unsubscribe|u)(\/|$)/.test(req.url) &&
          !req.url.split('?')[0]!.includes('.')
        )
          req.url = '/book.html';
        next();
      }),
  };
}

/** The fetch shim runs before anything else on both pages. */
function injectShim(): Plugin {
  return {
    name: 'preview-demo-shim',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html.replace('<head>', '<head>\n    <script type="module" src="/preview-demo/shim.ts"></script>'),
    },
  };
}

/**
 * Requests to /api that do not pass through fetch — an <img> of the voucher
 * page, its QR, a widget image — get a made-up PNG; anything else a 404 in the
 * API's error envelope. Nothing is proxied: there is no backend.
 */
function apiImages(): Plugin {
  return {
    name: 'preview-demo-api-images',
    configureServer: (server) =>
      void server.middlewares.use('/api', (req, res) => {
        // The campaign composer's preview frame (FEAT-026) loads the e-mail as a page, not through fetch.
        if (/\/marketing\/campaigns\/[^/]+\/preview\/page(\?|$)/.test(req.url ?? '')) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(demoMailHtml(KERST_MAIL));
          return;
        }
        const image = imageForPath(req.url ?? '');
        if (image) {
          res.setHeader('Content-Type', 'image/png');
          res.setHeader('Cache-Control', 'no-store');
          res.end(Buffer.from(bytes(image === 'qr' ? QR_PNG : PHOTO_PNG)));
          return;
        }
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: { type: 'not_found', code: 'NOT_FOUND', message: 'NOT_FOUND' } }));
      }),
  };
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), injectShim(), publicEntry(), apiImages()],
  // PREVIEW_DEMO_PORT lets a second worktree run its preview next to another one (default 4190).
  server: { host: '127.0.0.1', port: Number(process.env.PREVIEW_DEMO_PORT ?? 4190), strictPort: true },
  build: {
    rollupOptions: {
      input: {
        staff: resolve(import.meta.dirname, 'index.html'),
        public: resolve(import.meta.dirname, 'book.html'),
      },
    },
  },
});
