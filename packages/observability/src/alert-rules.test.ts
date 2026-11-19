import { describe, expect, it } from 'vitest';
import { ALERT_RULES, firingLogAlerts, type LogLine, parseLogLines } from './alert-rules.ts';

const at = (minute: number) => new Date(Date.UTC(2026, 10, 19, 12, minute)).toISOString();
const request = (minute: number, statusCode: number, durationMs = 20): LogLine => ({
  time: at(minute),
  operation: 'http.request',
  statusCode,
  durationMs,
});

describe('alert rules (block B26; register DR-109)', () => {
  it('every rule has an id, an owner, a severity and a runbook; ids are unique', () => {
    const ids = ALERT_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of ALERT_RULES) {
      expect(rule.owner, rule.id).toBe('Guestit on-call');
      expect(['page', 'ticket'], rule.id).toContain(rule.severity);
      expect(rule.runbook, rule.id).toMatch(/^[a-z-]+\.md$/);
    }
  });

  it('counts within the window: five server errors in five minutes fire, spread over an hour they do not', () => {
    const burst = [0, 1, 2, 3, 4].map((minute) => request(minute, 503));
    const spread = [0, 12, 24, 36, 48].map((minute) => request(minute, 503));
    expect(firingLogAlerts(burst)).toContain('api-server-errors');
    expect(firingLogAlerts(spread)).not.toContain('api-server-errors');
    expect(firingLogAlerts([...burst.slice(0, 4), request(4, 404)])).not.toContain('api-server-errors');
  });

  it('slow requests: twenty above one second in fifteen minutes', () => {
    const slow = Array.from({ length: 20 }, (_, i) => request(i % 15, 200, 1_200));
    expect(firingLogAlerts(slow)).toEqual(['api-slow-requests']);
    expect(firingLogAlerts(slow.slice(1))).toEqual([]);
  });

  it('parses raw log chunks and skips anything that is not a JSON line', () => {
    const lines = parseLogLines(['{"a":1}\n{"b":2}\n', 'plain text', '{broken']);
    expect(lines).toEqual([{ a: 1 }, { b: 2 }]);
  });
});
