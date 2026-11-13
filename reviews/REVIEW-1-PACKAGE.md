# Human review #1 — Foundation: review package

Prepared by Claude Code on 2026-11-13 for the reviewer of human review #1
(`../docs/engineering/HUMAN-REVIEWS.md` § How a review runs, step 1). This is
evidence and pointers, not a verdict: the reviewer writes the outcome in
the review record `REVIEW-<n>.md` with n = 1 (template `_TEMPLATE-REVIEW-N.md`). No block of phase 2 starts
before that outcome is `APPROVED`.

- **Phase and blocks:** phase 1 — blocks B01 (#1, #2), B02 (#3), B03 (#4),
  B04 (#5), B05 (#7), B06 (#8), B07 (#9) and block B16 (#10); CI pause #6.
- **Repository state:** `main` at `a90fd52`.
- **Reviewer:** not yet named (`../docs/review/OWNERSHIP.md`; register DR-22).
  The checklist touches sign-in, authorization and isolation, so the security
  reviewer is needed too.

## How the evidence was produced

GitHub Actions has been paused since block B04 (register DR-38): none of the
merged blocks after B03 has a CI run. The merge gate was `npm run ci:local` on
the build machine (macOS, Node 26.13.1, PostgreSQL 16.15, no Docker). Per
block the test commands and their counts are in `../DEVELOPMENT-STATUS.md`
§ Blocks. **Never run anywhere:** the Docker images (CI job `images`), the
gitleaks secret scan, the Testcontainers path of the database tests (the
local runs use `TEST_DATABASE_ADMIN_URL`), and `docker compose up`. A
Docker-free image simulation started the api and worker for blocks B03–B16.

### Clean checkout (review-specific addition)

A fresh clone of `main` at `a90fd52`, with the documented commands only:

| Step | Command | Result |
|---|---|---|
| install | `npm ci` | 771 packages, exit 0 |
| browsers | `npx playwright install chromium` | exit 0 |
| verify | `npm run verify` | lint, `db:check`, `tenancy:check`, typecheck, script tests, unit tests (web 64, api 81, backend 28, observability 18, contracts 11, worker 1) — exit 0 |
| build | `npm run build` | exit 0 |
| all suites | `npm run test:all` with `TEST_DATABASE_ADMIN_URL` | unit, integration (115), contract (18), security (66), tenant-isolation (22), migration (5), e2e (10) passed; concurrency and performance not applicable yet — exit 0 |

Not run in this check: `docker compose up` and `npm run dev` with the compose
services (no Docker on the build machine).

## Checklist with pointers

| # | Check | Where to look | Claude Code's notes (not a verdict) |
|---|---|---|---|
| 1 | Acceptance evidence | `../DEVELOPMENT-STATUS.md` § Blocks; block sections of `../docs/implementation/BUILD-PLAN.md`; test files named per acceptance (for example `apps/api/test/audit/audit.tenant-isolation.test.ts` "acceptance 3", `apps/web/src/app/app.test.tsx` "acceptance 1/2/4") | Evidence is local test output, not CI runs (DR-38). B16 acceptance 7 (PIN switch and step-up without pop-ups) is covered end to end in `apps/web/e2e/staff.e2e.ts`. |
| 2 | Cross-block consistency | B04 fail-closed seams replaced in B05/B06 (DR-35, DR-39); B05 email outbox delivered by B07 (DR-40); B07 link paths used by B16 (DR-49, DR-50) | Seams are gone from production wiring; test-only stand-ins live under `apps/api/test/support/`. |
| 3 | Architecture drift | `../docs/architecture/ARCHITECTURE-CONSTITUTION.md`; ADR 0014 | One structural addition: `packages/backend` for code api and worker share (DR-49 (1), pending confirmation). |
| 4 | One implementation per rule | permission checks: `apps/api/src/modules/authorization/` (`DatabasePermissionChecker`); onboarding: one service, checked by `npm run tenancy:check`; notification sending: `packages/backend/src/email/` | The web app has a display-only business-date helper (`apps/web/src/lib/i18n/format.ts`) for the day view's default date. The server-side time conversion arrives with block B09 — watch that the two do not diverge into two rules. |
| 5 | Database | `db/migrations/` (12); `npm run db:check`; migration suite (up, all the way down, up); `scripts/check_tenancy.py` (18 tables) | Row-level security on every tenant table; the application role cannot delete audit rows or access partitions; retention deletion is off (DR-09). |
| 6 | API | `packages/contracts/openapi/openapi.json` (generated, `contract-diff` job); `../docs/api/API-CONTRACT.md`; route scan `apps/api/src/modules/tenancy/route-scan.test.ts` | B16 added `PUT /auth/locale` (approved as `/me/locale`; renamed for the route and idempotency invariants, DR-50). |
| 7 | Security | security suite (66 tests): `apps/api/test/identity/`, `test/authorization/`, `test/tenancy/locations.security.test.ts`; `../docs/security/` | Covered: lockout, CSRF on every change, session rotation and revocation, step-up, PIN failure limits, invitation and role ceiling, last administrator, out of scope → 404. Not covered yet: the secret scan (gitleaks never ran), dependency audit runs locally only. |
| 8 | Tenant and HQ scope | tenant-isolation suite (22 tests); job scope guard in the worker; audit search scope (B07 acceptance 3); web location gate (B16 acceptance 4) | HQ screens do not exist yet (block B22); `/org/*` is a placeholder. |
| 9 | Concurrency | — | Suite not applicable yet (activated by block B12). Advisory locks in onboarding are tested in the integration suite. |
| 10 | Observability | `packages/observability`; JSON logs with correlation ids; audit search `GET /orgs/:o/audit`; job metrics as log lines (DR-49 (4)) | No metrics endpoint (block B32); error monitoring has no vendor (DR-08). |
| 11 | Performance | `../docs/engineering/PERFORMANCE-BUDGETS.md` | Nothing measured; the performance suite activates in block B26. |
| 12 | Open items and debt | `../docs/decisions/DECISION-REGISTER.md`; list below | — |
| — | #1 additions | clean checkout above; identity security tests; screenshots `../docs/implementation/screenshots/b16/` (every B16 screen in Dutch and English) | The B16 screenshots await the product owner's sign-off (DR-28). |

## Open register items

**Waiting for the product owner's confirmation of an applied interpretation:**
DR-42 and DR-43 (block B05), DR-45 and DR-47 (B06), DR-49 (B07), DR-51 (B16),
DR-37 (before B27), DR-20 and DR-21.

**Needed before a phase 2 block:**

| Item | Needed before | What |
|---|---|---|
| DR-26 | block B08 (first block of phase 2) | guest uniqueness: email only, or email and phone |
| DR-04 | block B12 closes | hold duration and release rules |

**Later:** DR-17 (second factor, B27), DR-22 (reviewer names, CODEOWNERS),
DR-07 (staging and registry), DR-08 (error monitoring), DR-09 (legal review
before any retention deletion), DR-02, DR-03, DR-05, DR-06, DR-23, DR-24,
DR-25; deferred DR-12, DR-13, DR-14.

## Known technical debt and gaps

1. CI paused (DR-38): no CI run since block B03; Docker images, gitleaks and
   the Testcontainers path never ran. First real evidence comes when CI is
   switched back on.
2. Local development may connect as a PostgreSQL superuser, which bypasses
   row-level security (`.env.example`); tests and `db:seed` use an
   application login.
3. `Idempotency-Key` is required on mutations but not yet stored and replayed
   (block B15, DR-35).
4. Queue health alerting and a metrics endpoint: block B32.
5. Web fonts are not self-hosted; the system font is used where Inter is not
   installed (DR-51 (8)).
6. Trusted devices can be trusted from the account page but not listed or
   revoked in the UI yet (block B22, DR-51 (4)).
7. `npm audit` reports moderate, dev-only advisories (testcontainers' glob,
   `../docs/engineering/TOOLCHAIN.md`); `--audit-level=high` passes.
