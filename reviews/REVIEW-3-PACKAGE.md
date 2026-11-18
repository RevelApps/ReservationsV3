# Human review #3 — Guest flow: review package

Prepared by Claude Code on 2026-11-18 for the reviewer of human review #3
(`../docs/engineering/HUMAN-REVIEWS.md` § How a review runs, step 1). This is
evidence and pointers, not a verdict: the reviewer writes the outcome in the
review record `REVIEW-<n>.md` with n = 3 (template `_TEMPLATE-REVIEW-N.md`).
No block of phase 4 (block B19 onwards) starts before that outcome is
`APPROVED`.

- **Phase and blocks:** phase 3 — block B17 (#23), block B18 (#24), block B22
  in three parts (B22a #25, B22b #26 and its follow-up merge `16d9860`, B22c
  #28), block B37 (#29), block B29 (#30), block B27 in two parts (B27a #31,
  B27b #32) and block B28 in two parts (B28a #33, B28b #34).
- **Repository state:** `main` at `e7d7ad3`.
- **Reviewer:** not yet named (`../docs/review/OWNERSHIP.md`; register DR-22).
  Reviews #1 and #2 were done by the product owner. This phase opens the
  system to the internet (public booking, self-registration, the Guestit Admin
  console), so a security reviewer is advised for checks 7 and 8.

## How the evidence was produced

GitHub Actions is still paused (register DR-38): no phase 3 block has a CI
run. The merge gate was `npm run ci:local` on the build machine (macOS, Node
26.13.1, PostgreSQL 16, no Docker). The commands and counts per block are in
`../DEVELOPMENT-STATUS.md` § Blocks. **Never run anywhere:** the Docker images
(CI job `images`), the gitleaks secret scan, the Testcontainers path of the
database tests (local runs use `TEST_DATABASE_ADMIN_URL`), and
`docker compose up`. **Failing since block B28a and outside its scope:** the
`security-scan` job (`npm audit`), on a new advisory with an unchanged
lockfile (DR-82).

### Clean checkout of `main` at `e7d7ad3`

A fresh clone, with the documented commands only:

| Step | Command | Result |
|---|---|---|
| install | `npm ci` | exit 0 |
| browsers | `npx playwright install chromium` | exit 0 |
| verify | `npm run verify` | lint, `db:check` (29 migrations), `tenancy:check` (one organisation creation path; 60 tables), typecheck, script tests, unit tests (contracts 22, observability 18, backend 65, api 235, worker 1, web 219) — exit 0 |
| build | `npm run build` | exit 0 |
| all suites | `npm run test:all` with `TEST_DATABASE_ADMIN_URL` | 9 passed, 0 failed, 0 not applicable: unit, integration (433), contract (37), concurrency (20), security (144), tenant-isolation (69), migration (14), performance (19), e2e (58; 16 screenshot tests skipped) |

Not run in this check: `docker compose up` and `npm run dev` with the compose
services (no Docker on the build machine).

## Review #3 additions (`HUMAN-REVIEWS.md`)

| Check | Evidence | Claude Code's notes (not a verdict) |
|---|---|---|
| **The Playwright booking lifecycle in both languages** | `apps/web/e2e/public-booking.e2e.ts`: "a guest books in Dutch: confirmation e-mail in Dutch, manage link, free cancellation" and the same in English — the real api, worker and mail catcher: choose party, date and time (a hold), details, confirm, read the confirmation e-mail, open the manage link, cancel; plus a double click (one booking), an expired hold, a large-party request, a full date with sibling locations, the captcha path, 360 px by keyboard alone and an accessibility check. Staff side: `e2e/reservations.e2e.ts` (day and service views, the autumn occurrence, Floor Staff limits, waitlist, every screen in English, 1,000 reservations interactive within 1 s), `e2e/assignments.e2e.ts`, `e2e/notifications.e2e.ts`, `e2e/reservation-types.e2e.ts` (a guest picks a type; English at 390 px), `e2e/trial-lifecycle.e2e.ts` (the closed booking page in English at 390 px) | The guest lifecycle (book → e-mail → manage → cancel) runs end to end in both languages. Staff status changes (arrive, seat, leave, no-show) are covered by `reservations.e2e.ts` and the API suites, not by one test that starts at the public page and ends at check-out. |
| **Notification failure never touches a booking** | `apps/api/test/notifications/notifications.integration.test.ts`: "a failing provider — leaves the reservation confirmed, records the attempt, and fails after the last retry; the log shows it"; "a change that rolls back leaves no message and no job"; "is queued in the transaction of the booking". Design: the planner in `packages/backend/src/notifications/` writes the notification row and its job inside the booking's transaction; sending is a separate worker job that only updates the notification row | Account and trial e-mails (`email_outbox`, `EmailDelivery`) follow the same rule: written in the transaction of the change, delivered later, a failure never rolls the change back. |
| **Trial transitions with a controlled clock** | `packages/backend/src/trials/lifecycle.test.ts` (the pure state machine: days 10, 23, 30, 37, 127; catch-up after downtime; deletion notices only while deletion is on); `apps/api/test/onboarding/trial-lifecycle.integration.test.ts` (the sweep at days 10, 23, 30, 37, 127 and 200 against the real database: each notice once, read-only refusals, public booking closed, guest cancellation still open, nothing deleted while off, conversion restores everything; deletion with the switch on across every tenant table, the tombstone, the platform audit without personal data, another organisation untouched); `trial-lifecycle.security.test.ts`, `trial-lifecycle.tenant-isolation.test.ts` | The sweep runs at an injected instant while the api's clock stays put, so staff sessions stay valid across the 127 simulated days. Deletion is switched off in every environment (`TRIAL_DELETION`, DR-81 b) until the legal review (DR-09), written approval and block B30 (stored files, DR-83 interpretation 11). |

## Checklist with pointers

| # | Check | Where to look | Claude Code's notes (not a verdict) |
|---|---|---|---|
| 1 | Acceptance evidence | `../DEVELOPMENT-STATUS.md` § Blocks (B17, B18, B22, B37, B29, B27, B28); block sections of `../docs/implementation/BUILD-PLAN.md`; test names cite their acceptance number; screenshots under `../docs/implementation/screenshots/` | Evidence is local test output, not CI runs (DR-38). **B28 acceptance 4** ("removes the organisation's data … from object storage") is met only for the database: no tenant files exist before block B30, which must extend the deletion (DR-83 interpretation 11). Screenshot sign-off is still open for blocks B18, B22b, B22c, B28a and B28b. |
| 2 | Cross-block consistency | B17 screens on the B15 API (plus the routes added in B17 after review #2's finding 1); B18 assignment workflow on the B12 capacity core and the one assignment write path; B22b notifications planned inside B13/B15/B17 write transactions; B37 pages on the B15 public API; B29 types in the reservation write path and the public page; B28 provisioning through the B27 onboarding service | **Finding candidate:** a look-alike sign-up can ask an existing restaurant for access; its administrators are e-mailed to invite the person, but the staff app has no invitation screen (the API route of block B06 exists; DR-81 interpretation 11). To be placed in a block. **Note:** the public location has two closure signals — `publicBooking` (B37, always `open`) and `bookingClosed` (B28b); the page honours both. |
| 3 | Architecture drift | `../docs/architecture/ARCHITECTURE-CONSTITUTION.md`; ADR 0012 (public booking pages, accepted), ADR 0017 (public tenant provisioning) | **ADR 0017 is still `Proposed`** although B28a is merged; the reviewer may accept it with this review. Structural additions, each recorded: platform routes and the `decidePlatform` check (B27a, DR-79); `SECURITY DEFINER` functions for cross-tenant reads by the console, the sign-up and the trial sweep (DR-79, DR-81, DR-83); the global `registration` table (ADR 0017); the read-only port `TrialStatus` in the access guard (DR-83). |
| 4 | One implementation per rule | capacity: `constraints/constraint-engine.ts`; time: `packages/backend/src/time/time.ts`; guest matching: `guests/guest-matcher.ts`; table-assignment writes: `assignments/assignment.service.ts` (write-path test); onboarding: `onboarding/onboarding.service.ts` (admin console and self-registration both call it; `npm run tenancy:check`); permission checks: the access guard and `authorization/grants.ts`; reservation writes: `reservations/reservations.service.ts` | **Question for the reviewer:** CLAUDE.md says notification sending exists once. Guest messages go through `NotificationSender` (B22b, `notification` table), account and trial e-mails through `EmailDelivery` (B05/B07, `email_outbox`); both use the one `MailTransport`. DR-40 foresaw B22 "adding the provider" to the outbox path, not a second sender; no register entry records the split. Accept as two queues on one transport, or ask for a merge. The web repeats two permission subsets for display only (`lib/session/permissions.ts`: HQ reservation writes, and the read-only keep-list); the server decides. |
| 5 | Database | `db/migrations/` (29); `npm run db:check`; migration suite (up, all the way down, up); `scripts/check_tenancy.py` | Every phase 3 migration is reversible. New global (unscoped) tables, each listed with its reason: `registration` (B28a). `email_outbox` gained `registration_id` (B28a) and `organisation_id` (B28b). The application role cannot delete reservations, assignments, settings, trial rows or registrations; only `SECURITY DEFINER` functions delete, each behind its switch. |
| 6 | API | `packages/contracts/openapi/openapi.json` (generated; `contract-diff` job); `../docs/api/API-CONTRACT.md`; route scan `apps/api/src/modules/tenancy/route-scan.test.ts` (every route has an access rule; the public routes, platform routes and step-up routes are pinned) | Phase 3 additions are additive. The onboarding and auth routes take no `Idempotency-Key` (DR-42, DR-81 interpretation 8). |
| 7 | Security | security suite; `../docs/security/` | Phase 3 adds: public booking abuse limits and a captcha only on signals (a test double until a provider is chosen — DR-67 a, DR-77; must be decided before the public pages go live); sign-up without enumeration, links stored hashed, provisioning limits per IP (B28a); support access with a reason and an end time, audited (B27a); POS records without credentials (B27b); the export with step-up and no secret columns (B28b); read-only enforced by the server. **Not run:** gitleaks, image scan. **Failing:** `npm audit` on GHSA-fc5q-39xc-vjpf (picomatch, through test and build tooling; DR-82). |
| 8 | Tenant and HQ scope | tenant-isolation suite; row-level security on every tenant table (`test/tenancy/tenancy-schema.integration.test.ts`); jobs run in a tenant context (`withTenantContext`) | HQ reaches every location of its organisation; a reservation write through HQ also needs `reservation.group_manage` (DR-75 a). The console reads across tenants only through narrow `SECURITY DEFINER` functions; support works inside a tenant only during a live, audited grant. The trial sweep reads the running trials across tenants (ids and dates only) and changes each in its own tenant context; deletion is per organisation and refuses any organisation not due. |
| 9 | Concurrency | the whole concurrency suite | B18 adds assignment races (lock against re-seat, finalise); no new race class in B22–B28. The trial sweep locks each trial row; a conversion and a sweep on the same row serialise. |
| 10 | Observability | JSON logs with correlation ids; audit events (actor, no personal data) for every change of phase 3: reservation workflow, assignments, settings, notification texts, HQ actions, types, console actions, support access, sign-up (platform audit), trial transitions and notices, the export | The notification log is visible to staff (B22b). The trial sweep logs one line per run and, per deletion-due organisation, the counts it would delete (every hour while deletion is off — noisy but harmless). Metrics endpoint in block B32; error-monitoring vendor open (DR-08). |
| 11 | Performance | `../docs/engineering/PERFORMANCE-BUDGETS.md`; performance suite; `e2e/reservations.e2e.ts` (day view) | Measured in the clean run, below. |
| 12 | Open items and debt | `../docs/decisions/DECISION-REGISTER.md`; lists below | — |

### Performance (clean run, local machine)

Budgets from `PERFORMANCE-BUDGETS.md` where it names one; the other limits
are the blocks' own acceptance criteria. One local run of the performance
suite in the clean clone (the p95 lines the tests print), no network — a
staging measurement follows in block B26.

| Operation | Budget (p95) | Measured (p95) | Test |
|---|---|---|---|
| `POST /reservations` (staff and public, lock, check, idempotency, audit) | 400 ms | 48.3 ms | `test/reservations-api/reservation-api.performance.test.ts` |
| `GET /availability` (one day, no cache) | 200 ms | 30.9 ms (cached 3.8 ms) | `test/availability/availability.performance.test.ts` |
| `GET /availability/month` (no cache) | 300 ms | 52.8 ms | same |
| Guest search, 50,000 guests | 300 ms | 44.2 ms | `test/guests/guests.performance.test.ts` |
| Capacity check (lock and reads included) | 50 ms | 24.7 ms | `test/capacity/capacity.performance.test.ts` |
| Feasible set, one reservation | 50 ms | 14.1 ms | `test/constraints/constraints.performance.test.ts` |
| Feasible sets, whole service | 500 ms (block B11) | worst 111.5 ms | same |
| Reservation status change | 200 ms (block B13) | 26.2 ms | `test/reservations/reservations.performance.test.ts` (times out at Vitest's 5 s under a heavily loaded `ci:local`; see the debt list) |
| Operational day | 200 ms (block B09) | 9.0 ms | `test/services/services.performance.test.ts` |
| Floor | 100 ms (block B10) | 15.3 ms | `test/floor/floor.performance.test.ts` |
| Assigning a table | 300 ms (block B18) | 26.3 ms | `test/assignments/assignments.performance.test.ts` |
| "To be assigned" work list, 1,000 reservations (API) | 800 ms | worst 31.4 ms | same |
| Settings, offers, phases, attributes (HQ and location) | 300 ms (block B22a) | 7.9–17.0 ms | `test/settings/settings.performance.test.ts` |
| Day view with 1,000 reservations (UI) | 1 s to interactive | passes the 1 s assertion (no number printed) | `e2e/reservations.e2e.ts` |

Not measured yet: table optimisation and import processing (later blocks).

## Open register items

**Waiting for the product owner's confirmation of an applied interpretation
from phase 3:** DR-71 (block B18), DR-79 (B27), DR-81 and ADR 0017 (B28a),
DR-83 (B28b). Earlier phases: DR-42, DR-43, DR-45, DR-47, DR-53, DR-55,
DR-57, DR-59, DR-67, DR-20, DR-37.

**Unresolved:** DR-82 (the `npm audit` advisory; decide: wait for a fixed
release or record a time-limited exception); DR-01 (cross-location booking —
B22c and B37 built separate location pages with sibling links, no unified
search); DR-11 (trial conversion process; conversion stays manual).

**Needed before going live (not before phase 4):** the captcha provider
(DR-67 a, DR-77); control of `reserve.guestit.com` (DR-05); the e-mail and SMS
providers (DR-06); the legal review before any retention or trial deletion is
switched on (DR-09); managed PostgreSQL and object storage (DR-07, DR-08);
the external security test (DR-25).

**Needed for phase 4:** object storage and the malware scanner for
attachments (DR-08, block B30 — which must also extend the trial deletion);
how a shown experience is counted (DR-19, block B32); reward scope (DR-20).

## Known debt and gaps

- **No staff invitation screen** (DR-81 interpretation 11): access requests
  from look-alike sign-ups e-mail administrators who can only invite through
  the API.
- **Guest profile screens** (GUEST-001 to GUEST-004) are not built; they get
  their own block with their own acceptance criteria (DR-69).
- **Fragile performance test:** the status-change test of block B12 hits Vitest's
  default 5 s timeout when the machine is heavily loaded during `ci:local`,
  although its p95 stays within budget; it passes alone. Proposed: an explicit
  test timeout (not done; it would change a test outside the block).
- **The organisation export is built in memory** (B28b); fine for restaurant
  sizes, to be streamed if an organisation grows very large.
- **Two closure fields** on the public location (`publicBooking`,
  `bookingClosed`); merging them would change the public contract.
- **Two e-mail delivery paths** on one transport (see check 4).
- **Screenshot sign-off** open for blocks B18, B22b, B22c, B28a and B28b.

## What the reviewer is asked to decide

1. The verdict: `APPROVED`, `CHANGES REQUESTED` or `BLOCKED`.
2. Whether the two e-mail delivery paths are accepted (check 4).
3. Whether the missing staff invitation screen must come before phase 4 or
   gets its own later block.
4. ADR 0017 (accept or change) and DR-81, DR-83 (confirm or correct).
5. DR-82: wait for a fix, or a time-limited audit exception.
