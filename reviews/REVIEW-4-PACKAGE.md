# Human review #4 — Integrations: review package

Prepared by Claude Code on 2026-11-19 for the reviewer of human review #4
(`../docs/engineering/HUMAN-REVIEWS.md` § How a review runs, step 1). This is
evidence and pointers, not a verdict: the reviewer writes the outcome in the
review record `REVIEW-<n>.md` with n = 4 (template `_TEMPLATE-REVIEW-N.md`).
No block of phase 6 (block B26) starts before that outcome is `APPROVED`.

- **Phases and blocks:** phase 4 — block B19 (#37), block B20 (#38), block
  B21 in two parts (B21a #39, B21b #40), block B30 (#41), block B31 (#42),
  block B32 (#43), block B33 (#44); phase 5 — block B34 (#45), block B35
  (#46), block B36 (#47), block B23 (#48), block B24 (#49), block B25 (#50).
- **Repository state:** `main` at `4ddbfc9`.
- **Reviewer:** not yet named (`../docs/review/OWNERSHIP.md`; register DR-22).
  Reviews #1 to #3 were done by the product owner. These phases connect the
  system to outside parties (file uploads, a POS, messaging webhooks, an
  external data source, AI-assisted import), so a security reviewer is advised
  for checks 7 and 8 and the review #4 additions.

## How the evidence was produced

GitHub Actions is still paused (register DR-38): no phase 4 or 5 block has a
CI run. The merge gate was `npm run ci:local` on the build machine (macOS,
Node 26.13.1, PostgreSQL 16, no Docker). The commands and counts per block
are in `../DEVELOPMENT-STATUS.md` § Blocks. **Never run anywhere:** the Docker
images (CI job `images`), the gitleaks secret scan, the Testcontainers path of
the database tests (local runs use `TEST_DATABASE_ADMIN_URL`), `docker compose
up`, and the attachment test against a real object store and ClamAV
(`attachments.storage.integration.test.ts`, which fails without Docker —
register DR-91 c). **Every outside provider is simulated:** the restaurant
data source (DR-02), the POS (DR-03), e-mail and SMS (DR-06), the AI provider
(DR-23); import acceptance uses synthetic files (DR-24).

### Clean checkout of `main` at `4ddbfc9`

A fresh clone, with the documented commands only:

| Step | Command | Result |
|---|---|---|
| install | `npm ci` | exit 0 |
| browsers | `npx playwright install chromium` | exit 0 |
| verify | `npm run verify` | lint, `db:check` (42 migrations), `tenancy:check` (one organisation creation path; 84 tables), typecheck, script tests, unit tests (contracts 62, observability 18, backend 151, api 323, worker 1, web 346) — exit 0 |
| build | `npm run build` | exit 0 |
| all suites | `npm run test:all` with `TEST_DATABASE_ADMIN_URL` | 8 passed, 1 failed: unit, contract (63), concurrency (41), security (230), tenant-isolation (122), migration (22), performance (26), e2e (97; 26 screenshot and guarded tests skipped) pass; integration 642 passed, 3 skipped, and **failed only on `attachments.storage.integration.test.ts`** (needs Docker, DR-91 c) |
| dependency audit | `npm audit --audit-level=high` | exit 0 — the picomatch advisory of DR-82 is gone; DR-87's six moderate findings (glob through testcontainers) remain |

Not run in this check: `docker compose up`, the images, gitleaks.

## Review #4 additions (`HUMAN-REVIEWS.md`)

| Check | Evidence | Claude Code's notes (not a verdict) |
|---|---|---|
| **Idempotent replay of every inbound integration** | **POS walk-ins (B35):** `apps/api/test/pos/pos-walkins.integration.test.ts` "a repeated delivery returns the first result and creates nothing more"; `pos-walkins.concurrency.test.ts` "five deliveries of one event at once: one walk-in; the others get its result or are asked to resend". **Messaging webhook (B36):** `apps/api/test/messaging/messaging.integration.test.ts` "a report sets the message delivered and adds its segments to the month once; a repeat changes nothing"; `messaging.concurrency.test.ts` "five deliveries of one report at once: applied once, four duplicates, one ledger entry", "five STOP replies at once record one consent event". **External restaurant data (B34):** `apps/api/test/external/external-data.integration.test.ts` "a second run with unchanged data changes no row", "a failed run resumes from its checkpoint instead of starting over". **Import (B25):** `apps/api/test/imports/commit.integration.test.ts` "acceptance 1: an interrupted commit resumes with the rows not done — no duplicates", "is 409 DUPLICATE_IMPORT unless confirmed; reservation numbers already imported are skipped"; `commit.concurrency.test.ts` "two runners working the same commit job write every row once". **Google bookings (B33)** arrive through the public booking API, which replays by `Idempotency-Key` (block B15) | Every inbound path either stores a key of the event (POS event id, provider message id, import row result) or works from a checkpoint (external data, import). Google sends nothing to Guestit itself: a guest books through the Guestit link (DR-97 a). |
| **No write to a POS or the .NET system** | `apps/api/src/modules/integrations/pos/pos-walkins.config.test.ts` "the POS code makes no outgoing call: no fetch, http client or socket"; `apps/api/src/modules/integrations/external-restaurant/boundary.test.ts` "the port has no write method (inbound only, decisions B6, T8)" and "only the adapter, its api module and the worker wiring reach the provider". A repository-wide search of `apps/api/src`, `apps/worker/src` and `packages/backend/src` finds network code in exactly three files: `email/transport.ts` (SMTP), `files/object-store.ts` (S3) and `files/malware-scanner.ts` (clamd) | The .NET system is reached only through the simulated provider until DR-02 documents its API; the real adapter will have to pass the same boundary test. |
| **Files never downloadable before a clean scan** | `apps/api/src/modules/files/attachments.service.ts` refuses a link and the content unless `scan_status = 'clean'` (lines 191, 231). `apps/api/test/files/attachments.integration.test.ts`: "the scan job is enqueued with the upload; a clean file moves out of quarantine", "an infected file stays locked in quarantine, is audited and never opens", "while the scanner is down the file stays in quarantine … `409 ATTACHMENT_SCANNING` … after the last attempt it is failed", "a file deleted during its scan is never released", "the link expires after 5 minutes; a changed or missing token is refused"; `attachments.security.test.ts` "a link works only for the user it was issued to"; e2e `attachments.e2e.ts` "a PDF carrying the EICAR test string is blocked" | The real ClamAV and S3 path (`attachments.storage.integration.test.ts`) has never run (no Docker). The e2e uses doubles that speak the S3 and clamd protocols. |
| **Every production switch for an unverified provider is off** | Defaults in `../docs/operations/DEPLOYMENT-AND-OPERATIONS.md`: `EXTERNAL_DATA`, `POS_WALKINS`, `ATTACHMENT_PURGE`, `TRIAL_DELETION`, `REGISTRATION_PURGE`, `IDEMPOTENCY_PURGE`, `RETENTION_GUEST_ANONYMISE` off unless exactly `on`; `MESSAGING_PROVIDER`, `AI_PROVIDER`, `CAPTCHA_PROVIDER` unset. Tests that the simulated provider is **refused in production**: `pos-walkins.config.test.ts` (POS), `packages/backend/src/integrations/external-restaurant/simulated-provider.test.ts` (external data), `packages/backend/src/notifications/messaging.test.ts` (SMS), `packages/backend/src/imports/imports.test.ts` "AI_PROVIDER: off by default, simulated refused in production", `apps/api/src/modules/public-booking/public-abuse.test.ts` (captcha). No committed configuration file switches any of them on | **Gap:** `.env.example` lists only some switches (`ATTACHMENT_PURGE`, `RETENTION_GUEST_ANONYMISE`, `AI_PROVIDER`); `EXTERNAL_DATA`, `POS_WALKINS`, `MESSAGING_PROVIDER`, `CAPTCHA_PROVIDER` and `API_JOBS` are missing. Their defaults are safe; the file is incomplete as documentation. |

## Checklist with pointers

| # | Check | Where to look | Claude Code's notes (not a verdict) |
|---|---|---|---|
| 1 | Acceptance evidence | `../DEVELOPMENT-STATUS.md` § Blocks (B19–B21, B30–B36, B23–B25); block sections of `../docs/implementation/BUILD-PLAN.md` with their "as built" notes; test names cite their acceptance number; screenshots under `../docs/implementation/screenshots/` (b19 to b25) | Evidence is local test output, not CI runs (DR-38). **Open acceptance:** B23–B25 are accepted on synthetic export files only (DR-24); B36 acceptance 5 (SPF, DKIM, DMARC evidence) waits for staging (DR-07); B30's real scanner path never ran (Docker). **B20** recommendations for one service of 150 reservations take 770 ms against the 500 ms acceptance (logged at B20; the busy-day p95 is 90 ms). |
| 2 | Cross-block consistency | B19/B20 optimizer on the B12 capacity core and the one assignment write path (the decision log is written only inside `AssignmentService.assign`); B21b predictions read the B21a reporting rows; B30 extended the B28b trial deletion to stored files; B32 experiences and B31 invoice details inside the B13 reservation write path; B33 Google bookings through the B15/B37 public booking; B34 onboarding from a record through the one onboarding service (B27); B35 walk-ins through the B17 walk-in path; B36 SMS inside the B22b `NotificationSender` with the B08 consent events; B23–B25 import on the B08 matching rules (moved to `packages/backend`) and the B13 reservation service | **Found and fixed in B25:** a rolled-back import counted in reports and predictions (DR-103 interpretation 17). **Open (DR-104):** at 1024 px the reservations header (B17) overflows when the B21b forecast pill and the "zonder tafel" pill show together. |
| 3 | Architecture drift | `../docs/architecture/ARCHITECTURE-CONSTITUTION.md`; ADR 0018 (attachments, accepted); `../docs/architecture/ARCHITECTURE.md` § the "Since block …" notes | **Question for the reviewer:** ADR 0014 places background jobs "in a separate NestJS worker". Since B25 the import commit and rollback jobs run **in the api process** (`ImportJobsRunner`), because they must write through the api's guest and reservation services (DR-103 a, decided by the product owner; documented in ARCHITECTURE.md and the operations guide, `API_JOBS`). No ADR records this deviation. Accept DR-103 as the record, or ask for an ADR amending 0014. Other structural additions, each recorded: shared domain rules moved from the api to `packages/backend` so the worker uses the same implementation (B24, DR-102); `rawBody` for the signed POS intake (B35); the job catalogue's `process` field (B25). |
| 4 | One implementation per rule | capacity: `constraints/constraint-engine.ts`; time: `packages/backend/src/time/time.ts`; guest matching: `packages/backend/src/guests/matching.ts` (the api's matcher and the import both use it); service rules: `packages/backend/src/services/`; table-assignment writes: `assignments/assignment.service.ts` (write-path test, which also scans `packages/backend`); onboarding: `onboarding/onboarding.service.ts` (`npm run tenancy:check`); notification sending: `NotificationSender` (guest messages, now with SMS) and `EmailDelivery` (account e-mails) on one transport, accepted in review #3 (DR-84 a); permission checks: the access guard and `PermissionChecker` (the import commit's `guest.merge` check uses it) | Import mode in the reservation service (`importWithin`) reuses the capacity check and waives only the overridable codes; it is not a second write path. |
| 5 | Database | `db/migrations/` (42; 13 added in phases 4–5, from `20261129090000_optimizer` to `20261211090000_import_commit`); `npm run db:check`; migration suite (up, all the way down, up); `scripts/check_tenancy.py` (84 tables) | No new unscoped table in phases 4–5. Every new tenant table has row-level security. Append-only for the application role (no UPDATE, no DELETE): `optimizer_decision`, `prediction`, `reservation_experience`, `benefit_redemption`, `booking_experience_event`, `delivery_event`, `import_mapping`. No DELETE: the optimizer configs, `availability_demand`, `reservation_attachment`, `google_integration`, `external_sync_run`, `external_product`, `revenue_record`, `pos_event`, `sms_usage_ledger`, `import_job`, `import_source`, `import_record`, `entity_resolution_candidate`, `provenance`. **Down step with a condition:** `20261211090000_import_commit` refuses once reservations were imported (the old source check rejects them) and changes nothing — tested in `apps/api/test/imports/commit.migration.test.ts`. |
| 6 | API | `packages/contracts/openapi/openapi.json` (generated; `contract-diff` job); `../docs/api/API-CONTRACT.md`; route scan `apps/api/src/modules/tenancy/route-scan.test.ts` | Phase 4–5 changes are additive. Two contract gaps were found by B25's contract test and fixed (named schemas, `422` on the report). The reservation source `import` is readable but not accepted on create (`BookableSource`). Public intakes without a session: the POS intake (HMAC signature) and the messaging webhook (provider signature). |
| 7 | Security | security suite (230); `../docs/security/`; threat model T24/T27 (attachments) | Phases 4–5 add: uploads checked by content, metadata stripped, scanned in quarantine, opened only through short HMAC links for the issuing user (B30); POS secrets sealed with AES-GCM, signed events with a time window, no credentials in answers (B35); webhook signatures, no phone number or reply text in logs (B36); masking of every outgoing AI request with a last-check refusal, AI answers treated as untrusted (B23); dietary data only with `import.dietary` (B24); the import report with codes only (B25). **Not run:** gitleaks, image scan. `npm audit --audit-level=high` passes now (DR-82 can be closed); DR-87 (moderate, test tooling only) remains. |
| 8 | Tenant and HQ scope | tenant-isolation suite (122); row-level security on every tenant table (`test/tenancy/tenancy-schema.integration.test.ts`); jobs run in a tenant context | Every job carries its tenant scope; tests show a job with another tenant's scope finds and writes nothing (attachments scan, import dry run, import commit and rollback). POS events land only in the connection's location, even with a table of the same name elsewhere. The external data sync reads across tenants only through the verified link of each location. |
| 9 | Concurrency | the whole concurrency suite (41) | New race classes: optimizer apply under the capacity lock with `STALE_PLAN` (B19); parallel POS deliveries and two walk-ins for one table (B35); parallel webhook reports (B36); analyze, map and dry-run races (B23–B24); two commits, two runners, a staff booking racing the import for one table, two rollbacks (B25). |
| 10 | Observability | JSON logs with correlation ids; audit events for every change: optimizer apply and decisions, attachments (upload, scan, view, delete), experiences and redemptions, Google link checks, external sync runs and owned-field overwrites, POS events and secret rotation, SMS usage closing (platform audit), import steps (`import.started` … `import.rolled_back`, `reservation.imported`, `reservation.import_voided`) | Tests assert that no file value reaches the import's log or error answers, and no phone number or SMS text reaches the messaging log. The import job's progress is visible on the job; the SMS usage report is in the console. Metrics endpoint and error-monitoring vendor: block B26 (DR-08). |
| 11 | Performance | `../docs/engineering/PERFORMANCE-BUDGETS.md`; performance suite | Measured in the clean clone, below. |
| 12 | Open items and debt | `../docs/decisions/DECISION-REGISTER.md`; lists below | — |

### Performance (clean clone, local machine)

Budgets from `PERFORMANCE-BUDGETS.md` where it names one; the other limits
are the blocks' own acceptance criteria. One run of the performance suite in
the clean clone with the tests' own p95 lines printed, no network — a staging
measurement follows in block B26.

| Operation | Budget | Measured | Test |
|---|---|---|---|
| Table optimization, whole service of 150 reservations | 2 s soft, 5 s hard | plan worst 848.6 ms; apply of 150 moves 617.1 ms | `test/optimizer/optimizer.performance.test.ts` |
| Recommendations, one service of 150 reservations | 500 ms (block B20) | **770.2 ms** (over; logged at B20) | same |
| Suggestions for a busy day (2 services) | 500 ms p95 (block B20) | 89.9 ms | `test/optimizer/decisions.performance.test.ts` |
| Reports, a year (54,750 reservations) | 1 s p95 (block B21a) | location 352.4 ms, organisation 294.0 ms | `test/reporting/reporting.performance.test.ts` |
| A day's predictions (90 days of history) | 200 ms p95 (block B21b) | 120.8 ms | same |
| Optimizer KPIs over 365 days | 1 s p95 (block B21b) | 750.0 ms | same |
| Import: upload, analysis and mapping of 10,000 rows | 60 s (block B23) | passes (the test prints no number) | `test/imports/imports.performance.test.ts` |
| Import: dry run of 10,000 rows against 2,000 profiles | 120 s (block B24) | passes (no number printed) | `test/imports/resolution.performance.test.ts` |
| Import: commit of 1,000 rows, then rollback | 30 s each (budget: 1,000 rows per 30 s) | passes; the whole test (dry run, commit and rollback) took 13.3 s | `test/imports/commit.performance.test.ts` |
| `POST /reservations` | 400 ms | 18.6 ms | `test/reservations-api/reservation-api.performance.test.ts` |
| `GET /availability` (day, no cache · cached) | 200 ms | 23.9 ms · 6.2 ms | `test/availability/availability.performance.test.ts` |
| `GET /availability/month` | 300 ms | 42.6 ms | same |
| Guest search, 50,000 guests | 300 ms | 19.8 ms | `test/guests/guests.performance.test.ts` |
| Capacity check | 50 ms | 16.5 ms | `test/capacity/capacity.performance.test.ts` |
| Feasible set · whole service of 300 | 50 ms · 500 ms | 4.6 ms · worst 101.0 ms | `test/constraints/constraints.performance.test.ts` |
| Reservation status change | 200 ms | 16.3 ms | `test/reservations/reservations.performance.test.ts` |
| Assigning a table · work list of 1,000 | 300 ms · 800 ms | 40.4 ms · 32.5 ms | `test/assignments/assignments.performance.test.ts` |
| Operational day · floor · settings | 200 ms · 100 ms · 300 ms | 4.3 ms · 15.6 ms · 2.9–11.8 ms | services, floor, settings performance tests |

## Open register items

**Waiting for the product owner's confirmation:** DR-103 interpretations
1–17 and the B25 screenshots (B25 is merged; the confirmation is not yet
recorded). From earlier phases: DR-71 (block B18), DR-79 (block B27), DR-37, DR-42,
DR-43, DR-45, DR-47, DR-53, DR-55, DR-57, DR-59, DR-67.

**Open or unresolved:** DR-104 (the reservations header at 1024 px; found in
B25, outside its scope); DR-82 (can be closed: `npm audit --audit-level=high`
passes); DR-87 (moderate glob advisory in test tooling); DR-100's open point (a
STOP from a number without a guest profile is not remembered; to settle with
DR-06).

**Provider and input items that keep the integrations simulated or off:**
DR-02 (the .NET restaurant data API), DR-03 (the POS), DR-06 (e-mail and SMS
providers), DR-23 (the AI provider), DR-24 (real export files for import
acceptance), DR-05 (domain).

**Needed before going live (block B26 and launch):** DR-07 (hosting, staging,
mail authentication evidence), DR-08 (managed object storage, scanner,
monitoring), DR-09 (legal review before any deletion switch), DR-25 (external
security test), DR-17 (second factor for admin and support), DR-22 (named
reviewer, CODEOWNERS), the captcha provider (DR-67 a, DR-77).

## Known debt and gaps

- **Jobs in the api process** without an ADR (check 3).
- **Recommendations for one 150-reservation service** take 770 ms against
  500 ms (block B20); no suggestions at phone width (DR-86 interpretation 12).
- **DR-104:** the reservations header overflows at 1024 px when two pills show.
- **`.env.example`** lacks five switches (see the review #4 additions).
- **Never run:** the real object store and ClamAV path, the Docker images,
  gitleaks, `docker compose up`; GitHub Actions paused (DR-38).
- **An intermittent connection error** (`57P01`) at test teardown was seen
  once in block B19 and once in block B30; it did not recur in this run.
- **Import screenshots of B23 and B24** show the page note as it was before
  B25 (kept as signed off; B25's own screenshots show the new note).
- Still open from earlier reviews: the staff invitation screen (DR-84) and the
  guest profile screens (DR-69) wait for their own blocks.

## What the reviewer is asked to decide

1. The verdict: `APPROVED`, `CHANGES REQUESTED` or `BLOCKED`.
2. Whether the import jobs running in the api process need an ADR amending
   ADR 0014, or DR-103 (a) suffices (check 3).
3. DR-103 interpretations 1–17 and the B25 screenshots (confirm or correct).
4. DR-104: fix in block B26, or a block of its own.
5. DR-82: close it now that the audit passes; DR-87: accept as test-tooling
   only, or ask for a dependency change.
6. Whether the block B20 recommendation time (770 ms for one service) must be met
   before launch (block B26) or the budget changes.
