# Human review #5 — Prelaunch

- **Reviewer:** the product owner (no separate security reviewer named yet;
  register DR-22)
- **Date:** 2026-11-19
- **Phase and block:** phase 6 — block B26, Hardening, performance,
  regression and production readiness (#53, high risk, merged after the
  product owner's written approval); review package on
  `docs/review-5-package` (#54)
- **Repository state:** `main` at `3a660d8` (the package merged on top of
  `364965f`, the state the evidence was taken from)

## Evidence looked at

The review package `REVIEW-5-PACKAGE.md`: the clean-checkout run of `main` at
`364965f` (`npm ci`, `npm run verify`, `npm run build`, `npm run test:all`:
8 passed, 1 failed — integration, only on the Docker-only storage test,
DR-91 c; performance passed in that run), `npm audit --audit-level=high`
passing, the end-to-end suite on four browser engines, the restore,
file-restore and rollback drills run locally, the threat and traceability
tables naming a test per threat and per row, the readiness checklist, the
go/no-go list, open register items, known debt and the decisions asked of the
reviewer. Recorded by Claude Code from the product owner's answers of
2026-11-19, given one decision at a time, each the recommended option
(register DR-112).

## Checklist (`docs/engineering/HUMAN-REVIEWS.md`)

| # | Check | Result (PASS / FINDING / n/a) | Notes |
|---|---|---|---|
| 1 | Acceptance evidence for every block | PASS | accepted on the package evidence (local runs; CI paused, DR-38). B26's acceptance items that need staging, vendors, the legal review or devices are launch steps (DR-106) |
| 2 | Cross-block consistency | PASS | a test per traceability row; the parts never built are later features (DR-111 a–c), with the switch and three tag fields hidden until then |
| 3 | Architecture drift | PASS | no new module or technology; error monitoring through the Sentry protocol without a vendor SDK (DR-107 c) |
| 4 | One implementation per rule | PASS | the deadlock fix changes the lock order inside the one table-assignment write path (DR-111 i) |
| 5 | Database | FINDING | one reversible index migration in B26; the optimizer decision log is not partitioned (finding 2, accepted) |
| 6 | API | PASS | two additive routes in the health module (browser error relay, client configuration); the relay's exemption from the Idempotency-Key rule accepted (DR-108 c) |
| 7 | Security | FINDING | four residual risks confirmed (finding 1); the external security test is a launch step (finding 4); gitleaks and the images have still not run |
| 8 | Tenant and HQ scope | PASS | tenant-isolation suite (123), including B26's search-scope test |
| 9 | Concurrency | PASS | whole suite green (42 tests), including the lock/move deadlock found and fixed in B26 |
| 10 | Observability | PASS | 14 alert rules as code, each shown firing; runbooks; wiring to a platform and a named on-call person are launch steps |
| 11 | Performance | FINDING | every budget met except predictions and KPIs, which fail now and then on the build machine (finding 3) |
| 12 | Open items and debt | PASS | the debt list of the package accepted |
| — | Review #5 additions | FINDING | restore and rollback rehearsed locally, PASS; on staging and the external security test are launch steps (finding 4); the readiness checklist signed with the launch steps as conditions for go-live |

## Findings

| # | Severity | Where | Finding | Required action |
|---|---|---|---|---|
| 1 | MINOR | security (DR-111 d) | No volume limit or alert on guest exports (T2); no honeypot field or per-email booking limit (T10); CSP violation reports not collected (T5); breached passwords checked against a local list only (T3, DR-43) | Accepted as residual risks by the product owner on 2026-11-19. First follow-up after launch: an alert on unusually large guest exports |
| 2 | MINOR | database (DR-107 b) | The optimizer decision log is not partitioned by month, unlike the audit log; it grows with every suggestion and plan | Accepted as a residual risk. Its size is watched in operations; partition it with the audit-log pattern before a large roll-out or when its size slows queries or retention |
| 3 | MINOR | reporting (DR-111 j) | Predictions for a day (200 ms) and KPIs for a year (1 s) failed in 3 of 6 runs on the build machine, by 8–30 % | Measured on staging (launch step A8); if missed there, speeding up the queries is a must-fix before go-live. Budget and test unchanged |
| 4 | MAJOR | launch (DR-25, DR-07, DR-08) | The external security test, the restore and rollback on staging, and the device check have not run: no staging or vendors yet | Launch steps in `../docs/operations/GO-NO-GO.md`, judged at the go/no-go sign-off; every pentest finding fixed and retested, or accepted by name and date (D1). Go-live stays blocked until then (DR-106) |

## Open register items after this review

Resolved with this review: DR-112 (the decisions of this review); DR-111 (d)
confirmed. Still open: DR-02, DR-03, DR-05, DR-06, DR-23, DR-24 (providers,
domain and real files); DR-07, DR-08, DR-09, DR-25 (launch steps); the
captcha provider (DR-67 a, DR-77); DR-17, DR-22; the earlier interpretations
waiting for confirmation (DR-37, DR-42, DR-43, DR-45, DR-47, DR-53, DR-55,
DR-57, DR-59, DR-67, DR-71, DR-79). The known debt of the package stays
listed.

## Verdict

APPROVED — review #5 passed; phase 6 is complete. This is not go-live: going
live needs every launch step in `../docs/operations/GO-NO-GO.md` passed and
the go/no-go document signed by the product owner and the technical lead
(DR-106). The readiness checklist (`../docs/implementation/PRODUCTION-READINESS.md`)
is signed with those launch steps as its conditions.
