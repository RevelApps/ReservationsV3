# Build plan — B01 to B26

Exactly **26** build blocks. The order is dependency-safe: no block uses
functionality built later. Each block is one reviewable whole with one branch,
one primary Pull Request, one GitHub issue and one STOP gate.

**Claude Code builds backend and frontend.** The *Layer* column below says
which part each block touches. Backend blocks come first; the frontend (from
B16) consumes an API that is already authoritative.

Working method per block: `../../CLAUDE.md` (builder),
`../../CODEX-REVIEW-GUIDE.md` (automated reviewer) and
`../review/ENGINEER-VALIDATION.md` (human approval). Ownership and statuses:
`GITHUB-WORKFLOW.md`.

## Round, loop and approval

**One round is by default one build block.** Claude Code finishes that round
completely: implement, test, CI, and the automated Codex review loop (three
iterations maximum) until nothing blocking remains. Only then does an
independent engineer validate and approve; merging happens after that
approval. The Product Owner may merge two or three adjacent, low-risk blocks
into one round — never around capacity, authorization, isolation, identity,
import or migrations, and never across an integration gate. See
`../engineering/REVIEW-LOOP.md`.

## Hard gate before B02

`EXISTING-BACKEND-COMPATIBILITY-REVIEW.md` must be filled in and approved
before the database foundation is built. The existing Guestit backend may
already have organisations, locations, users, identity, guests and
permissions; do not rebuild those. The outcome may make blocks shrink, grow or
split.

## Dependency graph

```mermaid
flowchart LR
  B01-->B02-->B03-->B04-->B05-->B06-->B07-->B08
  B04-->B09-->B10-->B11-->B12-->B13-->B14
  B08-->B12
  B11-->B14-->B15-->B16-->B17-->B18-->B19
  B19-->B20-->B21
  B06-->B22
  B17-->B23-->B24-->B25
  B21-->B26
  B25-->B26
```

| Block | Name | Layer | Depends on |
|---|---|---|---|
| B01 | Backend discovery and gap analysis | analysis | — |
| B02 | Repository, CI and documentation validation | tooling | B01 |
| B03 | Database foundation and migration tooling | database | B02 |
| B04 | Tenancy: organisations, locations, isolation | backend | B03 |
| B05 | Identity and passwordless authentication | backend | B04 |
| B06 | Authorization: roles, permissions, scopes | backend | B05 |
| B07 | Audit foundation | backend | B06 |
| B08 | Guest domain and identity rules | backend | B07 |
| B09 | Services, channel policy and businessDate | backend | B04 |
| B10 | Zones, tables, combinations, blocks, attributes | backend | B09 |
| B11 | Constraint engine | backend | B10 |
| B12 | Capacity engine and concurrency | backend | B11, B08 |
| B13 | Reservation domain and lifecycle | backend | B12 |
| B14 | Availability service | backend | B13, B11 |
| B15 | Reservation API | backend | B14 |
| B16 | Frontend shell | frontend | B15 |
| B17 | Reservation workflow (UI) | frontend | B16 |
| B18 | Table assignment and assignment source of truth | backend + frontend | B17 |
| B19 | Optimizer: scoring and atomic plan | backend | B18 |
| B20 | Optimizer: recommendations, locks, decision log | backend + frontend | B19 |
| B21 | Reporting, KPIs and prediction service | backend | B20 |
| B22 | HQ, multi-location, settings and notifications | backend + frontend | B06, B17 |
| B23 | Import: source, parsing and AI mapping | backend | B17 |
| B24 | Import: identity resolution, validation, preview | backend + frontend | B23 |
| B25 | Import: transactional write, rollback, reconciliation | backend | B24 |
| B26 | Hardening, performance, regression and production readiness | full stack | B21, B25, B22 |

---

## B01 — Backend discovery and gap analysis

**Objective.** Inventory the existing Guestit backend before anything new is
built.
**Business reason.** Guestit already has organisations, locations, users,
guests and reservation-related code. Rebuilding what exists costs money and
creates two truths.
**Layer.** Analysis only; no code.
**Feature IDs.** — (inventory).
**Dependencies.** None.

**Definition of Ready.** This block may start when:
- objective, scope and deliverables below are understood;
- access to the existing Guestit repository and database is arranged;
- the GitHub issue exists, is assigned and is **READY**.

**Architecture references.** `../architecture/ARCHITECTURE-CONSTITUTION.md`,
`../engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md`, plus the documents
named below.
**Existing-system impact.** Read-only; no production code changed.
**Expected components/files.** `BACKEND-DISCOVERY.md`,
`ARCHITECTURE-GAP-ANALYSIS.md`, the filled-in
`EXISTING-BACKEND-COMPATIBILITY-REVIEW.md`.
**Database changes.** None. **API changes.** None.
**Security requirements.** No secrets, connection strings or PII in the
documents; structure and classification only.
**Tenant/multistore requirements.** Record how tenancy works today (columns,
filters, RLS or nothing).
**Concurrency requirements.** Record which transaction and locking mechanisms
exist.
**Observability requirements.** No code, so no telemetry. The discovery does
describe what observability the existing backend already has.
**Performance requirements.** No budget. The discovery does measure current
response times of existing reservation endpoints as a baseline.
**Functional requirements.** Inventory: solution and project structure,
database and migrations, authentication, roles, tenant model, locations,
guests/customers, reservation code, APIs, events, audit/logging, tests,
reusable components, and the existing frontend stack. Classify each item
**REUSE / EXTEND / ADAPT / REPLACE / NEW** against `../database/DATA-MODEL.md`
and `../api/API-CONTRACT.md`.
**Edge cases.** Components that half exist; code without tests; two existing
implementations of the same thing.
**Acceptance criteria.**
1. Every domain object in `DATA-MODEL.md` has a classification with a location
   in the existing codebase, or an explicit "does not exist".
2. Every deviation between existing and target model is in
   `ARCHITECTURE-GAP-ANALYSIS.md` with its impact on one or more blocks.
3. The conclusion names which blocks shrink, grow or split.
4. No existing table or endpoint is changed in this block.
**Automated tests.** Documentation validation only (`scripts/validate_docs.py`).
**Regression requirements.** Not applicable (no code).
**Migration requirements.** None.
**Rollback requirements.** Not applicable; nothing changes in production.
**GitHub issue.** `B01 — Backend discovery and gap analysis`.
**Required branch.** `feature/B01-backend-discovery`.
**Pull Request requirements.** Title `[B01] Backend discovery and gap
analysis`; template filled in; both documents in the diff.
**CI requirements.** `docs-validate` must pass.
**Codex review instructions.** `reviews/B01-CODEX-REVIEW.md`. Watch for:
is the inventory complete and honest, or are there assumptions without a
source location?
**Required evidence.** Both documents in the diff, with a source location
(path + file) per finding.
**Deliverables.** Two documents plus the completed compatibility review.

**Definition of Done.** Functionality implemented and all acceptance criteria
demonstrably PASS · required tests green in CI · regression impact checked ·
documentation and (where applicable) ADR updated · migration safety checked ·
security checked · observability present · `reviews/B01-REVIEW.md` complete ·
the automated loop ends in `REVIEW STATUS: PASS` with no open BLOCKER,
CRITICAL or MAJOR · every finding has a response · the engineer gave
`APPROVED — MERGE AND RELEASE NEXT ROUND` · merged and tagged `b01-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B02 — Repository, CI and documentation validation

**Objective.** A working repository with lint, typecheck, tests, CI and the
documentation validation in `scripts/validate_docs.py`.
**Business reason.** Every later step is judged through PR and CI; those rails
must exist first.
**Layer.** Tooling for backend and frontend (monorepo setup).
**Feature IDs.** —
**Dependencies.** B01.

**Definition of Ready.** This block may start when:
- the B01 outcome has decided whether we extend the existing repository or add
  a module beside it;
- the GitHub issue is assigned and **READY**;
- B01 is merged and approved.

**Architecture references.** `../architecture/ARCHITECTURE.md`,
`../engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md`.
**Existing-system impact.** Follows B01: extend the existing repository rather
than placing a new one beside it, unless B01 concludes otherwise.
**Expected components/files.** Project structure for backend and frontend,
`.github/workflows/*`, `scripts/*`, developer README.
**Database changes.** None. **API changes.** `GET /health`.
**Security requirements.** No secrets in the repo; dependency scan in CI;
secret scanning on.
**Tenant/multistore requirements.** —
**Concurrency requirements.** —
**Observability requirements.** CI publishes test results and duration per
job; `GET /health` returns version and commit SHA.
**Performance requirements.** Fast CI checks complete within 10 minutes.
**Functional requirements.** One command runs lint, typecheck, tests and
documentation validation, for backend and frontend. CI runs it on every PR and
publishes the status.
**Edge cases.** Green CI on an empty test suite must not mean "done".
**Acceptance criteria.**
1. `npm run verify` (or equivalent) demonstrably fails on a deliberately
   introduced lint, type and test error.
2. `scripts/validate_docs.py` runs in CI and fails on a broken document link.
3. A PR with failing CI cannot be merged (branch protection active).
4. `GET /health` returns 200 with version and commit SHA.
**Automated tests.** Health smoke test; validation script self-test.
**Regression requirements.** —
**Migration requirements.** None.
**Rollback requirements.** Rollback is reverting the PR; no data impact.
**GitHub issue / Branch / PR.** `B02 — …` · `feature/B02-repo-ci` ·
`[B02] Repository, CI and documentation validation`.
**CI requirements.** `build`, `lint`, `unit`, `docs-validate`.
**Codex review instructions.** Check that CI genuinely blocks and that the
validation checks substance rather than mere file existence.
**Required evidence.** A CI run with a deliberately introduced error going
red, plus the green run after it.
**Deliverables.** Working CI pipeline and branch protection documentation.

**Definition of Done.** As B01, with tag `b02-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B03 — Database foundation and migration tooling

**Objective.** Migrations, test database and the database building blocks
later blocks need.
**Business reason.** Without reversible migrations and isolated test databases
every later step is unsafe.
**Layer.** Database.
**Feature IDs.** —
**Dependencies.** B02.

**Definition of Ready.** This block may start when:
- the B01 classification of the existing migration tooling is known;
- the GitHub issue is assigned and **READY**;
- B02 is merged and approved.

**Architecture references.** `../database/DATA-MODEL.md`,
`../engineering/MIGRATION-STANDARD.md`.
**Existing-system impact.** Builds on the existing migration tooling if B01
classifies it as REUSE.
**Expected components/files.** Migration framework, local seed, per-run test
database, connection pooling.
**Database changes.** Base extensions (including `btree_gist` for table
occupancy constraints), naming conventions, migration table.
**API changes.** None.
**Security requirements.** Application role with least privilege; separate
role for migrations; no superuser at runtime.
**Tenant/multistore requirements.** Record the convention: every operational
table gets `organisation_id` and/or `location_id` (see B04).
**Concurrency requirements.** Record isolation level and transaction policy.
**Observability requirements.** Migration logs with duration and rows
affected; connection pool metrics.
**Performance requirements.** Migrate up and down on an empty database under
30 s.
**Functional requirements.** `migrate up` and `migrate down` work; tests run
against an empty, isolated database.
**Edge cases.** A non-reversible migration must be explicitly marked and
argued.
**Acceptance criteria.**
1. `migrate up` followed by `migrate down` leaves an empty database.
2. Two parallel test runs do not affect each other.
3. The runtime role cannot execute DDL.
4. `btree_gist` (or equivalent) is available and tested.
**Automated tests.** Migration up-and-down in CI; role permission test.
**Regression requirements.** —
**Migration requirements.** Base extensions and migration table; every
migration tested up and down in CI.
**Rollback requirements.** `migrate down` demonstrably restores the previous
state.
**GitHub issue / Branch / PR.** `feature/B03-database-foundation` ·
`[B03] Database foundation and migration tooling`.
**CI requirements.** `build`, `unit`, `migration`.
**Codex review instructions.** Watch for irreversible migrations and
over-broad database rights.
**Required evidence.** CI output of `migrate up` followed by `migrate down`.
**Deliverables.** Migration tooling, test database setup, conventions
document.

**Definition of Done.** As B01, with tag `b03-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B04 — Tenancy: organisations, locations and isolation

**Objective.** The tenant foundation with enforcement at three levels.
**Business reason.** Guestit is multi-store; a leak between organisations is
the worst mistake this system can make.
**Layer.** Backend + database.
**Feature IDs.** HQ-001, HQ-002.
**Dependencies.** B03.

**Definition of Ready.** This block may start when:
- the existing organisation and location model from B01 is classified;
- acceptance criteria and required isolation tests are clear;
- the GitHub issue is assigned and **READY**;
- B03 is merged and approved.

**Architecture references.** `../multistore/MULTI-TENANT-ARCHITECTURE.md`,
ADR 0002.
**Existing-system impact.** Reuse the existing organisation and location model
where B01 allows; otherwise extend.
**Expected components/files.** Organisation, Location, request context,
repository layer with mandatory scoping, RLS policies.
**Database changes.** `organisation`, `location`, RLS policies, indexes on
scope columns.
**API changes.** `GET /orgs/:o/locations`, `POST/PUT /locations`.
**Security requirements.** T1 from `../security/THREAT-MODEL.md`: scope before
lookup, 404 out of scope, no raw SQL without scope.
**Tenant/multistore requirements.** The core of this block.
**Concurrency requirements.** —
**Observability requirements.** Logs carry `organisationId` and `locationId`;
metric on denied scope access (404/403).
**Performance requirements.** Scope filters must not cost an extra query per
request; repository benchmark under 5 ms overhead.
**Functional requirements.** Every query goes through repositories that add
scope; RLS is the second lock; session variables are set per request.
**Edge cases.** Background jobs and import jobs also need a scope.
**Acceptance criteria.**
1. A query without scope returns zero rows or an error because of RLS.
2. `GET /locations/:id` of another organisation returns **404**, not 403.
3. Every table in this block has `organisation_id` or `location_id` NOT NULL.
4. A background job without an explicit scope does not start.
**Automated tests.** Isolation tests (A does not see B), RLS test, negative
API tests.
**Regression requirements.** —
**Migration requirements.** `organisation`, `location`, RLS policies;
reversible.
**Rollback requirements.** Migrations reversible; RLS can be disabled in one
migration in case of a production problem.
**GitHub issue / Branch / PR.** `feature/B04-tenancy` ·
`[B04] Tenancy: organisations, locations and isolation`.
**CI requirements.** `unit`, `integration`, `tenant-isolation`.
**Codex review instructions.** Verify all three locks; hunt for queries that
bypass the repository layer.
**Required evidence.** Isolation test report (A does not see B) and an RLS
test that blocks an unscoped query.
**Deliverables.** Tenancy module plus isolation test suite.

**Definition of Done.** As B01, with tag `b04-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B05 — Identity and passwordless authentication

**Objective.** Sign-in with magic link or OTP, plus session management.
**Business reason.** One Guestit Identity for all modules; no passwords to
leak.
**Layer.** Backend.
**Feature IDs.** AUTH-001, AUTH-002, AUTH-003, AUTH-007, AUTH-008.
**Dependencies.** B04.

**Definition of Ready.** This block may start when decisions D1 (magic link in
another browser) and D2 (session duration on shared host-stand devices) are
answered, the issue is assigned and **READY**, and B04 is merged and approved.

**Architecture references.** `../security/AUTHENTICATION.md`, ADR 0001.
**Existing-system impact.** Builds on existing identity/SSO if present (B01);
otherwise new, designed so other modules can adopt it.
**Expected components/files.** User, Session, LoginToken, `/auth/*`, `/me`.
**Database changes.** `user`, `session`, `login_token` (hashes only).
**API changes.** `/auth/request-link`, `/auth/verify`, `/auth/logout`,
`/auth/sessions`, `/me`.
**Security requirements.** Tokens hashed and single-use, TTL 10 minutes, rate
limiting per email/IP/global, no account enumeration, session rotation,
httpOnly/Secure/SameSite cookies. No home-grown cryptography.
**Tenant/multistore requirements.** User is global; the session carries the
active organisation.
**Concurrency requirements.** Token consumption is atomic (single use).
**Observability requirements.** Logs for login attempt, result and rate-limit
hits — without tokens; metric on failed logins per account and IP.
**Performance requirements.** `/auth/verify` under 300 ms (p95); token lookup
by index.
**Functional requirements.** See `../security/AUTHENTICATION.md`.
**Edge cases.** Link opened in another browser (D1), shared host-stand devices
(D2), concurrent use of the same code.
**Acceptance criteria.**
1. A used magic-link token fails on second use (race test: two concurrent
   verifies produce one session).
2. After five wrong OTP attempts the code is invalid.
3. `request-link` returns the same answer for existing and unknown addresses.
4. Signing out makes the session unusable server-side.
**Automated tests.** Unit, integration, security (enumeration, brute force,
race on token consumption).
**Regression requirements.** Tenant isolation tests stay green.
**Migration requirements.** `user`, `session`, `login_token`; reversible.
**Rollback requirements.** Sessions revocable without a deploy; clearing the
token table is safe.
**GitHub issue / Branch / PR.** `feature/B05-identity-auth` ·
`[B05] Identity and passwordless authentication`.
**CI requirements.** `unit`, `integration`, `security`.
**Codex review instructions.** Check hashing, TTL, single use, rate limits and
whether D1/D2 are answered or explicitly deferred.
**Required evidence.** Security test report: token reuse, brute force,
enumeration, race on token consumption.
**Deliverables.** Identity module and security tests.

**Definition of Done.** As B01, with tag `b05-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B06 — Authorization: roles, permissions, scopes

**Objective.** Capability-based authorization, enforced server-side.
**Business reason.** Roles differ per location and for HQ; hiding things in
the frontend is not security.
**Layer.** Backend.
**Feature IDs.** AUTH-004, AUTH-005, AUTH-006.
**Dependencies.** B05.

**Definition of Ready.** This block may start when the role set in
`../security/AUTHORIZATION-MATRIX.md` is confirmed, the issue is assigned and
**READY**, and B05 is merged and approved.

**Architecture references.** `../security/AUTHORIZATION-MATRIX.md`.
**Existing-system impact.** Reuse or extend existing roles and permissions per
the B01 classification; no second role model.
**Expected components/files.** Role, Permission, RolePermission, Membership,
`requirePermission` middleware, `/users/invite`, `/memberships/*`.
**Database changes.** `role`, `permission`, `role_permission`, `membership`.
**API changes.** See `../api/API-CONTRACT.md`.
**Security requirements.** Every protected route declares permission and
scope; revocation works immediately on live sessions; no role or scope from
the request body (mass assignment, T8).
**Tenant/multistore requirements.** Scopes `own_location`,
`selected_locations`, `organisation`, `platform`.
**Concurrency requirements.** —
**Observability requirements.** Metric on authorization denials per route and
role; audit record on role change.
**Performance requirements.** Permission check under 5 ms; effective
permissions cached per session with invalidation on change.
**Functional requirements.** `../security/AUTHORIZATION-MATRIX.md`.
**Edge cases.** A user with several memberships; the last administrator of an
organisation must not lock themselves out.
**Acceptance criteria.**
1. No session → 401, no permission → 403, out of scope → 404.
2. Revoking a membership works immediately on existing sessions.
3. A test scans the route table: every protected route declares a permission.
4. Sending a role or scope in the body changes nothing.
**Automated tests.** Matrix tests per role; negative tests; route scan.
**Regression requirements.** B04 isolation tests.
**Migration requirements.** Role tables; seed of the standard roles;
reversible.
**Rollback requirements.** Roles restorable via migration; revocation is
immediate.
**GitHub issue / Branch / PR.** `feature/B06-authorization` ·
`[B06] Authorization: roles, permissions, scopes`.
**CI requirements.** `unit`, `integration`, `security`, `tenant-isolation`.
**Codex review instructions.** Hunt for routes without a permission
declaration.
**Required evidence.** Matrix test report per role plus the route scan.
**Deliverables.** Authorization module plus matrix tests.

**Definition of Done.** As B01, with tag `b06-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B07 — Audit foundation

**Objective.** Append-only audit events with actor, scope, before/after and a
correlation ID.
**Business reason.** Every later block writes audit; that foundation must
exist before the first domain mutation.
**Layer.** Backend.
**Feature IDs.** AUDIT-001, AUDIT-002, AUDIT-003.
**Dependencies.** B06.

**Definition of Ready.** This block may start when the audit contract in
`../database/DATA-MODEL.md` is confirmed, the issue is assigned and **READY**,
and B06 is merged and approved.

**Architecture references.** `../database/DATA-MODEL.md`,
`../engineering/OBSERVABILITY.md`.
**Existing-system impact.** Builds on existing logging and audit facilities if
B01 classifies them REUSE or EXTEND.
**Expected components/files.** Audit module, write helper, `GET /audit`.
**Database changes.** `audit_event` (partitionable), no UPDATE/DELETE for
application roles.
**API changes.** `GET /orgs/:o/audit?entity&actor&from&to`.
**Security requirements.** No tokens, cookies or full contact details in logs;
T12.
**Tenant/multistore requirements.** `organisation_id` mandatory,
`location_id` where applicable.
**Concurrency requirements.** The audit write belongs in the same transaction
as the mutation.
**Observability requirements.** This block *is* the observability foundation:
correlation IDs, structured logs and audit events.
**Performance requirements.** The audit write adds less than 10 ms to a
mutation; partitioning prevents growth effects.
**Functional requirements.** One user action produces one primary event; the
correlation ID links related effects.
**Edge cases.** Mutation succeeds but audit fails → the whole transaction
fails.
**Acceptance criteria.**
1. The application role cannot change or delete an audit row (test fails with
   a permission error).
2. A failed audit write rolls back the accompanying mutation.
3. Audit search respects scope: a location manager sees only their location.
4. Logs contain no PII or tokens (automated scan).
**Automated tests.** Integration, security, scope tests.
**Regression requirements.** B04, B06.
**Migration requirements.** `audit_event`, partitioning, role grants.
**Rollback requirements.** Audit cannot be rolled back; that is the point. A
wrong write is corrected with a new event.
**GitHub issue / Branch / PR.** `feature/B07-audit` ·
`[B07] Audit foundation`.
**CI requirements.** `unit`, `integration`, `security`.
**Codex review instructions.** Check immutability and that audit sits inside
the transaction.
**Required evidence.** Test proving the application role cannot UPDATE/DELETE,
plus the PII scan on logs.
**Deliverables.** Audit module and search API.

**Definition of Done.** As B01, with tag `b07-merged`.

**Integration gate G1** follows directly after this block: see
`../engineering/INTEGRATION-GATES.md`. No next round before that gate has been
cleared and approved.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B08 — Guest domain and identity rules

**Objective.** Guests within the organisation, with explicit matching and
merge rules.
**Business reason.** Guest recognition drives the quality of history,
preferences and later the import.
**Layer.** Backend.
**Feature IDs.** GUEST-001..004.
**Dependencies.** B07.

**Definition of Ready.** This block may start when the identity rules below
are confirmed by the Product Owner, the issue is assigned and **READY**, and
B07 plus gate G1 are approved.

**Architecture references.** `../database/DATA-MODEL.md`,
`../ai/AI-MIGRATION-ARCHITECTURE.md` §6.
**Existing-system impact.** The existing Guestit guest/customer model leads;
Reservations adds fields and local data at most (ADR 0001, B01).
**Expected components/files.** Guest, GuestLocationData, matching service,
merge service.
**Database changes.** `guest`, `guest_location_data`, unique indexes per
organisation on email and phone (where filled).
**API changes.** `CRUD /orgs/:o/guests`, `POST /guests/:id/merge`.
**Security requirements.** `guest.export` and `guest.merge` with reason and
audit; privacy rules from `../security/SECURITY-PLAN.md`.
**Tenant/multistore requirements.** Guest is organisation-wide; notes per
location.
**Concurrency requirements.** Merge is transactional and version-checked.
**Observability requirements.** Logs on link and merge with signals and score;
metric on automatic versus manual merges.
**Performance requirements.** Guest search under 300 ms (p95) at 50,000
guests.
**Functional requirements.** Distinguish **linking** (reservation to guest)
from **merging** (two guest profiles). Matching uses normalised email and
E.164 phone.
**Edge cases.** Shared phone number (family, company), corporate switchboard
numbers, duplicate email, email pointing to guest A while phone points to
guest B, incomplete identities.
**Acceptance criteria.**
1. Email **or** phone matching alone is **not** sufficient to merge two
   existing profiles automatically; that always requires `guest.merge` by a
   human.
2. Conflicting evidence (email → A, phone → B) never produces an automatic
   link, but a conflict.
3. A phone number appearing on more than N guests (configurable, default 3) is
   flagged as shared and no longer counts as a strong signal.
4. Every merge is reversible through the audit: before/after contains both
   profiles.
**Automated tests.** Matching fixtures covering all edge cases above.
**Regression requirements.** B04, B06, B07.
**Migration requirements.** Guest tables and unique indexes; reversible.
**Rollback requirements.** A merge is reversible via the audit record.
**GitHub issue / Branch / PR.** `feature/B08-guest-domain` ·
`[B08] Guest domain and identity rules`.
**CI requirements.** `unit`, `integration`, `tenant-isolation`.
**Codex review instructions.** Watch for automatic merges on a single signal —
that is an RC2 finding and blocks.
**Required evidence.** Fixtures with every identity edge case and its outcome.
**Deliverables.** Guest module with identity rules and fixtures.

**Definition of Done.** As B01, with tag `b08-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B09 — Services, channel policy and businessDate

**Objective.** The service model with a stable identity, channel windows and
businessDate.
**Business reason.** All capacity and planning hangs off the operational
service.
**Layer.** Backend.
**Feature IDs.** SVC-001..007.
**Dependencies.** B04.

**Definition of Ready.** This block may start when decisions D3 (store or
derive businessDate) and D4 (ambiguous time at DST) are answered, the issue is
assigned and **READY**, and B04 is merged and approved.

**Architecture references.** `../product/PRODUCT-DECISIONS.md` §1, §2, §5,
ADR 0007.
**Existing-system impact.** Existing opening hours or service structures are
migrated, not placed alongside.
**Expected components/files.** Service, ServiceChannelPolicy,
ServiceException, businessDate computation, day-rollover and auto-checkout
jobs.
**Database changes.** `service`, `service_channel_policy`,
`service_exception`, `service_exception_shift`.
**API changes.** `CRUD /services`, `/service-exceptions`,
`GET /operational-day`.
**Security requirements.** `settings.modify`; validation of modes and times.
**Tenant/multistore requirements.** Everything per location.
**Concurrency requirements.** A configuration change during a booking flow
must not produce a half state.
**Observability requirements.** Logs on configuration change with
before/after; metric on service conflicts after a change.
**Performance requirements.** `GET /operational-day` under 200 ms (p95).
**Functional requirements.** Stable service id, precedence exception → week
policy → service times, services past midnight, archiving.
**Edge cases.** Overlapping services, the shared boundary minute, DST (D4), a
service with both channels closed.
**Acceptance criteria.**
1. A service 17:00–00:00 with online until 21:30 and counter until 23:30
   yields **one** operational service.
2. A date exception overrides the week policy; `inherit` falls back.
3. An arrival on Sunday 00:30 inside the Saturday service has businessDate
   Saturday.
4. An archived service is not bookable but still classifies existing
   reservations.
**Automated tests.** Translate the prototype tests `t_ronde13` §1–§3/§7 and
`t_middernacht` into backend tests.
**Regression requirements.** B04.
**Migration requirements.** Service tables plus migration of existing opening
hours; reversible.
**Rollback requirements.** Reverting configuration is an ordinary change with
an audit record; reservations stay untouched.
**GitHub issue / Branch / PR.** `feature/B09-services` ·
`[B09] Services, channel policy and businessDate`.
**CI requirements.** `unit`, `integration`.
**Codex review instructions.** Check precedence and the DST choice.
**Required evidence.** Test report for precedence, midnight, businessDate and
archiving.
**Deliverables.** Service module with contract tests.

**Definition of Done.** As B01, with tag `b09-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B10 — Zones, tables, combinations, blocks and attributes

**Objective.** The floor as data, including archiving and attributes.
**Business reason.** The floor is the physical reality all capacity rests on;
without a correct floor model no assignment is right.
**Layer.** Backend.
**Feature IDs.** TABLE-001..003, TABLE-006, TABLE-008, TABLE-009, OPT-012.
**Dependencies.** B09.

**Definition of Ready.** This block may start when the B01 classification of
existing zone and table data is known, the issue is assigned and **READY**,
and B09 is merged and approved.

**Architecture references.** `../database/DATA-MODEL.md`,
`../product/PRODUCT-DECISIONS.md` §7.
**Existing-system impact.** Existing zone and table data from the Guestit
backend is adopted per the B01 classification.
**Expected components/files.** Zone, Table, TableCombination,
CombinationTable, TableBlock, table attributes.
**Database changes.** The tables named above; `table.attributes_json`.
**API changes.** `CRUD /zones`, `/tables`, `/table-combinations`,
`/table-blocks`.
**Security requirements.** `settings.modify`.
**Tenant/multistore requirements.** Everything per location; never inherited
from HQ.
**Concurrency requirements.** Archiving while bookings are happening must not
leave a half state.
**Observability requirements.** Logs on archiving and blocking; metric on
blocked tables per day.
**Performance requirements.** Loading the floor model under 100 ms (p95).
**Functional requirements.** Archive instead of delete; combinations link only
through `tableIds`.
**Edge cases.** A table with future reservations; a combination whose table is
archived; a block that affects an existing reservation.
**Acceptance criteria.**
1. A table with reservations cannot be hard-deleted.
2. Archiving removes the table from new proposals but leaves existing
   reservations intact, with a visible conflict.
3. A combination occupies all of its underlying tables.
4. A block makes the table unavailable without moving existing reservations.
**Automated tests.** Translate `e2e_combinaties`; new tests for blocks.
**Regression requirements.** B09.
**Migration requirements.** Floor tables plus migration of existing data;
reversible.
**Rollback requirements.** Archiving is reversible; hard delete is blocked
while references exist.
**GitHub issue / Branch / PR.** `feature/B10-floor-model` ·
`[B10] Zones, tables, combinations, blocks and attributes`.
**CI requirements.** `unit`, `integration`.
**Codex review instructions.** Watch for destructive deletes.
**Required evidence.** Test refusing a hard delete with references and proving
archiving.
**Deliverables.** Floor module.

**Definition of Done.** As B01, with tag `b10-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B11 — Constraint engine

**Objective.** One deterministic source for **valid** table assignments.
**Business reason.** Validation and optimizer must use the same hard rules;
two implementations eventually give two answers.
**Layer.** Backend.
**Feature IDs.** OPT-001.
**Dependencies.** B10.

**Definition of Ready.** This block may start when the hard constraints in
`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §1 are confirmed, the issue is
assigned and **READY**, and B10 is merged and approved.

**Architecture references.** `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §1,
ADR 0005.
**Existing-system impact.** No existing component; reuses the capacity rules
rather than implementing them twice.
**Expected components/files.** Constraint engine (`FeasibleSet`).
**Database changes.** None (reads B09/B10).
**API changes.** Internal; later `POST /assignments/feasible`.
**Security requirements.** No AI in the validity decision
(`../ai/AI-GOVERNANCE.md`).
**Tenant/multistore requirements.** Always within one location.
**Concurrency requirements.** Produces a snapshot; the final check happens in
B12's transaction.
**Observability requirements.** Logs with the reason candidates were
discarded (input for explainability in B20).
**Performance requirements.** `FeasibleSet` for one reservation under 50 ms;
for a whole service under 500 ms.
**Functional requirements.** Hard constraints: capacity, combinations,
non-combinable tables, opening hours and channel windows, closed zones,
blocks, minimum/maximum party size, accessibility and required attributes,
duration and turn time.
**Edge cases.** Services past midnight; combinations with an archived table;
an accessibility requirement with no suitable table.
**Acceptance criteria.**
1. Every assignment from `FeasibleSet` is accepted by reservation validation,
   and vice versa — proven with a property-based test over generated
   situations.
2. A blocked or archived table never appears in the set.
3. A reservation requiring accessibility only gets accessible tables.
4. If the engine fails, nothing is assigned (no fallback guess).
**Automated tests.** Reuse `t_capaciteit` and `tregr` as contract tests;
property-based equality test.
**Regression requirements.** B09, B10.
**Migration requirements.** None.
**Rollback requirements.** No data impact; disabling means not assigning.
**GitHub issue / Branch / PR.** `feature/B11-constraint-engine` ·
`[B11] Constraint engine`.
**CI requirements.** `unit`, `integration`.
**Codex review instructions.** Hunt for duplicated capacity logic; that is a
BLOCKER.
**Required evidence.** Property-based test report showing engine and
validation agree exactly.
**Deliverables.** Constraint engine with the equality test.

**Definition of Done.** As B01, with tag `b11-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B12 — Capacity engine and concurrency

**Objective.** The three capacity rules and concurrency behaviour, including
overlapping services.
**Business reason.** Double-sold capacity is immediately visible in the dining
room.
**Layer.** Backend.
**Feature IDs.** CAP-001..008.
**Dependencies.** B11, B08.

**Definition of Ready.** This block may start when ADR 0003 (shared lock
domain) is accepted, the issue is assigned and **READY**, and B11 and B08 are
merged and approved.

**Architecture references.** `../architecture/CONCURRENCY-AND-TIME.md`,
`../product/PRODUCT-DECISIONS.md` §4, ADR 0003.
**Existing-system impact.** Replaces any scattered existing capacity checks;
those are removed after migration (expand-migrate-contract).
**Expected components/files.** Capacity module, lock strategy, exclusion
constraint, override path.
**Database changes.** Capacity row per (location, businessDate, service) for
locking; exclusion constraint on (table, time range including turn time).
**API changes.** Internal (used by B13/B15).
**Security requirements.** Override requires `reservation.overbook` plus a
reason; audited.
**Tenant/multistore requirements.** Locks and counts always per location.
**Concurrency requirements.** Overlapping services share their lock domain: a
booking takes the lock on **every** service whose interval touches the time
range, in a fixed order, so two concurrent bookings in overlapping services
cannot pass each other.
**Observability requirements.** Metric on `CAPACITY_CHANGED`, lock wait time
and deadlocks; logs with service and lock domain.
**Performance requirements.** Capacity check under 50 ms; `POST
/reservations` total under 400 ms (p95).
**Functional requirements.** Service limit (shared across channels), zone
capacity (margin only without a table), table occupancy (hard).
**Edge cases.** Shared boundary minute; party-size change; cancel during an
in-flight booking; group booking across several tables.
**Acceptance criteria.**
1. Two concurrent transactions for the last seat produce exactly one
   reservation; the second gets `CAPACITY_CHANGED` (real database test with
   two connections).
2. Two concurrent bookings in **overlapping** services cannot together exceed
   the shared limit.
3. Double table occupancy is impossible, even under a race (constraint).
4. A guest from an earlier service blocks the table but does not count towards
   the next service's limit.
5. Cancelling frees service, zone and table capacity inside the same
   transaction.
**Automated tests.** Concurrency integration tests with real parallel
connections; translate `t_capaciteit`, `t_dienstid`.
**Regression requirements.** B09, B10, B11.
**Migration requirements.** Capacity row and exclusion constraint; reversible.
**Rollback requirements.** Constraints droppable in one migration if
production stalls, with documented risk.
**GitHub issue / Branch / PR.** `feature/B12-capacity-concurrency` ·
`[B12] Capacity engine and concurrency`.
**CI requirements.** `unit`, `integration`, `concurrency`.
**Codex review instructions.** Verify the lock domain for overlapping
services; this was an RC2 finding.
**Required evidence.** Concurrency test report with real parallel connections,
including overlapping services (ADR 0003).
**Deliverables.** Capacity module with concurrency tests.

**Definition of Done.** As B01, with tag `b12-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B13 — Reservation domain and lifecycle

**Objective.** The reservation as an entity with statuses, history and
optimistic locking.
**Business reason.** The reservation is the core object of the product; its
lifecycle carries every screen and API.
**Layer.** Backend.
**Feature IDs.** RES-001, RES-003..007, RES-014.
**Dependencies.** B12.

**Definition of Ready.** This block may start when the status model in
`../database/DATA-MODEL.md` is confirmed, the issue is assigned and **READY**,
and B12 is merged and approved.

**Architecture references.** `../product/PRODUCT-DECISIONS.md` §4 and §6.
**Existing-system impact.** An existing reservation model is extended or
replaced per B01; existing reservations keep their identity and history.
**Expected components/files.** Reservation, domain services for create,
update and cancel, status machine, no-show, visit status, auto checkout.
**Database changes.** `reservation` with invariants, `version`, `request_id`
unique per location, indexes on (location, date) and (location, businessDate).
**API changes.** Internal (API in B15).
**Security requirements.** All mutations audited (B07).
**Tenant/multistore requirements.** `location_id` NOT NULL.
**Concurrency requirements.** Optimistic locking on `version`; capacity via
B12 inside the same transaction.
**Observability requirements.** Domain events: created, changed, cancelled,
no-show, visit status; all with a correlation ID.
**Performance requirements.** Status change under 200 ms (p95).
**Functional requirements.** `../product/PRODUCT-DECISIONS.md` §4 and §6.
**Edge cases.** Moving between services and to another businessDate; shrinking
a party after arrival; cancelling an already cancelled reservation.
**Acceptance criteria.**
1. A reservation without a table **and** without a zone is refused (database
   and code level).
2. An update with a stale `version` fails and changes nothing.
3. Cancelling is idempotent and writes one audit record.
4. Every change touching capacity runs the full check again.
**Automated tests.** Status transitions, invariants, locking; translate `acc`
and `tregr`.
**Regression requirements.** B12.
**Migration requirements.** `reservation` plus migration of existing
reservations; reversible.
**Rollback requirements.** Status changes are reversible through the engine,
each with its own audit record.
**GitHub issue / Branch / PR.** `feature/B13-reservation-domain` ·
`[B13] Reservation domain and lifecycle`.
**CI requirements.** `unit`, `integration`, `concurrency`.
**Codex review instructions.** Check that invariants also live in the
database, not only in code.
**Required evidence.** Test report on status transitions, invariants and
optimistic locking.
**Deliverables.** Reservation domain.

**Definition of Done.** As B01, with tag `b13-merged`.

**Integration gate G2** follows directly after this block: see
`../engineering/INTEGRATION-GATES.md`. No next round before that gate has been
cleared and approved.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B14 — Availability service

**Objective.** Compute availability (read), per day and per month.
**Business reason.** Widget and host stand must show quickly and correctly
what is possible; the truth stays with the write path (B15).
**Layer.** Backend.
**Feature IDs.** CAP-006, RES-002 (partly).
**Dependencies.** B13, B11.

**Definition of Ready.** This block may start when the day-status definitions
are confirmed, the issue is assigned and **READY**, and B13 and B11 are merged
and approved.

**Architecture references.** `../api/API-CONTRACT.md`,
`../product/PRODUCT-DECISIONS.md` §8.
**Existing-system impact.** Existing availability logic is replaced once this
service is proven equivalent.
**Expected components/files.** Availability module, caching and invalidation.
**Database changes.** Read indexes only.
**API changes.** `GET /availability`, `GET /availability/month`.
**Security requirements.** Public endpoint: rate limiting, no guest data in
the response.
**Tenant/multistore requirements.** One location per call.
**Concurrency requirements.** The cache is invalidated on every mutation that
touches capacity; a stale cache must never produce a confirmation.
**Observability requirements.** Metric on cache hit ratio and days computed;
log on invalidation.
**Performance requirements.** `GET /availability` 200 ms,
`/availability/month` 300 ms (p95).
**Functional requirements.** Day status `bookable|closed|full|outside`; slots
per channel and party size; horizon and lead time.
**Edge cases.** Long closure; 120-day horizon; party above the online maximum;
service past midnight.
**Acceptance criteria.**
1. Every bookable date within the horizon is reachable; outside it is not
   selectable.
2. A month query with 1,000 reservations answers within 300 ms (p95, test
   environment).
3. After a mutation the next query returns the new situation.
4. Availability is explicitly documented as **indicative**.
**Automated tests.** Contract tests from `e2e_kalender` and `t_widget8`; cache
invalidation test.
**Regression requirements.** B09, B12, B13.
**Migration requirements.** Read indexes only; reversible.
**Rollback requirements.** Clearing the cache is always safe; the server
recomputes.
**GitHub issue / Branch / PR.** `feature/B14-availability` ·
`[B14] Availability service`.
**CI requirements.** `unit`, `integration`, `contract`.
**Codex review instructions.** Check that the cache is never authoritative.
**Required evidence.** Contract test report plus a cache invalidation test
after a mutation.
**Deliverables.** Availability module.

**Definition of Done.** As B01, with tag `b14-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B15 — Reservation API

**Objective.** The public and internal API for reservations.
**Business reason.** Without an API there is no client; this is where the
server becomes authoritative.
**Layer.** Backend.
**Feature IDs.** RES-001..006, RES-010, RES-012, RES-013, RES-014.
**Dependencies.** B14.

**Definition of Ready.** This block may start when the contract in
`../api/API-CONTRACT.md` is confirmed, the issue is assigned and **READY**,
and B14 is merged and approved.

**Architecture references.** `../api/API-CONTRACT.md`,
`../architecture/CONCURRENCY-AND-TIME.md`.
**Existing-system impact.** Existing reservation endpoints keep working until
clients are migrated; versioning per constitution rule 10.
**Expected components/files.** API layer, idempotency, error structure, guest
self-service.
**Database changes.** `idempotency_key` storage (24 hours).
**API changes.** `POST/GET/PATCH /reservations`, `/cancel`, `/visit`,
`/operational-day`, `/manage/:token`.
**Security requirements.** Manage token hashed with TTL and rate limiting;
CSRF; input allowlist per endpoint.
**Tenant/multistore requirements.** Scope from the path; a foreign id returns
404.
**Concurrency requirements.** `Idempotency-Key` mandatory on mutations;
`version` mandatory on PATCH; conflicts `CAPACITY_CHANGED` and
`STALE_VERSION`.
**Observability requirements.** Logs per endpoint with outcome and error code;
metrics on 4xx/5xx per code and on idempotent hits.
**Performance requirements.** See the per-endpoint budgets; conflict handling
must not exceed them.
**Functional requirements.** `../api/API-CONTRACT.md`.
**Edge cases.** Double submit; retry after timeout; identical key with a
different body (`IDEMPOTENCY_MISMATCH`).
**Acceptance criteria.**
1. Two concurrent requests for the last seat produce one reservation and one
   `409 CAPACITY_CHANGED`.
2. The same `Idempotency-Key` returns the same answer without a second effect.
3. `PATCH` with a stale `version` returns `409 STALE_VERSION` and changes
   nothing.
4. A guest cancels free of charge up to and including exactly `cancelHrs`;
   one minute later `409 CANCEL_WINDOW_CLOSED`.
**Automated tests.** Contract tests per endpoint; idempotency; 409 behaviour;
translate `e2e_annuleren`.
**Regression requirements.** B12, B13, B14.
**Migration requirements.** Idempotency storage; reversible.
**Rollback requirements.** API versions stay compatible; reverting means
revert plus cleaning idempotency keys.
**GitHub issue / Branch / PR.** `feature/B15-reservation-api` ·
`[B15] Reservation API`.
**CI requirements.** `unit`, `integration`, `contract`, `concurrency`,
`security`.
**Codex review instructions.** Check the error structure and that no
validation exists only in the client.
**Required evidence.** Contract test report including 409 behaviour and
idempotency.
**Deliverables.** API with contract tests.

**Definition of Done.** As B01, with tag `b15-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B16 — Frontend shell

**Objective.** The application skeleton: routing per location, session,
permissions, API client, error handling.
**Business reason.** The team works in this app all day; the skeleton decides
how reliable that feels.
**Layer.** **Frontend** (first frontend block).
**Feature IDs.** supporting RES-010..012.
**Dependencies.** B15.

**Definition of Ready.** This block may start when the API from B15 is
available and typed, the issue is assigned and **READY**, and B15 is merged
and approved.

**Architecture references.** `../architecture/ARCHITECTURE.md` §Frontend.
**Existing-system impact.** Follows existing Guestit frontend conventions and
design tokens where they exist.
**Expected components/files.** Routing, auth guard, API client with
idempotency, loading/empty/error states, location switcher.
**Database changes.** None. **API changes.** None (consumes B15).
**Security requirements.** No tokens in localStorage; httpOnly cookies;
permissions only for display, never as security.
**Tenant/multistore requirements.** The location switcher shows only locations
where the user has a membership.
**Concurrency requirements.** A `409` triggers a refetch, never a
confirmation.
**Observability requirements.** The frontend sends a correlation ID; client
errors are reported without PII.
**Performance requirements.** First meaningful paint under 2 s on an average
connection.
**Functional requirements.** `../architecture/ARCHITECTURE.md` §Frontend.
**Edge cases.** Session expires mid-use; a user loses access to a location.
**Acceptance criteria.**
1. Without a session every route redirects to sign-in.
2. A `409` shows a message and refreshes the data.
3. Keyboard operation and focus restoration work on the base panels.
4. The user sees only locations where they are a member.
**Automated tests.** Component tests, E2E sign-in → empty day view.
**Regression requirements.** B15.
**Migration requirements.** None.
**Rollback requirements.** Revert the frontend build; no data impact.
**GitHub issue / Branch / PR.** `feature/B16-frontend-shell` ·
`[B16] Frontend shell`.
**CI requirements.** `build`, `unit`, `e2e-smoke`.
**Codex review instructions.** Check that authorization does not live only in
the UI.
**Required evidence.** E2E report: sign-in, empty day view, 401 and 409
handling.
**Deliverables.** Frontend skeleton.

**Definition of Done.** As B01, with tag `b16-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B17 — Reservation workflow (UI)

**Objective.** The daily operation: day and service views, create, change,
cancel, no-show, visit status, waitlist, walk-in, search.
**Business reason.** This is the daily work of host and manager: if this is
wrong, the system is unusable however good the backend is.
**Layer.** **Frontend**, with the waitlist endpoints on the backend.
**Feature IDs.** RES-001..012, RES-014.
**Dependencies.** B16.

**Definition of Ready.** This block may start when the prototype behaviour has
been walked through and the screens are agreed, the issue is assigned and
**READY**, and B16 is merged and approved.

**Architecture references.** `../product/PRODUCT-DECISIONS.md`,
`../architecture/ARCHITECTURE.md` §Frontend.
**Existing-system impact.** Replaces existing reservation screens only after
an equivalence test; no duplicate UI in production.
**Expected components/files.** Reservation screens, editor, time matrix, list,
service view, waitlist.
**Database changes.** `waitlist_entry`. **API changes.** `/waitlist/*`.
**Security requirements.** Actions shown only with permission; the server
authorizes.
**Tenant/multistore requirements.** Everything within the active location.
**Concurrency requirements.** Optimistic locking handled visibly.
**Observability requirements.** User actions produce domain events; metric on
failed mutations per screen.
**Performance requirements.** Day view with 1,000 reservations under 1 s to
interactive.
**Functional requirements.** Behaviour as proven in the prototype
(`../../prototype/`), with `PRODUCT-DECISIONS.md` as the rule source.
**Edge cases.** Service past midnight with "+1"; a refused change; double
click.
**Acceptance criteria.**
1. Every mutation in RES-001..012 works end to end against the real API.
2. A refused change leaves the reservation visibly unchanged.
3. A double click produces one reservation.
4. The service view shows arrivals after midnight inside the same service.
**Automated tests.** E2E per flow (translated from `acc`, `e2e_flows`,
`e2e_dienst`).
**Regression requirements.** B15, B16.
**Migration requirements.** `waitlist_entry`; reversible.
**Rollback requirements.** UI revert; drafts are not lost because they live
server-side.
**GitHub issue / Branch / PR.** `feature/B17-reservation-workflow` ·
`[B17] Reservation workflow`.
**CI requirements.** `build`, `unit`, `e2e`.
**Codex review instructions.** Compare against prototype behaviour; watch for
silent deviations.
**Required evidence.** E2E report per flow, with screenshots of normal, empty
and error states.
**Deliverables.** Working reservation workflow.

**Definition of Done.** As B01, with tag `b17-merged`.

**Integration gate G3** follows directly after this block: see
`../engineering/INTEGRATION-GATES.md`. No next round before that gate has been
cleared and approved.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B18 — Table assignment and assignment source of truth

**Objective.** One authoritative source for "which table belongs to which
reservation".
**Business reason.** RC2 finding: assignment lived both on the reservation and
in a separate plan. Two sources eventually give two answers.
**Layer.** Backend + frontend.
**Feature IDs.** TABLE-004, TABLE-005, TABLE-007, RES-008.
**Dependencies.** B17.

**Definition of Ready.** This block may start when ADR 0004 is accepted and
the migration impact from B01 is known, the issue is assigned and **READY**,
and B17 plus gate G3 are approved.

**Architecture references.** ADR 0004,
`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §4.
**Existing-system impact.** Existing table columns on the reservation become
derived from the new source, migrated in steps.
**Expected components/files.** `TableAssignment` as the **only** truth; the
assignment panel, the "to be assigned" work list, walk-in.
**Database changes.** `table_assignment` with a unique active assignment per
reservation; `reservation.table_id`/`combination_id` become derived or are
removed.
**API changes.** `PATCH /reservations/:id` (table) writes through the
assignment service; `GET /reservations?unassigned`.
**Security requirements.** `table.assign`; audit per change.
**Tenant/multistore requirements.** Per location.
**Concurrency requirements.** Assignment is atomic with the B12 capacity
check; a conflict fails completely.
**Observability requirements.** Log per assignment with origin (staff,
optimizer, import) and reason; metric on assignment conflicts.
**Performance requirements.** Assigning under 300 ms (p95); the work list
under 800 ms at 1,000 reservations.
**Functional requirements.** Distinguish capacity claim, provisional and final
assignment.
**Edge cases.** Two staff members assign the same table simultaneously; a
table is blocked while an assignment is in flight.
**Acceptance criteria.**
1. There is exactly one place holding the active assignment; a test proves no
   second write path exists.
2. Assigning consumes no extra guest capacity.
3. A conflicting assignment fails atomically and leaves the reservation
   intact.
4. Proposals never contain a table the constraint engine would refuse.
**Automated tests.** Translate `e2e_toewijzen`; concurrency test on double
assignment.
**Regression requirements.** B11, B12, B13, B17.
**Migration requirements.** Expand-migrate-contract for the existing table
columns; reversible until the contract step.
**Rollback requirements.** Each migration step reversible; the derived column
can be restored.
**GitHub issue / Branch / PR.** `feature/B18-table-assignment` ·
`[B18] Table assignment and assignment source of truth`.
**CI requirements.** `unit`, `integration`, `concurrency`, `e2e`.
**Codex review instructions.** Hunt for a second write path to table
assignment; that is a BLOCKER.
**Required evidence.** Test proving a single write path, plus a concurrency
test on double assignment.
**Deliverables.** Assignment service and UI.

**Definition of Done.** As B01, with tag `b18-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B19 — Optimizer: scoring and atomic plan

**Objective.** Choose the best plan within the valid solutions and apply it
**in one transaction**.
**Business reason.** A half-applied replanning proposal is worse than no
optimizer.
**Layer.** Backend.
**Feature IDs.** OPT-002, OPT-003, OPT-004, OPT-011.
**Dependencies.** B18.

**Definition of Ready.** This block may start when the scoring components and
default weights are agreed, the issue is assigned and **READY**, and B18 is
merged and approved.

**Architecture references.** `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §2
and §4, ADR 0005.
**Existing-system impact.** No existing component; manual assignment keeps
working in full.
**Expected components/files.** Scoring components with per-location weights,
planning algorithm, `OptimizerConfig`, plan-apply service.
**Database changes.** `optimizer_config`; plan fields on `table_assignment`.
**API changes.** `POST /assignments/plan` (read),
`POST /assignments/plan/apply` (atomic), `GET/PUT /optimizer/config`.
**Security requirements.** `optimizer.configure`; applying a plan requires
`table.assign`.
**Tenant/multistore requirements.** Weights per location with an organisation
default.
**Concurrency requirements.** **Atomic plan application:** before commit the
service revalidates versions of every involved reservation and assignment,
availability, capacity, locks, cutoff, hard constraints and manual overrides.
One deviation → the whole application fails with `STALE_PLAN`; never partially
applied.
**Observability requirements.** Decision metadata per plan: candidates,
scores, versions; metric on compute time and on `STALE_PLAN`.
**Performance requirements.** A plan for a whole service within 2 s soft, 5 s
hard (then fallback).
**Functional requirements.** `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §2
and §4.
**Edge cases.** A plan touching a locked assignment; a plan applied after the
cutoff; a reservation cancelled meanwhile.
**Acceptance criteria.**
1. The same input with the same `optimizerVersion` yields exactly the same
   plan.
2. A plan whose reservation changed meanwhile fails entirely with
   `STALE_PLAN`; no table has moved.
3. Every score breaks down into components and is traceable.
4. A booking far ahead claims capacity without a final table; after the cutoff
   the optimizer changes nothing by itself.
**Automated tests.** Golden datasets; reproducibility test; concurrency test
that changes a reservation while a plan is being applied.
**Regression requirements.** B11, B12, B18.
**Migration requirements.** `optimizer_config` and plan fields; reversible.
**Rollback requirements.** Undoing a plan is undoing one transaction; partial
application does not exist.
**GitHub issue / Branch / PR.** `feature/B19-optimizer-plan` ·
`[B19] Optimizer: scoring and atomic plan`.
**CI requirements.** `unit`, `integration`, `concurrency`.
**Codex review instructions.** Check the revalidation before commit and the
completeness of the rollback.
**Required evidence.** Reproducibility test and the stale-plan concurrency
test.
**Deliverables.** Optimizer with atomic plan application.

**Definition of Done.** As B01, with tag `b19-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B20 — Optimizer: recommendations, locks and decision log

**Objective.** Make the optimizer operational without overruling the team.
**Business reason.** An optimizer that moves things without explanation loses
the team's trust; advice with reasoning does get used.
**Layer.** Backend + frontend.
**Feature IDs.** OPT-005..009.
**Dependencies.** B19.

**Definition of Ready.** This block may start when decision D13 (default mode
for automatic replanning) is answered, the issue is assigned and **READY**,
and B19 is merged and approved.

**Architecture references.** `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §5–§8.
**Existing-system impact.** The manual way of working stays the norm; the
optimizer is additional and defaults to advice mode.
**Expected components/files.** Recommendation panel, lock/unlock, explanation
view, `OptimizerDecision`.
**Database changes.** `optimizer_decision` (append-only), lock fields.
**API changes.** `GET /assignments/recommendations`,
`POST /assignments/:id/apply|lock|unlock`, `GET /assignments/:id/explain`,
`GET /optimizer/decisions`.
**Security requirements.** `table.lock`; overrides with reason in the audit.
**Tenant/multistore requirements.** Decision log per organisation and
location.
**Concurrency requirements.** Applying a recommendation goes through B19's
atomic plan-apply.
**Observability requirements.** Full decision log including the real outcome;
metric on acceptance rate and override rate.
**Performance requirements.** Fetching recommendations under 500 ms (p95).
**Functional requirements.** Advice mode is the **default**; automatic mode
touches only provisional, unlocked assignments before the cutoff and never
time, party size or service.
**Edge cases.** A locked assignment inside a plan; a recommendation that no
longer holds after a change; a staff member ignoring a recommendation.
**Acceptance criteria.**
1. In advice mode no assignment changes without an explicit click.
2. A locked assignment is never moved; the plan states the consequence.
3. For every assignment you can retrieve why the alternatives were discarded.
4. The decision log contains candidates, constraints, scores, versions and
   later the real outcome.
**Automated tests.** E2E advice versus automatic; lock tests; completeness
test on the decision log.
**Regression requirements.** B18, B19.
**Migration requirements.** `optimizer_decision` and lock fields; reversible.
**Rollback requirements.** Recommendations are advice; undoing means restoring
the assignment through B18.
**GitHub issue / Branch / PR.** `feature/B20-optimizer-operations` ·
`[B20] Optimizer: recommendations, locks and decision log`.
**CI requirements.** `unit`, `integration`, `e2e`.
**Codex review instructions.** Check the boundaries of automatic mode.
**Required evidence.** E2E report advice versus automatic, lock test and
decision-log completeness test.
**Deliverables.** Recommendations, locks, explanation and decision log.

**Definition of Done.** As B01, with tag `b20-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B21 — Reporting, KPIs and prediction service

**Objective.** Measurement: operational reporting, optimizer KPIs and the
first predictions (baselines).
**Business reason.** Without measurement nobody knows whether the optimizer
helps, and without reporting the restaurant loses its steering information.
**Layer.** Backend (plus reporting screens in the existing frontend shell).
**Feature IDs.** REP-001..004, OPT-010, PRED-001..005.
**Dependencies.** B20.

**Definition of Ready.** This block may start when decision D10 (overbooking
on a no-show prediction) is answered, the KPI definitions are confirmed, the
issue is assigned and **READY**, and B20 is merged and approved.

**Architecture references.** `../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §3
and §9, ADR 0005.
**Existing-system impact.** Existing Guestit reporting and any POS revenue
data are reused rather than rebuilt.
**Expected components/files.** Reporting module, KPI computations, Prediction
service with historical baselines.
**Database changes.** `prediction`; read models or materialised views.
**API changes.** `GET /reports/*`, `GET /predictions?kind&date`.
**Security requirements.** `report.read`, `prediction.read`; scope per role.
**Tenant/multistore requirements.** Cross-location reporting only with
organisation scope; models and baselines per organisation.
**Concurrency requirements.** Reporting reads; no write path.
**Observability requirements.** Metrics for reporting queries; predictions log
their source (model or baseline) and version.
**Performance requirements.** Reporting queries under 1 s (p95) on a year of
data; fetching a prediction under 200 ms.
**Functional requirements.** KPIs from
`../ai/TABLE-OPTIMIZATION-ARCHITECTURE.md` §9; predictions are **advisory**
(§3).
**Edge cases.** No POS revenue data; too little history for a baseline; a
location that just went live.
**Acceptance criteria.**
1. A cancelled reservation does not count towards occupancy.
2. Without reliable revenue data the dashboard does **not** show RevPASH,
   rather than showing an estimate.
3. Without a model everything keeps working on baselines; without history, on
   the configured default duration.
4. A no-show prediction never automatically changes a confirmed reservation.
**Automated tests.** KPI computations on fixed datasets; fallback tests;
calibration test.
**Regression requirements.** B13, B19, B20.
**Migration requirements.** `prediction` and read models; reversible.
**Rollback requirements.** Read models are rebuildable; predictions are
disposable without domain impact.
**GitHub issue / Branch / PR.** `feature/B21-reporting-prediction` ·
`[B21] Reporting, KPIs and prediction service`.
**CI requirements.** `unit`, `integration`, `contract`.
**Codex review instructions.** Check that predictions never make a hard
decision.
**Required evidence.** KPI computations on fixed datasets plus fallback and
calibration tests.
**Deliverables.** Reporting, KPIs and prediction service.

**Definition of Done.** As B01, with tag `b21-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B22 — HQ, multi-location, settings and notifications

**Objective.** The HQ environment, configuration inheritance and outgoing
messages.
**Business reason.** Guestit is multi-store: a group must manage several
locations from one place, and guests must receive confirmations.
**Layer.** Backend + frontend.
**Feature IDs.** HQ-003..005, SET-001..007, SYS-001, SYS-002.
**Dependencies.** B06, B17.

**Definition of Ready.** This block may start when the inheritance rules in
`../multistore/MULTI-TENANT-ARCHITECTURE.md` are confirmed and the
notification provider is chosen, the issue is assigned and **READY**, and B06
and B17 are merged and approved.

**Architecture references.** `../multistore/MULTI-TENANT-ARCHITECTURE.md`
§Configuration.
**Existing-system impact.** Existing HQ, settings and notification facilities
are reused or extended; no second notification channel.
**Expected components/files.** HQ screens, `ConfigOverride`, settings screens,
notification service, jobs.
**Database changes.** `config_override`, `setting`, `offer`, `template`,
`notification`, `job_run`.
**API changes.** `/orgs/:o/settings`, `/locations/:l/settings`,
`/notifications/*`.
**Security requirements.** `location.manage`, `settings.modify`; webhook
signatures from providers; no PII in logs.
**Tenant/multistore requirements.** Inheritance organisation → location
through explicit override rows; never copied values.
**Concurrency requirements.** A duplicate webhook produces one status update.
**Observability requirements.** Logs on inheritance and override; notification
status per message; metric on delivery failures.
**Performance requirements.** Settings load under 300 ms; a notification
queued within 1 s of its trigger.
**Functional requirements.** `../multistore/MULTI-TENANT-ARCHITECTURE.md`.
**Edge cases.** Reverting an override to the HQ value; a location missing a
required setting; a provider that does not answer.
**Acceptance criteria.**
1. An inherited value is visible as "from HQ" and locally overridable;
   reverting removes the override.
2. A location manager cannot change another location.
3. A duplicate webhook produces one status update (idempotent on
   `provider_ref`).
4. Every visible setting demonstrably affects behaviour.
**Automated tests.** Inheritance tests; isolation tests; notification
idempotency; translate `t_inst` and `t_aanbod`.
**Regression requirements.** B06, B09, B17.
**Migration requirements.** Settings and notification tables; reversible.
**Rollback requirements.** Overrides removable; messages cannot be recalled,
so template changes require a dry run.
**GitHub issue / Branch / PR.** `feature/B22-hq-settings-notifications` ·
`[B22] HQ, multi-location, settings and notifications`.
**CI requirements.** `unit`, `integration`, `tenant-isolation`, `e2e`.
**Codex review instructions.** Check inheritance and the scope of HQ actions.
**Required evidence.** Inheritance and isolation test report plus the webhook
idempotency test.
**Deliverables.** HQ, settings and notifications.

**Definition of Done.** As B01, with tag `b22-merged`.

**Integration gate G4** follows directly after this block: see
`../engineering/INTEGRATION-GATES.md`. No next round before that gate has been
cleared and approved.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B23 — Import: source, parsing and AI mapping

**Objective.** Understand an unknown export file without touching a single row
of production data.
**Business reason.** A restaurant only switches if its existing data comes
along; migration is a sales condition, not a side issue.
**Layer.** Backend.
**Feature IDs.** AIMIG-001..004.
**Dependencies.** B17.

**Definition of Ready.** This block may start when decision D12 (PII to the AI
provider) is answered and the provider agreement is recorded, the issue is
assigned and **READY**, and B17 plus gate G3 are approved.

**Architecture references.** `../ai/AI-MIGRATION-ARCHITECTURE.md` §2–§5,
`../ai/AI-GOVERNANCE.md`, ADR 0005.
**Existing-system impact.** Existing import facilities are assessed in B01;
the AI layer sits in front of the pipeline, it does not replace it.
**Expected components/files.** Upload, parsers (CSV, XLS/XLSX, JSON, XML),
schema discovery, AI interpretation layer, deterministic mapping validation,
normalisation, manual mapping as fallback.
**Database changes.** `import_job`, `import_source`, `import_mapping`.
**API changes.** `POST /imports`, `/imports/:id/analyze`, `/imports/:id/map`.
**Security requirements.** PII masked towards the model (D12); prompt
injection (T17); file limits and formula escaping; `import.execute`; provider
agreement recorded per job.
**Tenant/multistore requirements.** One organisation and one location per job.
**Concurrency requirements.** No write path to domain data in this block.
**Observability requirements.** Log per import step with job id and row
counts; metric on rejected model proposals and on AI latency.
**Performance requirements.** Analysis and mapping proposal for 10,000 rows
within 60 s.
**Functional requirements.** `../ai/AI-MIGRATION-ARCHITECTURE.md` §2–§5.
**Edge cases.** Empty or corrupt file; 200 columns; mixed encodings; a model
that returns nothing or nonsense.
**Acceptance criteria.**
1. No code path lets model output execute a query (checked statically **and**
   with a test that feeds a "malicious" proposal).
2. A mapping proposal with a field outside the allowlist is rejected.
3. **Semantic validation:** a mapping that is schema-valid but produces
   nonsense on the sample (for example phone numbers in `partySize`) drops to
   LOW and goes to review — schema validity alone is not enough.
4. With the AI layer disabled, manual mapping is possible.
**Automated tests.** Fixtures per format; model answers from fixtures (unknown
field, injection, empty, semantically nonsensical).
**Regression requirements.** B08, B17.
**Migration requirements.** Import tables; reversible.
**Rollback requirements.** Nothing written to domain data; discarding a job is
safe.
**GitHub issue / Branch / PR.** `feature/B23-import-mapping` ·
`[B23] Import: source, parsing and AI mapping`.
**CI requirements.** `unit`, `integration`, `security`.
**Codex review instructions.** Check the AI boundary and the semantic
validation.
**Required evidence.** Test report with the fixture set listed above.
**Deliverables.** Import foundation with AI mapping.

**Definition of Done.** As B01, with tag `b23-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B24 — Import: identity resolution, validation and preview

**Objective.** Know which rows belong to the same guest and show exactly what
an import would do.
**Business reason.** Wrongly merged guests or duplicate reservations are
nearly impossible to repair after an import; so: see first, then act.
**Layer.** Backend + frontend (review screens).
**Feature IDs.** AIMIG-005..009.
**Dependencies.** B23.

**Definition of Ready.** This block may start when decision D9 (dietary and
allergy data) is answered, the issue is assigned and **READY**, and B23 is
merged and approved.

**Architecture references.** `../ai/AI-MIGRATION-ARCHITECTURE.md` §6–§8;
the identity rules from B08 apply unchanged.
**Existing-system impact.** Uses the identity rules from B08; no separate
matching logic in the import module.
**Expected components/files.** Identity resolution, duplicate detection,
relation reconstruction, row validation, exception review, dry run, preview.
**Database changes.** `entity_resolution_candidate`, `import_record`.
**API changes.** `/imports/:id/exceptions`, `/resolve`, `/dry-run`.
**Security requirements.** `guest.merge` for confirmed merges; provenance of
every decision.
**Tenant/multistore requirements.** Candidates only within the same
organisation.
**Concurrency requirements.** The dry run is repeatable and side-effect free.
**Observability requirements.** Log per resolution decision with signals and
score; metric on conflicts per job.
**Performance requirements.** Dry run of 10,000 rows within 120 s.
**Functional requirements.** `../ai/AI-MIGRATION-ARCHITECTURE.md` §6–§8.
**Edge cases.** Shared phone number; conflicting evidence; a guest already
present twice in Guestit; a reservation without a recognisable guest.
**Acceptance criteria.**
1. **Linking** an import row to an existing guest requires unambiguous
   evidence; **merging** two existing profiles never happens automatically.
2. Conflicting evidence produces a conflict, not a choice.
3. A dry run changes no production row (proven by a before/after comparison of
   all domain tables).
4. The preview matches exactly what the commit does and shows the figures from
   §8.
**Automated tests.** Resolution fixtures with every edge case; dry-run test
with table comparison.
**Regression requirements.** B08, B23.
**Migration requirements.** Resolution and record tables; reversible.
**Rollback requirements.** The dry run writes no domain data; rerunning is
safe.
**GitHub issue / Branch / PR.** `feature/B24-import-resolution-preview` ·
`[B24] Import: identity resolution, validation and preview`.
**CI requirements.** `unit`, `integration`, `security`.
**Codex review instructions.** Watch for automatic merges and for differences
between preview and commit.
**Required evidence.** Before/after comparison of all domain tables around a
dry run, plus the resolution fixtures.
**Deliverables.** Resolution, validation and preview.

**Definition of Done.** As B01, with tag `b24-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B25 — Import: transactional write, rollback and reconciliation

**Objective.** Write safely, roll back reliably, reconcile provably.
**Business reason.** This is the only block that actually writes import data;
undoing must be as reliable as writing.
**Layer.** Backend.
**Feature IDs.** AIMIG-010..014.
**Dependencies.** B24.

**Definition of Ready.** This block may start when ADR 0006 (version-safe
rollback) is accepted, the issue is assigned and **READY**, and B24 is merged
and approved.

**Architecture references.** ADR 0006, `../ai/IMPORT-PIPELINE.md`.
**Existing-system impact.** Writes exclusively through the domain services of
B08 and B13; no direct SQL from the import layer.
**Expected components/files.** Migration Service (deterministic), batch
commit, resume, retry, rollback, provenance, reconciliation, report.
**Database changes.** `provenance`; `import_job` with `resume_cursor`,
`file_hash`, `reconciliation_json`.
**API changes.** `/imports/:id/commit|rollback|resume|report`.
**Security requirements.** Writing only through domain services; audit per
action.
**Tenant/multistore requirements.** A job can never write outside its
organisation or location (isolation test mandatory).
**Concurrency requirements.** Batches commit separately; a second concurrent
commit of the same job is refused.
**Observability requirements.** Log per batch with commit status; metric on
rows per minute and on rollback actions.
**Performance requirements.** 1,000 rows per 30 s on commit; rollback in the
same order of magnitude.
**Functional requirements.** **Version-safe rollback contract:** per record
the import knows whether it was *created* or *updated*, with the old value,
the imported value, the record version and the job reference. Rollback only
reverts what has **not** been changed by a human since the import: if the
record version moved on, the row is skipped and reported. Created reservations
are cancelled, created guests archived; nothing is hard-deleted.
**Edge cases.** A staff member edits an imported reservation before the
rollback; a job aborted halfway; the same file offered again.
**Acceptance criteria.**
1. An aborted job resumes without duplicate records.
2. Rollback reverts exactly its own changes and **never** a later legitimate
   human change; skipped rows appear in the report.
3. Offering the same source file (equal hash) again returns
   `409 DUPLICATE_IMPORT` unless explicitly confirmed.
4. Reconciliation compares source totals with imported records and reports
   differences.
**Automated tests.** Rollback tests including the "a human changed it
afterwards" scenario; resume test; isolation test; idempotency test.
**Regression requirements.** B08, B13, B23, B24.
**Migration requirements.** `provenance` and job fields; reversible.
**Rollback requirements.** See the contract above; a partially failed rollback
fails visibly and leaves a reconciliation report.
**GitHub issue / Branch / PR.** `feature/B25-import-write-rollback` ·
`[B25] Import: transactional write, rollback and reconciliation`.
**CI requirements.** `unit`, `integration`, `concurrency`, `security`,
`tenant-isolation`.
**Codex review instructions.** Check the version-safe rollback contract; a
blind restore is a BLOCKER.
**Required evidence.** Rollback test including the human-change scenario,
resume test and isolation test.
**Deliverables.** Migration Service with rollback and reconciliation.

**Definition of Done.** As B01, with tag `b25-merged`.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.

---

## B26 — Hardening, performance, regression and production readiness

**Objective.** Make the whole system production-ready and prove it.
**Business reason.** Going live without a proven restore, rollback and
regression is gambling with a customer's restaurant.
**Layer.** Full stack.
**Feature IDs.** all (integration), SYS-003.
**Dependencies.** B21, B22, B25.

**Definition of Ready.** This block may start when every open decision is
answered or explicitly accepted as residual risk, the issue is assigned and
**READY**, and B21, B22 and B25 are merged and approved.

**Architecture references.** `PRODUCTION-READINESS.md`,
`../security/SECURITY-PLAN.md`, `../engineering/PERFORMANCE-BUDGETS.md`.
**Existing-system impact.** Touches the whole system; changes are hardening
and configuration, not new functionality.
**Expected components/files.** Security measures, performance improvements,
the full regression suite, runbooks, monitoring and alerting.
**Database changes.** Missing indexes, partitioning of audit and decision log,
retention jobs.
**API changes.** No functional changes; headers, limits and error handling
only.
**Security requirements.** Every measure in `../security/SECURITY-PLAN.md`
active; every threat in `../security/THREAT-MODEL.md` has a test or an
accepted residual risk; external security test on the critical paths.
**Tenant/multistore requirements.** Isolation tests again across all modules.
**Concurrency requirements.** The full concurrency suite green.
**Observability requirements.** Full monitoring, alerting with owner and
escalation, dashboards per critical flow.
**Performance requirements.** All budgets measured and met, or explicitly
accepted.
**Functional requirements.** `PRODUCTION-READINESS.md`.
**Edge cases.** DST transitions on staging; 1,000+ reservations per day;
restore from backup.
**Acceptance criteria.**
1. Every rule in `TRACEABILITY-MATRIX.md` has at least one passing test.
2. Day view < 1 s (p95) at 1,000 reservations; `availability/month` < 300 ms
   (p95).
3. Restore from backup and rollback of the last release have been
   **demonstrably executed**.
4. Every item in `PRODUCTION-READINESS.md` is PASS or explicitly accepted as
   residual risk, with name and date.
**Automated tests.** Full regression, security, concurrency, performance, E2E
on Chrome, Edge, Firefox and Safari.
**Regression requirements.** Everything.
**Migration requirements.** Indexes, partitioning and retention jobs;
reversible.
**Rollback requirements.** Rollback of the last release and restore from
backup are demonstrably executed, not merely described.
**GitHub issue / Branch / PR.** `feature/B26-production-readiness` ·
`[B26] Hardening, performance, regression and production readiness`.
**CI requirements.** `full-regression`, `security`, `performance`, `e2e-all`.
**Codex review instructions.** Check that no acceptance criterion is "done"
without evidence.
**Required evidence.** Full validation report: regression, security,
concurrency, performance, browsers, DST, restore.
**Deliverables.** Go/no-go document and release.

**Definition of Done.** As B01, with tag `v1.0.0`.

**Integration gate G5** follows directly after this block: see
`../engineering/INTEGRATION-GATES.md`. This is the full system validation
before go-live.

> **STOP.** Finish this round completely: push everything to GitHub, open or
> update the Pull Request, wait for the required CI checks and run the
> automated Codex review loop until no BLOCKER, CRITICAL or unresolved MAJOR
> remains. Then request validation by the independent engineer. **Do not merge
> yourself** and do not start the next round before the engineer gives
> `APPROVED — MERGE AND RELEASE NEXT ROUND`.
