import { describe, expect, it } from 'vitest';
import { resolveAppInfo } from './config/app-info';

describe('api smoke', () => {
  it('reads the version from package.json and prefers COMMIT_SHA', () => {
    const info = resolveAppInfo({ COMMIT_SHA: 'deadbeef', NODE_ENV: 'test' });
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(info.commitSha).toBe('deadbeef');
  });

  it('never shells out to git in production', () => {
    expect(resolveAppInfo({ NODE_ENV: 'production' }).commitSha).toBe('unknown');
  });
});
