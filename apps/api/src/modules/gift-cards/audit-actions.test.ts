import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// FEAT-025: every gift card audit action must pass the database's
// `audit_event_action_check` (`^[a-z]+(\.[a-z_]+)+$`, migration
// 20261113190100): no underscore before the first dot, like
// `reservationtype.*` and `externallink.*`. Names such as `gift_card.sell`
// made every audited gift card write fail with a 500; the integration suite
// found it. Job names and the logger's `operation` fields are not audit
// actions and are not checked here.

const DB_ACTION = /^[a-z]+(\.[a-z_]+)+$/;
const FILES = [
  join(__dirname, 'gift-cards.service.ts'),
  join(__dirname, '../gift-card-shop/shop.service.ts'),
  join(__dirname, '../../../../../packages/backend/src/gift-cards/sweep.ts'),
];

/**
 * Quoted gift card action names, outside logger `operation:` lines. A
 * template such as `giftcardorder.${status}` is checked with a sample suffix.
 */
function actions(path: string): string[] {
  const found: string[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.includes('operation:')) continue;
    for (const m of line.matchAll(/'(gift_?card[a-z_]*\.[a-z_]+)'/g)) found.push(m[1]!);
    for (const m of line.matchAll(/`(gift_?card[a-z_]*\.)\$\{/g)) found.push(`${m[1]!}status`);
  }
  return found;
}

describe('gift card audit actions (FEAT-025)', () => {
  it('match the audit_event action check of the database', () => {
    const all = FILES.flatMap(actions);
    expect(all.length).toBeGreaterThanOrEqual(20);
    expect(all.filter((a) => a.endsWith('.status'))).toHaveLength(1);
    for (const action of all) expect(action, action).toMatch(DB_ACTION);
  });
});
