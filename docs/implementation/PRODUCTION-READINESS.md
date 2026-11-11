# Production readiness

Checklist before go-live, completed in block B26 and signed at human review
#5. Every item is PASS, FAIL or ACCEPTED RISK (with name and date). Evidence
goes in the B26 pull request and `reviews/REVIEW-5.md`.

## Functional
- [ ] Every feature in `../product/FEATURE-INVENTORY.md` built, or explicitly
      deferred with a reason.
- [ ] Every rule in `../product/PRODUCT-DECISIONS.md` has a passing test
      (`TRACEABILITY-MATRIX.md`).
- [ ] The prototype scenarios run as E2E against the real stack (block B26).
- [ ] Every deferred item (register DR-12 to DR-14) is absent from the product,
      and every unverified integration is switched off (DR-02, DR-03, DR-05).
- [ ] Backend and frontend both covered; no screen depends on client-side
      validation for correctness.

## Security
- [ ] Every measure in `../security/SECURITY-PLAN.md` active and tested.
- [ ] Every threat in `../security/THREAT-MODEL.md` has a mitigation or an
      accepted residual risk.
- [ ] Tenant isolation: three locks present and tested per module.
- [ ] Authorization server-side on every protected route.
- [ ] External security test or pentest on the critical paths (DR-25).
- [ ] Sign-in: lockout, session expiry, PIN rules and step-up tested; a second
      factor for platform accounts decided (DR-17).
- [ ] Attachments: quarantine and fail-closed scanning tested; no file
      downloadable before a clean scan.

## Data
- [ ] Migrations reversible and tested on staging with anonymised data (never
      a copy containing personal data).
- [ ] Backups daily, encrypted; point-in-time recovery where the provider
      supports it; **database and file restore demonstrably carried out** and
      timed against the recovery targets (DR-07).
- [ ] Retention (60 months, then anonymised) and expired-trial deletion
      implemented and legally reviewed (DR-09).
- [ ] Audit log append-only and searchable.

## Operations
- [ ] Monitoring on error rate, latency, jobs and queue.
- [ ] Alerting with an owner and escalation path.
- [ ] Logging without sensitive data; correlation IDs present.
- [ ] Runbooks: deploy, rollback, database and file restore, incident,
      provider outage, secret rotation, onboarding a Guestit Admin, trial
      deletion run.
- [ ] Staging with production-like (anonymised) data.
- [ ] Rollback of the last release rehearsed.

## Quality and compatibility
- [ ] Performance: day view < 1 s (p95) at 1,000 reservations; availability
      < 300 ms (p95).
- [ ] Accessibility: keyboard, focus restoration, contrast, labels.
- [ ] Responsive on desktop, tablet (landscape) and mobile.
- [ ] Browsers: Chrome, Edge, Firefox, **Safari** (macOS and iPadOS).
- [ ] **Physical iPad** and phone tested — never done in the prototype.
- [ ] Timezone and DST: service past midnight and both DST transitions walked
      through on staging.

## AI and optimization
- [ ] No code path where model output writes to domain tables (statically
      checked and confirmed in review).
- [ ] Import tested with real exports from at least two other systems: dry
      run, commit, rollback, resume.
- [ ] Prompt-injection test with a prepared file: no effect on data.
- [ ] PII masking towards the AI provider active; opt-in recorded; processor
      agreement or zero retention confirmed.
- [ ] Optimizer: baseline recorded before activation (block B21); advice only —
      it never applies a change by itself; locks and cutoff tested.
- [ ] Fallback tested: with Prediction Service, Optimizer and AI layer
      disabled, booking, changing, cancelling and manual assignment still work.
- [ ] Decision log complete and searchable; model versions recorded.
- [ ] RevPASH visible only with reliable revenue data.

## Import and migration
- [ ] Import tested with real customer files (dry run + commit + rollback).
- [ ] Provenance fields filled and traceable.

## Organisation
- [ ] Processor agreements and EU residency confirmed for hosting, database,
      object storage, malware scanner, error monitoring, email, SMS and the AI
      provider (DR-06, DR-07, DR-08, DR-23). No payment provider in V1
      (decision B19).
- [ ] Sending domain verified (SPF, DKIM, DMARC); SMS consent and opt-out
      handled; SMS off by default.
- [ ] Control of the public booking domain confirmed (DR-05).
- [ ] Support and escalation process agreed.
- [ ] Go/no-go signed by the product owner and the technical lead after human
      review #5.
