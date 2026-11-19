import { ALERT_RULES, type AlertRule, firingLogAlerts, parseLogLines } from '@guestit/observability';

/**
 * How an alert rule (block B26; register DR-109) sees the log lines a real
 * code path wrote: how many lines match its condition, and whether it fires
 * (its threshold reached within its window). The window counting itself is
 * unit-tested in packages/observability/src/alert-rules.test.ts.
 */
export function alertSignal(ruleId: string, chunks: readonly string[]): { matching: number; fires: boolean } {
  const rule = ALERT_RULES.find((candidate) => candidate.id === ruleId);
  if (!rule || rule.kind !== 'log') throw new Error(`no log alert rule ${ruleId}`);
  const lines = parseLogLines(chunks);
  return {
    matching: lines.filter((line) => rule.matches(line)).length,
    fires: firingLogAlerts(lines, [rule]).includes(ruleId),
  };
}

/** The SQL of a probe rule. */
export function probeSql(ruleId: string): string {
  const rule: AlertRule | undefined = ALERT_RULES.find((candidate) => candidate.id === ruleId);
  if (!rule || rule.kind !== 'probe') throw new Error(`no probe alert rule ${ruleId}`);
  return rule.sql;
}
