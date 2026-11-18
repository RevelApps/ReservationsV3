# Human review #3 — Guest flow

- **Reviewer:** the product owner (no separate security reviewer named yet;
  register DR-22)
- **Date:** 2026-11-18
- **Phase and blocks:** phase 3 — block B17 (#23), block B18 (#24), block B22
  (B22a #25, B22b #26, B22c #28), block B37 (#29), block B29 (#30), block B27
  (B27a #31, B27b #32) and block B28 (B28a #33, B28b #34); review package on
  `docs/review-3-package` (#35)
- **Repository state:** `main` at `e7d7ad3`

## Evidence looked at

The review package `REVIEW-3-PACKAGE.md`: the review #3 additions with test
pointers, evidence per checklist item, the clean-checkout run of `main` at
`e7d7ad3` (`npm ci`, `npm run verify`, `npm run build`, `npm run test:all`:
9 passed, 0 failed, 0 not applicable), the measured performance against the
budgets, open register items, known debt and the decisions asked of the
reviewer. Recorded by Claude Code on the product owner's written instruction
of 2026-11-18: "review #3 approved, start phase 4", with the recommended
answer to each decision of the package ("Accept all as written").

## Checklist (`docs/engineering/HUMAN-REVIEWS.md`)

| # | Check | Result (PASS / FINDING / n/a) | Notes |
|---|---|---|---|
| 1 | Acceptance evidence for every block | PASS | accepted on the package evidence (local runs; CI paused, DR-38); B28 acceptance 4 is met for the database, stored files follow in block B30 (DR-83 interpretation 11) |
| 2 | Cross-block consistency | FINDING | no staff invitation screen for access requests (finding 1) |
| 3 | Architecture drift | PASS | ADR 0017 accepted; the platform routes, `SECURITY DEFINER` functions, the global `registration` table and the `TrialStatus` port accepted as recorded |
| 4 | One implementation per rule | PASS | the two e-mail delivery paths on one transport accepted (DR-84 a); the web's display-only permission subsets accepted |
| 5 | Database | PASS | accepted on the package evidence |
| 6 | API | PASS | additive changes; the onboarding routes without `Idempotency-Key` as recorded (DR-42, DR-81) |
| 7 | Security | PASS | gitleaks and the Docker images have still not run; captcha provider before the public pages go live; DR-82 stays open |
| 8 | Tenant and HQ scope | PASS | accepted on the package evidence |
| 9 | Concurrency | PASS | whole suite green (20 tests) |
| 10 | Observability | PASS | metrics endpoint in block B32; error monitoring vendor open (DR-08) |
| 11 | Performance | PASS | every measured budget met (POST /reservations p95 48.3 ms against 400 ms) |
| 12 | Open items and debt | PASS | debt list of the package accepted |
| — | Review-specific additions | PASS | the booking lifecycle in both languages, notification failure never touching a booking, and trial transitions on a controlled clock accepted |

## Findings

| # | Severity | Where | Finding | Required action |
|---|---|---|---|---|
| 1 | MINOR | staff app; block B28a access requests | Administrators asked to invite someone have no screen for it; the invitation route of block B06 exists | Its own later block (DR-84 b); not a condition for phase 4 |

## Open register items after this review

Resolved with this review: DR-81, DR-83 (confirmed), DR-84 (the decisions of
this review); ADR 0017 accepted. Still open: DR-82 (the `npm audit`
advisory), DR-71 and DR-79 for confirmation, DR-22 (reviewer names), DR-09
(legal review before any deletion switch), DR-01, DR-11 and the earlier
interpretations listed in the package. The known debt of the package stays
listed.

## Verdict

APPROVED — review #3 passed; phase 4 may start with block B19.
