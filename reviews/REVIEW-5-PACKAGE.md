# Human review #5 — Prelaunch: review package

Prepared by Claude Code on 2026-11-19 for the reviewer of human review #5
(`../docs/engineering/HUMAN-REVIEWS.md` § How a review runs, step 1). This is
evidence and pointers, not a verdict: the reviewer writes the outcome in
the review record `REVIEW-<n>.md` with n = 5 (template `_TEMPLATE-REVIEW-N.md`).

- **Phase and block:** phase 6 — block B26, Hardening, performance,
  regression and production readiness (#53; high risk, merged after the
  product owner's written approval).
- **Repository state:** `main` at `364965f`.
- **Reviewer:** not yet named (`../docs/review/OWNERSHIP.md`; register DR-22).
  Reviews #1 to #4 were done by the product owner.
- **What this review can and cannot close.** Review #5 judges the build. Going
  live is a separate decision: it stays blocked until every launch step in
  `../docs/operations/GO-NO-GO.md` has passed (register DR-106). That
  includes two of review #5's own additions — the external security test and
  the restore and rollback rehearsal *on staging* — which need hosting and
  vendors that are not chosen yet (DR-07, DR-08, DR-25).

## How the evidence was produced

GitHub Actions is still paused (register DR-38). The merge gate was
`npm run ci:local` on the build machine (macOS, Node 26.13.1, PostgreSQL 16,
no Docker). **Never run anywhere:** the Docker images, the gitleaks secret
scan, the Testcontainers path of the database tests (local runs use
`TEST_DATABASE_ADMIN_URL`), `docker compose up`, and the attachment test
against a real object store and ClamAV (`attachments.storage.integration.test.ts`,
register DR-91 c). **Every outside provider is simulated** (DR-02, DR-03,
DR-06, DR-23) and import acceptance uses synthetic files (DR-24).

### Clean checkout of `main` at `364965f`

A fresh clone, with the documented commands only (2026-11-19):

| Step | Command | Result |
|---|---|---|
| install | `npm ci` | exit 0 |
| browsers | `npx playwright install chromium` | exit 0 |
| verify | `npm run verify` | lint, `db:check` (43 migrations), `tenancy:check` (one organisation creation path; 84 tables), typecheck, script tests, unit tests (contracts 62, observability 25, backend 151, api 334, worker 1, web 353) — exit 0 |
| build | `npm run build` | exit 0 |
| all suites | `npm run test:all` with `TEST_DATABASE_ADMIN_URL` | 8 passed, 1 failed: unit, contract (70), concurrency (42), security (231), tenant-isolation (123), migration (22), performance (26), e2e (102; 26 screenshot and guarded tests skipped) pass; integration 661 passed, 3 skipped, and **failed only on `attachments.storage.integration.test.ts`** (needs Docker, DR-91 c) |
| dependency audit | `npm audit --audit-level=high` | exit 0 (DR-87's moderate findings in test tooling remain) |

Not run in this check: `docker compose up`, the images, gitleaks. The
performance suite passed in this run, the predictions and KPI budget
included; it failed in 3 of the 6 runs on 2026-11-19 (DR-111 j).

### Browsers

`npm run test:e2e:browsers` on 2026-11-19 (block B26): 101/101 in Chromium,
Chrome, Firefox and WebKit, WebKit over HTTPS (DR-111 f); the drag test added
later passes in Chromium, Firefox and WebKit. Edge is not installed on the
build machine (launch step D2).

## Review #5 additions (`HUMAN-REVIEWS.md`)

| Check | Evidence | Claude Code's notes (not a verdict) |
|---|---|---|
| **Restore drill and rollback rehearsal done** | `scripts/drills/restore-drill.mjs`, `file-restore-drill.mjs`, `rollback-drill.mjs`; runbooks in `../docs/operations/runbooks/`. Run locally on 2026-11-19: database restore PASS (121 tables, 319 rows, 43 migrations; backup 144 ms, restore 496 ms, into a new database beside the source); file restore PASS (200 objects, SHA-256 compared, local storage double); rollback PASS (`main` of before B26 started on B26's schema: health reports the old commit, ready, sign-in, `/me`, booking page) | **Done locally, not on staging.** The provider's point-in-time restore, object versions and image rollback, timed against recovery targets, are launch steps A2, A4–A6 (DR-07 deferred). |
| **External security test done** | Scope prepared: `../docs/security/PENTEST-SCOPE.md`. In-house: a test for every threat T1–T27 (`../docs/security/THREAT-MODEL.md` § Tests per threat); security suite; static tests (no raw SQL, pinned dependencies, every route authorized) | **Not done.** Launch step D1 on staging (DR-25 split by DR-106 d); go-live waits until its findings are fixed or accepted. |
| **Readiness checklist signed** | `../docs/implementation/PRODUCTION-READINESS.md`: every item PASS, LAUNCH STEP, ACCEPTED or OPEN, with its evidence | To sign at this review. Still open in it: import with real files (DR-24); the unpartitioned decision log (DR-107 b) is **to accept or reject**. |

## Checklist with pointers

| # | Check | Where to look | Claude Code's notes (not a verdict) |
|---|---|---|---|
| 1 | Acceptance evidence | `../DEVELOPMENT-STATUS.md` § Blocks (B26); B26 Definition of Done and "as built" in `../docs/implementation/BUILD-PLAN.md`; the readiness checklist | B26's acceptance items that need staging, vendors, the legal review or devices are launch steps, never simulated (DR-106). |
| 2 | Cross-block consistency | `../docs/implementation/TRACEABILITY-MATRIX.md` § Tests per row (62 rows); `THREAT-MODEL.md` § Tests per threat | B26 added tests where a criterion was only partly proven (settings through the API, midnight checkout, search scope, drag in the time matrix, blocks, e-mail wording). What no test can prove because it was never built is decided in DR-111 (a)–(c): later features, the switch and three tag fields hidden. |
| 3 | Architecture drift | `../docs/architecture/ARCHITECTURE-CONSTITUTION.md`; ADR 0019 (jobs in the api process, from review #4) | B26 adds no new module and no new technology (two controllers in the health module; the admin command in `apps/api/src/admin-cli/`, DR-110). Error monitoring speaks the Sentry protocol without a vendor SDK (DR-107 c); alert rules are code in `packages/observability`. |
| 4 | One implementation per rule | the single modules named in `../CLAUDE.md` § 4 step 3 | B26's deadlock fix (DR-111 i) changes the lock order inside the one table-assignment write path; no second path. |
| 5 | Database | `db/migrations/` (43); migration suite | One B26 migration, `20261219090000_assignment_history_index.sql`: an index, reversible, no data touched. Decision log not partitioned (DR-107 b). |
| 6 | API | `packages/contracts/openapi/openapi.json`; `contract-diff` job | B26 adds two routes, additive, in the existing health module: the browser error relay and the client configuration it reads (DR-107 c, DR-108); Zod first, OpenAPI regenerated. No existing route changed. The relay (`POST /monitoring/envelope`) is public and exempt from the Idempotency-Key rule in `contracts.test.ts`, because it changes no data (DR-108 c). |
| 7 | Security | security suite; `../docs/security/`; DR-108 (headers and content security policy); `sql-static.test.ts`; `scripts/tests/dependencies.test.mjs` | Four residual risks accepted by the product owner on 2026-11-19 (DR-111 d: export volume, honeypot and per-email limit, CSP reports, local breached-password list) — **to confirm by name and date here**. Second factor for platform accounts: DR-17 (deferred). |
| 8 | Tenant and HQ scope | tenant-isolation suite; row-level security tests | B26 adds a search-scope test (a location manager never finds another location's bookings). |
| 9 | Concurrency | the whole concurrency suite (42) | B26 found and fixed a lock/move deadlock from block B18 (DR-111 i): one request answered 500 instead of 409; no data went wrong. |
| 10 | Observability | `../docs/operations/ALERTS.md` (14 rules, each shown firing on the real code path); runbooks; owner Guestit on-call (DR-109) | Wiring to a monitoring platform and a named on-call person are launch steps B1, B3, B5. |
| 11 | Performance | `../docs/engineering/PERFORMANCE-BUDGETS.md` § Measured together in block B26 | Every budget passes except **predictions and KPIs** (200 ms / 1000 ms), which fail now and then on the build machine (DR-111 j); measured on staging as launch step A8. Optimizer suggestions for 150 reservations: about 325 ms (review #4 finding 2). |
| 12 | Open items and debt | `../docs/decisions/DECISION-REGISTER.md`; lists below | — |

## Open register items

**Decided in B26:** DR-106 to DR-111 (DR-111: a–c later features; d accepted,
to confirm here; e, i, k fixed; f–h applied; j on staging).

**Waiting for the product owner's confirmation (earlier phases):** DR-37,
DR-42, DR-43, DR-45, DR-47, DR-53, DR-55, DR-57, DR-59, DR-67, DR-71, DR-79.

**Provider and input items that keep integrations simulated or off:** DR-02
(.NET restaurant data), DR-03 (POS), DR-05 (domain), DR-06 (e-mail and SMS),
DR-23 (AI provider), DR-24 (real export files).

**Launch steps (go-live blocked until passed):** DR-07 (hosting, staging,
recovery), DR-08 (storage, scanner, monitoring vendors), DR-09 (legal review
before any deletion switch), DR-25 (external security test, physical
devices), plus the captcha provider (DR-67 a, DR-77) and the rest of
`GO-NO-GO.md` (28 steps in sections A–E).

**Also open:** DR-17 (second factor, deferred), DR-22 (named reviewer,
CODEOWNERS).

## Known debt and gaps

- **Predictions and KPIs** near or over budget on the build machine
  (DR-111 j).
- **Never run:** the real object store and ClamAV path, the Docker images,
  gitleaks, `docker compose up`; GitHub Actions paused (DR-38). Edge not
  tested.
- **Deferred features:** the OPT-012 conflict mark, the fuller-times hint, the
  tag catalogues in the editors (DR-111 a–c); a volume alert on guest exports
  is the first follow-up after launch (DR-111 d).
- **Language save race:** a user who reloads within a fraction of a second of
  switching language may see the old language (DR-111 k; tests fixed, no
  product change).
- Still open from earlier reviews: the staff invitation screen (DR-84) and the
  guest profile screens (DR-69) wait for their own blocks.

## What the reviewer is asked to decide

1. The verdict on the build: `APPROVED`, `CHANGES REQUESTED` or `BLOCKED`.
2. Confirm by name and date the four residual risks of DR-111 (d).
3. Accept or reject the unpartitioned decision log as a residual risk
   (DR-107 b).
4. Sign the readiness checklist, with the launch steps as conditions for
   go-live (DR-106), and whether review #5 is re-opened after the external
   security test or that test is judged in the go/no-go sign-off.
5. Whether the predictions and KPI budget (DR-111 j) may be settled on
   staging, as the product owner chose, or must be met before launch on any
   machine.
