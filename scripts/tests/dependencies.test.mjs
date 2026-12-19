// Block B26 (THREAT-MODEL.md T16, supply chain): every dependency of every
// workspace is pinned to an exact version, the lockfile is committed and in
// step with the manifests, and npm saves exact versions. The vulnerability
// scan itself is `npm audit --audit-level=high` in CI and `npm run ci:local`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const ROOT = resolve(import.meta.dirname, '../..');
const json = (path) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const root = json('package.json');
const workspaces = execFileSync('git', ['ls-files', '*package.json'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter((path) => path && !path.includes('node_modules') && !path.startsWith('prototype/'));
const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
// FEAT-027 (register DR-178 c): SheetJS publishes its maintained releases only on its own CDN (the npm
// registry copy, 0.18.5, has known advisories). The one allowed tarball: that host, an exact version in the
// URL, and an integrity hash in the lockfile (checked below). Nothing else may come from a URL.
const PINNED_TARBALLS = { xlsx: /^https:\/\/cdn\.sheetjs\.com\/xlsx-(\d+\.\d+\.\d+)\/xlsx-\1\.tgz$/ };

test('every dependency is an exact version (no ^, ~, ranges or tags); workspaces by version', () => {
  assert.ok(workspaces.length >= 6, `found ${workspaces.length} manifests`);
  const loose = [];
  for (const path of workspaces) {
    const manifest = json(path);
    for (const group of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const [name, version] of Object.entries(manifest[group] ?? {})) {
        if (!EXACT.test(version) && !PINNED_TARBALLS[name]?.test(version))
          loose.push(`${path} ${group} ${name}@${version}`);
      }
    }
  }
  assert.deepEqual(loose, []);
});

test('an allowed tarball is locked with its integrity hash and the same exact URL', () => {
  const lock = json('package-lock.json');
  for (const [name, pattern] of Object.entries(PINNED_TARBALLS)) {
    const entry = lock.packages[`node_modules/${name}`];
    if (!entry) continue;
    assert.match(entry.resolved ?? '', pattern, `${name} resolved from its pinned URL`);
    assert.match(entry.integrity ?? '', /^sha512-/, `${name} has an integrity hash`);
  }
});

test('the lockfile is committed and names every workspace', () => {
  assert.ok(existsSync(join(ROOT, 'package-lock.json')));
  const lock = json('package-lock.json');
  assert.equal(lock.lockfileVersion, 3);
  for (const pattern of root.workspaces) {
    const prefix = pattern.replace(/\/\*$/, '/');
    assert.ok(
      Object.keys(lock.packages).some((key) => key.startsWith(prefix)),
      `${pattern} in the lockfile`,
    );
  }
});

test('npm saves exact versions and audits at level high', () => {
  const npmrc = readFileSync(join(ROOT, '.npmrc'), 'utf8');
  assert.match(npmrc, /^save-exact\s*=\s*true$/m);
  assert.match(npmrc, /^audit-level\s*=\s*high$/m);
});
