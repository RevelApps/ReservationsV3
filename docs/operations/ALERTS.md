# Alerts

Block B26 (register DR-109). The production alert rules, each with its owner,
severity, runbook and the test that makes it fire. The source is
`packages/observability/src/alert-rules.ts`; `scripts/validate_docs.py` checks
that this table names every rule there.

**Owner (DR-109):** every alert belongs to the role **Guestit on-call**. Until
a team is named, the product owner fills that role. Assigning a person changes
this paragraph, not the rules.

**Severity:** `page` — act now, also outside office hours. `ticket` — the next
working day.

**Kinds.**
- `log` — a filter on the JSON log lines of api and worker
  (`DEPLOYMENT-AND-OPERATIONS.md` § Monitoring and alerting), counted over a
  window. Any log platform can express it as a filter plus a count; the
  platform is chosen with the hosting (DR-07, DR-106).
- `probe` — a read-only SQL query (in `alert-rules.ts`) run every 5 minutes by
  a monitoring connection with read access; it fires when it counts more than
  zero.
- `provider` — raised by the hosting provider. These three are configured on
  staging and made to fire once there as a launch step (`GO-NO-GO.md`).

**"Fires" in the last column** means the test drives the real code path and
the rule, with its own threshold and window, fires on what it wrote. **"Signal"**
means the real path writes a line the rule matches, and reaching the threshold
is proven by `packages/observability/src/alert-rules.test.ts`.

| Rule | Kind | What it means | Condition | Severity | Runbook | Proven by |
|---|---|---|---|---|---|---|
| `api-server-errors` | log | The api answers with server errors | `operation = "http.request" and statusCode >= 500`, ≥ 5 in 5 min | page | [incident-response.md](runbooks/incident-response.md) | `apps/api/src/observability/alerts.test.ts` (fires) |
| `api-slow-requests` | log | Requests slower than 1 s (every api budget is below it, PERFORMANCE-BUDGETS.md) | `operation = "http.request" and durationMs > 1000`, ≥ 20 in 15 min | ticket | [incident-response.md](runbooks/incident-response.md) | `apps/api/src/observability/alerts.test.ts` (fires) |
| `error-reports` | log | Unexpected errors reported by api or worker | `errorReport = true`, ≥ 10 in 15 min | ticket | [incident-response.md](runbooks/incident-response.md) | `apps/api/src/observability/alerts.test.ts` (fires) |
| `job-dead-lettered` | log | A background job failed after all retries (dead-letter queue) | `alert = true and outcome = "dead_letter"`, ≥ 1 in 5 min | page | [incident-response.md](runbooks/incident-response.md) | `apps/api/test/jobs/jobs.integration.test.ts` (fires) |
| `job-failures` | log | Background jobs keep failing (before their retries run out) | `operation starts with "job." and outcome = "failed"`, ≥ 10 in 15 min | ticket | [incident-response.md](runbooks/incident-response.md) | `apps/api/test/jobs/jobs.integration.test.ts` (signal; threshold in the unit test) |
| `notification-send-failures` | log | Guest emails or text messages are not going out | `operation = "job.notification.send" and outcome = "failed"`, ≥ 5 in 15 min | page | [provider-outage.md](runbooks/provider-outage.md) | `apps/api/test/notifications/notifications.integration.test.ts` (signal; threshold in the unit test) |
| `external-sync-failed` | log | The external restaurant data could not be synchronised | `operation = "external.sync" and outcome = "failure"`, ≥ 3 in 60 min | ticket | [provider-outage.md](runbooks/provider-outage.md) | `apps/api/test/external/external-data.integration.test.ts` (signal; threshold in the unit test) |
| `attachment-scan-failed` | log | An attachment could not be scanned after the last attempt (it stays in quarantine) | `operation = "attachment.scan" and outcome = "failed"`, ≥ 1 in 60 min | ticket | [provider-outage.md](runbooks/provider-outage.md) | `apps/api/test/files/attachments.integration.test.ts` (fires) |
| `trial-lifecycle-failed` | log | The trial lifecycle (reminders, deletion) failed for an organisation | `operation = "trial.lifecycle" and outcome = "failed"`, ≥ 1 in 60 min | ticket | [trial-deletion-run.md](runbooks/trial-deletion-run.md) | `apps/api/test/onboarding/trial-lifecycle.integration.test.ts` (fires) |
| `jobs-stuck` | probe | Background jobs wait more than 15 minutes past their start time (worker down or stuck) | SQL probe, count > 0 | page | [incident-response.md](runbooks/incident-response.md) | `apps/api/test/jobs/jobs.integration.test.ts` (fires) |
| `scanner-backlog` | probe | Attachments wait more than 30 minutes in quarantine for their scan | SQL probe, count > 0 | ticket | [provider-outage.md](runbooks/provider-outage.md) | `apps/api/test/files/attachments.integration.test.ts` (fires) |
| `disk-usage` | provider | Database or volume storage above 80 % | provider metric: storage used > 80 % for 15 minutes | ticket | [incident-response.md](runbooks/incident-response.md) | launch step on staging (DR-106) |
| `certificate-expiry` | provider | A TLS certificate expires within 14 days | provider or uptime check: certificate valid for < 14 days | ticket | [incident-response.md](runbooks/incident-response.md) | launch step on staging (DR-106) |
| `backup-failed` | provider | A database or object-storage backup failed or is older than 26 hours | provider: last successful backup > 26 hours ago, or a backup job failed | page | [database-restore.md](runbooks/database-restore.md) | launch step on staging (DR-106) |
