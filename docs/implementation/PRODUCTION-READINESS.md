# Production readiness

Checklist before go-live, completed in block B26 and signed at human review
#5.

**Signed at human review #5 by the product owner on 2026-11-19**
(`../../reviews/REVIEW-5.md`, register DR-112): the residual risks marked
ACCEPTED or TO ACCEPT below are accepted, and every LAUNCH STEP and OPEN item
is a condition for go-live, judged at the go/no-go sign-off
(`../operations/GO-NO-GO.md`). Every item is PASS, FAIL or ACCEPTED RISK (with name and date). Evidence
goes in the B26 pull request and `reviews/REVIEW-5.md`.

**Status values used here.** **PASS**: done and proven by the evidence named
(test results of 2026-11-19, block B26). **LAUNCH STEP**: needs staging, a
vendor, a legal reviewer or devices; listed in
`../operations/GO-NO-GO.md` and never simulated (register DR-106).
**TO ACCEPT**: a residual risk the product owner accepts or rejects by name
and date at human review #5. **OPEN**: a question in the register that no
code in B26 may settle.

Suite results of 2026-11-19 (development machine, local PostgreSQL):
unit (`npm run verify`), integration, tenant isolation (123), security (231),
concurrency (42, including the lock/move deadlock fixed in B26, DR-111 i), contract (70), migration (22) green; performance 25 of 26 green (the reporting budget
failed in 2 of 4 runs, DR-111 j); the
end-to-end suite 101/101 (now 102 with the drag test) in Chromium, Chrome,
Firefox and WebKit. Not run: `attachments.storage.integration` needs Docker
(register DR-91 c), Edge is not installed on the machine.

## Functional
- **PASS (DR-111 a–c)** Every feature in `../product/FEATURE-INVENTORY.md`
  built, or explicitly deferred with a reason: the OPT-012 conflict mark, the
  fuller-times hint and the tag catalogues' colour, description and active
  switch are deferred to later features (product owner, 2026-11-19); the
  hint's switch and the three catalogue fields are hidden until then.
- **PASS** Every rule in `../product/PRODUCT-DECISIONS.md` has a passing test
  (`TRACEABILITY-MATRIX.md` § Tests per row: 62 rows; the open parts are the
  three above).
- **PASS** The prototype scenarios run as E2E against the real stack
  (`apps/web/e2e/`, four browser engines).
- **PASS** Every deferred item (register DR-12 to DR-14) is absent from the
  product, and every unverified integration is switched off (DR-02, DR-03,
  DR-05): the switches default to off in `.env.example` (review #4 finding 4).
- **PASS** Backend and frontend both covered; no screen depends on client-side
  validation for correctness (the server decides; security and contract
  suites).

## Security
- **PASS** Every measure in `../security/SECURITY-PLAN.md` active and tested,
  including the security headers and the content security policy (DR-108;
  `e2e/security-headers.e2e.ts`). Embedding on other sites is not offered
  (DR-108 b).
- **ACCEPTED (DR-111 d; product owner 2026-11-19, confirmed at review #5)** Every threat in `../security/THREAT-MODEL.md` has a
  mitigation or an accepted residual risk (§ Tests per threat): export volume
  (T2), honeypot and per-email limit (T10), CSP reports (T5), local
  breached-password list (T3).
- **PASS** Tenant isolation: three locks present and tested per module
  (tenant-isolation suite).
- **PASS** Authorization server-side on every protected route
  (`route-scan.test.ts`, security suite).
- **LAUNCH STEP D1** External security test or pentest on the critical paths
  (DR-25; scope `../security/PENTEST-SCOPE.md`).
- **PASS / LAUNCH STEP D4** Sign-in: lockout, session expiry, PIN rules and
  step-up tested; a second factor for platform accounts is DR-17.
- **PASS** Attachments: quarantine and fail-closed scanning tested; no file
  downloadable before a clean scan (the storage test against real S3 and
  ClamAV needs Docker: LAUNCH STEP B2 on staging).

## Data
- **PASS / LAUNCH STEP A3** Migrations reversible (migration suite; B26's one
  index migration up and down) — on staging with anonymised data at launch.
- **PASS locally / LAUNCH STEP A1, A2, A4, A5** Backups and point-in-time
  recovery are the provider's; the drills ran locally on 2026-11-19:
  database restore PASS (121 tables, 43 migrations, restore 0.5 s), file
  restore PASS (200 objects). Timed against the recovery targets on staging.
- **PASS / LAUNCH STEP C1, C4** Retention (60 months, then anonymised) and
  expired-trial deletion implemented and tested; every deletion switch stays
  off until the legal review (DR-09).
- **PASS** Audit log append-only and searchable.

## Operations
- **PASS / LAUNCH STEP B1, B3** Monitoring on error rate, latency, jobs and
  queue: alert rules as code (`../operations/ALERTS.md`), error monitoring
  through the Sentry protocol (DR-107 c); configured on the platform at
  launch.
- **PASS / LAUNCH STEP B5** Alerting with an owner (Guestit on-call, DR-109)
  and escalation path (`../operations/runbooks/incident-response.md`); a named
  person at launch.
- **PASS** Logging without sensitive data; correlation IDs present
  (`log-scan.test.ts`, redaction tests).
- **PASS** Runbooks: deploy, rollback, database and file restore, incident,
  provider outage, secret rotation, onboarding a Guestit Admin, trial
  deletion run (`../operations/runbooks/`; `npm run admin:grant`, DR-110).
- **LAUNCH STEP A3** Staging with production-like (anonymised) data.
- **PASS locally / LAUNCH STEP A6** Rollback of the last release rehearsed:
  `scripts/drills/rollback-drill.mjs` PASS on 2026-11-19 (`main` on this
  branch's schema: health, ready, sign-in, `/me`, booking page); the image
  rollback on staging at launch.

## Quality and compatibility
- **PASS / LAUNCH STEP A8** Performance: day view < 1 s at 1,000
  reservations; availability month < 300 ms (p95); every budget in
  `../engineering/PERFORMANCE-BUDGETS.md` § Measured together in block B26.
- **LAUNCH STEP A8 (DR-111 j)** Predictions and KPIs (200 ms / 1000 ms, p95): failed
  in 2 of 4 local runs on 2026-11-19 (217 ms; 1149 ms under the full CI
  load); to measure on staging.
- **PASS / LAUNCH STEP D3** Accessibility: keyboard sign-in, focus
  restoration and labels are tested; contrast and the screen reader are on
  the device checklist.
- **PASS** Responsive on desktop, tablet (landscape) and mobile (390, 1024
  and 1180 px end-to-end tests).
- **PASS / LAUNCH STEP D2, D3** Browsers: Chromium, Chrome, Firefox and WebKit
  (Safari's engine) pass the whole suite; Edge and Safari on iPadOS at launch.
- **LAUNCH STEP D3** Physical iPad and phone tested
  (`DEVICE-CHECKLIST.md`).
- **PASS locally / LAUNCH STEP A7** Timezone and DST: a service past midnight
  and the ambiguous autumn time are tested end to end; both transitions on
  staging.

## AI and optimization
- **PASS** No code path where model output writes to domain tables
  (`import-static.test.ts`, `sql-static.test.ts`).
- **OPEN (DR-24)** Import tested with real exports from at least two other
  systems: dry run, commit, rollback, resume — waiting for the files.
- **PASS** Prompt-injection test with a prepared file: no effect on data.
- **PASS / LAUNCH STEP (DR-23)** PII masking towards the AI provider active;
  the provider, opt-in and zero retention follow DR-23 (the AI layer stays
  off).
- **PASS** Optimizer: advice only — it never applies a change by itself;
  locks and cutoff tested.
- **PASS** Fallback tested: with the optimizer unavailable, booking,
  changing, cancelling and manual assignment still work.
- **PASS** Decision log complete and searchable; model versions recorded
  (`OPTIMIZER_VERSION`). Not partitioned (DR-107 b): **ACCEPTED** as residual
  risk at review #5 (DR-112 b); partitioning follows the audit-log pattern if volumes require it.
- **PASS** RevPASH not shown without reliable revenue data
  (`predictions.integration.test.ts`).

## Import and migration
- **OPEN (DR-24)** Import tested with real customer files (dry run + commit +
  rollback).
- **PASS** Provenance fields filled and traceable.

## Organisation
- **LAUNCH STEP A1, B1, B2, B6, C3** Processor agreements and EU residency
  confirmed for hosting, database, object storage, malware scanner, error
  monitoring, email, SMS and the AI provider (DR-06, DR-07, DR-08, DR-23).
  No payment provider in V1 (decision B19).
- **LAUNCH STEP B6, B7** Sending domain verified (SPF, DKIM, DMARC); SMS
  consent and opt-out handled; SMS off by default.
- **LAUNCH STEP B8** Control of the public booking domain confirmed (DR-05).
- **LAUNCH STEP E2** Support and escalation process agreed.
- **LAUNCH STEP E3** Go/no-go signed by the product owner and the technical
  lead after human review #5.
