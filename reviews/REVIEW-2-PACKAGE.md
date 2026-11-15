# Human review #2 — Reservation engine: review package

Prepared by Claude Code on 2026-11-15 for the reviewer of human review #2
(`../docs/engineering/HUMAN-REVIEWS.md` § How a review runs, step 1). This is
evidence and pointers, not a verdict: the reviewer writes the outcome in
the review record `REVIEW-<n>.md` with n = 2 (template `_TEMPLATE-REVIEW-N.md`). No block of phase 3
(block B17 onwards) starts before that outcome is `APPROVED`.

- **Phase and blocks:** phase 2 — block B08 (#13), block B09 (#14), block
  B10 (#15), block B11 (#16), block B12 (#17), block B13 (#18), block B14
  (#19) and block B15 (#20).
- **Repository state:** `main` at `df3772a`.
- **Reviewer:** not yet named (`../docs/review/OWNERSHIP.md`; register DR-22).
  Review #1 was done by the product owner. This phase holds the capacity,
  concurrency and public booking code, so a security reviewer is advised for
  checks 7–9.

## How the evidence was produced

GitHub Actions is still paused (register DR-38): no phase 2 block has a CI
run. The merge gate was `npm run ci:local` on the build machine (macOS, Node
26.13.1, PostgreSQL 16.15, no Docker). The test commands and counts per block
are in `../DEVELOPMENT-STATUS.md` § Blocks. **Never run anywhere:** the Docker
images (CI job `images`), the gitleaks secret scan, the Testcontainers path of
the database tests (local runs use `TEST_DATABASE_ADMIN_URL`), and
`docker compose up`.

### Clean checkout of `main` at `df3772a`

A fresh clone, with the documented commands only:

| Step | Command | Result |
|---|---|---|
| install | `npm ci` | 772 packages, exit 0 |
| browsers | `npx playwright install chromium` | exit 0 |
| verify | `npm run verify` | lint, `db:check` (19 migrations), `tenancy:check` (44 tables), typecheck, script tests, unit tests (web 64, api 214, backend 41, observability 18, contracts 13, worker 1) — exit 0 |
| build | `npm run build` | exit 0 |
| all suites | `npm run test:all` with `TEST_DATABASE_ADMIN_URL` | 9 passed, 0 failed, 0 not applicable: unit, integration (282), contract (25), concurrency (16), security (115), tenant-isolation (52), migration (5), performance (11), e2e (10; 2 screenshot tests skipped) — exit 0 |

Not run in this check: `docker compose up` and `npm run dev` with the compose
services (no Docker on the build machine).

## Review #2 additions (`HUMAN-REVIEWS.md`)

| Check | Evidence | Claude Code's notes (not a verdict) |
|---|---|---|
| **No double booking under parallel requests** | concurrency suite: `apps/api/test/capacity/capacity.concurrency.test.ts` (8 races: last table, combination against its own tables, zone and service caps, holds against bookings, holds and zone bookings without a table), `test/reservations/reservations.concurrency.test.ts` (5: changes, restore, reopening a visit, a double-submitted request), `test/reservations-api/reservation-api.concurrency.test.ts` (3, over HTTP: the last table → one `201`, one `409 CAPACITY_CHANGED`; 8 public bookings for 4 places → exactly 4; one Idempotency-Key sent twice at once → one reservation) | Every race runs many writers at once on real PostgreSQL. The last line of defence is the exclusion constraint on table occupancy (`btree_gist`); the capacity lock serialises the zone and service caps per location and service day. The suite never sees a deadlock or a raw database error. |
| **Holds expire and release** | `test/capacity/capacity.integration.test.ts` ("a hold claims the table for 10 minutes…", "an expired hold no longer counts, and consuming it fails with HOLD_EXPIRED; the job records the release"); `test/capacity/capacity.concurrency.test.ts` (holds race); public route: `test/reservations-api/public-booking.integration.test.ts` (expired hold → `409 HOLD_EXPIRED` with fresh `offers`) | An expired hold stops counting the moment it expires (the check compares with the clock); the release job only records it. Hold duration 10 minutes (DR-04 / DR-60). |
| **DST (Amsterdam spring and autumn)** | one conversion: `packages/backend/src/time/time.ts` + `time.test.ts` (spring gap refused, autumn time twice: refused without a choice); `apps/api/src/modules/services/local-arrival.test.ts`; `test/services/services.integration.test.ts` ("on the spring Sunday a service 01:00–04:00 lasts two real hours", autumn three); `test/floor/floor.integration.test.ts`; `test/constraints/constraints.integration.test.ts` ("a non-existent or ambiguous arrival is refused, not guessed"); `test/capacity/capacity.integration.test.ts` (a reservation at 02:30 on 2026-03-29 → `nonexistent-local-time`); `availability-rules.test.ts` (no spring-gap time offered; the repeated autumn time offered twice) | **Gap:** no test books the *second* 02:30 on 2026-10-25 end to end through `POST /reservations` with `occurrence: 'second'`. The routes pass the occurrence to the same `resolveArrival` the tested layers use. The reviewer may ask for this test before approving. |
| **Floor Staff limits enforced by the server** | `apps/api/src/modules/authorization/grants.test.ts` ("Floor Staff may serve and read, and nothing that creates, changes or cancels", decision B3); `403` tests in `test/guests/guests.security.test.ts`, `test/services/services.security.test.ts`, `test/floor/floor.security.test.ts`, `test/capacity/capacity.security.test.ts` (no holds, no capacity settings), `test/reservations/reservations.security.test.ts`; over HTTP `test/reservations-api/reservation-api.integration.test.ts` ("floor staff may set the visit status, not create; out of scope is 404") | Permissions are checked in the reservation service itself, not only in route guards, so the worker and future routes inherit them. |

## Checklist with pointers

| # | Check | Where to look | Claude Code's notes (not a verdict) |
|---|---|---|---|
| 1 | Acceptance evidence | `../DEVELOPMENT-STATUS.md` § Blocks (B08–B15); block sections of `../docs/implementation/BUILD-PLAN.md`; test names cite their acceptance number | Evidence is local test output, not CI runs (DR-38). |
| 2 | Cross-block consistency | B12 capacity core used by B13 domain and B15 API; B14 availability uses the B11 engine; B15 guest linking uses the B08 matcher | **Finding for block B17:** the build plan says block B17 "consumes block B15" for everything except the waitlist, but block B15 has no routes for no-show, restore and confirming a request (the domain has them since block B13; logged in DR-67). Block B17 has to add them (contract first) or a short gap block does. Needs a decision before block B17. |
| 3 | Architecture drift | `../docs/architecture/ARCHITECTURE-CONSTITUTION.md`; ADR 0014, 0016 | No new ADR in phase 2. Structural additions, each recorded in the register: the global idempotency interceptor and the unscoped `public_request` table (DR-67); `SECURITY DEFINER` functions to resolve a public slug or manage token before a tenant is known (DR-67). |
| 4 | One implementation per rule | time: `packages/backend/src/time/time.ts`; service rules: `services/service-rules.ts`; online booking window: `services/booking-window.ts`; capacity: `constraints/constraint-engine.ts` + `capacity-rules.ts`; table-assignment writes: `assignments/assignment.service.ts` (guarded by a write-path test that also scans raw SQL and `packages/backend`); guest matching: `guests/guest-matcher.ts` (B15's `guest-linker.ts` calls it); reservation writes: `reservations/reservations.service.ts`; seat choice: `capacity.service.ts` `chooseSeat` | Review #1's watch point: the web still has its display-only business-date helper (`apps/web/src/lib/i18n/format.ts`); the server rule is `time.ts`. No screen of phase 2 uses the web helper for a decision. |
| 5 | Database | `db/migrations/` (19); `npm run db:check`; migration suite (up, all the way down, up); `scripts/check_tenancy.py` (44 tables) | Invariants in the database: occupancy exclusion constraint, status and visit consistency, deposit and no-show fee shape, manage token hash and expiry both or neither. The application role cannot delete reservations, assignments, holds or settings. Every migration is reversible. |
| 6 | API | `packages/contracts/openapi/openapi.json` (generated); `../docs/api/API-CONTRACT.md`; route scan `apps/api/src/modules/tenancy/route-scan.test.ts`; B15 contract tests `test/reservations-api/reservation-api.contract.test.ts` | Deltas against the v1.0 contract example are listed in DR-67 (10): the `ReservationResult` shape, no `service` object, no `conflicts` yet (block B17), `offers` on `HOLD_EXPIRED`, the added month route. |
| 7 | Security | security suite; `../docs/security/` | Phase 2 adds: permission per action for every module; the public routes' rate limits and captcha only on abuse signals (captcha is a test double until a provider is chosen, DR-67); manage tokens stored hashed and redacted from logs; no personal data in audit or logs (tested per module). Not run: gitleaks, image scan. |
| 8 | Tenant and HQ scope | tenant-isolation suite; row-level security on every tenant table (`test/tenancy/tenancy-schema.integration.test.ts`); jobs run inside a tenant context | Exceptions without a scope column, each listed with its reason in `scripts/check_tenancy.py`: the identity tables of phase 1 and `public_request` (B15). HQ screens arrive in block B22. |
| 9 | Concurrency | the whole concurrency suite (16 tests) | See the review #2 additions above. |
| 10 | Observability | JSON logs with correlation ids; audit events for every guest, service, floor, capacity and reservation change (actor, no personal data); job lines for hold release, auto-checkout, retention, idempotency purge | Metrics endpoint in block B32; error-monitoring vendor open (DR-08). |
| 11 | Performance | `../docs/engineering/PERFORMANCE-BUDGETS.md`; performance suite | Measured in the clean run, below. |
| 12 | Open items and debt | `../docs/decisions/DECISION-REGISTER.md`; lists below | — |

### Performance (clean run, local machine)

Budgets from `PERFORMANCE-BUDGETS.md` where it names one; the other limits
are the blocks' own acceptance criteria. Datasets: up to 150 tables and
1,000 reservations per month or day, 50,000 guests. One local run, no
network — a staging measurement follows in block B26.

| Operation | Budget (p95) | Measured (p95) | Test |
|---|---|---|---|
| `POST /reservations` (staff and public, lock, check, idempotency, audit) | 400 ms | 18.0 ms | `test/reservations-api/reservation-api.performance.test.ts` |
| `GET /availability` (one day, no cache) | 200 ms | 18.1 ms (cached 2.8 ms) | `test/availability/availability.performance.test.ts` |
| `GET /availability/month` (no cache) | 300 ms | 43.7 ms | same |
| Guest search, 50,000 guests | 300 ms | 25.5 ms | `test/guests/guests.performance.test.ts` |
| Capacity check (lock and reads included) | 50 ms | 18.6 ms | `test/capacity/capacity.performance.test.ts` |
| Feasible set, one reservation | 50 ms | 7.7 ms | `test/constraints/constraints.performance.test.ts` |
| Feasible sets, whole service (300 reservations) | 500 ms (block B11) | worst 111.0 ms | same |
| Reservation status change | 200 ms (block B13) | 14.3 ms | `test/reservations/reservations.performance.test.ts` |
| Services and operational day | 200 ms (block B09) | 4.6 ms | `test/services/services.performance.test.ts` |
| Floor | 100 ms (block B10) | 14.5 ms | `test/floor/floor.performance.test.ts` |

Not measured yet: the UI budgets (day view, "to be assigned" list, block B17),
table optimisation and import processing (later blocks).

## Open register items

**Waiting for the product owner's confirmation of an applied interpretation
from phase 2:** DR-53 (block B08), DR-55 (B09), DR-57 (B10), DR-59 (B11),
DR-67 (B15). From phase 1: DR-42, DR-43, DR-45, DR-47; and DR-20, DR-37.

**Needed before or in phase 3:**

| Item | Needed before | What |
|---|---|---|
| DR-67 gap | block B17 | routes for no-show, restore and confirming a request (see check 2) |
| DR-67 (a) | block B37 | the captcha provider, with an EU-processing check |
| DR-17 | block B27 | second factor for Guestit Admin and support accounts |
| DR-37 | block B27 | onboarding duplicate detection (confirm) |

**Switches that need written approval:** `IDEMPOTENCY_PURGE=on` (deletes
expired idempotency answers) and `RETENTION_GUEST_ANONYMISE=on` (DR-09 legal
review first). Both are off by default and only report.

**Later:** DR-22 (reviewer names, CODEOWNERS), DR-07 (staging and registry),
DR-08 (error monitoring), DR-09 (legal review), DR-02, DR-03, DR-05, DR-06,
DR-23, DR-24, DR-25; deferred DR-12, DR-13, DR-14.

## Known technical debt and gaps

1. CI paused (DR-38): no CI run since block B03; the Docker images, gitleaks
   and the Testcontainers path never ran.
2. No end-to-end test books the second autumn occurrence through the API
   (see the DST row above).
3. The reservation API lacks no-show, restore and confirm-request routes, and
   GET has no conflicts yet (block B17; DR-67).
4. The captcha is a test double; production binds a verifier that accepts
   nothing, so a request that triggers the abuse signals is refused until a
   provider is chosen (DR-67).
5. Reservation contact details without a linked guest profile are not yet
   covered by retention (block B28; DR-67).
6. Local development may connect as a PostgreSQL superuser, which bypasses
   row-level security (`.env.example`); tests use an application login.
7. Metrics endpoint and queue alerting: block B32.
8. Review #1 debt still open: web fonts not self-hosted (DR-51 (8)); trusted
   devices cannot be listed or revoked in the UI yet (block B22); moderate,
   dev-only `npm audit` advisories.
