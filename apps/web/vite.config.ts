import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';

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

/** Serves book.html for /book/* and /manage/* in dev and preview, like the production web server (DR-30; ADR 0012). */
function publicEntry(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (req.url && /^\/(book|manage)(\/|$)/.test(req.url) && !req.url.includes('.')) req.url = '/book.html';
    next();
  };
  return {
    name: 'guestit-public-entry',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

// Two entry points in one app (decision DR-30): the staff app (workspace, HQ,
// Guestit Admin) and the public booking pages (reserve.guestit.com/book/<slug>
// and /manage/<token>, block B37). They share ui/, lib/ and the locale files; the public bundle
// never imports staff code.
export default defineConfig({
  plugins: [react(), publicEntry()],
  server: { port: 5173, strictPort: true, proxy: apiProxy },
  preview: { port: 4173, strictPort: true, proxy: apiProxy },
  build: {
    rollupOptions: {
      input: {
        staff: resolve(import.meta.dirname, 'index.html'),
        public: resolve(import.meta.dirname, 'book.html'),
      },
    },
  },
});
