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
});
