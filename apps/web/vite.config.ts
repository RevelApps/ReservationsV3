import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Two entry points in one app (decision DR-30): the staff app (workspace, HQ,
// Guestit Admin) and the public booking pages (reserve.guestit.com/book/<slug>,
// block B37). They share ui/, lib/ and the locale files; the public bundle
// never imports staff code.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    rollupOptions: {
      input: {
        staff: resolve(import.meta.dirname, 'index.html'),
        public: resolve(import.meta.dirname, 'book.html'),
      },
    },
  },
});
