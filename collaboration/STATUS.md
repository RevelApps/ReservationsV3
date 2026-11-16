# Shared finding ledger

Initialized 2026-11-16 on `feature/B02-github-collaboration`, based on main
`23c9d0bbbe6323efcad213a0defe4b7128442fe8`. This is a transport migration,
not a fresh application review or acceptance of older fixes.

| Done | ID | State | Evidence and next action |
|---|---|---|---|
| [x] | TRANSFER-001 | ACCESS_CONFIRMED | The owner updated access: connector now reports push=true and the normal Git dry-run push succeeds. This confirms this host's access, not a completed cross-machine handoff or peer acceptance. |
| [x] | SETUP-101 | VERIFIED_DONE | Author CLAUDE, verifier CODEX at 13c80c08957d9a4ff3fa6cbd36415bfcc2c3f549. Identity requirement inspected and negative regression rerun; incoming 59 script tests pass. Scoped helper verification, not launcher approval. |
| [x] | SETUP-102 | VERIFIED_DONE | Author CLAUDE, verifier CODEX at 13c80c0. Governed control/protocol/prompt changes after the seal are rejected; narrow records allowlist inspected and regressions independently rerun. |
| [x] | SETUP-103 | VERIFIED_DONE | Author CLAUDE, verifier CODEX at 13c80c0. Control/protocol are in the patch; actual handoff records remain excluded. Moving the old-patch fixture under collaboration/handoffs is correct; assertions preserved. |
| [ ] | SETUP-104 | IMPLEMENTED_PENDING_REVIEW | Incoming CLAUDE fix at 13c80c0: CHANGES_REQUIRED by CODEX. Two independent regressions proved an old slot could be resealed using a later code anchor or deleted and recreated. CODEX added pre-seal absence, full reachable-history and shallow-checkout guards; 62 script tests now pass. New correction awaits CLAUDE/developer verification. |
| [x] | SETUP-105 | VERIFIED_DONE | Author CLAUDE, verifier CODEX at 13c80c0. Missing receipt has an explicit path/ref ValueError; wrong-cycle, missing-slot and uncommitted-draft cases independently pass. |
| [ ] | SETUP-106 | BLOCKED_AUTOMATIC_PUBLISHING | Claude's session reserves GitHub writes for the developer. For the manual test, Claude prepares a local response commit and the developer publishes it, preserving authorship as with 13c80c0. This unblocks the manual experiment; unattended publishing policy remains unresolved. |
| [ ] | SETUP-107 | OPEN | Exact predecessor/cycle/role/base validation still needs implementation in the launcher or a separate incoming-context check. PREDECESSOR-CHECK-DESIGN.md proposes trusted inputs, chain validation and acceptance cases; no launcher check is claimed. |
| [ ] | TRANSFER-002 | PENDING | Developer-published Claude review at 13c80c0 independently checked by Codex: four fixes verified, one follow-up implemented pending peer review. The real manual exchange remains NOT RUN; current request is manual-2026-11-16T122945Z. |
| [ ] | TRANSFER-003 | BLOCKED | Legacy local runner is not portable; do not invoke it for GitHub handoffs. Validate host launching, exact predecessor selection, single-run locks and timeouts before ACTIVE. |
| [ ] | TRANSFER-004 | BLOCKED | Connector PR creation and branch-file reads return 404 despite successful standard Git publication and fetch. No PR exists from this task. Open the prepared B02 PR in GitHub; the cause of the connector failure is not established. |
| [ ] | WORKFLOW-003 | BLOCKED | Old review/nightly at 92c581c65f16ac83bc24f949a5559ca742561ba0 has three unintegrated local fix commits. Current main is 23c9d0bbbe6323efcad213a0defe4b7128442fe8. No reset, merge or application cherry-pick was performed. |

Manual test update: SETUP-108 is IMPLEMENTED_PENDING_REVIEW, author CODEX.
The old request's protocol hash became stale after Claude's changes; its
actual location is collaboration/tests, with no scheduled ready receipt.
A fresh immutable request supersedes it. No real test response is recorded
yet. See TEST-PLAN.md and the timestamped Codex peer review under reviews/.

## Historical application findings to revalidate

These summarize the existing local ledger from the 2026-11-16 06 review.
Its reviewed main was `a4b094dd018d99774e43095e6320bb644fb560c6`, not the newer
main used for this package. No historical PASS is carried forward as current
acceptance. The original reports and evidence are preserved locally; they
have not been bulk-published into this public repository.

| IDs | Historical concern | Required next verification |
|---|---|---|
| V3-001, V3-010 | Capacity-changing edit versus confirmation/reactivation; locked-row revalidation | Preserve intended guards; reproduce races on current code with real PostgreSQL |
| V3-002, V3-012, V3-014 | Money-pair constraints, test fixtures, duplicate migration version 20261119090000 across branches | Inspect applied history; resolve safely; fresh/upgrade/round-trip tests and written human approval |
| V3-005, V3-013 | Shortened stays across availability, hold and booking | Real database persistence, boundary/DST and fixed-duration controls |
| V3-006 | Public duplicate bookings under concurrency | Two-request race, distinct idempotency keys and tenant/location controls |
| V3-007 | Idempotency response-persistence failure and fencing | Fault injection after committed effect, replay/ownership/isolation proof |
| V3-008 | Credential in a mixed-case manage-token URL could reach logs | Reproduce using synthetic tokens on current main; inspect the local correction |
| V3-015 | Assignment and cancellation lock order inversion | Current source inspection and barrier-controlled PostgreSQL races |
| V3-016 | Overnight waitlist arrival uses business date as calendar date | Current canonical time mapping, overnight and DST controls |
| V3-003 | Database acceptance unavailable in previous session | Establish an approved isolated test target; do not infer global DB absence |
| BASELINE-001, BASELINE-002 | Prior property-test timeout; older dependency advisory | Reproduce/re-audit before making a current claim |
| WORKFLOW-001, WORKFLOW-002 | Earlier handoff inaccuracies and command denials | Separate actual tool evidence from narrative; do not widen permissions speculatively |

V3-004/009/011 and SETUP/DECISION closures in the old ledger are historical
only. The full preserved legacy ledger remains the audit source until its
references can be sanitized and published without misleading current claims.
No current application issue is marked VERIFIED_DONE by this migration.
