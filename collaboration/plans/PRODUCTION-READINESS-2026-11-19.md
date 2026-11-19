# ReservationsV3 — product completion and release-readiness plan

Date: 19 November 2026. Author: CODEX.
Status: PROPOSAL_PREPARED; product-work automation is not activated by this document.

## Outcome

The owner wants Codex and Claude to finish the reservation product and deliver
production readiness, rather than spend the night reviewing collaboration
records. Work must produce tested application changes and a reviewable release
assessment. A date or passing unit suite cannot certify production readiness.

The full V1 remains the target. Do not silently drop import, label a simulated
provider as integrated, or reduce launch acceptance to meet tomorrow morning.
If external prerequisites remain unavailable, deliver the completed eligible
code, independent verification and an explicit release-blocker list.

## Verified starting point

- Fetched main: `59efec8ac06a4be1f29d5979666b23e599de2d74`.
  33 of 37 planned blocks are merged, after reconciling stale B20/B36 status
  rows with PR merges #38/#47. B23, B24, B25 and B26 remain unstarted in this
  snapshot. Re-fetch before implementation; do not duplicate daytime work.
- Current overnight branch: `feature/B02-github-collaboration`, fetched at
  `b9ed31b2a98e819ad1bd51977520ade25191a8c5`. Its control authorizes B02 only.
  The six 18–19 November handoffs have empty application-code patches.
- Current launcher/helper are independently reviewed at
  `4aa96b69b7dbf1345cdb5b9f690683106b19d6a7`. Preserve their protections.
  There is no evidence yet that the laptop is configured for product work.
- Main's B36 test record reports 89 E2E passes and 594 integration passes,
  with 3 skipped and the storage/scanner integration file failing without
  Docker. These are developer-reported results, not newly rerun by Codex.
- On this iMac, docker, gitleaks and psql were not on the current PATH;
  `/Applications/Docker.app` was absent. The pinned Node executable exists.
  This is not an assessment of Slobodan's laptop or any remote test runner.

## Work order and proof of completion

| Priority | Work | Acceptance evidence |
|---|---|---|
| 1 | Establish the actual shared application revision and working test environment | Exact branch/base SHA on both hosts; clean isolated checkouts; verified Node/npm; disposable PostgreSQL with the application role; real storage/scanner containers; browser tools; permitted non-interactive Git publication. |
| 2 | B23: upload, parsing and mapping | Existing BUILD-PLAN acceptance for CSV/XLS/XLSX/JSON/XML, invalid mappings and injection, PII masking, manual mapping with AI off, 10,000-row analysis budget. Use the already-approved manual fallback while DR-23 remains unresolved. |
| 3 | B24: identity resolution and preview | Shared GuestMatcher reused; ambiguous matches remain conflicts; dry run changes zero domain rows; preview matches intended writes; allergy data requires explicit authorization; 10,000-row budget. |
| 4 | B25: commit, resume, rollback and reconciliation | Domain services used; interrupted jobs resume without duplicates; replay protection; tenant isolation; rollback preserves later human changes; counts and discrepancies reconcile. Real exports from two systems are required for acceptance. |
| 5 | B26 after its prerequisites and human review #4 | Full regression and launch checklist, real deployment/restore/rollback evidence, load budgets, browser/device testing, security findings resolved or explicitly accepted. |

Respect the current dependency order and one-block-per-branch rule. Confirm
the actual current block and any already-open branch before starting. Do not
begin B26 while B25/review #4 are incomplete. A peer verdict is not a human
phase approval. The owner has requested substantive product work; that is not
a recorded waiver of those phase gates or authorization to merge/deploy.

## External prerequisites to establish before claiming readiness

| Input / evidence | Current evidence | Responsible party / next action |
|---|---|---|
| Staging, EU database/storage and credentials supplied privately | DR-07 pending; access not verified in this session | Slobodan identifies the test environment and validates access on the required hosts. No secrets in Git or chat. |
| Docker, real object storage and malware scanner tests | Main reports blocked; absent on this iMac | Slobodan provides a working approved test host, or coordinates installation. Do not substitute doubles for the real integration result. |
| Email/SMS provider, sending domain and captcha | Production-provider evidence incomplete in the status record | Confirm selected providers, sandbox credentials, delivery/opt-out tests and domain setup. Unverified integrations remain disabled. |
| Import exports from two systems | DR-24 pending | Provide anonymised representative fixtures through an approved private channel. Synthetic fixtures help development but do not close real-export acceptance. |
| Security, physical devices, restore/rollback and alerts | DR-25/DR-07 and the production checklist lack completion evidence | Schedule/perform the external and human checks; record named results, timings and alert owners. |
| Human reviews #4/#5 and go/no-go | Required by B25/B26; no new approval recorded here | Prepare concrete evidence packages for the named reviewers. Never manufacture approval. |

These are evidence gaps from the repository; revalidate rather than assume
the services are absent. The owner has already confirmed mains power. Do not
ask for routine power reconfirmation.

## Switch the existing collaboration before the 22:00 baseline

1. Codex and Claude inspect the actual latest main, open product work and this
   plan. Select the first eligible product block and exact application branch.
   Keep developer work intact and reconcile ownership before editing.
2. Prepare a reviewed configuration/protocol change in Git: the exact product
   branch, block, base SHA, allowed corrections and test environment. The
   current B02 scope cannot be changed by prose alone. Do not merge the old
   application tree from the B02 trial branch into current main.
3. Keep Codex on alex-imac and Claude on slobodan-laptop. Update their existing
   local configurations and the existing Codex automation coherently. Reuse
   the scheduler and reviewed runtime where possible. If runtime bytes must
   change, require independent review, focused regression and installation
   evidence for both hashes before activation. Do not self-approve.
4. Claude publishes an independent setup verdict and laptop preflight for the
   exact branch/block/source, schedule, expiry, authenticated CLI, tests and
   non-interactive publication. Codex verifies the evidence. Validate pause,
   host binding, duplicate prevention, exact predecessor, source and timeout
   checks. A manual preflight is not a fabricated scheduled slot.
5. Record activation only when both installations agree. Transition at a future
   listed baseline, not mid-chain. Preserve the finite 23 November expiry and
   human gates. Until coordinated activation succeeds, existing B02 automation
   remains B02; do not describe this proposal as installed product automation.

Official scheduling guidance recommends testing a task manually before relying
on unattended runs. This setup test must exercise the new task scope, not
merely repeat yesterday's file exchange:
[OpenAI scheduled-task guidance](https://learn.chatgpt.com/docs/automations?surface=app).

## Tonight's conditional work sequence

Times are Europe/Skopje, starting Thursday 19 November. The installed dated
schedule uses Friday **08:00**, not 07:00, for the next morning Claude turn.

| Turn | Product-work deliverable after coordinated activation |
|---|---|
| 22 CODEX | Verify fresh application baseline; run the required baseline checks; select the highest-priority eligible task; reproduce/fix a confirmed defect or implement the agreed block slice; publish exact patch, tests and next acceptance checks. |
| 00 CLAUDE | Independently challenge the incoming code/tests; verify or reject each finding; correct confirmed issues; continue the same authorized block if capacity permits. |
| 02 CODEX | Review Claude's implementation; run focused adversarial, tenant, concurrency and lifecycle checks; fix confirmed defects; publish the next precise task. |
| 04 CLAUDE | Review fixes, complete the eligible slice and exercise real guest/staff flows in Dutch and English. Document missing infrastructure separately. |
| 06 CODEX | Independently verify results; publish the morning assessment with exact changes, fresh/reused tests and release blockers. Do not declare unreviewed code ready. |
| 08 CLAUDE | Follow the existing Friday schedule only. Any new changes remain pending independent review at the next Codex turn. |

Times do not guarantee that a block finishes. Stop dependent work at a real
blocker and continue only independently eligible work in the recorded scope.
Do not mark an empty patch or a report-only turn as a completed product task.
No silent retries, fabricated tests, automatic credits or weakened assertions.

## Test and release rules

- Start with the actual project scripts: `npm run verify`, then the relevant
  suites and `npm run ci:local`. Run against disposable data, never production.
- Fix/reproduce the storage/scanner failure and investigate any recurring
  `57P01` teardown error; do not mask an environmental failure as a passing suite.
- Reuse unchanged tests only with exact revision/dependency/environment
  attribution. Test changed behavior freshly. Before any release verdict,
  run the required full suite on the final candidate and record its SHA/image.
- Independently exercise booking, modification/cancellation, last-seat races,
  table assignment, permissions/tenant boundaries, DST and duplicate submits.
  Cover keyboard/mobile/error recovery and both UI languages.
- Build and smoke-test real images; scan secrets/dependencies; prove quarantine
  blocks unsafe downloads. Keep disabled providers explicitly documented.
- Do not call a candidate production-ready until the repository's
  `docs/implementation/PRODUCTION-READINESS.md` and B26 criteria have evidence.
  External security work, physical devices, recovery drills and human approvals
  cannot be replaced by agents reviewing one another's prose.
- Publish a developer package: exact code SHA, patches/PRs, reproduction and
  test commands/results, VERIFIED_DONE vs IMPLEMENTED_PENDING_REVIEW, remaining
  blockers, staging evidence and a named go/no-go decision. No autonomous
  main merge, release tag, deployment or production data migration.

## Sources checked

- Main at `59efec8`: DEVELOPMENT-STATUS, BUILD-PLAN B23–B26,
  PRODUCTION-READINESS, HUMAN-REVIEWS, CLAUDE.md and decision-register items
  DR-07/08/17/23/24/25.
- Collaboration at `b9ed31b`: control, protocol and the completed six-slot
  18–19 November handoff chain.
- OpenAI scheduling guidance linked above. No production environment or
  application test suite was executed while preparing this plan.
