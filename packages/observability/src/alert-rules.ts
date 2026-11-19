/**
 * The production alert rules (block B26; DEPLOYMENT-AND-OPERATIONS.md §
 * Monitoring and alerting; register DR-109). One source: the tests prove each
 * rule fires on the signal the real code path emits, and
 * `docs/operations/ALERTS.md` is checked against this list.
 *
 * Three kinds of rule:
 * - `log`: a condition on the JSON log lines of api and worker, counted over a
 *   window. Every log platform can express it (a filter plus a count).
 * - `probe`: a read-only SQL query run by the monitoring connection every few
 *   minutes; it fires when it returns a count above zero.
 * - `provider`: raised by the hosting provider (disk, certificates, backups);
 *   it is configured and made to fire on staging as a launch step (DR-106).
 *
 * Owner (DR-109): every alert belongs to the role **Guestit on-call**; until a
 * team is named, the product owner fills it.
 */

export type LogLine = Record<string, unknown>;

export interface AlertRuleBase {
  id: string;
  title: string;
  /** `page`: act now, also at night. `ticket`: the next working day. */
  severity: 'page' | 'ticket';
  owner: 'Guestit on-call';
  /** Runbook in docs/operations/runbooks/. */
  runbook: string;
}

export interface LogAlertRule extends AlertRuleBase {
  kind: 'log';
  /** The filter, in words, for the log platform. */
  condition: string;
  matches(line: LogLine): boolean;
  windowMinutes: number;
  /** Fires when at least this many lines match within the window. */
  threshold: number;
}

export interface ProbeAlertRule extends AlertRuleBase {
  kind: 'probe';
  /** Returns one row with a column `n`; fires when n > 0. Read-only, run by the monitoring connection. */
  sql: string;
}

export interface ProviderAlertRule extends AlertRuleBase {
  kind: 'provider';
  condition: string;
}

export type AlertRule = LogAlertRule | ProbeAlertRule | ProviderAlertRule;

const OWNER = 'Guestit on-call' as const;
const op = (line: LogLine) => (typeof line.operation === 'string' ? line.operation : '');
const isRequest = (line: LogLine) => op(line) === 'http.request';

export const ALERT_RULES: readonly AlertRule[] = [
  {
    id: 'api-server-errors',
    kind: 'log',
    title: 'The api answers with server errors',
    severity: 'page',
    owner: OWNER,
    runbook: 'incident-response.md',
    condition: 'operation = "http.request" and statusCode >= 500',
    matches: (line) => isRequest(line) && Number(line.statusCode) >= 500,
    windowMinutes: 5,
    threshold: 5,
  },
  {
    id: 'api-slow-requests',
    kind: 'log',
    title: 'Requests slower than 1 s (every api budget is below it, PERFORMANCE-BUDGETS.md)',
    severity: 'ticket',
    owner: OWNER,
    runbook: 'incident-response.md',
    condition: 'operation = "http.request" and durationMs > 1000',
    matches: (line) => isRequest(line) && Number(line.durationMs) > 1000,
    windowMinutes: 15,
    threshold: 20,
  },
  {
    id: 'error-reports',
    kind: 'log',
    title: 'Unexpected errors reported by api or worker',
    severity: 'ticket',
    owner: OWNER,
    runbook: 'incident-response.md',
    condition: 'errorReport = true',
    matches: (line) => line.errorReport === true,
    windowMinutes: 15,
    threshold: 10,
  },
  {
    id: 'job-dead-lettered',
    kind: 'log',
    title: 'A background job failed after all retries (dead-letter queue)',
    severity: 'page',
    owner: OWNER,
    runbook: 'incident-response.md',
    condition: 'alert = true and outcome = "dead_letter"',
    matches: (line) => line.alert === true && line.outcome === 'dead_letter',
    windowMinutes: 5,
    threshold: 1,
  },
  {
    id: 'job-failures',
    kind: 'log',
    title: 'Background jobs keep failing (before their retries run out)',
    severity: 'ticket',
    owner: OWNER,
    runbook: 'incident-response.md',
    condition: 'operation starts with "job." and outcome = "failed"',
    matches: (line) => op(line).startsWith('job.') && line.outcome === 'failed',
    windowMinutes: 15,
    threshold: 10,
  },
  {
    id: 'notification-send-failures',
    kind: 'log',
    title: 'Guest emails or text messages are not going out',
    severity: 'page',
    owner: OWNER,
    runbook: 'provider-outage.md',
    condition: 'operation = "job.notification.send" and outcome = "failed"',
    matches: (line) => op(line) === 'job.notification.send' && line.outcome === 'failed',
    windowMinutes: 15,
    threshold: 5,
  },
  {
    id: 'external-sync-failed',
    kind: 'log',
    title: 'The external restaurant data could not be synchronised',
    severity: 'ticket',
    owner: OWNER,
    runbook: 'provider-outage.md',
    condition: 'operation = "external.sync" and outcome = "failure"',
    matches: (line) => op(line) === 'external.sync' && line.outcome === 'failure',
    windowMinutes: 60,
    threshold: 3,
  },
  {
    id: 'attachment-scan-failed',
    kind: 'log',
    title: 'An attachment could not be scanned after the last attempt (it stays in quarantine)',
    severity: 'ticket',
    owner: OWNER,
    runbook: 'provider-outage.md',
    condition: 'operation = "attachment.scan" and outcome = "failed"',
    matches: (line) => op(line) === 'attachment.scan' && line.outcome === 'failed',
    windowMinutes: 60,
    threshold: 1,
  },
  {
    id: 'trial-lifecycle-failed',
    kind: 'log',
    title: 'The trial lifecycle (reminders, deletion) failed for an organisation',
    severity: 'ticket',
    owner: OWNER,
    runbook: 'trial-deletion-run.md',
    condition: 'operation = "trial.lifecycle" and outcome = "failed"',
    matches: (line) => op(line) === 'trial.lifecycle' && line.outcome === 'failed',
    windowMinutes: 60,
    threshold: 1,
  },
  {
    id: 'jobs-stuck',
    kind: 'probe',
    title: 'Background jobs wait more than 15 minutes past their start time (worker down or stuck)',
    severity: 'page',
    owner: OWNER,
    runbook: 'incident-response.md',
    sql:
      "SELECT count(*)::int AS n FROM pgboss.job WHERE state = 'created' " +
      "AND start_after < now() - interval '15 minutes'",
  },
  {
    id: 'scanner-backlog',
    kind: 'probe',
    title: 'Attachments wait more than 30 minutes in quarantine for their scan',
    severity: 'ticket',
    owner: OWNER,
    runbook: 'provider-outage.md',
    sql:
      "SELECT count(*)::int AS n FROM reservation_attachment WHERE scan_status = 'quarantined' " +
      "AND deleted_at IS NULL AND created_at < now() - interval '30 minutes'",
  },
  {
    id: 'disk-usage',
    kind: 'provider',
    title: 'Database or volume storage above 80 %',
    severity: 'ticket',
    owner: OWNER,
    runbook: 'incident-response.md',
    condition: 'provider metric: storage used > 80 % for 15 minutes',
  },
  {
    id: 'certificate-expiry',
    kind: 'provider',
    title: 'A TLS certificate expires within 14 days',
    severity: 'ticket',
    owner: OWNER,
    runbook: 'incident-response.md',
    condition: 'provider or uptime check: certificate valid for < 14 days',
  },
  {
    id: 'backup-failed',
    kind: 'provider',
    title: 'A database or object-storage backup failed or is older than 26 hours',
    severity: 'page',
    owner: OWNER,
    runbook: 'database-restore.md',
    condition: 'provider: last successful backup > 26 hours ago, or a backup job failed',
  },
];

/**
 * The log rules that fire on these lines: per rule, at least `threshold`
 * matching lines within one window (by the lines' `time`; lines without a
 * time count as one window).
 */
export function firingLogAlerts(lines: readonly LogLine[], rules: readonly AlertRule[] = ALERT_RULES): string[] {
  const firing: string[] = [];
  for (const rule of rules) {
    if (rule.kind !== 'log') continue;
    const times = lines
      .filter((line) => rule.matches(line))
      .map((line) => (typeof line.time === 'string' ? Date.parse(line.time) : 0))
      .sort((a, b) => a - b);
    const window = rule.windowMinutes * 60_000;
    let start = 0;
    for (let end = 0; end < times.length; end += 1) {
      while (times[end]! - times[start]! > window) start += 1;
      if (end - start + 1 >= rule.threshold) {
        firing.push(rule.id);
        break;
      }
    }
  }
  return firing;
}

/** Parses raw JSON log lines (one or more per chunk); anything else is skipped. */
export function parseLogLines(chunks: readonly string[]): LogLine[] {
  const lines: LogLine[] = [];
  for (const chunk of chunks) {
    for (const text of chunk.split('\n')) {
      if (!text.trim().startsWith('{')) continue;
      try {
        lines.push(JSON.parse(text) as LogLine);
      } catch {
        // not a log line
      }
    }
  }
  return lines;
}
