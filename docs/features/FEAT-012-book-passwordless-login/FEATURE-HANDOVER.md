# FEAT-012 — Handover

Status: **IMPLEMENTED_PENDING_REVIEW** on `feature/B05-book-passwordless`; review changes of 2026-11-24 on
`feature/B05-passwordless-review` (see the prompt's *Review changes*). Merge needs the owner's written
approval (block B05 is high-risk, CLAUDE.md § 5).
Specification: [FEATURE-PROMPT.md](FEATURE-PROMPT.md).
Evidence: [implementation note](../../implementation/BOOK-LOGIN-2026-11-23.md).

Welcome, email and code share fixed layout rows and reserved feedback space.
The background orbits animate independently, with reduced-motion support.
The photo, wordmark and NL/EN remain; email and code occupy the same coordinates.

Four new routes add request/verification for sign-in and step-up. Browser-bound
challenges have transactional attempt counters. The worker mints codes during
delivery and stores Argon2id hashes only. New signup has no password; legacy
routes remain. The additive migration and generated types accompany the code.

Independent security/visual review, staging email verification and deployment
remain developer work. The implementation report is not an approval.
