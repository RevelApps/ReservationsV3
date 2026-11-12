# Observability

Observability ships with the functionality, not after it. After an incident an
engineer must be able to see: **what** happened, **when**, for **which tenant
and location**, during **which operation**, and **why** it failed.

## What every critical flow delivers

| Element | Requirement |
|---|---|
| Structured logs | JSON, with `correlationId`, `organisationId`, `locationId`, `actorType`, `operation`, `outcome`, `durationMs` |
| Correlation ID | generated at entry, carried through every layer and job, present in the audit record |
| Metrics | counter per operation and outcome; latency histogram (p50, p95, p99) |
| Error metrics | per error code, not just "5xx" |
| Audit events | every mutation, append-only (`../database/DATA-MODEL.md`) |
| Domain events | reservation created/changed/cancelled, table assigned, import finished — usable for later forecasting |
| Health | liveness and readiness, including database and queue |

## Per critical flow

| Flow | Logs | Metrics | Alerts |
|---|---|---|---|
| Create reservation | outcome, error code, channel, service | count, latency, conflict ratio (`CAPACITY_CHANGED`) | conflict ratio > 5% per hour |
| Availability | cache hit, days computed | p95 latency, cache hit ratio | p95 above budget |
| Table assignment and optimizer | trigger, candidates, chosen, version | recommendations, acceptance rate, override rate, compute time | compute time above time budget |
| Import | job status, batch, rows per outcome | duration per 1,000 rows, error ratio | job failed or > 2× expected duration |
| Authentication | result (without password, PIN or token), rate-limit hits | failed sign-ins, PIN failures, lockouts | spike in failures per account, device or IP |
| Jobs (pg-boss: auto checkout, day rollover, holds, notifications, retention, trial lifecycle) | start, end, records touched | duration, retries, dead-letter count | job did not run within its window; dead-letter queue not empty |
| Notifications | provider, template, language, outcome (recipient masked) | sent, failed, retried, SMS segments | failure rate above threshold |
| Integrations (external data, POS, messaging webhooks) | link or connection, run or event id, outcome | sync duration, records, rejected events | repeated sync failure; signature failures |
| File scanning | file id, scan result | scan backlog, scan duration | backlog growing; scanner unreachable |
| Frontend | client errors with correlation ID, no PII | error rate per screen, first meaningful paint | error spike after a release |

## What never appears in logs

Passwords, PINs, tokens, cookies, session ids, full email addresses and phone
numbers, file contents, full import rows with personal data. Mask or reference
(`guestId`). A redaction list exists from block B02; an automated log scan in
CI enforces it and is extended in block B26.

## Per build block

Block B02 delivers the baseline: JSON logs with correlation ids, the
redaction list and EU-hosted error monitoring (decision T13).

**What block B02 built** (`packages/observability`, one implementation for
api, worker and web):

- **Log line:** one JSON object per line with `time`, `level`, `service`,
  `correlationId` and `msg`, plus the structured fields. Framework messages
  and start-up failures are JSON too. Lines outside a request or job carry the
  process's own correlation id.
- **Correlation id:** `X-Request-Id` on every API response, taken from a valid
  incoming header or generated (`../api/API-CONTRACT.md`), bound to every log
  line of the request; one access line per request without the query string.
  Jobs get their own id from block B07.
- **Redaction list:** `packages/observability/src/redaction.ts` — keys
  (passwords, PINs, tokens, secrets, cookies, sessions, email addresses, phone
  numbers) and text patterns (email addresses, phone numbers, bearer tokens,
  JWTs, credentials in URLs). Extend that file; never add a second list.
- **Error monitoring:** the `ErrorReporter` port. Until the vendor is chosen
  (DR-08, decision DR-34) reports are redacted error log records; a configured
  `ERROR_MONITORING_DSN` stops start-up.
- **Log scan:** `apps/api/src/observability/log-scan.test.ts` drives the
  health path with personal data in headers, query and errors and fails on
  any leak or any non-JSON line. Every later block
on a critical path adds at least logs with the correlation id, one counter and
one latency metric for its flow, and audit events for its mutations.
