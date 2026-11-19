# 0019 — Jobs processed by the api process

- **Status:** Accepted (product owner, 2026-11-19, with human review #4) · **Date:** 2026-11-19 · **Owner:** Product Owner + Architecture
- **Affects:** block B25 (import commit and rollback); `apps/api/src/modules/import/`, the job catalogue, deployment (`API_JOBS`)
- **Relates to:** amends 0014 (technology stack, background jobs); 0006 (version-safe import rollback); register DR-103 a, DR-105 a; `reviews/REVIEW-4.md` finding 1

## Context
ADR 0014 places background jobs (pg-boss) in separate worker processes. The
import commit and rollback of block B25 must write only through the guest and
reservation domain services of blocks B08 and B13 (capacity check, audit,
version checks, merge and undo), and those services live in the api. Running
these two jobs in the worker would mean either a second copy of the domain
write path in the worker, which CLAUDE.md forbids ("each of these exists
exactly once"), or moving the reservation and guest modules out of the api in
one go. The product owner chose the api process in DR-103 (a); human review #4
asked for it to be recorded as an ADR.

## Decision
A job whose work must go through a domain service that lives only in the api
may be processed by the api process. Today that is exactly `import.commit` and
`import.rollback`. The job catalogue names each job's process
(`process: 'api' | 'worker'`); the worker never works an api job and the api's
`ImportJobsRunner` registers only those, as a pg-boss consumer without
schedules or supervision on the shared jobs connection. `API_JOBS=off`
switches the consumer off on an api instance (for example one that serves only
public traffic). Everything else in ADR 0014 stays: jobs are enqueued in the
same transaction as the change, with retries, idempotency and dead-letter
handling. Adding another api job needs the same reason and an entry in this
ADR.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Run the jobs in the worker with a copy of the write rules | two implementations of capacity, audit and merge rules would drift |
| Move the guest and reservation modules to `packages/backend` first | a large refactor of working blocks outside B25's scope |
| Process the import synchronously in the request | 10,000 rows exceed any request time; no resume after an interruption |

## Consequences
**Positive:** one write path for imported reservations and guests; resume and
retry come from pg-boss; no duplicated domain rules.
**Negative or cost:** an api instance also does batch work; a long import
shares CPU with requests. Mitigated by batches of 200 rows per transaction and
by `API_JOBS=off` on instances that should not take jobs.
**What this blocks or enforces:** the job catalogue's `process` field is
binding; a new api job is an architecture change recorded here; operations
must run at least one api instance with `API_JOBS` on for imports to proceed.
