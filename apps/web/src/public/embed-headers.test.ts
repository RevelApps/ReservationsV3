import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// FEAT-021 part (b) (DR-146, DR-158): the embeddable page's headers are the
// web image's security headers with exactly two differences — frame-ancestors
// is the location's list, and there is no X-Frame-Options. Both nginx and the
// preview server read these files, so keeping them in step keeps both right.

const read = (name: string) =>
  readFileSync(resolve(import.meta.dirname, '../..', name), 'utf8')
    .split('\n')
    .map((line) => /^add_header\s+([A-Za-z-]+)\s+"([^"]*)"\s+always;$/.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => [match[1]!, match[2]!] as const);

describe('embed headers', () => {
  it('equal the security headers but for frame-ancestors and X-Frame-Options', () => {
    const page = read('security-headers.conf');
    const embed = read('embed-headers.conf');
    const expected = page
      .filter(([name]) => name !== 'X-Frame-Options')
      .map(([name, value]) => [name, value.replace("frame-ancestors 'none'", 'frame-ancestors $frame_ancestors')]);
    expect(embed).toEqual(expected);
    expect(page.find(([name]) => name === 'Content-Security-Policy')![1]).toContain("frame-ancestors 'none'");
  });

  it('nginx asks the api for the list before it serves /embed/', () => {
    const nginx = readFileSync(resolve(import.meta.dirname, '../../nginx.conf'), 'utf8');
    const embed = /location \/embed\/ \{([^}]*)\}/.exec(nginx)?.[1] ?? '';
    expect(embed).toContain('auth_request /__frame-policy;');
    expect(embed).toContain('auth_request_set $frame_ancestors $upstream_http_x_frame_ancestors;');
    expect(embed).toContain('include /etc/nginx/guestit/embed-headers.conf;');
    expect(embed).not.toContain('security-headers.conf');
    expect(nginx).toContain('proxy_pass $api_upstream/public/frame-policy/$embed_slug;');
  });

  it('/embed/ is never stored, so a changed allowed-host list applies at once', () => {
    const nginx = readFileSync(resolve(import.meta.dirname, '../../nginx.conf'), 'utf8');
    const embed = /location \/embed\/ \{([^}]*)\}/.exec(nginx)?.[1] ?? '';
    expect(embed).toContain('add_header Cache-Control "no-store" always;');
  });

  // DR-172: the last parameter of try_files is an internal redirect; the
  // locations are matched again and only the headers of the location that
  // finally serves the file are sent. /book.html must therefore be served by
  // the public location itself — an earlier parameter, with =404 last.
  describe('the public entries serve /book.html without an internal redirect', () => {
    const nginx = readFileSync(resolve(import.meta.dirname, '../../nginx.conf'), 'utf8');
    const locations = new Map(
      [...nginx.matchAll(/location\s+([^{]+?)\s*\{([^}]*)\}/g)].map((match) => [match[1]!, match[2]!] as const),
    );
    const tryFiles = (block: string) => /try_files\s+([^;]+);/.exec(block)?.[1]?.trim().split(/\s+/) ?? [];

    const publicEntries = ['/embed/', '/book/', '/manage/', '/bon/', '/shop/', '/unsubscribe/', '/u/'];

    it.each(publicEntries)('%s', (prefix) => {
      const block = locations.get(prefix) ?? '';
      expect(tryFiles(block)).toEqual(['$uri', '/book.html', '=404']);
    });

    it('/embed/ keeps the embed headers and not the security headers', () => {
      const block = locations.get('/embed/') ?? '';
      expect(block).toContain('include /etc/nginx/guestit/embed-headers.conf;');
      expect(block).not.toContain('security-headers.conf');
    });

    it('the other public entries keep the server-level security headers', () => {
      const start = nginx.indexOf('server {');
      const server = nginx.slice(start, nginx.indexOf('  location ', start));
      expect(server).toContain('include /etc/nginx/guestit/security-headers.conf;');
      for (const prefix of publicEntries.filter((entry) => entry !== '/embed/')) {
        const block = locations.get(prefix) ?? '';
        expect(block, prefix).not.toMatch(/add_header|include/);
      }
    });

    it('the entries with a token in the path keep it out of the access log', () => {
      for (const prefix of ['/manage/', '/bon/', '/shop/', '/unsubscribe/', '/u/']) {
        expect(locations.get(prefix), prefix).toContain('access_log off;');
      }
    });

    it('no location that sets its own headers falls back by an internal redirect', () => {
      for (const [prefix, block] of locations) {
        if (!/add_header|include/.test(block)) continue;
        const fallback = tryFiles(block).at(-1);
        if (fallback === undefined) continue;
        expect({ prefix, fallback }).toEqual({ prefix, fallback: expect.stringMatching(/^=\d{3}$/) });
      }
    });
  });
});
