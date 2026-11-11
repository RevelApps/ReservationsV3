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
| Authentication | result (without token), rate-limit hits | failed logins, OTP attempts | spike in failures per account or IP |
| Jobs (auto checkout, day rollover) | start, end, records touched | duration, errors | job did not run within its window |
| Frontend | client errors with correlation ID, no PII | error rate per screen, first meaningful paint | error spike after a release |

## What never appears in logs

Tokens, cookies, session IDs, full email addresses and phone numbers, payment
data, full import rows with PII. Mask or reference (`guestId`). An automated
scan in CI enforces this (B26).

## Per build block

Each block states in its *Observability requirements* section what it adds.
Blocks without a user flow (B01, B02) deliver nothing; blocks on a critical
path deliver at least logs with a correlation ID, one counter and one latency
metric.
