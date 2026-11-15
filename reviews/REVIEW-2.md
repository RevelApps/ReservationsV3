# Human review #2 — Reservation engine

- **Reviewer:** the product owner (no separate security reviewer named yet;
  register DR-22)
- **Date:** 2026-11-15
- **Phase and blocks:** phase 2 — block B08 (#13), block B09 (#14), block
  B10 (#15), block B11 (#16), block B12 (#17), block B13 (#18), block B14
  (#19) and block B15 (#20); review package on `docs/review-2-package`
- **Repository state:** `main` at `df3772a`

## Evidence looked at

The review package `REVIEW-2-PACKAGE.md`: the review #2 additions with test
pointers, evidence per checklist item, the clean-checkout run of `main` at
`df3772a` (`npm ci`, `npm run verify`, `npm run build`, `npm run test:all`:
9 passed, 0 failed, 0 not applicable), the measured performance against the
budgets, open register items and known debt. Recorded by Claude Code on the
product owner's written instruction of 2026-11-15: "approved, add the autumn
test and the routes in [block] B17".

## Checklist (`docs/engineering/HUMAN-REVIEWS.md`)

| # | Check | Result (PASS / FINDING / n/a) | Notes |
|---|---|---|---|
| 1 | Acceptance evidence for every block | PASS | accepted on the package evidence (local runs; CI paused, DR-38) |
| 2 | Cross-block consistency | FINDING | block B15 has no routes for no-show, restore and confirming a request, which block B17 assumes (finding 1) |
| 3 | Architecture drift | PASS | idempotency interceptor, `public_request` and the public-scope functions accepted as recorded in DR-67 |
| 4 | One implementation per rule | PASS | watch point from review #1 kept (the web's display-only business date) |
| 5 | Database | PASS | accepted on the package evidence |
| 6 | API | PASS | the deltas of DR-67 (10) accepted; the missing routes are finding 1 |
| 7 | Security | PASS | gitleaks and the Docker images have not run yet (known debt 1); captcha provider before block B37 |
| 8 | Tenant and HQ scope | PASS | `public_request` as an unscoped table accepted |
| 9 | Concurrency | PASS | whole suite green (16 tests) |
| 10 | Observability | PASS | metrics endpoint in block B32; error monitoring vendor open (DR-08) |
| 11 | Performance | PASS | every measured budget met (POST /reservations p95 18.0 ms against 400 ms) |
| 12 | Open items and debt | PASS | debt list of the package accepted |
| — | Review-specific additions | PASS | parallel double booking, hold expiry, Floor Staff limits accepted; DST accepted with finding 2, closed in this pull request |

## Findings

| # | Severity | Where | Finding | Required action |
|---|---|---|---|---|
| 1 | MAJOR | `apps/api/src/modules/reservations/reservations.controller.ts`; block B17 | No routes for no-show, restore and confirming a request; the domain has them since block B13 | Add them contract first at the start of block B17 (product owner, 2026-11-15) |
| 2 | MINOR | DST evidence | No test booked the second autumn occurrence through `POST /reservations` | Closed: `apps/api/test/reservations-api/reservation-api.integration.test.ts` § "the autumn clock change through the API" — without an occurrence `422 ambiguous-local-time` with both readings; the second 02:30 stored at 01:30Z, the first at 00:30Z, and their real stays collide on one table |

## Open register items after this review

DR-67 stays open for confirmation; its route gap is decided (block B17).
Still open, none blocking block B17: DR-53, DR-55, DR-57, DR-59 (phase 2
interpretations), DR-22 (reviewer names), DR-09 (legal review before any
retention deletion), DR-17, DR-07, DR-08, DR-42, DR-43, DR-45, DR-47 and the
later provider items. The known debt of the package stays listed.

## Verdict

APPROVED — review #2 passed; finding 1 is carried into block B17
