import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  newPosSecret,
  openSecret,
  posAvailable,
  posSignature,
  posWalkInsFromEnv,
  sealSecret,
  signatureMatches,
} from './pos-walkins.config';

// Block B35 — the switch, the secret box and the signature (DR-99 a, b), and
// the static check that no code sends anything to a POS (acceptance 4).

const KEY = 'a-test-encryption-key-of-32-chars-or-more';
const CONNECTION = '0192f0a0-0000-7000-8000-00000000b201';

describe('posWalkInsFromEnv', () => {
  it('off unless POS_WALKINS=on with a provider and a key', () => {
    expect(posAvailable(posWalkInsFromEnv({}))).toBe(false);
    expect(posAvailable(posWalkInsFromEnv({ POS_WALKINS: 'on', ENCRYPTION_KEY: KEY }))).toBe(false);
    expect(posAvailable(posWalkInsFromEnv({ POS_WALKINS: 'on', POS_WALKINS_PROVIDER: 'simulated' }))).toBe(false);
    expect(
      posAvailable(posWalkInsFromEnv({ POS_WALKINS: 'yes', POS_WALKINS_PROVIDER: 'simulated', ENCRYPTION_KEY: KEY })),
    ).toBe(false);
    expect(
      posAvailable(posWalkInsFromEnv({ POS_WALKINS: 'on', POS_WALKINS_PROVIDER: 'simulated', ENCRYPTION_KEY: KEY })),
    ).toBe(true);
  });

  it('the simulated POS is refused in production; a short key stops the start', () => {
    expect(() => posWalkInsFromEnv({ POS_WALKINS_PROVIDER: 'simulated', NODE_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
    expect(() => posWalkInsFromEnv({ ENCRYPTION_KEY: 'short' })).toThrow(/at least 32/);
  });
});

describe('the secret box', () => {
  const key = posWalkInsFromEnv({ ENCRYPTION_KEY: KEY }).key!;

  it('seals and opens a secret; the sealed value does not contain it', () => {
    const secret = newPosSecret();
    expect(secret).toMatch(/^gpos_[A-Za-z0-9_-]{43}$/);
    const sealed = sealSecret(key, CONNECTION, secret);
    expect(sealed).not.toContain(secret.slice(5));
    expect(openSecret(key, CONNECTION, sealed)).toBe(secret);
    // A fresh IV each time.
    expect(sealSecret(key, CONNECTION, secret)).not.toBe(sealed);
  });

  it('another key, another connection or a changed value cannot open it', () => {
    const sealed = sealSecret(key, CONNECTION, 'gpos_x');
    const other = posWalkInsFromEnv({ ENCRYPTION_KEY: `${KEY}-rotated` }).key!;
    expect(openSecret(other, CONNECTION, sealed)).toBeNull();
    expect(openSecret(key, '0192f0a0-0000-7000-8000-00000000b202', sealed)).toBeNull();
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(openSecret(key, CONNECTION, parts.join('.'))).toBeNull();
    expect(openSecret(key, CONNECTION, 'not-sealed')).toBeNull();
  });
});

describe('the signature', () => {
  it('is HMAC-SHA256 over timestamp and raw body; any change fails', () => {
    const signature = posSignature('gpos_secret', '1758735120', '{"eventId":"E-1"}');
    expect(signature).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(signatureMatches(signature, signature)).toBe(true);
    expect(signatureMatches(signature, posSignature('gpos_secret', '1758735121', '{"eventId":"E-1"}'))).toBe(false);
    expect(signatureMatches(signature, posSignature('gpos_secret', '1758735120', '{"eventId":"E-2"}'))).toBe(false);
    expect(signatureMatches(signature, posSignature('gpos_other', '1758735120', '{"eventId":"E-1"}'))).toBe(false);
    expect(signatureMatches(signature, undefined)).toBe(false);
    expect(signatureMatches(signature, 'v1=short')).toBe(false);
  });
});

describe('no code writes to a POS (ADR 0015; B35 acceptance 4)', () => {
  const root = resolve(__dirname, '../../../../../..');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return name === 'node_modules' || name === 'dist' ? [] : files(full);
      return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [full] : [];
    });

  it('the POS code makes no outgoing call: no fetch, http client or socket', () => {
    const pos = [
      ...files(resolve(root, 'apps/api/src/modules/integrations/pos')),
      resolve(root, 'apps/api/src/modules/integrations/pos-connections.service.ts'),
      resolve(root, 'apps/api/src/modules/integrations/pos-connections.controller.ts'),
    ];
    expect(pos.length).toBeGreaterThan(3);
    for (const file of pos) {
      const text = readFileSync(file, 'utf8');
      expect(text, relative(root, file)).not.toMatch(
        /\bfetch\(|node:https?|['"]https?['"]|axios|undici|node:net|node:tls|XMLHttpRequest/,
      );
    }
  });

  it('nothing else in the api or the worker names the POS intake or its secrets', () => {
    const others = [...files(resolve(root, 'apps/api/src')), ...files(resolve(root, 'apps/worker/src'))].filter(
      (file) => !file.includes('/integrations/pos') && !file.includes('/integrations/pos-connections'),
    );
    for (const file of others) {
      const text = readFileSync(file, 'utf8');
      const name = relative(root, file);
      if (name.endsWith('integrations.module.ts') || name.endsWith('main.ts')) continue;
      expect(text, name).not.toMatch(/pos-walkins\.config|PosEventsService|secret_ciphertext/);
    }
  });
});
