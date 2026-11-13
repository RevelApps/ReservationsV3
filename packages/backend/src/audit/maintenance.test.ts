import { describe, expect, it } from 'vitest';
import { DEFAULT_RETENTION, retentionCutoff, retentionFromEnv, retentionRules } from './maintenance.ts';

// Block B07: the retention framework (decision B9; registers DR-09, DR-48).

describe('retention configuration', () => {
  it('defaults to 60 months (decision B9) and reads whole months from the environment', () => {
    expect(retentionFromEnv({})).toEqual(DEFAULT_RETENTION);
    expect(DEFAULT_RETENTION).toEqual({ auditMonths: 60, platformAuditMonths: 60 });
    expect(retentionFromEnv({ RETENTION_AUDIT_MONTHS: '84', RETENTION_PLATFORM_AUDIT_MONTHS: '' })).toEqual({
      auditMonths: 84,
      platformAuditMonths: 60,
    });
  });

  it.each(['0', '-1', '1.5', 'sixty', '241'])('refuses %s months', (value) => {
    expect(() => retentionFromEnv({ RETENTION_AUDIT_MONTHS: value })).toThrow(/RETENTION_AUDIT_MONTHS/);
  });

  it('no rule deletes anything in block B07 (deletion waits for the legal review, DR-09)', () => {
    for (const rule of retentionRules(DEFAULT_RETENTION)) expect(rule.deletes).toBe(false);
  });

  it('the cutoff is the same instant the given number of calendar months earlier (UTC)', () => {
    expect(retentionCutoff(new Date('2026-11-13T02:30:00Z'), 60).toISOString()).toBe('2021-11-13T02:30:00.000Z');
  });
});
