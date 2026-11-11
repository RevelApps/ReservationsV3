# Production readiness

Checklist before go-live. Every item is PASS, FAIL or ACCEPTED RISK (with name
and date). Evidence belongs in `reviews/B26-REVIEW.md`.

## Functional
- [ ] Every feature in `../product/FEATURE-INVENTORY.md` built, or explicitly
      deferred with a reason.
- [ ] Every rule in `../product/PRODUCT-DECISIONS.md` has a passing test
      (`TRACEABILITY-MATRIX.md`).
- [ ] The prototype scenarios run as E2E against the real stack (B26).
- [ ] Backend and frontend both covered; no screen depends on client-side
      validation for correctness.

## Security
- [ ] Every measure in `../security/SECURITY-PLAN.md` active and tested.
- [ ] Every threat in `../security/THREAT-MODEL.md` has a mitigation or an
      accepted residual risk.
- [ ] Tenant isolation: three locks present and tested per module.
- [ ] Authorization server-side on every protected route.
- [ ] External security test or pentest on the critical paths.

## Data
- [ ] Migrations reversible and tested on a copy of production data.
- [ ] Backups daily, encrypted, **restore demonstrably tested**.
- [ ] Retention and deletion policy implemented (privacy).
- [ ] Audit log append-only and searchable.

## Operations
- [ ] Monitoring on error rate, latency, jobs and queue.
- [ ] Alerting with an owner and escalation path.
- [ ] Logging without sensitive data; correlation IDs present.
- [ ] Runbooks: deploy, rollback, incident, restore.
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
- [ ] Optimizer: baseline recorded before activation (B21); advice mode as the
      starting setting; locks and cutoff tested.
- [ ] Fallback tested: with Prediction Service, Optimizer and AI layer
      disabled, booking, changing, cancelling and manual assignment still work.
- [ ] Decision log complete and searchable; model versions recorded.
- [ ] RevPASH visible only with reliable revenue data.

## Import and migration
- [ ] Import tested with real customer files (dry run + commit + rollback).
- [ ] Provenance fields filled and traceable.

## Organisation
- [ ] Processor agreements with email, SMS and payment providers.
- [ ] Support and escalation process agreed.
- [ ] Go/no-go signed by the Product Owner and the technical lead.
