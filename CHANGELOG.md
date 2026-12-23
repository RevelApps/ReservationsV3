# Changelog

Documentation versions until production code exists; then semantic versions
per release (`v1.0.0` is tagged in block B26).

## [Unreleased]

### Added

- Staff without the location's settings see no Management and no advanced
  options, also on a new booking, and the server refuses them as well (DR-202).
- The simple reservation panel and the waiting guests on the day (DR-202): staff
  see the facts, the remark and one next step; the full editor is behind
  "Advanced" for who may change the location's settings. A floating
  button on the day appears when a request or a waiting-list guest waits for
  an answer, and accepts them at once. The legend below the planner is gone.
  Accepting an online large party that does not fit in its zone takes the best
  free table of the whole location, and the waiting guests unfold from the
  button as the website widget does.
- Block B15 — reservation API and public booking API: staff routes to list,
  create, read, change (version-checked), cancel and set the visit of a
  reservation; public routes per location slug for the booking facts,
  availability, holds and bookings, where the server chooses the table and a
  large party books a request; guest self-service through a hashed manage link
  (view, free cancellation up to `cancelHours` before arrival, default 24).
  Every mutation's answer is stored and replayed per Idempotency-Key for 24
  hours. Public routes are rate limited per IP and per location and ask for a
  captcha only on abuse signals (test double; provider before block B37). The
  booker's contact, a note and tags live on the reservation; a guest profile is
  linked only on a clean match. A guest merge now moves the guest's
  reservations and its undo moves them back (DR-64). Expired idempotency
  answers are purged only with `IDEMPOTENCY_PURGE=on`. Register DR-64 and
  DR-66 resolved, DR-67 to confirm.
- Block B14 — availability: the bookable times of a date and the day status of
  a month (bookable, closed, full, outside) per party size and channel, from
  the same constraint engine the write path uses, with requests and live holds
  counted as taken; large online parties see request times; stays shortened to
  fit within the stay rules. Indicative by contract, never a confirmation.
  A cache answers only while nothing that shapes capacity changed. The online
  lead time and horizon are new reservation settings (defaults 60 minutes and
  90 days), enforced online in availability and when a guest books. Month query
  with 1,000 reservations p95 51.5 ms (budget 300), day query 22.9 ms (budget
  200) (registers DR-65, DR-66).
- Block B13 — the reservation domain: booking status (confirmed, request,
  cancelled, no-show) and visit status (expected, arrived, seated, done) as
  two axes with a strict status machine; changes with optimistic locking that
  re-run the full capacity check and move the table only through the
  assignment service; cancelling and no-shows free the table at once (no-show
  fee per guest recorded, never charged); restoring a cancellation or no-show
  after a full check; large online parties stored as requests with a zone and
  no table; a guest leaving early frees the table from then plus turn time;
  deposit-ready fields (required or waived, nothing charged); the guest link;
  the auto-checkout job now checks guests out. Permissions per action are
  enforced in the domain: Floor Staff set the visit status and nothing else.
  A status change p95 10.7 ms (budget 200 ms) (registers DR-61, DR-62, DR-63).
- Block B12 — capacity, concurrency and holds: the service limit (own,
  unlimited, or the location's limit for `inherit` services), arrival pacing
  per slot or per weekday window, and zone capacity with and without a table
  (the overbooking margin only for bookings without a table, behind a master
  switch) are now part of the one constraint engine. Every capacity write
  locks the services its stay touches in a fixed order, reads the live
  bookings under that lock and lets a database exclusion constraint on each
  physical table have the last word; requests and live holds count. Holds of
  10 minutes by default (`POST/DELETE /holds`), consumed in the same
  transaction as the reservation, stop counting when they expire; a job
  records the release every minute. New per-location capacity settings
  (`GET/PUT /capacity-settings`), all limits off by default. The reservation
  core and table assignments exist in the database; block B13 adds the
  reservation API. Proven with real parallel transactions; the full check
  p95 19.8 ms (budget 50 ms) (registers DR-04, DR-21, DR-60, DR-61).
- Block B11 — the constraint engine: one deterministic answer to which
  tables and combinations are valid for a reservation, with the reasons for
  every seat it discards. It covers seats, minimum party (hard online, a
  warning for staff), defined combinations only, archived tables and zones,
  online-bookable seats, opening hours and channel windows, wheelchair
  access, blocks, duration and turn time. Engine and validation are proven
  to agree over 400 generated situations. One reservation p95 5.4 ms (budget
  50 ms); a whole service of 300 reservations 94 ms (budget 500 ms)
  (registers DR-58, DR-59).
- Block B10 — the floor: zones (with the overbooking margin, whole 0–30%,
  set only with `capacity.modify`), tables (shape, seats, minimum party,
  online bookable, not proposed automatically, attributes window, wheelchair
  and quiet), combinations linked only through their table list and kept in
  one zone by the database, and table blocks given in local time (ADR 0016)
  that never overlap and never move a reservation. Archive instead of delete,
  and a hard delete that is refused while anything refers to the object.
  `GET /floor` gives the floor model in one call (p95 13.9 ms; budget 100 ms)
  (registers DR-56, DR-57).
- Block B09 — services and time model: week services with a stable id, an
  explicit capacity mode and a window per channel (online, counter) clamped
  to the service. Date exceptions (close, or amend per service) win over the
  week policy. A service past midnight keeps its business date; inactive and
  archived services are separate, and nothing is deleted. The one local↔UTC
  conversion (ADR 0016) refuses non-existent times and lists both readings
  of an ambiguous one (`422 ambiguous-local-time` with `options`). Stay
  duration and turn time per party size, weekday and time window (SVC-007).
  `GET /operational-day` gives local times and UTC instants per location
  zone (p95 3.9 ms; budget 200 ms). The auto-checkout base and the
  `services.auto-checkout` job (registers DR-54, DR-55).
- Block B08 — guest domain: organisation-wide guests (HQ-005) with the
  email unique per organisation and E.164 phone numbers that may be shared
  (more than 3 live guests = shared; register DR-26); one matching service
  that links but never merges and turns conflicting evidence into a conflict;
  merge with a reason, version-checked, and its undo from the audit record;
  consent and opt-out as append-only events with a derived state;
  a data-subject export of one guest; guest search (p95 16.7 ms at 50,000
  guests); the `guest.retention` job, which reports only until anonymisation
  is switched on after the legal review (registers DR-09, DR-52, DR-53).
- Block B01 — platform setup: npm-workspaces monorepo (`apps/api`,
  `apps/worker`, `apps/web`, `packages/contracts`, `db/`), Docker Compose for
  local services, `GET /health` and `GET /health/ready`, the dbmate bootstrap
  migration, the bilingual placeholder pages (staff and public entry points),
  the suite runner, and the pinned toolchain (`docs/engineering/TOOLCHAIN.md`).
- Suite activation: a CI suite is required once its activating block starts
  (`scripts/test-suite-activation.json`); empty suites of blocks not started
  are reported as not applicable (`docs/testing/TEST-STRATEGY.md`). CI
  installs Playwright Chromium before Playwright suites.
- Block B05 — staff identity: email and password sign-in (Argon2id; one
  answer for an unknown address and a wrong password; 5 failures per account
  in 15 minutes lock it with a growing delay and queue an email; per-IP and
  global limits), server-side sessions (`__Host-` cookies; 7 days idle,
  30 days absolute; rotation; CSRF token on every change; central
  revocation), step-up for sensitive actions (10 minutes), personal PINs on
  trusted devices (5 wrong PINs disable PIN switching on that device until a
  password sign-in), password reset (single use, 30 minutes, revokes every
  session) and change, email verification, `GET /me`; the minimal audit
  tables and the email outbox; the demo staff user in `db:seed`. Memberships,
  invitations and permissions follow in block B06 (registers DR-39 to DR-43).
  The api image keeps optional dependencies (the native Argon2 binary) and
  checks at build time that it loads.
- Block B06 — authorization: the permission catalogue and the eight standard
  roles of the matrix in the database (with `location.read`, DR-36), custom
  organisation roles modelled (routes in B22, DR-44), memberships with
  row-level security, permissions checked from the database on every request
  (401 / 403 / 404; revocation applies at once), organisation administrators
  across all their locations, the location list filtered by scope,
  invitations (`POST /orgs/:o/users/invite`, `POST /auth/invitations/accept`;
  single use, 7 days), revoking (`DELETE /memberships/:id`, ending the
  person's sessions in that organisation), the role ceiling (DR-46) and the
  last-administrator rule (DR-47); `GET /me` lists memberships and effective
  permissions; onboarding invites the owner as organisation administrator;
  PIN switching and device trust use real memberships (registers DR-44 to DR-47).
- Block B07 — audit foundation and background jobs: `audit_event` partitioned
  by month (partitions kept ahead by a daily job; no change, delete or
  partition access for the application role), audit search
  `GET /orgs/:o/audit` scoped to the caller's locations, audit events for
  onboarding and location changes, pg-boss in its own schema through a dbmate
  migration (no runtime migrations or DDL), transactional enqueue, retries
  with backoff, dead-letter queues with an alert, the worker delivering the
  email outbox over SMTP (reset, lock and invitation emails in Dutch and
  English; tokens minted at sending), and the retention framework (configured
  periods, a daily report, no deletion). Shared api/worker code moves to
  `packages/backend` (registers DR-48, DR-49).
- Block B16 — frontend shell, sign-in screens and Dutch/English: sign-in,
  forgot and reset password and accept invitation (links with the token in
  the URL fragment), PIN switching on a trusted device, inline step-up, the
  location picker (only the user's own locations), the workspace shell (side
  navigation, location switch, language, user menu), the empty day view in
  the location's time zone and the account page (language, PIN, password,
  sessions, trust this device); `PUT /auth/locale` stores the user's language
  (DR-50); the API client with CSRF, `Idempotency-Key`, session-end and
  conflict handling; design tokens from the validated design-system document
  (DR-27); component, unit and Playwright end-to-end tests against the real
  api; screenshots in Dutch and English for review (DR-28).
- GitHub Actions paused (register DR-38): every workflow job runs only when
  the repository variable `CI_ENABLED` is `true`; `npm run ci:local` runs the
  CI jobs on the developer machine and is the merge gate meanwhile.
- Block B04 — tenancy: `organisation` and `location` (platform-unique public
  slug, mandatory IANA time zone, archive-only) with row-level security; the
  request context and access guard (every route declares its access rule;
  401/403/404; Idempotency-Key required on mutations) behind a fail-closed
  identity and permission seam until blocks B05/B06; the scoped repository
  base; the location routes; the one onboarding service with duplicate
  detection; the job-scope guard in the worker; the uniform error envelope;
  the demo seed; `npm run tenancy:check`; UUID v7 and `updated_at` helpers.
- Block B03 — database foundation: extensions `btree_gist` and `citext`, the
  application role `guestit_app` (no DDL) beside the migration role, the
  row-level-security context helpers, the Kysely instance and the
  `withTenantContext` transaction helper, one isolated test database per test
  file (Testcontainers, or a disposable server), the static migration check
  (`npm run db:check`) and a full down-and-up migration run in CI. The api
  and worker images also copy workspace-level `node_modules`, so a dependency
  npm nests under a workspace cannot go missing from an image.
- Block B02 — CI/CD, quality gates and observability baseline: JSON logs with
  a correlation id on every line, `X-Request-Id` on every API response, the
  redaction list and the error-reporting port (`packages/observability`);
  images for web, api and worker from the root `Dockerfile`, built and
  smoke-tested in CI and tagged with the commit SHA; new PR checks
  `contract-diff`, `migrations`, `security-scan` and `images`; the staging
  pipeline with its deploy job switched off (DR-07, DR-34).
- Phase 0 plan approved (`docs/implementation/PHASE-0-PLAN.md`).

## [v2.0] — 2026-11-11 — standalone application, approved decisions (handover-002)

### Changed
- **Standalone application** with its own backend, database, frontend and staff
  sign-in (ADR 0013 supersedes ADR 0001). The assumption of an existing Guestit
  backend to inspect is removed; block B01 now sets up the new platform.
- **Technology fixed** (ADR 0014): Node.js + TypeScript with NestJS, pg-boss
  worker, PostgreSQL with Kysely and dbmate, Zod contracts with OpenAPI, React +
  Vite + TypeScript with TanStack Query, Vitest, Supertest, Testcontainers,
  Playwright, Docker and GitHub Actions, EU hosting.
- **The third-party .NET system** is treated only as an external, inbound data
  source behind one adapter (ADR 0015, block B34); nothing is assumed about its
  interface (register DR-02).
- **39 approved decisions** (master v1.1) applied throughout: password sign-in
  with PIN quick switch, Floor Staff role, time model with DST rules (ADR 0016),
  holds, trial lifecycle, retention, attachments, Booking Experiences, POS
  walk-ins only, Google phase 1, email on and SMS off by default, Dutch and
  English everywhere.
- **Build plan v2.0**: 37 blocks (B01–B26 kept, B27–B37 new) in six phases with
  five human reviews; every block has objective, features, prerequisites,
  modules, database changes, endpoints, screens, business logic, tests,
  acceptance criteria and Definition of Done.
- **Review process** (decision B21): tests, lint and types every block; five
  human reviews; explicit approval for high-risk blocks; automated review
  optional (DR-16). Integration gates G1–G5 retired.
- FEAT-001 superseded; FEAT-002 to FEAT-009 approved, each with a v2.0 decision
  update on top.

### Added
- `GUESTIT-IMPLEMENTATION-MASTER.md` v1.1 (as-received copy archived),
  `docs/decisions/DECISION-REGISTER.md` (DR-01 to DR-26), ADRs 0013–0016,
  `docs/integrations/EXTERNAL-RESTAURANT-DATA.md`,
  `docs/operations/DEPLOYMENT-AND-OPERATIONS.md`,
  `docs/engineering/HUMAN-REVIEWS.md`, `FINAL-HANDOVER.md`,
  `DEVELOPMENT-STATUS.md`, `prototype/README-EN.md`, the documentation website
  `index.html` and its generator.

### Fixed
- DEF-001 (missing prototype reading guide), DEF-005 (check count), DEF-006
  (gate dated twice, now obsolete), DEF-007 (review-loop scripts that would
  fail at runtime), DEF-008 (the prototype's package check expected the
  archived handover report).

### Archived
- The version 1.0 handover report, backend compatibility review, integration
  gates and manifest, now in `archive/v1.0/`.

## [v1.0 handover addendum] — English handover and operating model (before 2026-11-11)

### Changed — language and scope
- The complete handover is now in **English**. The prototype and its test
  suite remain in Dutch as evidence; `prototype/README-EN.md` explains how to
  read them, lists the recurring Dutch terms, and documents why a mechanical
  translation of the prototype was attempted and rejected (name collisions,
  string-keyed property access, and 1,230 assertions on exact Dutch copy).
- Prototype round 12 moved unchanged to `archive/prototype-round12/` with an
  English note: superseded evidence, nobody runs it.
- The documentation states explicitly that **Claude Code builds both the
  backend and the frontend**: database, API, services, the staff application
  and the public booking widget. Every build block names its layer, and the
  validator checks that.
- The three roles are stated up front in `README.md`, `START-HERE.md` and the
  Engineering Standard: **Claude Code implements, Codex is quality control,
  GitHub is the system of record**, and humans approve.
- The validator gained language checks: documentation, workflows and scripts
  must all be in English (135 checks in total).
- `codex-review.yml` now documents both review provider routes; the invented
  `CODEX_API_KEY` placeholder is gone.

### Changed — operating model
- The quality loop is **automated inside the round**: once CI is green an
  independent Codex review runs (three iterations maximum) and Claude Code
  processes the findings itself.
- **Human validation moved to the end of the round.** An independent engineer
  validates the finished result and gives
  `APPROVED — MERGE AND RELEASE NEXT ROUND`; only then is it merged.
- Claude Code never merges its own PR and never starts the next round.
- A round is by default one build block; the Product Owner may bundle two or
  three low-risk blocks, never around capacity, authorization, isolation,
  identity, import or migrations, and never across an integration gate.

## [v1.0-ai-native] — specification frozen for implementation

### Added
- **Guestit AI-Native Engineering Standard v1.0**
  (`docs/engineering/GUESTIT-AI-NATIVE-ENGINEERING-STANDARD.md`): the
  operating model for every Guestit system, with Reservations as the pilot.
- **Architecture Constitution** (14 testable rules) and **seven ADRs** with
  context, alternatives and consequences (`docs/adr/`).
- Engineering standards: observability, performance budgets (9 measurable),
  migration standard, feature flags and **five integration gates** (G1–G5).
- The review loop (`docs/engineering/REVIEW-LOOP.md`), engineer validation
  (`docs/review/ENGINEER-VALIDATION.md`), the `codex-review.yml` workflow and
  the loop scripts.
- All 26 blocks carry a Definition of Ready, a Definition of Done,
  observability, performance, migration and rollback requirements, required
  evidence and architecture references.
- Validator with machine-readable output (`build/validation-report.json` and
  JUnit XML), wired into CI.
- `archive/` for historical, non-normative material.

### Changed
- Documentation restructured into `docs/<topic>/` without numbered file names;
  the RC2 sub-blocks and extra blocks were redistributed across exactly 26
  blocks.
- RC2 findings resolved: build order without forward references, version-safe
  import rollback, stricter guest identity rules, a shared lock domain for
  overlapping services, a single source for table assignment, atomic
  application of optimizer plans, semantic validation of AI mappings, and
  evidence obligations (commits, PR, tests) in the review process.
- Traceability runs through branch, commits, approval, merge commit and
  release; integration gates have their own record.

### Removed
- The numbered RC2 document copies and that round's separate audit and check
  reports; the current status lives in `archive/v1.0/FINAL-HANDOVER-REPORT.md`.
