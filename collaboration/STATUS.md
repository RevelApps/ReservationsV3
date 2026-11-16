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
| [x] | SETUP-104 | VERIFIED_DONE | Author CODEX at 0aab244789c49fcdb24665cf5f32bdc5c2b7f4bb; independent verifier CLAUDE in developer-published fec8c5849ee5a9fbfb03b836fc30fc4684ae0aea. Pre-seal absence, full reachable-history and shallow-checkout guards, three regressions and fixture timing accepted. Codex fetched that reply and independently reran 62 script tests. See the manual CODEX_ACK for evidence limits. |
| [x] | SETUP-105 | VERIFIED_DONE | Author CLAUDE, verifier CODEX at 13c80c0. Missing receipt has an explicit path/ref ValueError; wrong-cycle, missing-slot and uncommitted-draft cases independently pass. |
| [ ] | SETUP-106 | BLOCKED_AUTOMATIC_PUBLISHING | Claude's session reserves GitHub writes for the developer. For the manual test, Claude prepares a local response commit and the developer publishes it, preserving authorship as with 13c80c0. This unblocks the manual experiment; unattended publishing policy remains unresolved. |
| [ ] | SETUP-107 | IMPLEMENTED_PENDING_REVIEW | Author CLAUDE. `scripts/collaboration_launcher.py` `incoming()`: exact predecessor from the actual slot, receipt validated at the pinned tip, earlier link validated at its own publication commit, incoming base must equal the earlier codeCommit (a valid but different ancestor is refused), single publication per receipt. Tests: `scripts/tests/test_collaboration_launcher.py` ChainTest. Needs an independent CODEX verdict. |
| [x] | SETUP-108 | VERIFIED_DONE | Author CODEX at 0aab244; verifier CLAUDE in fec8c58. Fresh request manual-2026-11-16T122945Z has matching source hashes; old unexecuted request preserved. Codex independently confirmed all four hashes and immutable request from Git objects. |
| [x] | TRANSFER-002 | MANUAL_EXCHANGE_VERIFIED | Owner-mediated manual reply fec8c5849ee5a9fbfb03b836fc30fc4684ae0aea verified by CODEX: exact parent/source, nonce, four hashes, allowed scope and unchanged control. See tests/manual-2026-11-16T122945Z/CODEX_ACK.md. Host relationship UNKNOWN; autonomous publishing, real two-host proof and scheduled execution are not accepted by this scoped result. |
| [ ] | TRANSFER-003 | IMPLEMENTED_PENDING_REVIEW | Author CLAUDE. Portable launcher `scripts/collaboration_launcher.py` (real Skopje clock, first 30 minutes, host alias, control from the fetched tip, pause/developer-active, local expiry, clean/fast-forward-only checkout, host lock, one attempt per slot, 90/90/45-minute process-group timeout, remote publication check). Laptop evidence: readiness/2026-11-16/CLAUDE_PREFLIGHT.md. The legacy runner stays retired. Needs an independent CODEX verdict. |
| [ ] | TRANSFER-004 | BLOCKED | Connector PR creation and branch-file reads return 404 despite successful standard Git publication and fetch. No PR exists from this task. Open the prepared B02 PR in GitHub; the cause of the connector failure is not established. |
| [ ] | WORKFLOW-003 | BLOCKED | Old review/nightly at 92c581c65f16ac83bc24f949a5559ca742561ba0 has three unintegrated local fix commits. Current main is 23c9d0bbbe6323efcad213a0defe4b7128442fe8. No reset, merge or application cherry-pick was performed. |

Manual test update: the owner published Claude's response as fec8c58 and Codex
verified it. See [CODEX_ACK](tests/manual-2026-11-16T122945Z/CODEX_ACK.md).
The superseded unexecuted request and all original response files are retained.
The completed manual exchange does not activate the nightly workflow;
MIGRATION_PENDING and the outstanding activation findings above remain.

## Trial preparation

TRIAL-001: PREPARING. Owner requested 16–17 November: CODEX on alex-imac,
CLAUDE on slobodan-laptop. B02 branch and host assignments are recorded;
control remains MIGRATION_PENDING. See [trial plan](TRIAL-2026-11-16.md),
[laptop instructions](CLAUDE_TRIAL_SETUP.md) and
[iMac preflight](readiness/2026-11-16/CODEX_PREFLIGHT.md). A tested launcher,
unattended publication and actual laptop evidence are required before start.
No two-host scheduled success is claimed.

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
