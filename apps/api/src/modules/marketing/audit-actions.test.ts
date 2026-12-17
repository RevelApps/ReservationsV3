import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// FEAT-026: every marketing audit action must pass the database's
// `audit_event_action_check` (`^[a-z]+(\.[a-z_]+)+$`, migration
// 20261113190100): no underscore before the first dot — `marketingcampaign.*`,
// not `marketing_campaign.*` (the same fix as FEAT-025's gift card actions).
// Entity types (`marketing_campaign`), job names and the logger's `operation`
// fields are not audit actions and are not checked here.

const DB_ACTION = /^[a-z]+(\.[a-z_]+)+$/;
const FILES = [
  join(__dirname, 'marketing.service.ts'),
  join(__dirname, 'marketing-settings.service.ts'),
  join(__dirname, 'marketing-public.service.ts'),
  // P2 (DR-176): the SMS budget and the own test number.
  join(__dirname, 'marketing-sms.service.ts'),
  join(__dirname, '../../../../../packages/backend/src/marketing/campaign-send.ts'),
  // P3 (DR-177): the automations and their evaluation.
  join(__dirname, 'marketing-automations.service.ts'),
  join(__dirname, '../../../../../packages/backend/src/marketing/automation.ts'),
];

/**
 * Quoted marketing action names (and the public page's consent action),
 * outside logger `operation:` lines. A template such as
 * `marketingcampaign.${…}` is checked with a sample suffix.
 */
function actions(path: string): string[] {
  const found: string[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.includes('operation:')) continue;
    for (const m of line.matchAll(/'(marketing_?[a-z_]*\.[a-z_]+|guest\.consent_[a-z_]+|user\.[a-z_]+\.[a-z_]+)'/g))
      found.push(m[1]!);
    for (const m of line.matchAll(/`(marketing_?[a-z_]*\.)\$\{/g)) found.push(`${m[1]!}schedule`);
  }
  return found;
}

describe('marketing audit actions (FEAT-026)', () => {
  it('match the audit_event action check of the database', () => {
    const all = FILES.flatMap(actions);
    expect(all.length).toBeGreaterThanOrEqual(14);
    expect(all).toContain('marketinglocationsettings.update');
    expect(all).toContain('user.mobile_phone.update');
    for (const action of ['update', 'approve', 'disable', 'run'])
      expect(all).toContain(`marketingautomation.${action}`);
    expect(all.filter((a) => a.startsWith('marketingautomation.') && a.endsWith('.schedule'))).toHaveLength(1);
    expect(all.filter((a) => a.startsWith('marketingcampaign.') && a.endsWith('.schedule'))).toHaveLength(1);
    for (const action of all) expect(action, action).toMatch(DB_ACTION);
  });
});
