import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// FEAT-025 § 3.4 (register DR-171 f): staff scan the voucher QR with the
// camera. The staff app's headers are the security headers with exactly one
// difference — Permissions-Policy allows the camera for the app's own origin.
// The public pages (/book/, /manage/, /bon/, /shop/, /unsubscribe/, /u/ and /embed/) keep camera=().

const file = (name: string) => readFileSync(resolve(import.meta.dirname, '../..', name), 'utf8');
const read = (name: string) =>
  file(name)
    .split('\n')
    .map((line) => /^add_header\s+([A-Za-z-]+)\s+"([^"]*)"\s+always;$/.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => [match[1]!, match[2]!] as const);
const policy = (name: string) => read(name).find(([header]) => header === 'Permissions-Policy')![1];

describe('staff headers', () => {
  it('equal the security headers but for camera=(self)', () => {
    const page = read('security-headers.conf');
    const staff = read('staff-headers.conf');
    const expected = page.map(([name, value]) =>
      name === 'Permissions-Policy' ? [name, value.replace('camera=()', 'camera=(self)')] : [name, value],
    );
    expect(staff).toEqual(expected);
    expect(policy('staff-headers.conf')).toContain('camera=(self)');
    expect(policy('staff-headers.conf')).toContain('microphone=()');
  });

  it('the public pages keep the camera off', () => {
    expect(policy('security-headers.conf')).toContain('camera=()');
    expect(policy('embed-headers.conf')).toContain('camera=()');
  });

  it('nginx sends them for the staff app only', () => {
    const nginx = file('nginx.conf');
    const block = (path: string) =>
      new RegExp(`location ${path.replace(/[/.]/g, '\\$&')} \\{([^}]*)\\}`).exec(nginx)?.[1] ?? '';
    expect(block('/')).toContain('include /etc/nginx/guestit/staff-headers.conf;');
    for (const path of ['/book/', '/embed/', '/manage/', '/bon/', '/shop/', '/unsubscribe/', '/u/']) {
      expect(block(path), path).not.toBe('');
      expect(block(path), path).not.toContain('staff-headers.conf');
    }
    // A direct request for /book.html would land in `location /` with the staff headers: that
    // document needs its own block with the plain policy (the public entries serve it themselves, DR-172).
    const entry = /location = \/book\.html \{([^}]*)\}/.exec(nginx)?.[1] ?? '';
    expect(entry).toContain('include /etc/nginx/guestit/security-headers.conf;');
    expect(entry).not.toContain('staff-headers.conf');
    // The server level, which the public pages inherit, is the plain policy.
    const start = nginx.indexOf('server {');
    const server = nginx.slice(start, nginx.indexOf('  location ', start));
    expect(server).toContain('include /etc/nginx/guestit/security-headers.conf;');
    expect(file('../../Dockerfile')).toContain(
      'COPY apps/web/staff-headers.conf /etc/nginx/guestit/staff-headers.conf',
    );
  });
});
