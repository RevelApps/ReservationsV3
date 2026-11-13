# Development status

The live progress record for Guestit Reservations. Claude Code updates it at
the end of every block and every session; the product owner reads it to see
where things stand.

**Last updated:** 2026-11-13 — phase 1 complete: blocks B01 to B07 and B16 merged (PRs #1–#10); GitHub Actions paused (DR-38); the human review #1 package is prepared (`reviews/REVIEW-1-PACKAGE.md`); phase 2 waits for review #1.
**Production code:** blocks B01 (platform skeleton), B02 (CI/CD, quality
gates, observability baseline), B03 (database foundation), B04 (tenancy) and
B05 (staff identity, PR #7), B06 (authorization, PR #8) and B07 (audit and
jobs, PR #9) and block B16 (frontend shell, sign-in, Dutch and English, PR #10) are
merged into `main`. No reservation feature is implemented yet; the
prototype is reference material only.

## Now

| | |
|---|---|
| Phase | 1 — Foundation |
| Current block | none — phase 1 complete; human review #1 (package `reviews/REVIEW-1-PACKAGE.md`) |
| Next action | Product owner names the reviewer and the security reviewer (DR-22); the reviewer works through `reviews/REVIEW-1-PACKAGE.md` and writes the review record (`reviews/REVIEW-<n>.md`, n = 1); product owner signs off the B16 screenshots (DR-28) |
| Waiting for | human review #1 (reviewer not named, DR-22); GitHub Actions billing (DR-38; CI paused until `CI_ENABLED` is set); DR-51 (confirm, from B16); screenshot sign-off (DR-28); DR-49 (confirm, from B07); DR-45 and DR-47 (confirm, from B06); DR-09 (legal review before any retention deletion); DR-42 and DR-43 (confirm, from B05); DR-17 (second factor, open); DR-37 (before B27); CODEOWNERS username (DR-22, follow-up); staging environment and registry (DR-07); error-monitoring vendor (DR-08) |

## Open inputs that block the start

From `docs/decisions/DECISION-REGISTER.md`; the register holds the full text.

| Item | What is needed | Needed before |
|---|---|---|
| DR-22 | Verified GitHub username for CODEOWNERS (follow-up); branch protection set by the product owner; security reviewer for the five reviews | block B02 (CODEOWNERS), review #1 |
| DR-04 | Hold duration and release rules | block B12 closes |
| DR-17 | Second factor for Guestit Admin and support accounts | block B27 |

Later items (providers, legal review, Google, POS, .NET API) are listed per
block in the register and in `FINAL-HANDOVER.md` § 11.

## Phases

| Phase | Blocks (in order) | Ends with | Status |
|---|---|---|---|
| 0 | — | Phase 0 plan approved | Approved 2026-11-12 |
| 1 | B01, B02, B03, B04, B05, B06, B07, B16 | Human review #1 | Blocks merged; review #1 pending |
| 2 | B08, B09, B10, B11, B12, B13, B14, B15 | Human review #2 | Not started |
| 3 | B17, B18, B22, B37, B29, B27, B28 | Human review #3 | Not started |
| 4 | B19, B20, B21, B30, B31, B32, B33 | — | Not started |
| 5 | B34, B35, B36, B23, B24, B25 | Human review #4 | Not started |
| 6 | B26 | Human review #5, launch | Not started |

## Blocks

Status values: `Not started` · `In progress` · `In review` · `Merged` ·
`Blocked`. Fill in the pull request and the test evidence when a block moves.

| Block | Name | Status | Pull request | Tests (evidence) | Notes |
|---|---|---|---|---|---|
| B01 | Platform setup | Merged | #1, #2 | `npm run verify` — lint, typecheck, 13 unit tests passed; `npm run test:contract` — 4 passed; `npm run test:e2e` — 2 passed; `npm run test:all` — 3 passed, 6 not applicable (suite activation); `npm run test:scripts` — 20 passed; `npm run build` OK; dbmate up/down/up on PostgreSQL 16.15; dev stack smoke (`/health` 200, `/health/ready` 200 and 503) | committed locally on `feature/B01-platform-setup`; `docker compose up` not run (Docker not installed on the build machine) |
| B02 | CI/CD, quality gates, observability baseline | Merged | #3 | clean install: `npm run verify` — lint, typecheck, 22 script tests, 38 unit tests passed; `npm run test:all` — unit, contract (7), e2e (2) passed, 6 not applicable; `npm run build` OK; `npm audit` 0; migrations up/down/up and Kysely types on PostgreSQL 16.15; contract regeneration deterministic; deliberate lint, type and test errors each fail; docs validator 74 PASS | committed locally on `feature/B02-ci-cd-observability`; Docker images, gitleaks and the new CI jobs not run locally (no Docker; gitleaks run not permitted locally) — first evidence is the B02 PR run |
| B03 | Database foundation | Merged | #4 | clean install: `npm run verify` — lint, `db:check`, typecheck, 35 script tests, 38 unit tests passed; `npm run test:all` (test databases on local PostgreSQL 16.15 via `TEST_DATABASE_ADMIN_URL`) — unit, integration (26), contract (7), migration (2), e2e (2) passed, 4 not applicable; two integration runs and a migration run side by side passed; CI migration steps (up, all the way down, up, Kysely types) passed locally; a non-reversing migration fails the migration suite; `npm run build` OK; docs validator 74 PASS | high risk — explicit written approval before merge; Testcontainers path not run locally (no Docker) — first evidence is the B03 PR run; fix commits: the first PR run's api image smoke test failed (`Cannot find module 'kysely'`) — kysely was nested in `apps/api/node_modules`, which the image did not copy; now one root kysely 0.29.7 and the images copy workspace `node_modules`; reproduced and fixed in a Docker-free image simulation, regression test `scripts/tests/test_image_dependencies.py` |
| B04 | Tenancy | Merged | #5 | clean install: `npm run verify` — lint, `db:check`, `tenancy:check`, typecheck, 38 Python + 8 Node script tests, 85 unit tests passed; `npm run test:all` (test databases on local PostgreSQL 16.15 via `TEST_DATABASE_ADMIN_URL`) — unit, integration (56), contract (18), security (14), tenant-isolation (9), migration (2), e2e (2) passed, 2 not applicable; mutation check: 8 deliberate defects (RLS off, repository filter removed, onboarding lock removed — 4 runs, out of scope → 403, duplicate check skipped, DELETE re-granted, Idempotency-Key check removed, location narrowing dropped) each fail the tests; CI migration steps (up, 7 down, up; Kysely types stable) passed locally; `db:seed` as an application login twice (created, then unchanged); api and worker image simulation OK; `npm run build` OK | high risk — explicit written approval before merge; Testcontainers path not run locally (no Docker); fail-closed seam until B05/B06, audit deferred to B07, idempotency replay to B15 (DR-35) |
| B05 | Staff identity | Merged | #7 | clean tree: `npm run verify` — lint, `db:check` (9 migrations), `tenancy:check` (13 tables), typecheck, 38 Python + 8 Node script tests, 108 unit tests passed; `npm run test:all` (local PostgreSQL 16.15 via `TEST_DATABASE_ADMIN_URL`) — unit, integration (86), contract (18), security (37), tenant-isolation (9), migration (2), e2e (2) passed, 2 not applicable; mutation check: 12 deliberate defects (CSRF check removed, unknown address answered differently, no account lock, absolute expiry ignored, rotation keeping the old cookie, reusable reset token, PIN never disabled, step-up never expiring, PIN without membership, reset keeping sessions, logout not server-side, password written to stdout) each fail the tests; CI migration steps (up, 9 down, up; Kysely types stable); `db:seed` as an application login twice (created, then unchanged), then sign-in, `/me`, logout without CSRF 403, logout, `/me` 401 against the built API; api image simulation (native Argon2 binary) and worker OK; `npm run build` OK; `npm audit` high 0 | high risk — explicit written approval before merge; Testcontainers, real Docker images and gitleaks not run locally; PIN switch and device trust fail closed until B06 (DR-39); emails queued, sent from B07 (DR-40); DR-42 and DR-43 to confirm; DR-17 open |
| B06 | Authorization | Merged | #8 | clean tree: `npm run verify` — lint, `db:check` (10 migrations), `tenancy:check` (18 tables), typecheck, 38 Python + 8 Node script tests, 128 unit tests passed (api 81); `npm run test:all` (local PostgreSQL 16.15 via `TEST_DATABASE_ADMIN_URL`) — unit, integration (97), contract (18), security (65), tenant-isolation (12), migration (2), e2e (2) passed, 2 not applicable; every role tested against all 28 permissions over HTTP, and the stored matrix compared with `AUTHORIZATION-MATRIX.md`; mutation check: 14 deliberate defects (another location answered 403, location grant covering the organisation, no role ceiling, no last-administrator check, invite without step-up, invitation replacing a password, revoked membership still granting, location list not filtered, membership route skipping the permission check, revocation keeping sessions, reusable invitation link, no row-level security on membership, 70-day invitation, matrix drift) each fail the tests; CI migration steps (up, 10 down, up; Kysely types stable); `db:seed` as an application login twice (created, then unchanged; demo staff is organisation administrator); api image simulation OK; `npm run build` OK; `npm audit` high 0 | high risk — explicit written approval before merge; Testcontainers, real Docker images and gitleaks not run locally; reservation routes (B13) will declare the tested permissions; invitation emails queued, sent from B07 (DR-40); custom-role routes in B22 (DR-44); platform memberships read-only until B27; DR-45 and DR-47 to confirm |
| B07 | Audit and background jobs | Merged | #9 | clean tree: `npm run verify` — lint, `db:check` (12 migrations), `tenancy:check` (18 tables), typecheck, 38 Python + 8 Node script tests, 147 unit tests passed (api 81, backend 28); `npm run test:all` (local PostgreSQL 16.15 via `TEST_DATABASE_ADMIN_URL`) — unit, integration (115), contract (18), security (65), tenant-isolation (22), migration (5), e2e (2) passed, 2 not applicable; acceptance: audit rows unchangeable (also through partitions), refused audit write rolls back a location change and onboarding, search scope over HTTP (location manager only their location, no organisation events; another organisation 404), worker log scan (no address, name or token), rolled-back enqueue never runs, committed job runs once and a second run has no effect, retry → dead letter → alert against real pg-boss, pgboss migration equals the generator; reset, lock and invitation emails end to end with working links; real SMTP exchange in a unit test; mutation check: audit reach filter removed → caught; CI migration steps (up, 12 down, up; Kysely types stable); `db:seed` as an application login twice (created, then unchanged); api and worker image simulation OK, worker image against a database starts the runtime as the application role (queues and UTC schedules created); `npm run build` OK; `npm audit` high 0 | Testcontainers, real Docker images and gitleaks not run locally; retention reports only, deletion after DR-09 with written approval (DR-48); production email provider in B22; email texts are drafts; queue health alerting in B32; DR-49 to confirm |
| B16 | Frontend shell, sign-in, Dutch/English | Merged | #10 | clean tree: `npm run verify` — lint, `db:check` (12 migrations), `tenancy:check` (18 tables), typecheck, script tests, unit tests passed (web 64, api 81, backend 28, observability 18, contracts 11, worker 1); `npm run test:all` (local PostgreSQL 16.15 via `TEST_DATABASE_ADMIN_URL`) — unit, integration (115), contract (18), security (66), tenant-isolation (22), migration (5), e2e (10, Playwright against the built api) passed, 2 not applicable; `E2E_SCREENSHOTS=1` — 26 screenshots (13 screens × NL/EN); `npm run build` OK | committed locally on `feature/B16-frontend-shell`; `PUT /auth/locale` (approved as `/me/locale`, DR-50); DR-27 validated (10 corrections); register DR-50 (resolved), DR-51 (confirm); fonts not self-hosted yet (DR-51 (8)); then human review #1 |
| B08 | Guest domain and retention | Not started | | | DR-26 resolved: email unique, phone shared |
| B09 | Services and time model | Not started | | | |
| B10 | Floor model | Not started | | | |
| B11 | Constraint engine | Not started | | | |
| B12 | Capacity, concurrency, holds | Not started | | | high risk; DR-04 |
| B13 | Reservation domain | Not started | | | high risk |
| B14 | Availability | Not started | | | |
| B15 | Reservation API incl. public booking API | Not started | | | then review #2 |
| B17 | Reservation workflow (staff UI) | Not started | | | |
| B18 | Table assignment workflow | Not started | | | |
| B22 | HQ, settings, notifications | Not started | | | DR-06 for staging |
| B37 | Public booking pages | Not started | | | DR-05 for the domain |
| B29 | Reservation types (FEAT-003) | Not started | | | |
| B27 | Guestit Admin console | Not started | | | DR-17 |
| B28 | Self-registration and trial (FEAT-002) | Not started | | | high risk; DR-09; then review #3 |
| B19 | Optimizer: plan | Not started | | | |
| B20 | Optimizer: suggestions | Not started | | | |
| B21 | Reporting and predictions | Not started | | | DR-21 |
| B30 | Attachments (FEAT-005) | Not started | | | high risk; DR-08 |
| B31 | Invoice details and paperclip | Not started | | | |
| B32 | Booking Experiences (FEAT-007) | Not started | | | DR-19, DR-20 |
| B33 | Google phase 1 (FEAT-009) | Not started | | | DR-05 |
| B34 | External restaurant data adapter | Not started | | | DR-02 |
| B35 | POS walk-ins (FEAT-008) | Not started | | | DR-03 |
| B36 | Messaging webhooks and SMS usage | Not started | | | DR-06 |
| B23 | Import: parsing and mapping | Not started | | | DR-23, DR-24 |
| B24 | Import: resolution and preview | Not started | | | |
| B25 | Import: write and rollback | Not started | | | high risk; then review #4 |
| B26 | Hardening and launch readiness | Not started | | | high risk; DR-07, DR-08, DR-09, DR-25; review #5 |

## Human reviews

| Review | After | Reviewer | Date | Outcome |
|---|---|---|---|---|
| #1 Foundation | B16 | | | |
| #2 Reservation engine | B15 | | | |
| #3 Guest flow | B28 | | | |
| #4 Integrations | B25 | | | |
| #5 Prelaunch | B26 | | | |

## Session log

Newest first. One entry per session: date, who, what was done, result, next
step.

| Date | Who | What | Result | Next |
|---|---|---|---|---|
| 2026-11-13 | Claude Code | B16 merged by the product owner (PR #10, `a90fd52`); phase 1 complete. Prepared the human review #1 package (`reviews/REVIEW-1-PACKAGE.md`): evidence per checklist item, a clean-checkout run of `main`, open register items and known debt. Phase 2 not started: it needs review #1 `APPROVED` | package ready for the reviewer; DR-26 resolved by the product owner (email unique per organisation, phone not unique and flagged when shared; DATA-MODEL.md updated) | product owner names the reviewers (DR-22); review #1 |
| 2026-11-13 | Claude Code | B07 merged by the product owner (PR #9, `251b0dd`). Block B16 implemented after four product-owner decisions (DR-50: keep the emailed link paths, accept-invitation screen in B16, a per-user language endpoint — built as `PUT /auth/locale` because own-account session routes live under `/auth/`, design validation and screenshots inside B16): design-system document validated against the approved HTML (DR-27, 10 corrections); `PUT /auth/locale` with audit, contract and security tests; web app: API client (same origin `/api`, CSRF, `Idempotency-Key`, session end on `401 UNAUTHENTICATED`, `409` → message and refetch), auth guard, sign-in, forgot/reset password and accept invitation (fragment tokens), PIN switch, inline step-up, location picker, workspace shell, empty day view in the location's zone, account page (language, PIN, password, sessions, trust this device), tokens and styles from the approved files, Dutch and English with a used-key check; component tests with a fake API; Playwright against the built api on a throwaway database; NL/EN screenshots; register DR-50, DR-51; docs updated. A real defect was caught by the tests: a wrong step-up password (401) would have signed the user out | all suites green (see B16 row); committed locally, not pushed | product owner pushes and merges B16; screenshot review; confirms DR-51; human review #1 |
| 2026-11-13 | Claude Code | B06 merged by the product owner (PR #8, `39a7944`). Block B07 implemented after three product-owner decisions (retention framework without deletion, SMTP delivery now, audit scope organisation-wide only for events without a location; DR-48): shared package `packages/backend` (database types and tenant context, job catalogue, transactional enqueue, job runtime with retries, dead-letter queues and alerts, link minting, email delivery, audit maintenance); migrations for the pg-boss schema (generated SQL, no runtime DDL) and for monthly audit partitions, the partition and retention-report functions and outbox delivery state; `GET /orgs/:o/audit` with scope, filters and keyset pagination; audit events for onboarding and location changes (DR-35); the worker runs the jobs and sends reset, lock and invitation emails in Dutch and English; contracts and OpenAPI; Dockerfile; register DR-48, DR-49; docs updated | all suites green (see B07 row); committed locally, not pushed | product owner pushes and merges B07; confirms DR-49; then B16 |
| 2026-11-13 | Claude Code | B05 merged by the product owner (PR #7, `57fb968`). Block B06 implemented after four product-owner decisions (invite route at organisation level, role ceiling "no more than you have" DR-46, custom roles modelled with routes in B22 DR-44, DR-36 confirmed): migration for the permission catalogue, the 8 standard roles and their grants, organisation roles, memberships (row-level security, scope triggers, one live membership per place), platform memberships, `app_user_grants` and `app_membership_scope`; `DatabasePermissionChecker` (401/403/404, per request, reach for organisation-level routes), `ScopeResolver` for routes named by id, invitations and acceptance, revocation (ends the person's sessions in the organisation), the last-administrator rule (DR-47), `/me` memberships, the owner invitation in onboarding, PIN switching and device trust on real memberships; contracts and OpenAPI; register DR-44 to DR-47, DR-36 resolved; docs updated | all suites green (see B06 row); 14 deliberate defects caught; committed locally, not pushed | product owner pushes and approves B06 in writing (high risk); confirm DR-45, DR-47; then B07 |
| 2026-11-13 | Claude Code | CI pause merged (PR #6, `ae79346`). Block B05 implemented after three product-owner decisions (DR-39 membership seam until B06, DR-40 email outbox sent from B07, DR-41 users through the seed and tests only): migrations for the identity tables (`user_`, credentials, PINs, trusted devices with row-level security, sessions, one-time tokens, PIN failures, sign-in attempts) and for `audit_event`, `platform_audit_event` and `email_outbox`; auth contracts and 16 routes in OpenAPI; identity module (Argon2id, sessions with rotation and central revocation, CSRF, step-up, PIN switch, reset, password change, email verification); the access guard now resolves the session cookie; injectable clock; demo staff user in the seed; `TRUST_PROXY`; the api image keeps optional dependencies for the native Argon2 binary (the image simulation reproduced the crash first). Register DR-39 to DR-43 | all local checks green (see block B05 row); Testcontainers, Docker images and gitleaks unverified locally | Product owner pushes B05, approves in writing, confirms DR-42/DR-43 |
| 2026-11-13 | Claude Code | B04 merged by the product owner (PR #5, `2bf6ab5`; tree identical to `080acbc`); its CI checks never ran — GitHub refused every job for billing. Product owner decision: pause GitHub Actions (DR-38). Every workflow job now needs the repository variable `CI_ENABLED`; `npm run ci:local` (`scripts/ci-local.mjs`) runs the CI jobs locally and is the merge gate; CLAUDE.md § 5, REVIEW-LOOP, PR template and GITHUB-WORKFLOW updated | see the local CI summary in the report; B04's Testcontainers path, real Docker images and gitleaks remain unverified | Product owner pushes and merges the CI pause; approves B05 |
| 2026-11-13 | Claude Code | Block B04 implemented after three product-owner decisions (DR-35 fail-closed seam, DR-36 `location.read`, DR-37 duplicate signals behind ports): migrations for the conventions helpers (`app_uuid_v7`, `app_set_updated_at`, `app_normalise_text` — listed for B03 in PHASE-0-PLAN § B03 and missed there), `organisation` and `location` with row-level security, archive-only (no DELETE for the application role), time-zone trigger, platform-unique `public_slug`, and the cross-tenant duplicate function; contracts (locations, Idempotency-Key, job scope) and OpenAPI; uniform error envelope; access guard and request context; scoped repository base; location routes; onboarding service (one transaction, advisory lock, three duplicate sources); worker job-scope guard; demo seed; `scripts/check_tenancy.py` | all local checks green; Testcontainers unverified locally; open: DR-36 (B06), DR-37 (before B27); local development still connects as a superuser by default, which bypasses row-level security (tests and `db:seed` use an application login) | Product owner pushes B04, checks CI, approves in writing |
| 2026-11-13 | Claude Code | B03 CI fixes: (1) the api image did not start (`Cannot find module 'kysely'`): the api pinned kysely 0.29.7 while the lockfile already held 0.29.8 (dev-only, kysely-codegen's peer), so npm nested 0.29.7 in `apps/api/node_modules`, which the Dockerfile did not copy; the lockfile now holds a single root kysely 0.29.7 (Kysely types unchanged) and the api and worker images also copy workspace-level `node_modules`. (2) docs-validate failed because a formatter run reflowed this file after the documentation website was built; the file is restored to its own layout and the website rebuilt | clean install: verify, test:all (5 passed, 4 not applicable), build, audit high OK; docs validator 74 PASS on the committed tree; image simulation without Docker: old commit reproduces the crash, the fix starts api (health with SHA, JSON logs) and worker; the real Docker image is verified only by the next CI run | Product owner pushes the fixes, re-checks CI, approves B03 in writing |
| 2026-11-12 | Claude Code | Block B03 implemented: migrations for `btree_gist` and `citext`, the application role `guestit_app` (no DDL; default privileges from the migration role) and the RLS context helpers; Kysely instance, `withTenantContext`, health probe on the shared pool; test-database helper (Testcontainers, or a disposable server); `npm run db:check`; CI migrations job steps all the way down; naming conventions in DATA-MODEL.md | all local checks green; Testcontainers unverified locally; notes for B04: UUID v7 id generation is not decided (data-model convention, not in B03 scope); a local superuser `DATABASE_URL` bypasses RLS — B04 should run local development as an application login; testcontainers brings a moderate dev-only glob advisory (TOOLCHAIN.md) | Product owner pushes B03, checks CI, approves in writing |
| 2026-11-12 | Claude Code | Block B02 implemented: `packages/observability` (redaction list, correlation ids, pino JSON logger, `ErrorReporter` port), `X-Request-Id` on every API response, JSON logs in api and worker, browser error reporting, root `Dockerfile` (api, worker, web), PR jobs `contract-diff`, `migrations`, `security-scan`, `images / build-and-smoke`, staging workflow with the deploy job off; decisions DR-34 recorded, DR-07 and DR-08 updated | all local checks green from a clean install; images and gitleaks unverified locally | Product owner pushes B02, checks the first CI run, updates branch protection |
| 2026-11-12 | Claude Code | B01 CI fixes: PR checker evaluates title and branch separately; contracts built on install and before every suite; suite activation (required vs not applicable, `scripts/test-suite-activation.json`); CI installs Playwright Chromium | all local checks green from a clean install; `docker compose up` still unverified (no Docker) | Product owner pushes; B01 CI and review |
| 2026-11-12 | Claude Code | Block B01 implemented: monorepo (api, worker, web with staff and public entries, contracts, db), Docker Compose, health endpoints, dbmate bootstrap migration, suite runner, pinned toolchain (`docs/engineering/TOOLCHAIN.md`), CI jobs read `.nvmrc`; DR-29 resolved (initial push verified), DR-33 workflow recorded | all B01 checks green locally except `docker compose up` (no Docker on this machine) | Product owner pushes and reviews B01; approval for B02 |
| 2026-11-12 | Claude Code | Phase 0 approved by the product owner; DR-16, DR-18, DR-27, DR-28, DR-30, DR-31, DR-32 recorded as resolved; DR-22 partly answered; DR-29 approved in principle | register, plan and status updated | Initial push confirmation, then block B01 |
| 2026-11-12 | Claude Code | Package intake: checksums 308/308 OK; v2.0 history (9 commits, `14a7aad`) fetched into the empty repository, no new commit and no push; `reference-demo/` placed at `prototype/reference-demo/`, the two approved UI files at `prototype/approved-ui/` (unchanged), package files at `archive/package-v2.0-2026-11-11/`; `validate_docs.py` 71 PASS, 0 FAIL, 1 SKIP (pyflakes not installed). Wrote `docs/implementation/PHASE-0-PLAN.md` and `docs/implementation/DESIGN-SYSTEM-AND-VISUAL-PARITY.md`; register DR-27 to DR-32 added | Phase 0 plan awaiting approval; new files uncommitted (DR-29) | Product-owner approval, then block B01 |
| 2026-11-11 | Claude (documentation) | Documentation package v2.0: master v1.1, decision register, standalone architecture, build plan B01–B37, website | documentation only; no production code | Phase 0 plan |

## How to update this file

- Change a block's status in the same pull request that changes it.
- Put test evidence as the command and its summary (for example `npm run
  test:integration — 48 passed`), with a link to the CI run.
- Move a blocker here the moment you hit it, and add it to the register.
- Never mark a block `Merged` before the merge, or a review approved before the
  reviewer's written approval.
