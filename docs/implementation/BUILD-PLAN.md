# Build plan — blocks B01 to B37

Version 2.0 (2026-11-11). This plan takes Guestit Reservations from an empty
repository to production in **37 build blocks**, grouped in **six phases** with
**five human reviews** (decision B21). It implements
`../../GUESTIT-IMPLEMENTATION-MASTER.md`; where they differ, the master wins and
the difference is logged in `../decisions/DECISION-REGISTER.md`.

**Block numbers are identifiers, not the order.** Blocks B01–B26 keep their
version 1.0 numbers, so existing references stay valid; B27–B37 are new.
The **execution order** is the phase list below. A block starts only when every
prerequisite is merged.

Version 1.0 assumed an existing Guestit backend to inspect (block B01, the
compatibility review gate). That assumption is gone: Guestit Reservations is a
standalone application (ADR 0013), and block B01 sets up the new platform.

## Phases and execution order

| Phase | Blocks, in order | Ends with | Outcome |
|---|---|---|---|
| 0 — Specification check | — (a plan, no code) | product-owner approval of the Phase 0 plan | requirements, blockers and the first contracts agreed |
| 1 — Foundation | B01 → B02 → B03 → B04 → B05 → B06 → B07 → B16 | **human review #1: foundation** | platform, tenancy, sign-in, roles, audit, jobs, app shell in two languages |
| 2 — Reservation engine | B08 → B09 → B10 → B11 → B12 → B13 → B14 → B15 | **human review #2: reservation engine** | guests, services, floor, capacity, holds, lifecycle, availability, reservation API |
| 3 — Guest booking and restaurant workspace | B17 → B18 → B22 → B37 → B29 → B27 → B28 | **human review #3: guest flow** | staff workspace, table assignment, settings, HQ, notifications, public booking pages, types, Guestit Admin, self-registration and trial |
| 4 — Experiences, rewards, attachments, optimization, reporting | B19 → B20 → B21 → B30 → B31 → B32 → B33 | (no review gate; high-risk blocks need approval) | optimizer suggestions, reporting and predictions, attachments, invoice details, paperclip, Booking Experiences, Google link |
| 5 — Integrations and import | B34 → B35 → B36 → B23 → B24 → B25 | **human review #4: integrations** | external restaurant data, POS walk-ins, messaging providers, AI-assisted import |
| 6 — Hardening and launch | B26 | **human review #5: prelaunch** | security, performance, recovery drills, launch checklist |

```mermaid
flowchart LR
  P0[Phase 0<br/>plan] --> P1[Phase 1<br/>foundation]
  P1 --> R1{{Review 1}} --> P2[Phase 2<br/>engine]
  P2 --> R2{{Review 2}} --> P3[Phase 3<br/>guest flow]
  P3 --> R3{{Review 3}} --> P4[Phase 4<br/>experiences, files,<br/>optimizer, reports]
  P4 --> P5[Phase 5<br/>integrations, import]
  P5 --> R4{{Review 4}} --> P6[Phase 6<br/>hardening]
  P6 --> R5{{Review 5}} --> L([Launch])
```

## Dependency table

| Block | Name | Phase | Depends on |
|---|---|---|---|
| B01 | Platform setup: monorepo, apps and local environment | 1 | — |
| B02 | CI/CD, quality gates and observability baseline | 1 | B01 |
| B03 | Database foundation: dbmate, Kysely, roles, test databases | 1 | B02 |
| B04 | Tenancy: organisations, locations and isolation | 1 | B03 |
| B05 | Staff identity: password sign-in, sessions, PIN switch, step-up | 1 | B04 |
| B06 | Authorization: roles, permissions, scopes, Floor Staff, HQ | 1 | B05 |
| B07 | Audit foundation and background jobs | 1 | B06 |
| B16 | Frontend shell, sign-in screens and Dutch/English | 1 | B05, B06 |
| B08 | Guest domain, identity rules and retention | 2 | B07 |
| B09 | Services, channel policy, business date and time model | 2 | B04 |
| B10 | Zones, tables, combinations, blocks and attributes | 2 | B09 |
| B11 | Constraint engine | 2 | B10 |
| B12 | Capacity engine, concurrency and holds | 2 | B11, B08 |
| B13 | Reservation domain and lifecycle | 2 | B12 |
| B14 | Availability service | 2 | B13, B11 |
| B15 | Reservation API, including the public booking API | 2 | B14 |
| B17 | Reservation workflow (staff UI) | 3 | B15, B16 |
| B18 | Table assignment and assignment source of truth | 3 | B17 |
| B22 | HQ, multi-location, settings and notifications | 3 | B06, B17 |
| B37 | Public booking pages and guest manage page | 3 | B15, B16, B22 |
| B29 | Reservation types and colours (FEAT-003) | 3 | B22, B37 |
| B27 | Guestit Admin console and restaurant onboarding | 3 | B04, B16, B22 |
| B28 | Self-registration and trial lifecycle (FEAT-002) | 3 | B27, B22, B37 |
| B19 | Optimizer: scoring and atomic plan | 4 | B18 |
| B20 | Optimizer: suggestions, locks and decision log | 4 | B19 |
| B21 | Reporting, KPIs and prediction service | 4 | B20 |
| B30 | Reservation attachments (FEAT-005) | 4 | B17, B07 |
| B31 | Invoice details and paperclip (FEAT-006, FEAT-004) | 4 | B30 |
| B32 | Booking Experiences and rewards (FEAT-007) | 4 | B14, B22, B37 |
| B33 | Google Reservations, phase 1 (FEAT-009) | 4 | B37, B21 |
| B34 | External restaurant data adapter | 5 | B27, B21 |
| B35 | POS walk-in import (FEAT-008, V1 scope) | 5 | B18, B27 |
| B36 | Messaging providers: delivery webhooks and SMS usage | 5 | B22 |
| B23 | Import: source, parsing and AI mapping | 5 | B17 |
| B24 | Import: identity resolution, validation and preview | 5 | B23 |
| B25 | Import: transactional write, rollback and reconciliation | 5 | B24 |
| B26 | Hardening, performance, regression and production readiness | 6 | B21, B25, B28, B31, B32, B33, B34, B35, B36 |

## Rules for every block

**Definition of Ready.** A block starts when: every prerequisite block is merged;
the register items it names are resolved or explicitly deferred by the product
owner; its contracts (Zod schemas) are drafted; and nothing material is unclear.
If something is unclear, Claude Code stops and asks — it never invents behaviour.

**Working method** (details in `../../CLAUDE.md`): read
`../../DEVELOPMENT-STATUS.md` → inspect the existing code before changing it
(search for an existing module, service, schema or component; never build a
second one) → write the contract first → implement backend before the screens
that depend on it → write tests in the same block → run lint, typecheck and the
relevant tests locally → update documents and contracts in the same pull
request → report.

**Definition of Done (common to all blocks).**

1. Every acceptance criterion of the block passes, with evidence: the test
   names and their output.
2. Lint, typecheck, unit, integration and contract tests are green in CI;
   migrations run up and down.
3. Contracts, the generated OpenAPI document and the affected documents are
   updated in the same pull request.
4. Audit events and structured logs are present where the block mutates data;
   no secrets or personal data appear in logs (`../engineering/OBSERVABILITY.md`).
5. Every visible text exists in Dutch, English, German and French (handover-003, CHG-002).
6. `../../DEVELOPMENT-STATUS.md` is updated: block status, test results,
   remaining issues; new gaps are added to the decision register.
7. The pull request is open with the block's evidence; it is merged by the
   product owner or a named delegate (register DR-16). **High-risk blocks** need
   explicit approval; the last block of a phase waits for its human review.

**High-risk blocks** (decision B21: explicit approval before merge): blocks
B03, B04, B05, B06, B12, B13, B25, B26, B28 (deletes expired trials), B30 (file
uploads), and any block with a destructive migration or a data-deleting job.

**Human reviews** (decision B21): #1 after B16 (foundation), #2 after B15
(reservation engine), #3 after B28 (guest flow), #4 after B25 (integrations),
#5 in B26 (prelaunch). A review checks the phase as a whole: cross-block
consistency, security, tenant isolation, concurrency, observability, the
acceptance evidence and the open register items. No block of the next phase
starts before the review is approved.

**Paths.** `apps/api/src/modules/<module>/`, `apps/worker/src/jobs/<job>/`,
`apps/web/src/features/<feature>/`, `packages/contracts/src/<area>/`,
`db/migrations/<timestamp>_<name>.sql`. Module folders follow the "Code folders"
column in `../architecture/ARCHITECTURE.md` § Backend modules.

## Phase 0 — Specification check (no code)

**Objective.** Turn this plan into a confirmed starting point before any code
exists (master § 10, Phase 0).

**Deliverables.**

1. A short Phase 0 plan in `docs/implementation/PHASE-0-PLAN.md`: confirmed
   requirements for phase 1, the register items that block phases 1–2, the
   repository structure, the first migrations and contracts, and the tests and
   acceptance criteria for phase 1.
2. The register brought up to date: owners for every open item; answers
   requested for DR-04 (hold rules), DR-16 (merge rights), DR-18 (PIN defaults)
   and DR-22 (people and GitHub), which phase 1 and 2 need.
3. A check of this plan against the feature specifications and the reference
   prototype; contradictions logged, not resolved silently.

**Done when** the product owner approves the Phase 0 plan. No production code
is written in Phase 0.

---

# Phase 1 — Foundation

## B01 — Platform setup: monorepo, apps and local environment

**Phase.** 1 · **Risk.** normal · **Replaces** version 1.0's "Backend discovery".

**Objective.** A working npm-workspaces monorepo with the NestJS API, the NestJS
worker, the React + Vite web app, the shared contracts package and the dbmate
folder, runnable locally with Docker (ADR 0014).

**Features.** — (foundation); prepares SYS-003 and SYS-004.

**Prerequisites.** Phase 0 plan approved; register DR-22 (GitHub organisation,
repository, reviewers) answered.

**Modules and files.** Root `package.json` (workspaces; scripts `dev`, `verify`
(lint + typecheck + unit tests), `lint`, `typecheck`, `test:<suite>` for each CI
suite — `unit`, `integration`, `contract`, `concurrency`, `security`,
`tenant-isolation`, `migration`, `e2e`, `performance` — and `test:all`, plus
`db:up`, `db:down`, `db:new`, `db:status`, `db:types`, `contracts:build`) · `apps/api` (NestJS app with
a health module) · `apps/worker` (NestJS standalone application; pg-boss wiring
follows in B07) · `apps/web` (Vite, React, TypeScript, router, TanStack Query,
i18n library with Dutch and English locale files) · `packages/contracts` (Zod and
the OpenAPI generator) · `db/migrations` · `docker-compose.yml` (PostgreSQL,
a mail catcher, an S3-compatible storage emulator, a malware-scanner container) ·
`.nvmrc` and `engines` (Node.js LTS pinned) · `.env.example` with every variable
from `../operations/DEPLOYMENT-AND-OPERATIONS.md` · developer section in
`README.md`.

**Database changes.** dbmate bootstrap only (its migrations table).

**API endpoints.** `GET /health` (liveness, version, commit SHA) ·
`GET /health/ready` (database reachable).

**Frontend screens.** One placeholder page whose text comes from the locale
files in both languages (proves the pipeline).

**Business logic.** None.

**Required tests.** A smoke test per workspace (Vitest); Supertest on both
health endpoints; one Playwright smoke test on the web app.

**Acceptance criteria.**
1. `npm ci && npm run verify` succeeds on a clean checkout: lint, typecheck and
   tests for every workspace.
2. `docker compose up` plus `npm run dev` starts api, worker and web; `/health`
   returns 200 with version and commit SHA.
3. Node.js, npm, PostgreSQL and the main libraries are pinned, and the versions
   are recorded in the repository (ADR 0014).
4. No code depends on the third-party .NET system or on any other Guestit
   backend.
5. `.env.example` lists every documented variable; a secret scan finds nothing.

**Definition of Done.** The common Definition of Done.

## B02 — CI/CD, quality gates and observability baseline

**Phase.** 1 · **Risk.** normal

**Objective.** Every pull request is checked automatically; images build; the
staging pipeline exists; structured logging and error monitoring are wired
(T3, T13, T14).

**Features.** SYS-003 (partly).

**Prerequisites.** B01; DR-22 (branch protection, merge delegate).

**Modules and files.** `.github/workflows/` — pull-request checks (lint,
typecheck, unit, integration with Testcontainers, contract diff, migration up and
down, documentation validation, dependency and secret scan), image build (web,
api, worker, tagged with the commit SHA), staging deploy · logging module (JSON
logs, correlation-id middleware, redaction list) · error-monitoring client
(EU-hosted, from `ERROR_MONITORING_DSN`) · contract generation step and diff
check.

**Database changes.** None.

**API endpoints.** Every response carries the correlation id (`X-Request-Id`).

**Frontend screens.** None.

**Business logic.** None.

**Required tests.** A deliberately failing lint, type and test change turns CI
red; the documentation validator fails on a broken link; a log scan on the
health path finds no personal data.

**Acceptance criteria.**
1. A pull request with a lint, type or test error cannot be merged (branch
   protection); evidence: the red run and the green run after it.
2. `scripts/validate_docs.py` runs in CI and fails on a broken document link.
3. The OpenAPI document generated from the Zod contracts is committed; CI fails
   when code and contract differ.
4. web, api and worker images build and are tagged with the commit SHA.
5. Every log line is JSON with a correlation id; the redaction list covers
   passwords, PINs, tokens, cookies, email addresses and phone numbers.
6. The staging deploy job exists and is switched on once the staging
   environment is available (decision B20; register DR-07).

**Definition of Done.** The common Definition of Done.

## B03 — Database foundation: dbmate, Kysely, roles, test databases

**Phase.** 1 · **Risk.** high

**Objective.** Migrations, typed queries, database roles and isolated test
databases — the base every later block builds on (T2).

**Features.** —

**Prerequisites.** B02. (Version 1.0's compatibility-review gate no longer
exists.)

**Modules and files.** `db/migrations/` (extensions and conventions) ·
`apps/api/src/database/` (Kysely instance, transaction helper that sets
`app.organisation_id` and `app.location_id` with `SET LOCAL`, generated types) ·
`packages/test-utils` or `apps/api/test/` (Testcontainers helper, one database
per test run).

**Database changes.** Extensions `btree_gist` and `citext`; naming conventions; a
migration role (DDL) and an application role (no DDL); helper functions for
row-level-security context.

**API endpoints.** None.

**Frontend screens.** None.

**Business logic.** None.

**Required tests.** Migrations up and down in CI; role-permission test; two
parallel test runs.

**Acceptance criteria.**
1. `npm run db:up` followed by stepping all the way down leaves an empty
   database; every migration is reversible or explicitly marked with a reason.
2. Two parallel test runs do not affect each other.
3. The application role cannot run DDL.
4. `btree_gist` is available and covered by a test.
5. Kysely types are generated from the migrated schema; CI fails when they are
   stale.
6. dbmate is the only migration mechanism; no ORM migrations exist (static
   check).

**Definition of Done.** The common Definition of Done, plus explicit approval
(high risk).

## B04 — Tenancy: organisations, locations and isolation

**Phase.** 1 · **Risk.** high

**Objective.** The tenant foundation, enforced at three levels, and the one
onboarding service every way of creating a restaurant will use (decision B4).

**Features.** HQ-001, HQ-002; the service behind ADM-001, ONB-001 and EXT-001.

**Prerequisites.** B03.

**Modules and files.** `apps/api/src/modules/tenancy/` (organisations, locations,
request context, scoped repository base) · `apps/api/src/modules/onboarding/`
(create-organisation service with duplicate detection) · RLS policies in
`db/migrations/` · a seed script for development and tests.

**Database changes.** `organisation` (with `onboarding_channel`), `location`
(IANA `timezone` mandatory, `public_slug` unique across the platform), RLS
policies on scope columns, indexes.

**API endpoints.** `GET /orgs/:o/locations` · `POST/PUT /orgs/:o/locations`
(`location.manage`). Organisation creation has no public endpoint yet (Guestit
Admin console: block B27).

**Frontend screens.** None.

**Business logic.** Request context built once per request; repositories add
scope; RLS as the second lock; authorize before lookup (404 out of scope);
background jobs carry an explicit scope; duplicate detection on name and town,
owner email and external record (`../multistore/MULTI-TENANT-ARCHITECTURE.md`).

**Required tests.** Isolation tests (A never sees B), RLS tests, negative API
tests, job-scope test, duplicate-detection unit tests.

**Acceptance criteria.**
1. A query without scope returns zero rows or an error because of RLS.
2. `GET /locations/:id` of another organisation returns **404**, not 403.
3. Every table of this block has `organisation_id` or `location_id` NOT NULL.
4. A background job without an explicit scope does not start.
5. `public_slug` is unique across the platform.
6. Every organisation is created through the one onboarding service; no second
   creation path exists (static check).

**Definition of Done.** The common Definition of Done, plus explicit approval.

## B05 — Staff identity: password sign-in, sessions, PIN switch, step-up

**Phase.** 1 · **Risk.** high · **Replaces** version 1.0's passwordless sign-in.

**Objective.** Guestit's own staff identity (ADR 0013; decisions B1, B2, T7).

**Features.** AUTH-001, AUTH-002, AUTH-003, AUTH-007, AUTH-008, AUTH-009,
AUTH-010.

**Prerequisites.** B04; register DR-18 (PIN defaults) confirmed or explicitly
deferred. Emails go to the mail catcher until a provider exists (block B22).

**Modules and files.** `apps/api/src/modules/identity/` (auth controller,
Argon2id password service, session service, CSRF guard, PIN service,
trusted-device service, step-up guard, rate limiter) ·
`packages/contracts/src/auth/`.

**Database changes.** `user` (status, failed-login count, lock, locale),
`password_credential`, `staff_pin`, `trusted_device`, `pin_failure`, `session`
(method, device, step-up time, idle and absolute expiry), `one_time_token`
(`../database/DATA-MODEL.md`).

**API endpoints.** The list in `../security/AUTHENTICATION.md` § Endpoints.

**Frontend screens.** None (block B16).

**Business logic.** As `../security/AUTHENTICATION.md`: identical answers for
unknown addresses; 5 failures per account per 15 minutes lock it; 7 days idle,
30 days absolute; rotation; CSRF; central revocation; PIN only on trusted
devices of the user's locations; PIN lockout; step-up valid 10 minutes; a
password reset revokes all sessions.

**Required tests.** Unit (hashing, expiry), integration (sessions, rotation,
revocation), security (enumeration, brute force, PIN lockout, CSRF, a race on
reset-token use), all against a real database.

**Acceptance criteria.**
1. An unknown address and a wrong password give identical responses.
2. After 5 failed sign-ins in 15 minutes the account is locked temporarily and
   its owner receives an email.
3. A session expires after 7 days without use and after 30 days at most
   (clock-controlled test); signing out makes it unusable server-side.
4. A PIN switch works only on a trusted device of a location where the user has
   a membership; 5 wrong PINs disable PIN switching for that user on that device
   until a password sign-in.
5. A PIN-based session is refused every sensitive action until step-up; step-up
   holds for 10 minutes.
6. A password-reset link works once, expires after 30 minutes and revokes all of
   that user's sessions.
7. A state-changing request without a valid CSRF token is refused.
8. No password, PIN or token appears in any log or response (scan).

**Definition of Done.** The common Definition of Done, plus explicit approval.

## B06 — Authorization: roles, permissions, scopes, Floor Staff, HQ

**Phase.** 1 · **Risk.** high

**Objective.** Capability-based authorization, enforced server-side, including
Floor Staff (decision B3) and HQ group rights (B8).

**Features.** AUTH-004, AUTH-005, AUTH-006.

**Prerequisites.** B05.

**Modules and files.** `apps/api/src/modules/authorization/` (permission guard
and route declaration, role and permission seed, membership service,
invitations) · route-scan test.

**Database changes.** `role`, `permission`, `role_permission`, `membership`.

**API endpoints.** `POST /orgs/:o/users/invite` · `DELETE /memberships/:id` ·
custom-role routes · permissions in `GET /me`.

**Frontend screens.** None (blocks B16 and B22).

**Business logic.** The matrix in `../security/AUTHORIZATION-MATRIX.md`
(version 2.0); 401/403/404 semantics; a revoked membership takes effect at
once; the last administrator cannot remove themselves; an invitation is
single-use, expires after 7 days and lets the invitee set a password.

**Required tests.** Matrix tests per role, Floor Staff included; negative tests;
route scan; mass-assignment test.

**Acceptance criteria.**
1. No session → 401, no permission → 403, out of scope → 404.
2. Revoking a membership works immediately on existing sessions.
3. The route scan proves that every protected route declares a permission.
4. A role or scope sent in a request body changes nothing.
5. Floor Staff can set a visit status and record a redemption, and get 403 on
   create, modify and cancel — enforced by the server.
6. An `organisation_admin` acts on every location of its own organisation and on
   none of another organisation.

**Definition of Done.** The common Definition of Done, plus explicit approval.

## B07 — Audit foundation and background jobs

**Phase.** 1 · **Risk.** normal

**Objective.** Append-only audit events, and the durable job system every later
block uses (T6).

**Features.** AUDIT-001, AUDIT-002, AUDIT-003; SYS-002 (infrastructure).

**Prerequisites.** B06.

**Modules and files.** `apps/api/src/modules/audit/` · `apps/worker/` (pg-boss
consumers, retry and dead-letter policy, job metrics) · a transactional-enqueue
helper shared by api and worker · retention scheduler framework.

**Database changes.** `audit_event` (monthly partitions; no UPDATE/DELETE for the
application role); the **pg-boss schema created through a dbmate migration**
(pg-boss started with its own migration switched off, so dbmate stays the only
migration authority, T2).

**API endpoints.** `GET /orgs/:o/audit?entity&actor&from&to`.

**Frontend screens.** None.

**Business logic.** The audit write sits in the same transaction as the change;
a failed audit write rolls the change back. Jobs are enqueued in the same
transaction as the change that causes them; handlers are idempotent; retries
back off; repeated failures go to a dead-letter queue and raise an alert.
Retention periods are configuration (default 60 months, decision B9; legal
review DR-09).

**Required tests.** Audit immutability and rollback; a job enqueued in a
rolled-back transaction never runs; retry and dead-letter; log scan.

**Acceptance criteria.**
1. The application role cannot change or delete an audit row.
2. A failed audit write rolls back the accompanying mutation.
3. Audit search respects scope: a location manager sees only their location.
4. Logs contain no personal data or tokens (automated scan).
5. A job enqueued in a transaction that rolls back never runs; one in a committed
   transaction runs at least once, and running it twice has no second effect.
6. The pg-boss schema exists only through dbmate migrations.

**Definition of Done.** The common Definition of Done.

## B16 — Frontend shell, sign-in screens and Dutch/English

> **Handover-003 (CHG-002, DR-138):** four languages — Dutch, English, German and
> French — with ICU plurals and a location default language; built as FEAT-019.
> Where this block says "Dutch and English", read all four languages for new work.

**Phase.** 1 · **Risk.** normal · **Moved** into phase 1 (version 1.0: after
block B15), because sign-in and both languages are part of the foundation.

**Objective.** The application skeleton with sign-in, PIN switching and both
languages (decisions B1, B7, T17).

**Features.** SYS-004; the screens of AUTH-001, AUTH-007, AUTH-009, AUTH-010;
the shell for RES-010 to RES-012.

**Prerequisites.** B05, B06.

**Modules and files.** `apps/web/src/app/` (routing: `/l/:locationId/…`,
`/org/…`, `/admin/…`, `/book/:slug` placeholder; auth guard) ·
`apps/web/src/lib/api/` (client generated from `packages/contracts`, CSRF and
`Idempotency-Key` handling, error mapping) · `apps/web/src/lib/i18n/` (locale
files `nl` and `en`, pluralisation, `Intl` date, time and currency formatting) ·
`apps/web/src/features/auth/` · layout components following the prototype's
three-column pattern.

**Database changes.** None.

**API endpoints.** Consumes blocks B05 and B06.

**Frontend screens.** Sign-in · forgot and reset password · set PIN · PIN switch
on a trusted device · step-up prompt (an inline panel, never a pop-up, as in the
prototype) · location switcher · empty day view · language switch · loading,
empty and error states.

**Business logic.** No tokens in browser storage; Dutch default for restaurant
staff, English selectable per user; switching language keeps unsaved input; an
expired session returns to sign-in with a message.

**Required tests.** Component tests; Playwright: sign-in → empty day view, PIN
switch on a trusted device, language switch with unsaved input; a check that
every key exists in both languages.

**Acceptance criteria.**
1. Without a session every route redirects to sign-in.
2. A `409` shows a message and refreshes the data.
3. Keyboard operation and focus restoration work on the base panels.
4. A user sees only locations where they hold a membership.
5. Every visible string comes from the locale files; CI fails on a key missing
   in either language.
6. Switching language keeps unsaved form input.
7. PIN switching and step-up work end to end without pop-up dialogs.

**Definition of Done.** The common Definition of Done. **Then human review #1
(foundation).**

---

# Phase 2 — Reservation engine

Master phase 2 also names "staff table assignment confirmation". The engine
rule behind it — a confirmed table assignment is never moved without a staff
action (decision B11) — is enforced in blocks B12 and B13 and checked at review
#2. The assignment service and its screens follow in block B18 (phase 3),
because they need the staff workspace of block B17.

## B08 — Guest domain, identity rules and retention

**Phase.** 2 · **Risk.** normal

**Objective.** Organisation-wide guests with explicit matching and merge rules,
recorded consent, a preferred language, and the retention job that anonymises
guest data (decisions B7, B9).

**Features.** GUEST-001, GUEST-002, GUEST-003, GUEST-004; HQ-005.

**Prerequisites.** Block B07; human review #1 approved; register DR-26 (guest
uniqueness) decided. The 60-month period is approved (decision B9); its start
point and legal exceptions follow the legal review (DR-09), so both are
configuration.

**Modules and files.** `apps/api/src/modules/guests/` (guest, matching, merge
and consent services) · `apps/worker/src/jobs/guest-retention/` ·
`packages/contracts/src/guests/`.

**Database changes.** `guest` (organisation-wide; normalised email, E.164
phone, `language`, `last_activity_at`, `anonymised_at`) · `guest_location_data`
(per-location notes and counts) · `consent_event` (append-only) · indexes per
organisation on normalised email and phone, uniqueness as DR-26 decides.

**API endpoints.** `GET/POST/PUT /orgs/:o/guests` · `POST
/orgs/:o/guests/:id/merge` (`guest.merge`, reason required). Export needs
`guest.export` and a reason.

**Frontend screens.** None (the guest screens get their own later block, register DR-69).

**Business logic.** Linking (a reservation to a guest) is different from
merging (two profiles into one). Matching uses normalised email and E.164
phone. One signal never merges two existing profiles; conflicting evidence
becomes a conflict for a person to resolve. A phone number on more than N guests
(default 3) counts as shared and stops being a strong signal. A merge is
transactional, version-checked and reversible from its audit record. Consent
and opt-out are new `consent_event` rows, never overwrites. The retention job
anonymises identifying fields after the configured period, keeps
non-identifying statistics and logs counts only.

**Required tests.** Matching fixtures for every edge case (shared phone,
switchboard number, duplicate email, email → guest A while phone → guest B,
incomplete identity); merge and reversal; consent history; retention job with a
controlled clock; tenant isolation; search performance.

**Acceptance criteria.**
1. Email or phone alone never merges two existing profiles; a merge always needs
   `guest.merge` by a person.
2. Conflicting evidence (email → A, phone → B) never produces an automatic link,
   but a conflict.
3. A phone number on more than N guests (configurable, default 3) is flagged as
   shared and no longer counts as a strong signal (per DR-26).
4. Every merge is reversible through the audit: before/after holds both
   profiles.
5. Consent and opt-out are stored as events; the current state is derived; no
   event is ever changed.
6. After the configured period (default 60 months from last activity),
   identifying fields are anonymised and visit statistics remain
   (clock-controlled test).
7. Guest search answers within 300 ms (p95) at 50,000 guests.
8. A guest of organisation A is never visible to organisation B.

**Definition of Done.** The common Definition of Done.

## B09 — Services, channel policy, business date and time model

**Phase.** 2 · **Risk.** normal

**Objective.** The service model with a stable identity, channel windows, the
stored local business date and the time rules of ADR 0016 (decision T10).

**Features.** SVC-001 to SVC-007.

**Prerequisites.** Block B04; human review #1. (Version 1.0's open questions D3
and D4 are answered by decision T10.)

**Modules and files.** `apps/api/src/modules/services/` ·
`apps/api/src/modules/time/` — the **one** place that turns a local date and
time plus an IANA zone into a UTC instant and back, detects non-existent and
ambiguous local times and computes the business date; every other module uses
it · `apps/worker/src/jobs/day-rollover/`, `apps/worker/src/jobs/auto-checkout/`
· `packages/contracts/src/services/`.

**Database changes.** `service`, `service_channel_policy`, `service_exception`,
`service_exception_shift`.

**API endpoints.** `GET/POST/PUT /…/:l/services` and `/…/:l/service-exceptions`
(`settings.modify`; archiving instead of delete) · `GET /…/:l/operational-day`.

**Frontend screens.** None (settings screens in block B22).

**Business logic.** Stable service id; precedence: date exception → week policy
→ service times; a service past midnight keeps its arrivals on its own service
day; archived services still classify existing reservations. Local times are
resolved in the location's zone: a non-existent time → `422
nonexistent-local-time`; an ambiguous time without a chosen occurrence → `422
ambiguous-local-time` listing both options. Server time is never used. A
configuration change during a booking never yields a half state. The two-day
overnight grid is not built (decision B15).

**Required tests.** Translations of prototype tests `t_ronde13` § 1–3 and § 7
and `t_middernacht`; Amsterdam spring and autumn changes; two locations in
different zones in one calendar; precedence; archiving.

**Acceptance criteria.**
1. A service 17:00–00:00 with online until 21:30 and counter until 23:30 yields
   one operational service.
2. A date exception overrides the week policy; `inherit` falls back.
3. An arrival on Sunday 00:30 inside the Saturday service has business date
   Saturday.
4. An archived service is not bookable but still classifies existing
   reservations.
5. 02:30 on the last Sunday of March in `Europe/Amsterdam` is refused as
   non-existent.
6. In a service running past 03:00, 02:30 on the last Sunday of October is
   accepted only with an explicit occurrence; the two choices give UTC instants
   one hour apart and the same business date.
7. Two locations in different time zones show correct local times side by side
   in one HQ calendar.
8. `GET /operational-day` answers within 200 ms (p95).

**Definition of Done.** The common Definition of Done.

## B10 — Zones, tables, combinations, blocks and attributes

**Phase.** 2 · **Risk.** normal

**Objective.** The floor as data, including archiving, blocks, attributes and
the zone's overbooking margin.

**Features.** TABLE-001, TABLE-002, TABLE-003, TABLE-006 (data), TABLE-008,
TABLE-009, OPT-012; the margin field of CAP-004.

**Prerequisites.** Block B09.

**Modules and files.** `apps/api/src/modules/floor/` (zones, tables,
combinations, blocks, attributes) · `packages/contracts/src/floor/`.

**Database changes.** `zone` (with `overbook_pct` 0–30), `table` (with
attributes), `table_combination`, `combination_table`, `table_block`.

**API endpoints.** `GET/POST/PUT /…/:l/zones`, `/tables`, `/table-combinations`,
`/table-blocks` (`settings.modify`).

**Frontend screens.** None (floor settings in block B22; the floor overview in
blocks B17 and B18).

**Business logic.** Archive instead of delete; a combination links tables only
through its table list; a block makes a table unavailable without moving
existing reservations; the floor is always per location, never inherited from
HQ.

**Required tests.** Translation of `e2e_combinaties`; block tests; refusal of a
hard delete with references.

**Acceptance criteria.**
1. A table with reservations cannot be hard-deleted.
2. Archiving removes the table from new proposals but leaves existing
   reservations intact, with a visible conflict.
3. A combination occupies all of its underlying tables.
4. A block makes the table unavailable without moving existing reservations.
5. `overbook_pct` accepts whole numbers 0–30 only.
6. Loading the floor model answers within 100 ms (p95).

**Definition of Done.** The common Definition of Done.

## B11 — Constraint engine

**Phase.** 2 · **Risk.** normal

**Objective.** One deterministic source for **valid** table assignments, used
by validation, suggestions and the optimizer alike (ADR 0005).

**Features.** OPT-001.

**Prerequisites.** Block B10; the hard constraints of
`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` § 1 confirmed.

**Modules and files.** `apps/api/src/modules/constraints/` (the feasible-set
service).

**Database changes.** None (reads blocks B09 and B10).

**API endpoints.** Internal in this block; `POST /…/:l/assignments/feasible`
is exposed in block B18.

**Frontend screens.** None.

**Business logic.** Hard constraints: capacity, combinations, non-combinable
tables, opening hours and channel windows, closed zones, blocks, minimum and
maximum party size, accessibility and required attributes, duration and turn
time. Every discarded candidate keeps its reason (input for explanations in
block B20). No AI and no fallback guess.

**Required tests.** Prototype tests `t_capaciteit` and `tregr` as contract
tests; a property-based test that engine and validation agree.

**Acceptance criteria.**
1. Every assignment from the feasible set is accepted by reservation validation,
   and vice versa — proven with a property-based test over generated situations.
2. A blocked or archived table never appears in the set.
3. A reservation requiring accessibility only gets accessible tables.
4. If the engine fails, nothing is assigned.
5. The feasible set for one reservation takes under 50 ms; for a whole service
   under 500 ms.

**Definition of Done.** The common Definition of Done.

## B12 — Capacity engine, concurrency and holds

**Phase.** 2 · **Risk.** high

**Objective.** The capacity rules, the restaurant-configured overbooking
margins, short-lived holds and safe concurrency, including overlapping services
(decisions B11, B14, T11; ADR 0003).

**Features.** CAP-001 to CAP-009.

**Prerequisites.** Blocks B11 and B08. Register DR-04 (hold durations, release
rules) is decided before this block closes; until then durations are
configuration. DR-21 (overbooking only within configured margins) confirmed.

**Modules and files.** `apps/api/src/modules/capacity/` (capacity service, lock
strategy, hold service, override path) · `apps/api/src/modules/assignments/`
(the assignment service: the only code that writes `table_assignment`) ·
`apps/worker/src/jobs/hold-expiry/`.

**Database changes.** Capacity lock row per (location, business date, service);
`table_assignment` — the single source of a reservation's table (ADR 0004),
created here because table occupancy is a capacity rule — with at most one
active row per reservation and an exclusion constraint on table occupancy
including turn time (`btree_gist`; a combination occupies each of its tables);
`capacity_hold` (`expires_at`, `consumed_by_reservation_id`, `released_at`).

**API endpoints.** `POST /…/:l/holds`, `DELETE /…/:l/holds/:id`
(`reservation.create`). Public holds go through block B15.

**Frontend screens.** None.

**Business logic.** Service limit shared across channels; zone capacity counts
only bookings without a table and may exceed the seats by the zone's margin;
table occupancy is hard. A booking locks **every** service whose interval
touches its time range, in a fixed order. Requests (status `request`) count
toward capacity (decision B14). A hold claims capacity until it is consumed or
expires; confirmation consumes it in the same transaction and re-validates
everything; a job releases expired holds. Staff overrides exist only for
`outside-service`, `arrival-cap` and `service-cap`, with `reservation.overbook`
and a reason, audited; table and zone limits are never overridable. No-show
predictions never add capacity (DR-21). A confirmed table assignment is never
changed by the engine itself (decision B11).

**Required tests.** Concurrency tests with real parallel database connections;
translations of `t_capaciteit` and `t_dienstid`; hold expiry with a controlled
clock.

**Acceptance criteria.**
1. Two concurrent transactions for the last seat produce exactly one
   reservation; the second gets `CAPACITY_CHANGED`.
2. Two concurrent bookings in overlapping services cannot together exceed the
   shared limit.
3. Double table occupancy is impossible, even under a race (constraint).
4. A guest from an earlier service blocks the table but does not count toward
   the next service's limit.
5. Cancelling frees service, zone and table capacity in the same transaction.
6. Two concurrent holds on the last table: exactly one succeeds.
7. An expired hold no longer counts; consuming it fails with `HOLD_EXPIRED`.
8. A reservation with status `request` counts toward service and zone capacity.
9. A booking without a table may exceed a zone's seats by at most its
   `overbook_pct`; a table is never overbooked.
10. An override succeeds only with `reservation.overbook`, a reason and an
    overridable code, and is audited.
11. The capacity check takes under 50 ms (p95).

**Definition of Done.** The common Definition of Done, plus explicit approval.

## B13 — Reservation domain and lifecycle

**Phase.** 2 · **Risk.** high

**Objective.** The reservation as an entity: statuses, history, optimistic
locking, Floor Staff visit actions, the fields added in version 2.0 and the
deposit-ready model (decisions B3, B13, B19).

**Features.** RES-001, RES-003 to RES-007, RES-014 (domain); deposit-ready
fields of SET-007.

**Prerequisites.** Block B12; the status model in `../database/DATA-MODEL.md`
confirmed (register DR-10).

**Modules and files.** `apps/api/src/modules/reservations/` (create, update and
cancel services, status machine, no-show, visit status) · the auto-checkout job
of block B09 wired to it.

**Database changes.** `reservation` as in `../database/DATA-MODEL.md`: `start_at`
(UTC), `business_date`, `time_zone`, `language`, `occasion`,
`reservation_type_id` (nullable; its table arrives in block B29), `source` and
`source_detail`, `deposit_required`, `deposit_amount`, `deposit_currency`,
`deposit_status` (`none|required|waived`), `version`, `request_id` unique per
location; invariants as database constraints; indexes on (location, business
date) and (location, start). The table shown on a reservation is derived from
its active assignment (ADR 0004); no code writes a table column on the
reservation directly.

**API endpoints.** Internal (the API follows in block B15).

**Frontend screens.** None.

**Business logic.** `../product/PRODUCT-DECISIONS.md` § 4, § 6 and § 11.
Booking status and visit status are two axes. Every change touching capacity
re-runs the full check; a refused change leaves the reservation intact.
Visit status (arrived, seated, done) needs `reservation.service`, which Floor
Staff hold; create, modify and cancel need their own permissions. A request
for a party above the online maximum is stored as `request` with a zone and no
table (RES-014). No online payment exists in V1: deposit fields record what is
required or waived, nothing is charged (decision B19). Domain events (created,
changed, cancelled, no-show, visit status) carry the correlation id.

**Required tests.** Status transitions, invariants, locking, permission per
action; translations of `acc` and `tregr`.

**Acceptance criteria.**
1. A reservation without a table **and** without a zone is refused, by code and
   by a database constraint.
2. An update with a stale `version` fails and changes nothing.
3. Cancelling is idempotent and writes one audit record.
4. Every change touching capacity runs the full check again; a table is
   claimed or released only through the assignment service, in the same
   transaction.
5. A Floor Staff session can set arrived, seated and done, and is refused
   create, modify, cancel and no-show — enforced in the domain service, not only
   in the route.
6. Reverting a visit status is refused when the table is meanwhile occupied.
7. A party above the online maximum is stored as `request` with a zone and no
   table, and counts toward capacity.
8. Deposit fields can be set to required or waived; no code path charges or
   refunds money.
9. A status change takes under 200 ms (p95).

**Definition of Done.** The common Definition of Done, plus explicit approval.

## B14 — Availability service

**Phase.** 2 · **Risk.** normal

**Objective.** Compute bookable offers per day and per month — indicative, with
the truth staying in the write path (decision T11).

**Features.** CAP-006, the availability part of RES-002.

**Prerequisites.** Blocks B13 and B11; day-status definitions confirmed.

**Modules and files.** `apps/api/src/modules/availability/` (slot computation,
day status, cache and invalidation).

**Database changes.** Read indexes only.

**API endpoints.** `GET /…/:l/availability?date&pax&channel` · `GET
/…/:l/availability/month?month&pax&channel`.

**Frontend screens.** None.

**Business logic.** Day status `bookable|closed|full|outside`; slots per channel
and party size; horizon and lead time; requests and active holds count as taken;
a party above the online maximum is offered the request route. The cache is
invalidated by every mutation that touches capacity and is never authoritative.
Public responses contain no guest data.

**Required tests.** Contract tests from `e2e_kalender` and `t_widget8`; cache
invalidation after a mutation; month query performance.

**Acceptance criteria.**
1. Every bookable date within the horizon is reachable; dates outside it are not
   selectable.
2. A month query with 1,000 reservations answers within 300 ms (p95, test
   environment); a day query within 200 ms.
3. After a mutation the next query shows the new situation.
4. An active hold removes the slot from other guests; after it expires the slot
   returns.
5. Availability is documented as **indicative** in the contract; no endpoint
   confirms a booking from a cached result.

**Definition of Done.** The common Definition of Done.

## B15 — Reservation API, including the public booking API

**Phase.** 2 · **Risk.** normal

**Objective.** The authoritative API for reservations: staff endpoints, the
public booking endpoints behind the public pages, and guest self-service
(decisions B10, B17, T3, T11).

**Features.** RES-001 to RES-006, RES-010, RES-012, RES-013, RES-014 (API);
API part of RES-002.

**Prerequisites.** Block B14; the contract in `../api/API-CONTRACT.md`
confirmed; a captcha provider chosen or a test double agreed (the hook is
built either way).

**Modules and files.** `apps/api/src/modules/reservations/` (controllers) ·
`apps/api/src/modules/public-booking/` (slug resolution, rate limits, captcha
check, abuse signals) · idempotency middleware · uniform error mapper ·
`packages/contracts/src/reservations/` and `src/public/`.

**Database changes.** Idempotency-key storage (24 hours); manage-token hash and
expiry on the reservation.

**API endpoints.** `POST/GET/PATCH /…/:l/reservations`, `/cancel`, `/visit`,
`/…/:l/operational-day` · `GET /public/book/:slug`, `/public/book/:slug/availability`,
`POST /public/book/:slug/holds`, `/public/book/:slug/reservations` · `GET
/manage/:token`, `POST /manage/:token/cancel`.

**Frontend screens.** None (public pages in block B37, staff screens in block
B17).

**Business logic.** `Idempotency-Key` mandatory on mutations; `version`
mandatory on `PATCH`; distinct conflict codes (`CAPACITY_CHANGED`,
`STALE_VERSION`, `HOLD_EXPIRED`) separate from validation errors; time rules of
block B09 (`occurrence` on ambiguous times). Public endpoints: rate limits per
IP and per location, duplicate protection, and a captcha only when abuse
signals fire, not on ordinary bookings (decision B10); no session; scope from
the public slug; a location in read-only trial state accepts no public bookings
(the state itself arrives in block B28). Manage token: 128-bit, stored hashed,
expires, rate limited; free cancellation up to and including exactly
`cancelHrs` before arrival.

**Required tests.** Contract tests per endpoint; idempotency; 409 behaviour;
translation of `e2e_annuleren`; rate-limit and captcha-trigger tests;
mass-assignment test.

**Acceptance criteria.**
1. Two concurrent requests for the last seat produce one reservation and one
   `409 CAPACITY_CHANGED`.
2. The same `Idempotency-Key` returns the same answer without a second effect;
   the same key with a different body returns `IDEMPOTENCY_MISMATCH`.
3. `PATCH` with a stale `version` returns `409 STALE_VERSION` and changes
   nothing.
4. A guest cancels free of charge up to and including exactly `cancelHrs`; one
   minute later `409 CANCEL_WINDOW_CLOSED`.
5. A public booking with an expired hold returns `409 HOLD_EXPIRED` with fresh
   offers.
6. An ordinary public booking needs no captcha; a burst from one source is rate
   limited and then challenged.
7. No validation exists only in a client: every rule is enforced by the API
   (contract tests without a frontend).
8. `POST /reservations` takes under 400 ms (p95) including the capacity check.

**Definition of Done.** The common Definition of Done. **Then human review #2
(reservation engine).**

---

# Phase 3 — Guest booking and restaurant workspace

## B17 — Reservation workflow (staff UI)

**Phase.** 3 · **Risk.** normal

**Objective.** The daily operation in the staff workspace — day and service
views, create, change, cancel, no-show, visit status, waitlist and search — in
Dutch and English, including the narrower Floor Staff view (decision B3).

**Features.** RES-001, RES-003 to RES-007, RES-009 to RES-012, RES-014
(screens); AUDIT-003.

**Prerequisites.** Blocks B15 and B16; human review #2 approved; the prototype
behaviour walked through and the screens agreed.

**Modules and files.** `apps/web/src/features/reservations/` (day view as list
and time matrix, service view, editor panel, search and filters, history) ·
`apps/web/src/features/waitlist/` · `apps/api/src/modules/waitlist/` ·
`packages/contracts/src/waitlist/`.

**Database changes.** `waitlist_entry`.

**API endpoints.** Waitlist endpoints under `/…/:l/waitlist` (add a guest, offer
a table, record the answer, convert to a reservation), defined contract-first in
this block. Everything else consumes block B15.

**Frontend screens.** Day view (list and time matrix with drag and resize) ·
service view with arrivals after midnight marked "+1" · reservation editor
(guest, party, time, Occasion, guest language, tags, note, history) · inline
choice of occurrence for an ambiguous autumn time · visit actions · Floor Staff
view · search and filters · waitlist · loading, empty and error states. As in
the prototype: inline panels, no pop-up dialogs.

**Business logic.** Behaviour as proven in `../../prototype/`, with
`../product/PRODUCT-DECISIONS.md` as the rule source. Controls appear per
permission, but the server decides. A `409` is shown and the data refreshed; one
`Idempotency-Key` per submit makes a double click harmless.

**Required tests.** Playwright per flow (translated from `acc`, `e2e_flows`,
`e2e_dienst`); a Floor Staff flow; both languages; day-view performance.

**Acceptance criteria.**
1. Every mutation of RES-001, RES-003 to RES-007, RES-009 and RES-014 works end
   to end against the real API.
2. A refused change leaves the reservation visibly unchanged.
3. A double click produces one reservation.
4. The service view shows arrivals after midnight inside the same service.
5. Floor Staff see the day and service views with visit actions only; create,
   change and cancel controls are absent, and the API refuses them anyway.
6. The Occasion field is editable and shown in the list, the editor and the
   service view.
7. An ambiguous autumn time shows both occurrences inline; the chosen one is
   stored.
8. The day view with 1,000 reservations is interactive within 1 s.
9. Every screen of this block works in Dutch and English with no missing key.
10. The reservation editor scrolls to its last field and footer on phone and
    tablet widths (390, 1024 and 1180 px), and its header keeps the guest name
    readable at 390 px — the prototype defects DEF-003 and DEF-004 must not
    return.

**Definition of Done.** The common Definition of Done.

## B18 — Table assignment workflow

**Phase.** 3 · **Risk.** normal

**Objective.** Staff assign, move and release tables through the single
assignment service; suggestions are applied only by a staff action; a confirmed
assignment is never moved silently (decision B11; ADR 0004).

**Features.** TABLE-004, TABLE-005, TABLE-006 (screen), TABLE-007, RES-008.

**Prerequisites.** Block B17.

**Modules and files.** `apps/api/src/modules/assignments/` (extends the service
of block B12 with assignment state, origin and staff actions) ·
`apps/web/src/features/assignment/` (assignment panel, "to be assigned" work
list, floor overview, walk-in).

**Database changes.** `table_assignment` gains `state`
(`provisional|final`), `assigned_by` (`staff|optimizer|import`) and history
rows (`valid_from`, `valid_to`).

**API endpoints.** `PATCH /…/:l/reservations/:id` with a table change, written
through the assignment service (`table.assign`) · `GET
/…/:l/reservations?unassigned` · `POST /…/:l/assignments/feasible` · walk-in
creation (`reservation.create` plus `table.assign`).

**Frontend screens.** Assignment panel with the valid tables · "to be assigned"
list with a "this service" filter · floor overview with status · walk-in
registration · provisional plan visible to the team.

**Business logic.** Capacity claim, provisional assignment and final assignment
are kept apart (`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` § 4). A public
booking keeps its placement rule from the prototype. Optimizer suggestions
(blocks B19–B20) are applied only by a staff action. Assigning runs in the same
transaction as the capacity check; a conflict fails completely.

**Required tests.** Translation of `e2e_toewijzen`; concurrency test on double
assignment; static check that only the assignment service writes
`table_assignment`.

**Acceptance criteria.**
1. Exactly one place writes the active assignment; a static check and a test
   prove that no second write path exists.
2. Assigning consumes no extra guest capacity.
3. A conflicting assignment fails atomically and leaves the reservation intact.
4. Proposals never contain a table the constraint engine would refuse.
5. A final (confirmed) assignment is never changed by a job, a public booking
   or the optimizer; only a staff action changes it, and that is audited.
6. Two staff members assigning the same table at the same moment: one succeeds,
   the other gets a conflict.
7. Assigning takes under 300 ms (p95); the work list loads within 800 ms at
   1,000 reservations.

**Definition of Done.** The common Definition of Done.

## B22 — HQ, multi-location, settings and notifications

**Phase.** 3 · **Risk.** normal

**Objective.** The HQ environment, configuration inheritance, the settings
screens, HQ actions across locations, sibling-location links, and outgoing
email (decisions B8, B18, T6, T15).

**Features.** HQ-003, HQ-004, HQ-006, HQ-007 (configuration), SET-001 to
SET-007, SYS-001 (email; SMS switch), SYS-002 (reminders), RES-007 (setting);
the settings screens for SVC-001 to SVC-007, TABLE-001 to TABLE-003, TABLE-008
and TABLE-009.

**Prerequisites.** Blocks B06 and B17; inheritance rules in
`../multistore/MULTI-TENANT-ARCHITECTURE.md` confirmed. Adapters are
provider-neutral; locally and in CI the mail catcher is used; staging needs a
chosen email provider (register DR-06).

**Modules and files.** `apps/api/src/modules/settings/` (organisation defaults,
location overrides) · `apps/api/src/modules/hq/` (organisation-wide lists; HQ
actions call the reservation services) · `apps/api/src/modules/notifications/`
(templates, notification intents, email adapter, SMS adapter interface) ·
`apps/worker/src/jobs/notifications/` (send, retry, reminders) ·
`apps/web/src/features/settings/`, `apps/web/src/features/hq/`.

**Database changes.** `config_override`, `setting`, `offer`, `template`,
`notification` (with provider message id and segment count),
`location.sms_enabled` (default false), deposit settings (amounts only, decision
B19), sibling-link configuration per organisation.

**API endpoints.** `GET/PUT /orgs/:o/settings` · `GET/PUT /…/locations/:l/settings`
· template endpoints · notification log per location · organisation-wide
reservation list for HQ (`reservation.group_manage`).

**Frontend screens.** Settings: reservation rules, services and exceptions,
opening hours and closing days, floor (zones, tables, combinations, blocks,
attributes), booking widget, offers, email and SMS templates in Dutch and
English, attributes and phases, no-show and deposit settings · HQ: locations,
combined calendar, cross-location actions, sibling links.

**Business logic.** Inheritance organisation → location through explicit
override rows, never copied values. HQ users with `reservation.group_manage`
create, change and cancel at every location of their organisation through the
same engine, audited with the HQ actor and the target location (decision B8).
A notification is enqueued in the same transaction as the reservation change
and sent by the worker; a failed send never touches the reservation; retries
back off; the recipient is masked in logs. Email is on by default; SMS is off
for every location until switched on (decision B18). Messages use the guest's
language.

**Required tests.** Inheritance and isolation tests; HQ cross-location tests;
transactional enqueue; provider failure; translations of `t_inst` and
`t_aanbod`; one behaviour test per setting.

**Acceptance criteria.**
1. An inherited value shows as "from HQ" and is locally overridable; reverting
   removes the override.
2. A location manager cannot change another location.
3. Every visible setting demonstrably affects behaviour.
4. An HQ user with `reservation.group_manage` creates, changes and cancels a
   reservation at any location of the own organisation; each action is audited
   with the HQ actor and the target location; another organisation returns 404.
5. A confirmation is queued within 1 s of the commit and sent in the guest's
   language; a failing provider leaves the reservation confirmed, retries with
   backoff and shows the failure in the notification log.
6. SMS is off for every new location; while it is off, no SMS is sent.
7. Every default template exists in Dutch and English.
8. Settings load within 300 ms (p95).

**Definition of Done.** The common Definition of Done.

## B37 — Public booking pages and guest manage page

**Phase.** 3 · **Risk.** normal · **New** in version 2.0.

**Objective.** The guest-facing booking pages at
`https://reserve.guestit.com/book/<slug>` and the guest's manage page: date,
party size, a server offer, a short hold, confirmation — in the guest's language
(decisions B7, B10, B17, T11). ADR 0012 (domain and slug rules) is written in
this block.

**Features.** RES-002, RES-013, RES-014 (request route), HQ-007 (display),
CAP-009 (hold in the guest flow), SET-003 (applied).

**Prerequisites.** Blocks B15, B16 and B22. Register DR-05: until control of
`reserve.guestit.com` is verified, staging uses its own domain through
`PUBLIC_BOOKING_BASE_URL`. DR-01 stays open: no unified multi-location search.

**Modules and files.** `apps/web/src/features/public-booking/` (route
`/book/:slug`) · `apps/web/src/features/manage/` (route `/manage/:token`) ·
built so the public pages do not load the staff application's code ·
`docs/adr/0012-public-booking-domain-and-slug.md`.

**Database changes.** None (`location.public_slug` exists since block B04).

**API endpoints.** Consumes `/public/book/:slug/*` and `/manage/:token` (block
B15).

**Frontend screens.** Booking page (date, party size, time offers, the request
route above the online maximum, guest details, consent, language) ·
confirmation page · manage page (view, cancel within the window) · links to the
group's other locations · closed message when public booking is closed. Dutch
and English, following the browser language with a switch; usable at phone
width and with a keyboard; no pop-ups.

**Business logic.** Offers come only from the server; choosing a time takes a
hold; confirming consumes it; an expired hold brings fresh offers. A captcha
appears only when the server asks for one (decision B10). The guest's language
is stored and used for messages. A party above the online maximum becomes a
request (RES-014). On a full date the page links to sibling locations (HQ-007).

**Required tests.** Playwright booking lifecycle in Dutch and English (book →
confirmation email in the mail catcher → manage → cancel); hold-expiry path;
captcha-challenge path; request path; 360 px viewport; accessibility checks.

**Acceptance criteria.**
1. A guest books end to end at `/book/<slug>` in Dutch and in English; the
   confirmation email arrives in the language used.
2. A double click on confirm produces one reservation.
3. When the hold expires before confirmation, the guest is told the time is no
   longer held and gets fresh offers; nothing is booked.
4. A party above the online maximum can send a request, which arrives as
   `request` without a table.
5. On a full date, links to the group's other locations appear; no unified
   search exists.
6. The manage page allows cancelling up to exactly `cancelHrs` before arrival
   and shows the restaurant's contact details after that.
7. An ordinary booking shows no captcha; a challenged booking completes after
   the challenge is solved.
8. The pages work at 360 px width and by keyboard; every visible string comes
   from the locale files.
9. When the API reports public booking closed for a location, the page shows a
   closed message and offers no booking (exercised with the trial state in
   block B28).

**Definition of Done.** The common Definition of Done, including ADR 0012.

## B29 — Reservation types and colours (FEAT-003)

**Phase.** 3 · **Risk.** normal · **New** in version 2.0.

**Objective.** Reservation types per location with team-only colours, chosen by
the guest on the booking page, filtered and counted by staff; the type's name
appears in the confirmation email and on the manage page (decision B13).

**Features.** RES-015.

**Prerequisites.** Blocks B22 and B37.

**Modules and files.** `apps/api/src/modules/reservation-types/` · type
selection on the booking page · colour, filter and editor field in the staff
views · type name in templates and on the manage page.

**Database changes.** `reservation_type` (per location; name, colour, active,
order, archived); the foreign key from `reservation.reservation_type_id`.

**API endpoints.** Contract-first per `../features/FEAT-003-reservation-types-and-colours/FEATURE-PROMPT.md`
§ 6: settings endpoints for types, the type on reservation and public booking
payloads, a list filter and a report endpoint.

**Frontend screens.** Type settings · chip group on the booking page · colour
and filter in lists · type field in the editor.

**Business logic.** FEAT-003 with its v2.0 update: types are per location; the
free-text Occasion field **stays** and is shown alongside the type; types in use
are deactivated, never deleted; with the setting off, the booking page is
unchanged.

**Required tests.** As FEAT-003 § 10; the email and manage-page checks in both
languages.

**Acceptance criteria.**
1. FEAT-003 § 9 passes, as amended by its v2.0 update.
2. The confirmation email and the manage page show the type's name, never its
   colour.
3. The Occasion field remains visible and editable when types are on.
4. A type in use cannot be deleted, only deactivated.

**Definition of Done.** The common Definition of Done.

## B27 — Guestit Admin console and restaurant onboarding

**Phase.** 3 · **Risk.** normal · **New** in version 2.0.

**Objective.** Guestit's own administration: create organisations and locations
through the one onboarding service, invite the owner, warn about duplicates,
grant time-limited support access, and host the screens for external-link
verification, POS connections and trial conversion (decisions B4, B5, B6, T9).

**Features.** ADM-001, ADM-002 (screens), ADM-003 (screens).

**Prerequisites.** Blocks B04, B16 and B22; register DR-17 (second factor for
platform accounts) decided or explicitly deferred.

**Modules and files.** `apps/api/src/modules/admin/` (organisation creation
through the onboarding service of block B04, owner invitation, support-access
grants, link-verification records) · `apps/web/src/features/admin/` (route
`/admin`).

**Database changes.** Support-access grant (user, organisation, reason, expiry
of at most 8 hours); external-link and POS-connection records used by blocks
B34 and B35.

**API endpoints.** `GET/POST /admin/organisations` (`organisation.create`) ·
`GET/POST /admin/external-links`, `POST /admin/external-links/:id/verify`
(`external_link.verify`) · POS connections under `/…/:l/pos-connections`
(`integration.manage`). Every action needs step-up.

**Frontend screens.** Organisation list and creation · owner invitation ·
duplicate warning · support access with reason and expiry · link verification
side by side · POS connections · trial status and the conversion action (wired
in block B28).

**Business logic.** One onboarding service for every channel (decision B4);
duplicate detection on name and town, owner email and external record; support
access is time-bound, reasoned and fully audited, and never grants
`settings.modify` or `guest.export` without a separate elevation; a link becomes
`verified` only by an admin action.

**Required tests.** Permission tests per platform role; step-up enforcement;
duplicate fixtures; support-access expiry; audit completeness.

**Acceptance criteria.**
1. A Guestit Admin creates an organisation with one location and an owner
   invitation; the owner sets a password through the invitation.
2. A duplicate name and town, or an existing owner email, is warned about.
3. Every console action needs step-up and writes an audit event.
4. Support access ends automatically after its expiry (at most 8 hours) and is
   refused without a reason.
5. Only `platform_admin` sees the conversion action; a `support` user cannot
   convert.

**Definition of Done.** The common Definition of Done.

## B28 — Self-registration and trial lifecycle (FEAT-002)

**Phase.** 3 · **Risk.** high (deletes expired trials) · **New** in version 2.0.

**Objective.** A restaurant registers itself, verifies its email, sets a
password and starts a 30-day trial; after the trial come 7 days of grace, then
read-only access with public booking closed until a Guestit Admin converts it;
data is deleted 90 days after the grace period, after notice and an export
opportunity (decisions B4, B5, B9).

**Features.** ONB-001 to ONB-008.

**Prerequisites.** Blocks B27, B22 and B37; the core works (decision B5). The
deletion job runs in production only after the legal review (DR-09) and with
explicit approval. Conversion stays manual (DR-11).

**Delivery (register DR-81 a).** Two parts, each with its own branch, pull
request and written approval: **B28a** — sign-up, verification, password,
trial start, getting-started checklist, duplicate handling, trial data in the
console and the conversion endpoint (acceptance 1, 3, 5; ADR 0017); **B28b** —
the lifecycle job: grace, read-only, closing public booking, notices, export
and deletion, the deletion built switched off (acceptance 2, 4; DR-81 b).
Human review #3 follows B28b. *B28b as built (register DR-83):* the platform
job `trial.lifecycle` in `packages/backend/src/trials/` (not
`apps/worker/src/jobs/trial-lifecycle/`, following the other jobs), the
read-only lock in the access guard, `bookingClosed` on the public page, the
export `GET /orgs/:o/export`, deletion and stale sign-up cleanup behind
`TRIAL_DELETION` and `REGISTRATION_PURGE` (both off). Object storage holds no
tenant files before block B30, which must extend the deletion (DR-83
interpretation 11).

**Modules and files.** `apps/api/src/modules/onboarding/` (registration,
verification, trial state machine) · `apps/worker/src/jobs/trial-lifecycle/`
(state changes, notices, export, deletion) · `apps/web/src/features/signup/` ·
read-only mode across the staff app.

**Database changes.** Registration records; trial state on the organisation
(trial, grace, read-only, converted, scheduled for deletion); notice and export
records.

**API endpoints.** `POST /onboarding/registrations`, `POST
/onboarding/registrations/:id/verify` · `POST /admin/organisations/:o/convert`
(`trial.convert`, step-up).

**Frontend screens.** Sign-up form · verification landing · password setting ·
getting-started checklist · trial banner with days left · read-only notices ·
export download · conversion button in the console.

**Business logic.** FEAT-002 with its v2.0 update. The registrant becomes
`organisation_admin`. Registration uses the onboarding service and duplicate
check of block B27; a likely duplicate gets an invitation or link suggestion
instead of a second organisation. Abuse controls (ONB-007): rate limits and
captcha.

**Required tests.** FEAT-002 § 13; state machine with a controlled clock (day
0, 30, 37, 37 + 90); a route scan proving read-only; public booking closed; conversion;
deletion across every table and the object store; duplicate fixtures;
Playwright sign-up in Dutch and English.

**Acceptance criteria.**
1. A verified email starts a 30-day trial automatically; nothing is usable
   before verification.
2. After 30 days a 7-day grace period starts, with notices; after the grace
   period every staff mutation is refused and public booking is closed (route
   scan, controlled clock).
3. Only `platform_admin` converts a trial, with step-up and audit; conversion
   restores full access at once.
4. Notices and an export opportunity precede deletion; deletion runs 90 days
   after the grace period, removes the organisation's data from every table and
   from object storage, and leaves a platform audit record without personal
   data.
5. A registration matching an existing restaurant is offered an invitation or
   link instead of a duplicate.
6. FEAT-002 § 12 passes, as amended by its v2.0 update.

**Definition of Done.** The common Definition of Done, plus explicit approval.
**Then human review #3 (guest flow).**

---

# Phase 4 — Experiences, rewards, attachments, optimization and reporting

## B19 — Optimizer: scoring and atomic plan

**Phase.** 4 · **Risk.** normal

**Objective.** Compute the best plan within the valid solutions as **advice**,
and apply what staff accept in one transaction (decision B11; ADR 0005).

**Features.** OPT-002, OPT-003, OPT-004, OPT-011.

**Prerequisites.** Block B18; human review #3 approved; scoring components and
default weights agreed.

**Modules and files.** `apps/api/src/modules/optimizer/` (scoring components
with per-location weights, planning algorithm, configuration, plan-apply
service).

**Database changes.** `optimizer_config` (organisation default plus location
override; weights, cutoff); plan fields on `table_assignment`.

**API endpoints.** `POST /…/:l/assignments/plan` (read only) · plan apply
(staff action, `table.assign`) · `GET/PUT /…/:l/optimizer/config`
(`optimizer.configure`).

**Frontend screens.** None (block B20).

**Business logic.** `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` § 2 and § 4. The
only mode in V1 is advice: the optimizer never applies anything by itself.
Applying a plan re-validates, before commit, the versions of every involved
reservation and assignment, availability, capacity, locks, cutoff and hard
constraints; one deviation fails the whole application with `STALE_PLAN`.

**Required tests.** Golden datasets; reproducibility; a concurrency test that
changes a reservation while a plan is applied.

**Acceptance criteria.**
1. The same input with the same `optimizerVersion` yields exactly the same plan.
2. A plan whose reservation changed meanwhile fails entirely with `STALE_PLAN`;
   no table has moved.
3. Every score breaks down into components and is traceable.
4. A booking far ahead claims capacity without a final table; no plan is ever
   applied without a staff action.
5. A plan for a whole service is ready within 2 s (soft) and 5 s (hard); beyond
   that the API returns `503 OPTIMIZER_UNAVAILABLE` and manual assignment keeps
   working.

*Block B19 as built (register DR-85):* the module `apps/api/src/modules/optimizer/`
(`scoring.ts`, `planner.ts`, `optimizer.service.ts`,
`optimizer-config.service.ts`); migration `optimizer` with
`organisation_optimizer_config` and `location_optimizer_config` (the block B22a
split), the reservation's attribute columns and the plan columns of
`table_assignment`. Endpoints: `POST /…/:l/assignments/plan`,
`POST /…/:l/assignments/plan/apply`, `GET/PUT /orgs/:o/optimizer/config` and
`GET/PUT /…/:l/optimizer/config`. Optimizer version `b19.1`.

**Definition of Done.** The common Definition of Done.

## B20 — Optimizer: suggestions, locks and decision log

**Phase.** 4 · **Risk.** normal

**Objective.** Make the optimizer useful on the floor without overruling the
team: suggestions with a reason, locks, explanations and a decision log
(decision B11).

**Features.** OPT-005 to OPT-009.

**Prerequisites.** Block B19. (Version 1.0's open question D13 is answered by
decision B11: advice only.)

**Modules and files.** `apps/api/src/modules/optimizer/` (recommendations,
locks, explanations, decision log) · `apps/web/src/features/assignment/`
(recommendation panel, lock and unlock, explanation view).

**Database changes.** `optimizer_decision` (append-only); lock fields on
`table_assignment`.

**API endpoints.** `GET /…/:l/assignments/recommendations` · `POST
/…/:l/assignments/:id/apply|lock|unlock` · `GET /…/:l/assignments/:id/explain` ·
`GET /…/:l/optimizer/decisions`.

**Frontend screens.** Recommendation panel with reason, effect, apply and ignore
· lock and unlock · "why this table" explanation.

**Business logic.** Recommendations are triggered by events (early departure,
cancellation, late arrival, no-show, walk-in, block, manual change, new booking)
and shown as suggestions. Applying one goes through the atomic plan-apply of
block B19. Ignoring one is recorded. Locks need `table.lock`; overrides carry a
reason in the audit.

**Required tests.** Playwright on suggestion and apply; lock tests; completeness
test of the decision log.

**Acceptance criteria.**
1. No assignment changes without an explicit staff action.
2. A locked assignment is never moved; a plan touching it states the
   consequence.
3. For every assignment you can retrieve why the alternatives were discarded.
4. The decision log holds candidates, constraints, scores, versions, the staff
   choice and later the real outcome.
5. Recommendations load within 500 ms (p95).

*Block B20 as built (register DR-86):* migration `optimizer_decisions` with
`optimizer_decision`; the lock fields on `table_assignment` and lock/unlock
came with block B18. The decision is written by the single assignment writer
(`AssignmentService.assign`, with `explanation.ts`); the real outcome by
`syncDecisionOutcome` in `packages/backend` (status changes and the automatic
check-out). Suggestions, ignore, explain and the decision log in
`optimizer.service.ts`; a suggestion is applied through
`POST /…/:l/assignments/plan/apply` with its `trigger`. The plan states the
consequence of each lock (`fixed[].wouldMoveTo`, `lockCost`). Screens: the
suggestion panel in the side column of "To be assigned" and the "Why this
table" tab of the reservation editor.

**Definition of Done.** The common Definition of Done.

## B21 — Reporting, KPIs and prediction service

**Phase.** 4 · **Risk.** normal

**Objective.** Operational reporting, optimizer KPIs and the first predictions
(historical baselines) — advisory only (decisions B11, B12).

**Features.** REP-001 to REP-004, OPT-010, OPT-013, PRED-001 to PRED-005.

**Prerequisites.** Block B20; register DR-21 confirmed; KPI definitions
confirmed.

**Modules and files.** `apps/api/src/modules/reporting/` ·
`apps/api/src/modules/predictions/` · `apps/web/src/features/reports/`.

**Database changes.** `prediction`; read models or materialised views.

**API endpoints.** `GET /…/:l/reports/*` (with `?scope=org` for organisation
scope) · `GET /…/:l/predictions?kind&date`.

**Frontend screens.** Daily report, occupancy and table turn per service, repeat
visits, cross-location report, optimizer KPIs, prediction indicators.

**Business logic.** KPIs from `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` § 9.
Revenue-based KPIs (such as RevPASH) appear only when reliable revenue exists
(the third-party import of block B34 once verified, DR-02); otherwise they are
hidden, never estimated. Predictions never block, assign or add bookings
(DR-21). Models and baselines use only the organisation's own data; nothing is
combined across organisations (cross-restaurant learning would need opt-in, off
by default — decision B12).

**Required tests.** KPI computations on fixed datasets; fallback tests;
calibration test; scope tests for organisation reporting.

**Acceptance criteria.**
1. A cancelled reservation does not count toward occupancy.
2. Without reliable revenue data, RevPASH is not shown rather than estimated.
3. Without a model everything works on baselines; without history, on the
   configured default duration.
4. A no-show prediction never changes a confirmed reservation or adds capacity.
5. Cross-location reporting is available only with organisation scope.
6. Reporting queries answer within 1 s (p95) on a year of data; a prediction
   within 200 ms.

*Delivery (register DR-88 a):* in two parts with their own pull requests — **B21a** reports REP-001 to REP-004 (with the reservation-types card of block B29) and **B21b** optimizer KPIs OPT-010 and predictions PRED-001 to PRED-005. The report and KPI definitions are in DR-88 (b) and (c).

*Block B21a as built (register DR-88):* `apps/api/src/modules/reporting/`
(`report-rules.ts` holds the definitions, pure; `reporting.service.ts` reads
the period's reservations with the tables of their active assignment);
endpoints `GET /…/:l/reports/summary` and `GET /orgs/:o/reports/summary`; no
database change (a year of data answers in about 0.55 s, so no read model).
Screens: `apps/web/src/features/reports/` — the Reports page (last 7, 30, 90
or 365 days: figures, weekdays, arrivals, sources, reservation types, each day
with its services) and the cross-location report in the HQ area.

*Block B21b as built (register DR-88 c, DR-89):* `apps/api/src/modules/predictions/`
(`prediction-rules.ts`, pure: baselines, the stay median per service and
party band, chances, demand; `predictions.service.ts` records in the booking
transaction with a 10-minute baseline cache) and
`apps/api/src/modules/reporting/optimizer-kpi-rules.ts` with
`optimizer-kpis.service.ts` (the decision log and prediction comparisons are
counted in SQL). Endpoints `GET /…/:l/predictions` and
`GET /…/:l/reports/optimizer`. Migration `20261201090000_predictions.sql`:
tables `prediction` (append-only) and `availability_demand`. The decision log
now carries `predicted_duration_min` and `prediction_ids`; the B21a report
classifier is memoised and shared (`classifier` in `report-rules.ts`), and the
block B19 gap rule (`splitGaps`) and shortest stay (`shortestStay`) are exported for
the KPIs. Screens: the Table planner card and today's expected guests on the
Reports page, expected no-shows and cancellations in the day view, the
predicted stay in the reservation editor — advisory, with `prediction.read`.
Acceptance 6 measured: predictions p95 about 120 ms (budget 200 ms), a year
of KPIs about 780 ms (budget 1 s), the B21a report about 360 ms.

**Definition of Done.** The common Definition of Done.

## B30 — Reservation attachments (FEAT-005)

**Phase.** 4 · **Risk.** high (file uploads) · **New** in version 2.0.

**Objective.** Authorised staff attach screenshots, images and documents to a
reservation — ideally by pasting a screenshot — stored privately in the EU,
quarantined and scanned before anyone can open them (decisions B13, T12).

**Features.** RES-017.

**Prerequisites.** Blocks B17 and B07. Locally and in CI the storage emulator
and scanner container of block B01 are used; production needs register DR-08
closed. The file types of proposal P3 (JPEG, PNG, WebP, HEIC/HEIF, PDF) are
confirmed at the start.

**Modules and files.** `apps/api/src/modules/files/` (upload, metadata, quota,
short-lived links) · `apps/worker/src/jobs/file-scan/` ·
`apps/web/src/features/attachments/` (paste, upload, view, delete).

**Database changes.** Attachment metadata (location, reservation, tenant-scoped
object key, size, detected type, checksum, scan status
`quarantined|clean|infected|failed`, uploader, deleted time); quota usage per
location.

**API endpoints.** Contract-first per
`../features/FEAT-005-reservation-attachments/FEATURE-PROMPT.md` § 6: upload,
list, download link, delete.

**Frontend screens.** Attachment section in the reservation editor: paste a
screenshot, choose a file, scan status, view, delete.

**Business logic.** Limits: 10 MB per file, 10 files per reservation, 2 GB per
location. Content is validated by its bytes, never by its extension, and never
interpreted. Uploads go to quarantine; only a clean scan releases them; a
scanner failure keeps them there (fail closed). Downloads use short-lived links
for users who may read that reservation. Staff only — no guest uploads.
Attachments follow their reservation's retention.

**Required tests.** FEAT-005 § 10; limit tests; content-type spoofing; an
infected test file; scanner outage; link expiry; tenant isolation.

**Acceptance criteria.**
1. An 11 MB file, an eleventh file on a reservation and an upload beyond the
   location's 2 GB are refused with clear messages.
2. A file can be downloaded only after a clean scan; an infected file never; with
   the scanner down, files stay in quarantine.
3. A file whose bytes do not match an allowed type is refused, whatever its
   extension.
4. A download link expires quickly and works only for a user who may read that
   reservation; another organisation's file returns 404.
5. FEAT-005 § 9 passes, as amended by its v2.0 update.

**Definition of Done.** The common Definition of Done, plus explicit approval.

*Block B30 as built (register DR-91; ADR 0018):* `apps/api/src/modules/files/`
(`attachments.service.ts`, `attachments.controller.ts`, `raw-upload.guard.ts`
— the raw body is read and fingerprinted before idempotency — and
`attachment-links.ts`, HMAC links); `packages/backend/src/files/` (the
`ObjectStore` and `MalwareScanner` adapters, content detection and metadata
removal, and `attachment-jobs.ts` with the scan and purge jobs — not
`apps/worker/src/jobs/file-scan/`, DR-91 interpretation 8). Migration
`20261202090000_attachments.sql`: table `reservation_attachment`. Jobs
`attachment.scan` (per upload, about a day of retries) and `attachment.purge`
(hourly at :35, off unless `ATTACHMENT_PURGE=on`). Guest anonymisation and the
trial deletion now cover attachments. Web: `apps/web/src/features/attachments/`
in the details' General tab. HEIC/HEIF is not accepted (DR-91 a). Tests: unit
(content rules, links, the section), integration, security, tenant-isolation and
contract suites under `apps/api/test/files/`, `attachments.storage.integration.test.ts`
against the real s3mock and ClamAV (needs Docker), e2e `attachments.e2e.ts`
with the storage and scanner doubles; screenshots under
`docs/implementation/screenshots/b30/`.

## B31 — Invoice details and paperclip (FEAT-006, FEAT-004)

**Phase.** 4 · **Risk.** normal · **New** in version 2.0.

**Objective.** An optional invoice-details section on a reservation, with
company details remembered per organisation, and one paperclip on every
reservation that has something extra to read (decision B13).

**Features.** RES-018, RES-016.

**Prerequisites.** Block B30 (the paperclip counts attachments).

**Modules and files.** `apps/api/src/modules/invoice-details/` ·
`apps/web/src/features/invoice-details/` · a paperclip component used wherever a
reservation row is rendered.

**Database changes.** Invoice details per reservation (the seven fields of
FEAT-006); remembered company details per organisation.

**API endpoints.** Contract-first per FEAT-006 § 6 and FEAT-004 § 6.

**Frontend screens.** Invoice-details section in the editor and the booking
flow; prefill from remembered company details; the paperclip with one-tap
access to remark, attachments and invoice details.

**Business logic.** Recording only: no invoice is generated or sent, and no tax
rate, numbering or billing provider is assumed (DR-11). HQ visibility follows
reservation access. The paperclip appears for a remark, an attachment or
invoice details; allergens get no icon of their own.

**Required tests.** FEAT-006 § 10 and FEAT-004 § 10; HQ visibility tests.

**Acceptance criteria.**
1. FEAT-006 § 9 and FEAT-004 § 9 pass, as amended by their v2.0 updates.
2. Company details entered once are offered as a prefill on later reservations
   of the same organisation.
3. An HQ user sees invoice details exactly where they may see the reservation.
4. The paperclip appears on every rendered row of a reservation with a remark,
   an attachment or invoice details, and nowhere else.
5. No code path generates or sends an invoice.

**Definition of Done.** The common Definition of Done.

*Block B31 as built (register DR-93, DR-92):* no separate modules — invoice
details are part of the reservation write path
(`apps/api/src/modules/reservations/invoice-records.ts`, the service and
`reservationRows`) and the guest copy part of the guests module
(`PUT /orgs/:o/guests/:g/invoice-details`); the pure rules and the one
paperclip predicate live in `packages/contracts/src/reservations/invoice-details.ts`
(shared by api and web); the screens are
`apps/web/src/features/reservations/InvoiceSection.tsx` and `Paperclip.tsx`.
Migration `20261203090000_invoice_details` adds `reservation_invoice_details`
and `guest.invoice_details`. "Remembered company details per organisation"
(acceptance 2) is FEAT-006 P4 as written: saved on the guest (one record per
organisation) and offered as *Use the saved details of …* on that guest's later
reservations, never filled in by itself; there is no company list (DR-93).
"The booking flow" is the staff's new reservation: the guests' booking page
never shows or accepts invoice details (FEAT-006 P7). DR-92 (the details at
phone width) is fixed here: the open details replace the whole list screen.

## B32 — Booking Experiences and rewards (FEAT-007)

**Phase.** 4 · **Risk.** normal · **New** in version 2.0.

**Objective.** Restaurant-managed Booking Experiences that invite guests to a
better time with an honest reward — only when that time is available — with
daily and campaign caps, frozen agreements and rewards recorded by staff
(decisions B14, B16). ADR 0008 (cap enforcement) is written in this block.

**Features.** EXP-001.

**Prerequisites.** Blocks B14, B22 and B37; register DR-20 confirmed; DR-19
open (proposal P13 applies until decided).

**Modules and files.** `apps/api/src/modules/experiences/` (campaigns,
publication, offers in availability, caps, frozen agreements, redemptions) ·
`apps/web/src/features/experiences/` (settings, publication, reports) · offer
step on the booking page · reward panel for staff, Floor Staff included.

**Database changes.** As FEAT-007 § 6: campaigns, cap counting, the frozen
reward agreement on the reservation, redemption records.

**API endpoints.** Contract-first per FEAT-007 § 6, including `POST
/…/:l/reservations/:id/redemptions` (`reservation.service`).

**Frontend screens.** Campaign settings and publication · offer on the public
booking page · reward panel in the reservation · Booking Experience reports.

**Business logic.** FEAT-007 with its v2.0 update: Guestit widget only; offers
only for demonstrably available times; daily and campaign-wide caps; pending
requests count toward caps; campaigns stay inactive until configured and
published; large-party requests get no offers; after a change staff decide
whether a reward survives, with a warning; per-person quantities follow the
current party size and never drop below what was already redeemed; no loyalty
accounts or points.

**Required tests.** FEAT-007 § 10; cap concurrency with real parallel
connections; party-size floor; publication state.

**Acceptance criteria.**
1. Two guests competing for the last cap unit: exactly one agreement is created
   (ADR 0008).
2. Daily and campaign-wide caps both hold, counting pending requests.
3. An unpublished campaign is never offered; a large-party request never gets an
   offer.
4. When the party shrinks, the reward quantity follows the new size but never
   drops below the number already redeemed.
5. A change to a reservation with a reward shows a warning; the staff choice to
   keep or drop the reward is audited.
6. Floor Staff can record a redemption; a reward cannot be redeemed beyond its
   quantity.
7. FEAT-007 § 9 passes, as amended by its v2.0 update.

**Definition of Done.** The common Definition of Done, including ADR 0008.

*Block B32 as built (register DR-95 with its interpretations; ADR 0008):*
the api module is `apps/api/src/modules/experiences/` (settings, the offer
function on the one availability check, the report); the agreement, the
keep/drop decision and the redemptions are part of the reservation write path
(`reservations.service.ts`), and the public offer and signals part of the
public booking module. The pure rules (reward total and phrase, the guest
text, activation gaps) live in `packages/contracts/src/experiences/`. The
screens are `apps/web/src/features/settings/BookingExperiencesPanel.tsx`
(with the other settings screens), `apps/web/src/features/public-booking/ExperienceCard.tsx`
and `apps/web/src/features/experiences/` (the reward block, the gift marker,
the report card). Migration `20261204090000_booking_experiences` adds
`booking_experience`, `reservation_experience`, `benefit_redemption`,
`booking_experience_event` and the master switch. The guest-profile part (P17)
is deferred (DR-95 c). Register DR-94 (the default zone after a late floor) is
fixed here.

## B33 — Google Reservations, phase 1 (FEAT-009)

**Phase.** 4 · **Risk.** normal · **New** in version 2.0.

**Objective.** Phase 1 of FEAT-009: each location's reservation link for its
Google listing with origin tracking, a derived status, pause and switch-off, and
Google as a reporting channel. ADR 0011 is written in this block.

**Features.** GGL-001.

**Prerequisites.** Blocks B37 and B21. Register DR-05: phase 1 needs only the
public domain. Phase 2 (GGL-002) waits for Google's acceptance; phase 3
(GGL-003) is deferred (decision B14).

**Modules and files.** `apps/api/src/modules/integrations/google/` (link and
status per location, pause and switch-off, origin) · Google section in reports ·
Google page in settings.

**Database changes.** Google integration record per location as FEAT-009 § 6
(phase-1 fields only).

**API endpoints.** `PATCH /…/:l/integrations/google` (`settings.modify`, with
`version`) and the status read, per FEAT-009 § 6.

**Frontend screens.** Google page with derived status, the link to paste,
pause, switch-off and re-enable; Google in reports.

**Business logic.** Bookings arriving through `?ref=google` are stored with
`source = google`, `source_detail = link` (register DR-96). Paused or switched off, Google visitors see the
restaurant's phone number instead of booking; the server refuses their bookings.
The partner application is investigated and documented (decision B17), with no
claim of acceptance.

**Required tests.** FEAT-009 § 10 for phase 1.

**Acceptance criteria.**
1. A booking through the location's link with `?ref=google` is stored with
   source detail `link` (register DR-96) and counted in the Google report.
2. While paused or switched off, Google visitors cannot book and see the phone
   number; the server refuses such bookings.
3. No feed, partner API or booking inside Google exists in V1 code.
4. FEAT-009 § 9 passes for phase 1, as amended by its v2.0 update.

**Definition of Done.** The common Definition of Done, including ADR 0011.

*Block B33 as built (registers DR-96, DR-97 with its interpretations; ADR
0011):* the api module is `apps/api/src/modules/integrations/google/` (the
page, the derived status, the link check, the channel report); the origin and
the refusal while paused are part of the public booking module, which reads
the owner's choice through `google-records.ts`. The status derivation and the
link live in `packages/contracts/src/integrations/google.ts`. The screens are
`apps/web/src/features/settings/GooglePanel.tsx` (Settings → Integrations),
the paused state of the public booking page, the origin label in the
reservation list and editor, and `apps/web/src/features/integrations/GoogleChannelCard.tsx`
in the reports. Migration `20261205090000_google_integration` adds
`google_integration` and an index on Google reservations. Left out by the
product owner's decision (DR-97): partner consent and the two partner
statuses, the HQ overview and the platform console, the slug alias history.
The partner application route is documented in
`docs/integrations/GOOGLE-PARTNER-APPLICATION.md`, with no claim of acceptance.

---

# Phase 5 — Integrations and import

Every adapter in this phase is **inbound only** (ADR 0015): nothing is written
to the third-party .NET system or to a POS, and no task extends or changes that
.NET application. Where a provider's interface is not yet verified, the block
builds against a simulated counterpart and the production switch stays off.

## B34 — External restaurant data adapter

**Phase.** 5 · **Risk.** normal · **New** in version 2.0.

**Objective.** Read restaurant reference data, the product catalogue and
revenue from the third-party .NET system through an isolated adapter, for
admin-verified links only, and keep a local copy so Guestit keeps working when
that system is down (decisions B4, B6, T8).

**Features.** EXT-001, EXT-002, EXT-003; ADM-002 (synchronisation); onboarding
from a verified external record (decision B4, third channel).

**Prerequisites.** Blocks B27 and B21; human review #3 approved. Register DR-02:
until the provider's documentation and sample payloads arrive, the adapter is
built against a **simulated API** that implements the normalised models, and
`reservations.external_data` stays off in production.

**Modules and files.** `apps/api/src/modules/integrations/external-restaurant/`
(adapter, mapping, normalised models) · `apps/worker/src/jobs/external-sync/` ·
a simulated provider for tests · contract tests ready to point at the real
sandbox.

**Database changes.** `external_restaurant_link`, `external_sync_run`
(checkpoints, errors), `external_product`, `revenue_record`, location reference
fields marked as externally owned.

**API endpoints.** No public endpoint; the console endpoints of block B27 drive
linking; the worker pulls on a schedule.

**Frontend screens.** Sync status per link in the console (last success,
failures); reference fields shown read-only while linked.

**Business logic.** `../integrations/EXTERNAL-RESTAURANT-DATA.md`: only verified
links sync; upserts keyed on (link, external id); per-record validation errors
do not stop a run; transport errors retry with backoff; a failed run resumes
from its checkpoint; provider fields never leave the adapter; credentials
encrypted. Creating an organisation from a verified external record goes
through the one onboarding service.

**Required tests.** Mapping and validation unit tests; integration tests against
the simulated API (sync, resume, idempotency, errors); isolation test; static
check that nothing outside the adapter calls the provider.

**Acceptance criteria.** The eight criteria of
`../integrations/EXTERNAL-RESTAURANT-DATA.md` § Acceptance criteria, against the
simulated API; plus:
1. An organisation created from a verified external record uses the same
   onboarding service and duplicate check as the other channels.
2. The production switch is off and documented as waiting for DR-02.

**Definition of Done.** The common Definition of Done.

*Block B34 as built (register DR-98 with its interpretations):* the adapter is
in `packages/backend/src/integrations/external-restaurant/` (port, simulated
provider, sync), because the worker cannot import the api; the normalised
models are in `packages/contracts/src/integrations/external-restaurant.ts`;
the api module is at the planned path, and the two jobs
(`external.sync-sweep`, `external.sync-link`) are wired in
`apps/worker/src/jobs/job-runner.ts`. Migration
`20261206090000_external_restaurant_data` adds `external_sync_run`,
`external_product`, `revenue_record` and the location's `vat_number` and
`coc_number`. New console routes: `GET /admin/external-records` and
`POST /admin/organisations/from-external`; the links list carries the sync
status. Screens: `apps/web/src/features/admin/ExternalCreateForm.tsx`, the sync
panel on Restaurant links, read-only owned fields in Settings → Restaurant
details and HQ → Locations. Products and revenue are stored only (DR-98 a).
No real provider yet: `EXTERNAL_DATA` stays off in production until DR-02.

## B35 — POS walk-in import (FEAT-008, V1 scope)

**Phase.** 5 · **Risk.** normal · **New** in version 2.0.

**Objective.** Turn walk-in events from a connected POS into local Guestit
walk-in reservations, safely and replay-proof, without ever writing to the POS
(decisions B16, T9).

**Features.** POS-001; ADM-003 (adapter side).

**Prerequisites.** Blocks B18 and B27. Register DR-03: the provider's walk-in
capability is verified in a sandbox before production; if it is unsupported,
automatic import stays **blocked** — never simulated in production.
`reservations.pos_walkins` stays off until then.

**Modules and files.** `apps/api/src/modules/integrations/pos/` (connections,
provider adapters, event intake, tenant mapping) ·
`apps/worker/src/jobs/pos-events/` · encrypted credential storage.

**Database changes.** `pos_connection` (encrypted credentials, mapping to a
location), `pos_event` (unique `(connection_id, external_event_id)`, processing
status).

**API endpoints.** `GET/POST /…/:l/pos-connections`, `DELETE
/…/pos-connections/:id` (`integration.manage`, step-up) · `POST
/integrations/pos/:connectionId/events` (connection credential or signature).

**Frontend screens.** POS connection screen for the restaurant (where the
provider supports self-service) and in the console; event log with errors.

**Business logic.** FEAT-008 with its v2.0 update. Hybrid connection: the owner
connects where the provider allows it, otherwise a Guestit Admin does. Each
event is authenticated per connection, deduplicated, validated and turned into a
walk-in through the reservation and assignment services (`source=walkin`,
`source_detail=pos`). Malformed or unknown events are rejected and logged. The
POS-facing API is post-launch.

**Required tests.** FEAT-008 § 10 for the V1 scope; replay and duplicate tests;
signature failures; isolation; a static check that no code sends data to a POS.

**Acceptance criteria.**
1. A valid walk-in event creates exactly one local walk-in reservation; a replay
   returns the first result.
2. An event with a bad signature or credential is rejected and logged.
3. An event can never create a walk-in in another organisation's location.
4. No code path writes to a POS (static check).
5. The production switch is off until DR-03 is verified.
6. FEAT-008 § 9 passes for the V1 scope, as amended by its v2.0 update.

**Definition of Done.** The common Definition of Done.

*Block B35 as built (register DR-99 with its interpretations):* built against
a simulated POS, refused in production. Events are processed in the api
(`apps/api/src/modules/integrations/pos/`: switch and secret box, signed
intake, event service), not in a worker job (DR-99 interpretation 1); the walk-in
goes through `WalkInsService.importWithin` and the one reservation write path
and capacity check. Contract: `packages/contracts/src/integrations/pos.ts`.
Migration `20261207090000_pos_walkins` adds the encrypted secret to
`pos_connection` (status `active`), the `pos_event` log and the intake lookup
function. New routes: `POST /integrations/pos/:connectionId/events` (signed,
no session), `POST /…/pos-connections/:id/secret`, `GET /…/pos-events`.
Screens: Settings → Integrations → POS (`apps/web/src/features/settings/PosPanel.tsx`),
the console's status, the origin "Walk-in · kassa". `POS_WALKINS` stays off in
production until DR-03.

## B36 — Messaging providers: delivery webhooks and SMS usage

**Phase.** 5 · **Risk.** normal · **New** in version 2.0.

**Objective.** Real delivery status from the email and SMS providers, consent
and opt-out handling, and the SMS usage ledger for monthly manual invoicing
(decisions B18, T15).

**Features.** SYS-001 (delivery status, SMS sending), SYS-005.

**Prerequisites.** Block B22. Register DR-06: until providers are chosen,
adapters are tested against provider sandboxes or test doubles.

**Modules and files.** `apps/api/src/modules/notifications/` (webhook intake,
SMS adapter) · `apps/worker/src/jobs/sms-usage/` · usage report screen.

**Database changes.** `delivery_event` (unique per provider event id),
`sms_usage_ledger` (one row per location and month; closed months immutable).

**API endpoints.** `POST /integrations/messaging/:provider/webhook` (provider
signature) · monthly SMS usage report (platform scope).

**Frontend screens.** Delivery status per message (recipient masked) · monthly
SMS usage report for Guestit Admin.

**Business logic.** Signatures checked; events idempotent; delivery status and
the ledger are the only things a webhook updates. An SMS is sent only when the
location has SMS on and the guest has not opted out; opt-outs are consent events
(block B08). Email is sent from a verified domain. A provider outage never
affects a reservation.

**Required tests.** Signature and replay tests; ledger totals against fixture
provider reports; opt-out; outage with retries.

**Acceptance criteria.**
1. A webhook with an invalid signature is rejected; a duplicate event produces
   one status update.
2. The monthly report per location equals the provider-reported segments of that
   month; a closed month cannot change.
3. An opted-out guest receives no SMS; the opt-out is stored as a consent event.
4. With a provider down, reservations are unaffected; messages retry and an
   alert fires.
5. Staging evidence shows email sent from a verified domain (SPF, DKIM, DMARC).

**Definition of Done.** The common Definition of Done.

*Block B36 as built (register DR-100 with its interpretations):* built against
a simulated messaging provider (`MESSAGING_PROVIDER=simulated`, refused in
production); SMS stays off in production until DR-06. The webhook is processed
in the api (`apps/api/src/modules/notifications/messaging/`: switch and
signature, webhook service, SMS usage report), not in a worker job; the worker
gains the daily job `sms.usage-close` (logic in
`packages/backend/src/notifications/sms-usage.ts`, no
`apps/worker/src/jobs/sms-usage/`). Contract:
`packages/contracts/src/integrations/messaging.ts`. Migration
`20261208090000_messaging_providers` adds the delivery status and segments to
`notification`, `delivery_event`, `sms_usage_ledger` and the lookup and report
functions. New routes: `POST /integrations/messaging/:provider/webhook`
(signed, no session) and `GET /admin/sms-usage`. The sender sends SMS with
built-in short texts after the switch and opt-out checks
(`packages/backend/src/notifications/sender.ts`). Screens: the message log
shows delivered / undelivered and the opt-out; Guestit Admin → SMS usage
(`apps/web/src/features/admin/SmsUsagePage.tsx`). Acceptance 5 is deferred to
staging (DR-07).

## B23 — Import: source, parsing and AI mapping

**Phase.** 5 · **Risk.** normal

**Objective.** Understand an unknown export file without touching a single row
of production data (decision B12; ADR 0005).

**Features.** AIMIG-001 to AIMIG-004, IMPORT-001, IMPORT-002.

**Prerequisites.** Block B17. Register DR-23 (AI provider: EU processing, no
retention, processor agreement) — without it the AI layer stays off and manual
mapping is used. DR-24 (real export files from at least two systems) is needed
to accept blocks B23–B25.

**Modules and files.** `apps/api/src/modules/import/` (upload, parsers for CSV,
XLS/XLSX, JSON and XML, schema discovery, AI interpretation layer, deterministic
mapping validation, normalisation, manual mapping) ·
`apps/worker/src/jobs/import-analyze/`.

**Database changes.** `import_job`, `import_source`, `import_mapping`.

**API endpoints.** `POST /…/:l/imports` · `POST /…/:l/imports/:id/analyze` ·
`POST /…/:l/imports/:id/map` (`import.execute`).

**Frontend screens.** Upload and mapping review (column, proposed field,
confidence, manual change).

**Business logic.** `../ai/AI-MIGRATION-ARCHITECTURE.md` § 2–5. Personal
identifiers are masked before any external AI call; model output is untrusted:
schema, allowlist, semantic check, scope, thresholds. File limits and formula
escaping. One organisation and one location per job. Named-platform adapters are
not built (decision B15).

**Required tests.** Fixtures per format; model answers from fixtures (unknown
field, injection, empty, nonsense); masking test on every outgoing call.

**Acceptance criteria.**
1. No code path lets model output execute a query (static check **and** a test
   with a malicious proposal).
2. A mapping proposal with a field outside the allowlist is rejected.
3. A schema-valid mapping that produces nonsense on the sample (for example phone
   numbers in party size) drops to LOW and goes to review.
4. With the AI layer off, manual mapping works.
5. No outgoing AI request contains an unmasked name, email address or phone
   number (test on the request payloads).
6. Analysis and a mapping proposal for 10,000 rows finish within 60 s.

**Definition of Done.** The common Definition of Done.

*Block B23 as built (register DR-101 with its interpretations):* built with
the AI layer simulated (`AI_PROVIDER=simulated`, refused in production) and
off by default until DR-23; manual mapping works with it off. Synthetic
fixtures per format (`packages/backend/src/imports/fixtures/`); acceptance
under DR-24 waits for real export files. Old binary `.xls` is refused with a
message to save as `.xlsx` or CSV (DR-101 c: own readers, no new dependency).
The readers, schema discovery, masking, AI port, validation, normalisation and
the worker job are in `packages/backend/src/imports/` (shared by the api and
the worker; no `apps/worker/src/jobs/import-analyze/`), the routes in
`apps/api/src/modules/import/`. Contract: `packages/contracts/src/imports/`.
Migration `20261209090000_import_analysis` adds `import_job`, `import_source`
and the append-only `import_mapping`. Routes: `POST /…/:l/imports`,
`GET /…/:l/imports`, `GET /…/:l/imports/:id`, `POST /…/:l/imports/:id/analyze`
(queues the worker job `import.analyze`), `POST /…/:l/imports/:id/map`.
Screen: Settings → Data → Import
(`apps/web/src/features/settings/ImportPanel.tsx`). The job statuses gain
`analyzing` and `analyzed`; the guest identity keys moved to
`packages/backend/src/guests/identity-keys.ts` (one phone rule for the api and
the worker).

## B24 — Import: identity resolution, validation and preview

**Phase.** 5 · **Risk.** normal

**Objective.** Know which rows belong to the same guest and show exactly what an
import would do, before anything is written.

**Features.** AIMIG-005 to AIMIG-009, IMPORT-003, IMPORT-004, IMPORT-005.

**Prerequisites.** Block B23. Allergy and dietary data are imported only with
explicit authorisation and a lawful basis (decision B12; legal review DR-09).

**Modules and files.** `apps/api/src/modules/import/` (identity resolution using
the matching rules of block B08 — no second matching logic — duplicate
detection, relation reconstruction, row validation, exception review, dry run) ·
`apps/web/src/features/import/` (exception review, preview).

**Database changes.** `entity_resolution_candidate`, `import_record`.

**API endpoints.** `GET /…/:l/imports/:id/exceptions` · `POST
/…/:l/imports/:id/resolve` (`guest.merge` for confirmed merges) · `POST
/…/:l/imports/:id/dry-run`.

**Frontend screens.** Exceptions grouped by cause · merge decisions · preview
with figures and consequences.

**Business logic.** `../ai/AI-MIGRATION-ARCHITECTURE.md` § 6–8. Linking an
import row to a guest needs unambiguous evidence; two existing profiles are
never merged automatically. Allergy and dietary columns are skipped unless the
job carries the explicit authorisation.

**Required tests.** Resolution fixtures with every edge case; a dry-run test that
compares all domain tables before and after; authorisation test for allergy
data.

**Acceptance criteria.**
1. Linking requires unambiguous evidence; merging two existing profiles never
   happens automatically.
2. Conflicting evidence produces a conflict, not a choice.
3. A dry run changes no domain row (before/after comparison of all domain
   tables).
4. The preview matches exactly what the commit will do.
5. Without explicit authorisation, no allergy or dietary value is imported.
6. A dry run of 10,000 rows finishes within 120 s.

**Definition of Done.** The common Definition of Done.

*Block B24 as built (register DR-102 with its interpretations):* the dry run
is the worker job `import.dry-run` (10,000 rows within 120 s needs the
background); its logic is in `packages/backend/src/imports/` (`rows.ts`,
`plan.ts`, `dry-run.ts`), the routes in `apps/api/src/modules/import/`. The
matching rules of block B08 moved to `packages/backend/src/guests/matching.ts`
and are used by both the guest module and the import (no second matching
logic); the service rules moved to `packages/backend/src/services/`. Migration
`20261210090000_import_resolution` adds `import_record`,
`entity_resolution_candidate`, the dry-run columns of `import_job` and the
permission `import.dietary` (Organisation Admin only). Statuses `validating`
and `validated`. Screen: the dry run below the mapping in Settings → Data →
Import (`apps/web/src/features/import/DryRun.tsx`). Duplicates against
reservations already in Guestit and matching on the old system's guest id need
provenance and follow with block B25; B24 finds duplicates within the file.

## B25 — Import: transactional write, rollback and reconciliation

**Phase.** 5 · **Risk.** high

**Objective.** Write safely, roll back reliably, reconcile provably (ADR 0006).

**Features.** AIMIG-010 to AIMIG-013, IMPORT-006 to IMPORT-009.

**Prerequisites.** Block B24.

**Modules and files.** `apps/api/src/modules/import/` (migration service: batch
commit, resume, retry, rollback, provenance, reconciliation, report) ·
`apps/worker/src/jobs/import-commit/`.

**Database changes.** `provenance`; `import_job` gains `resume_cursor`,
`file_hash`, `reconciliation_json`.

**API endpoints.** `POST /…/:l/imports/:id/commit|rollback|resume` · `GET
/…/:l/imports/:id/report`.

**Frontend screens.** Progress, result, rollback with reason, report download.

**Business logic.** Writes only through the domain services of blocks B08 and
B13 — never direct SQL. Version-safe rollback: per record the import knows
whether it created or updated it, the old and imported values, the record
version and the job; rollback reverts only what no person has changed since —
otherwise the row is skipped and reported. Created reservations are cancelled
and created guests archived; nothing is hard-deleted.

**Required tests.** Rollback including "a person changed it afterwards";
resume; isolation; idempotency; duplicate file.

**Acceptance criteria.**
1. An aborted job resumes without duplicate records.
2. Rollback reverts exactly its own changes and never a later change by a
   person; skipped rows appear in the report.
3. The same source file (equal hash) offered again returns `409
   DUPLICATE_IMPORT` unless explicitly confirmed.
4. Reconciliation compares source totals with imported records and reports
   differences.
5. A job never writes outside its organisation and location (isolation test).
6. Commit handles 1,000 rows per 30 s; rollback is of the same order.

**Definition of Done.** The common Definition of Done, plus explicit approval.
**Then human review #4 (integrations).**

*Block B25 as built (register DR-103 with its interpretations):* the commit
and the rollback are pg-boss jobs (`import.commit`, `import.rollback`)
processed by the api itself (`apps/api/src/modules/import/import-jobs.runner.ts`)
so that they write through the real guest and reservation services — not in
`apps/worker/`. `ImportCommitService` writes in batches of 200 rows, a
transaction per batch and a savepoint per row; the per-row result and the
provenance are the markers that make resume and repeated jobs safe. The
reservation service gained an import mode (`importWithin`, `voidImported`);
the guest service `createImported`, `fillImported`, `revertImportedFill`,
`archiveImported`; the merge service `mergeWithin`, `undoWithin`. Migration
`20261211090000_import_commit` adds `provenance` and the commit and rollback
columns of `import_job` (`resume_cursor`, `reconciliation_json` among them; the
file hash stays on `import_source`), `guest_id`, `reservation_id` and the
result codes of `import_record`, the reservation source `import`, and takes
archived guests out of the live keys. Screen: the import section below the dry
run (`apps/web/src/features/import/Commit.tsx`). Acceptance 6 measured by
`apps/api/test/imports/commit.performance.test.ts`.

---

# Phase 6 — Hardening and launch

## B26 — Hardening, performance, regression and production readiness

**Phase.** 6 · **Risk.** high

**Objective.** Make the whole system production-ready and prove it: security,
performance, recovery, monitoring and the launch checklist (decisions B20,
B21, T13, T14).

**Features.** All (integration); SYS-003.

**Prerequisites.** Blocks B21, B25, B28, B31, B32, B33, B34, B35 and B36; human
review #4 approved. Every register item is resolved, deferred or explicitly
accepted as residual risk by the product owner; in particular DR-07 (vendors,
recovery targets), DR-08, DR-09 and DR-25 (external security test, physical
devices).

**Carried in from human review #4** (`../../reviews/REVIEW-4.md`; register
DR-105): (1) block B20's recommendations for one service of 150 reservations
under 500 ms, measured locally and on staging (measured 770 ms at review #4) —
a launch condition; (2) the reservations header at 1024 px wraps its pills
(DR-104); (3) `.env.example` lists `EXTERNAL_DATA`, `POS_WALKINS`,
`MESSAGING_PROVIDER`, `CAPTCHA_PROVIDER` and `API_JOBS` with their safe
defaults.

**Definition of Ready settled** (register DR-106, product owner 2026-11-19):
DR-07, DR-08 and DR-09 are deferred and DR-25 is split. B26 does what works
locally (hardening, performance, runbooks, vendor-ready monitoring, storage and
scanner adapters, drills as scripts, Playwright on Chromium, Firefox and
WebKit, the pentest scope and a device checklist; no deletion switch on). The
**launch steps** that block go-live until they pass: hosting and staging with
the restore drill, the daylight-saving test and staging performance (DR-07);
vendor choice and review (DR-08); the legal review, privacy notice and consent
texts (DR-09); the external security test and the physical-device check
(DR-25).

**Modules and files.** Hardening across the system; `docs/operations/runbooks/`
(deploy, rollback, database restore, file restore, incident response, provider
outage, secret rotation, onboarding a Guestit Admin, trial deletion run);
monitoring and alert configuration; the go/no-go document.

**Database changes.** Missing indexes, partitioning of audit and decision log,
retention jobs switched on as approved.

**API endpoints.** No functional changes: headers, limits, error handling.

**Frontend screens.** No new screens; fixes from testing.

**Business logic.** No new behaviour. Every measure in
`../security/SECURITY-PLAN.md` active; every threat in
`../security/THREAT-MODEL.md` has a test or an accepted residual risk.

**Required tests.** Full regression; security; concurrency; performance and
load; Playwright on Chrome, Edge, Firefox and Safari, plus physical iPads and
phones (DR-25); DST on staging; restore and rollback drills.

**Acceptance criteria.**
1. Every rule in `TRACEABILITY-MATRIX.md` has at least one passing test.
2. Day view under 1 s (p95) at 1,000 reservations; `availability/month` under
   300 ms (p95).
3. A database restore to a point in time and a file restore have been
   **carried out** on staging, timed, and recorded against the recovery targets.
4. A rollback of the latest release to the previous image has been rehearsed.
5. Every alert in `../operations/DEPLOYMENT-AND-OPERATIONS.md` has an owner and
   has fired at least once in a test.
6. The external security test is done and its findings are fixed or accepted by
   name and date.
7. Processor agreements and EU residency are recorded for every provider.
8. Production runs the same images that passed staging, promoted after
   approval.
9. Every item in `PRODUCTION-READINESS.md` is PASS or accepted as residual risk,
   with name and date.

**Definition of Done.** The common Definition of Done, plus explicit approval;
release tag `v1.0.0`. **Then human review #5 (prelaunch).** Launch happens after
the product owner signs the go/no-go document.

*Block B26 as built (registers DR-106 to DR-111):* optimizer suggestions for
one service of 150 reservations in about 325 ms (review #4 finding 2); the
1024 px header (DR-104) and `.env.example` (finding 4); error monitoring
through the Sentry protocol behind `ErrorReporter` (DR-107 c); security
headers from one file for nginx and the preview, browser error reports through
`POST /monitoring/envelope` (DR-108); one index for the assignment history
(`20261219090000_assignment_history_index`, reversible), no partitioning of the
decision log (DR-107 b, residual risk); alert rules as code with owner,
severity and runbook, each log and probe rule shown firing (DR-109,
`docs/operations/ALERTS.md`); the nine runbooks; `npm run admin:grant` and
`admin:revoke` (DR-110); drills as scripts (`scripts/drills/`: database
restore, file restore, rollback — run locally, PASS); the end-to-end suite
once per browser (`npm run test:e2e:browsers`; WebKit over HTTPS, DR-111 f);
a test per threat and per traceability row (DR-111; its findings decided by the product owner on 2026-11-19), plus a static test that
all SQL is parameterised and a test that every dependency is pinned; the
pentest scope, device checklist, legal-review questions and the go/no-go
document. Acceptance 3, 4 (on staging images), 5 (provider alerts), 6, 7, 8
and the device, Edge and staging parts of the browser tests are launch steps
in `../operations/GO-NO-GO.md` (DR-106).

---

## Changes from version 1.0 of this plan

| Block | Version 1.0 | Version 2.0 | Decision |
|---|---|---|---|
| B01 | Backend discovery and gap analysis | Platform setup: monorepo, apps, local environment | standalone application (ADR 0013, 0014) |
| B02 | Repository, CI, documentation validation | plus images, staging pipeline, logging and monitoring baseline | T13, T14 |
| — | Hard gate before B02 (compatibility review) | removed | no existing backend |
| B03 | Database foundation | dbmate and Kysely named; no ORM migrations | T2 |
| B04 | Tenancy | plus platform-unique public slug and the one onboarding service | B4, B17 |
| B05 | Passwordless sign-in | password, sessions, PIN switch, step-up | B1, B2, T7 |
| B06 | Authorization | plus Floor Staff and HQ group rights | B3, B8 |
| B07 | Audit | plus pg-boss jobs and transactional enqueue | T6 |
| B08 | Guest domain | plus consent events and the retention job | B9, T15 |
| B09 | Services and businessDate | plus the time model (reject, choose occurrence) | T10, ADR 0016 |
| B10 | Floor model | unchanged, plus the margin field | B11 |
| B12 | Capacity and concurrency | plus holds, requests counting, and `table_assignment` storage | T11, B14, ADR 0004 |
| B13 | Reservation domain | plus Floor Staff visit actions, v2.0 fields, deposit-ready fields | B3, B13, B19 |
| B14 | Availability | plus holds in offers | T11 |
| B15 | Reservation API | plus public booking API with adaptive captcha | B10, B17 |
| B16 | Frontend shell after B15 | moved into phase 1; sign-in screens; Dutch and English | B1, B7, T17 |
| B17 | Reservation workflow | plus Floor Staff view, Occasion, DST choice | B3, B13, T10 |
| B18 | Assignment incl. migrating table columns | workflow only; storage now in block B12 | ADR 0004 (greenfield) |
| B19, B20 | Optimizer with advice and automatic mode | advice only; staff apply everything | B11 |
| B21 | Reporting and predictions | revenue from the third-party import; predictions never overbook | B6, DR-21 |
| B22 | HQ, settings, notifications | plus HQ cross-location actions, sibling links, SMS off by default; webhook handling moved to block B36 | B8, B18 |
| B23–B25 | Import | plus masking before AI, allergy authorisation; named adapters deferred | B12, B15 |
| B26 | Hardening | plus restore drill, rollback rehearsal, external security test, provider verification | B20, T14 |
| B27–B37 | — | new blocks for the Guestit Admin console, FEAT-002 to FEAT-009, integrations and public pages | B4–B6, B13, B14, B16–B18 |
| Process | Codex loop and engineer approval each round; gates G1–G5 | tests, lint and types each block; five human reviews; high-risk approvals (DR-16) | B21 |
