import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURNSTILE_ORIGIN, TURNSTILE_SCRIPT_URL } from '../lib/captcha/Turnstile';

// Register DR-67 a, DR-77 a: Cloudflare Turnstile is the captcha. Its script
// and frame come from https://challenges.cloudflare.com, so every page that
// can show the challenge allows exactly that origin as script-src and
// frame-src: the booking pages (security-headers.conf), the embedded booking
// page (embed-headers.conf) and the staff app with /signup
// (staff-headers.conf). nginx and the preview server both read these files
// (DR-172: the public locations serve /book.html themselves). Nothing else
// from outside the origin is allowed.

const csp = (name: string) =>
  /^add_header\s+Content-Security-Policy\s+"([^"]*)"\s+always;$/m.exec(
    readFileSync(resolve(import.meta.dirname, '../..', name), 'utf8'),
  )![1]!;
const directive = (policy: string, name: string) =>
  policy
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `));

describe('captcha headers (DR-77 a)', () => {
  it('the widget script is loaded from the allowed origin', () => {
    expect(TURNSTILE_SCRIPT_URL.startsWith(`${TURNSTILE_ORIGIN}/`)).toBe(true);
  });

  it.each(['security-headers.conf', 'embed-headers.conf', 'staff-headers.conf'])(
    '%s allows Turnstile as script and frame source, and nothing else from outside',
    (name) => {
      const policy = csp(name);
      expect(directive(policy, 'script-src')).toBe(`script-src 'self' ${TURNSTILE_ORIGIN}`);
      expect(directive(policy, 'frame-src')).toBe(`frame-src ${TURNSTILE_ORIGIN}`);
      expect(directive(policy, 'default-src')).toBe("default-src 'self'");
      expect(directive(policy, 'connect-src')).toBe("connect-src 'self'");
      expect(policy).not.toContain('unsafe-inline');
      expect(policy).not.toContain('unsafe-eval');
      const outside = policy.match(/https?:\/\/[^\s;]+/g) ?? [];
      expect(new Set(outside)).toEqual(new Set([TURNSTILE_ORIGIN]));
    },
  );
});
