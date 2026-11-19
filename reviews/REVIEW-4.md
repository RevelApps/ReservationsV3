# Human review #4 — Integrations

- **Reviewer:** the product owner (no separate security reviewer named yet;
  register DR-22)
- **Date:** 2026-11-19
- **Phases and blocks:** phase 4 — block B19 (#37), block B20 (#38), block
  B21 (B21a #39, B21b #40), block B30 (#41), block B31 (#42), block B32 (#43),
  block B33 (#44); phase 5 — block B34 (#45), block B35 (#46), block B36
  (#47), block B23 (#48), block B24 (#49), block B25 (#50); review package on
  `docs/review-4-package` (#51)
- **Repository state:** `main` at `5ab9627` (the package merged on top of
  `4ddbfc9`, the state the evidence was taken from)

## Evidence looked at

The review package `REVIEW-4-PACKAGE.md`: the review #4 additions with test
pointers (idempotent replay of every inbound integration, no write to a POS or
the .NET system, no file before a clean scan, provider switches off), evidence
per checklist item, the clean-checkout run of `main` at `4ddbfc9` (`npm ci`,
`npm run verify`, `npm run build`, `npm run test:all`: 8 passed, 1 failed —
integration, only on the Docker-only storage test, DR-91 c), `npm audit
--audit-level=high` passing, the measured performance, open register items,
known debt and the decisions asked of the reviewer. Recorded by Claude Code on
the product owner's written instruction of 2026-11-19: "Approved, all
recommended options — write REVIEW-4.md", with the recommended option of each
decision as the product owner chose it on 2026-11-19 (register DR-105).

## Checklist (`docs/engineering/HUMAN-REVIEWS.md`)

| # | Check | Result (PASS / FINDING / n/a) | Notes |
|---|---|---|---|
| 1 | Acceptance evidence for every block | FINDING | accepted on the package evidence (local runs; CI paused, DR-38). Block B20's recommendations for one 150-reservation service take 770 ms against 500 ms (finding 2). Still open by design: B23–B25 on synthetic files only (DR-24), B36 acceptance 5 on staging (DR-07), B30's real scanner path (Docker) |
| 2 | Cross-block consistency | FINDING | the reservations header at 1024 px (DR-104, finding 3); the rolled-back import in reports was found and fixed in B25 |
| 3 | Architecture drift | FINDING | import jobs in the api process deviate from ADR 0014 without an ADR (finding 1); ADR 0018 accepted earlier; the other structural additions accepted as recorded |
| 4 | One implementation per rule | PASS | the import's mode in the reservation service reuses the capacity check; shared rules in `packages/backend` accepted |
| 5 | Database | PASS | 13 migrations in phases 4–5; no new unscoped table; the conditional down step of `20261211090000_import_commit` accepted |
| 6 | API | PASS | additive changes; the signed POS intake and messaging webhook as recorded |
| 7 | Security | PASS | gitleaks and the images have still not run; DR-82 resolved (the audit passes), DR-87 accepted as test tooling only |
| 8 | Tenant and HQ scope | PASS | accepted on the package evidence (tenant-isolation suite 122) |
| 9 | Concurrency | PASS | whole suite green (41 tests) |
| 10 | Observability | PASS | metrics and error monitoring in block B26 (DR-08) |
| 11 | Performance | PASS | every budget of `PERFORMANCE-BUDGETS.md` met; block B20's own target is finding 2 |
| 12 | Open items and debt | PASS | the debt list of the package accepted |
| — | Review #4 additions | FINDING | replay, no outbound writes, no file before a clean scan and provider switches off accepted; `.env.example` lacks five switches (finding 4) |

## Findings

| # | Severity | Where | Finding | Required action |
|---|---|---|---|---|
| 1 | MINOR | architecture; block B25 | The import commit and rollback jobs run in the api process; ADR 0014 places background jobs in separate worker processes and no ADR records the deviation | ADR 0019 amends ADR 0014 (accepted with this review; DR-105 a) |
| 2 | MAJOR | optimizer; block B20 | Recommendations for one service of 150 reservations take 770 ms against the 500 ms target | Bring under 500 ms in block B26, measured locally and on staging; the target stays (DR-105 d). A launch condition |
| 3 | MINOR | staff app; reservations header (blocks B17, B21b) | At 1024 px the header overflows when the forecast and "zonder tafel" pills show together (DR-104) | Fix in block B26 (DR-105 b) |
| 4 | MINOR | `.env.example` | `EXTERNAL_DATA`, `POS_WALKINS`, `MESSAGING_PROVIDER`, `CAPTCHA_PROVIDER` and `API_JOBS` are missing; their defaults are safe | Add them in block B26 with their safe defaults |

## Open register items after this review

Resolved with this review: DR-105 (the decisions of this review), DR-82 (the
picomatch advisory is gone), DR-87 (accepted as test tooling only), DR-104
(placed in block B26); DR-103 interpretations 1–17 and the B25 screenshots
confirmed; ADR 0019 accepted. Still open: DR-02, DR-03, DR-06, DR-23, DR-24
(providers and real files), DR-07, DR-08, DR-09, DR-25 (block B26
prerequisites), DR-17, DR-22, DR-71 and DR-79 for confirmation, DR-100's open
point, and the earlier interpretations listed in the package. The known debt
of the package stays listed.

## Verdict

APPROVED — review #4 passed; phase 6 may start with block B26 once its
Definition of Ready is met (DR-07, DR-08, DR-09 and DR-25 resolved, deferred
or accepted as residual risk). Findings 2–4 are carried into block B26.
