import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface AppInfo {
  version: string;
  commitSha: string;
}

export const APP_INFO = Symbol('APP_INFO');

/**
 * Version from package.json; commit SHA from COMMIT_SHA (set at image build,
 * block B02) or, outside production, from the local git checkout.
 */
export function resolveAppInfo(env: NodeJS.ProcessEnv = process.env): AppInfo {
  const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version: string };
  return { version: pkg.version, commitSha: resolveCommitSha(env) };
}

function resolveCommitSha(env: NodeJS.ProcessEnv): string {
  if (env.COMMIT_SHA?.trim()) return env.COMMIT_SHA.trim();
  if (env.NODE_ENV === 'production') return 'unknown';
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}
