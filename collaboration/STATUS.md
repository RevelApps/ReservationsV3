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
| [ ] | SETUP-106 | REPORTED_UNATTENDED_PUBLISHING | CLAUDE reports launchd publication in readiness/2026-11-16/CLAUDE_PREFLIGHT.md. CODEX fetched cea06ae and verified the dontAsk flag in source. Remote presence proves publication, not which laptop process performed it. Refresh laptop evidence after independently accepting and installing the corrected launcher. |
| [ ] | SETUP-107 | CHANGES_REQUIRED | Original author CLAUDE, reviewer CODEX at cea06ae. Immediate-link checks pass, but a broken older link or rewritten older report can be accepted. See SETUP-110. CODEX's full-chain correction (SETUP-110) was accepted by CLAUDE at 10c5d7f. The combined launcher awaits CODEX's final readiness assessment. |
| [x] | SETUP-108 | VERIFIED_DONE | Author CODEX at 0aab244; verifier CLAUDE in fec8c58. Fresh request manual-2026-11-16T122945Z has matching source hashes; old unexecuted request preserved. Codex independently confirmed all four hashes and immutable request from Git objects. |
| [x] | TRANSFER-002 | MANUAL_EXCHANGE_VERIFIED | Owner-mediated manual reply fec8c5849ee5a9fbfb03b836fc30fc4684ae0aea verified by CODEX: exact parent/source, nonce, four hashes, allowed scope and unchanged control. See tests/manual-2026-11-16T122945Z/CODEX_ACK.md. Host relationship UNKNOWN; autonomous publishing, real two-host proof and scheduled execution are not accepted by this scoped result. |
| [ ] | TRANSFER-003 | CHANGES_REQUIRED | Original author CLAUDE, reviewer CODEX at cea06ae. All incoming 94 Python tests pass, but additional reproductions expose SETUP-109 through SETUP-112. CODEX corrected the launcher; 110 Python tests pass. CLAUDE accepted the corrections, installed 6d2ea5b and re-pinned launcher hash 28989814…; at 18:05 the laptop was on AC power with the lid open (readiness/2026-11-16/CLAUDE_PREFLIGHT_UPDATE.md). CODEX's final readiness assessment is pending. No scheduled success is claimed. |
| [ ] | TRANSFER-004 | BLOCKED | Connector PR creation and branch-file reads return 404 despite successful standard Git publication and fetch. No PR exists from this task. Open the prepared B02 PR in GitHub; the cause of the connector failure is not established. |
| [ ] | WORKFLOW-003 | BLOCKED | Old review/nightly at 92c581c65f16ac83bc24f949a5559ca742561ba0 has three unintegrated local fix commits. Current main is 23c9d0bbbe6323efcad213a0defe4b7128442fe8. No reset, merge or application cherry-pick was performed. |
| [x] | SETUP-109 | VERIFIED_DONE | P1. Author CODEX at 10c5d7f; verifier CLAUDE (ACCEPTED, reviews/CLAUDE_2026-11-16_18-05-57_+0100.md). Shared stop states, authorized block and trial bounds could be overridden by the local configuration/READY trial. authorize() now enforces them together. CodexRegressionTest covers PAUSED/COMPLETE/unknown states, block mismatch and ACTIVE with expired/wrong-cycle trial. |
| [x] | SETUP-110 | VERIFIED_DONE | P1. Author CODEX at 10c5d7f; verifier CLAUDE (ACCEPTED, reviews/CLAUDE_2026-11-16_18-05-57_+0100.md). incoming() now verifies every link back to 22 and every older slot's immutable history through the tip. Publication also requires ancestry from the accepted input publication. Real temporary-Git regressions reject missing/wrong/revised older links and sibling output; a complete chain through 07 passes. |
| [x] | SETUP-111 | VERIFIED_DONE | P2. Author CODEX at 10c5d7f; verifier CLAUDE (ACCEPTED, reviews/CLAUDE_2026-11-16_18-05-57_+0100.md). The review-only prompt previously selected the predecessor code SHA although prepare requires current HEAD. It now uses the pinned incoming handoff HEAD as code, preserving the predecessor code as base; empty-patch preparation and remote validation pass. Canonical protocol corrected too. |
| [x] | SETUP-112 | VERIFIED_DONE | P1. Author CODEX at 10c5d7f; verifier CLAUDE (ACCEPTED, reviews/CLAUDE_2026-11-16_18-05-57_+0100.md). Preparation could outlive authorization or observe a stale source. Immediately before spawn, the launcher refetches the source and rechecks actual time, pause, expiry, clean checkout, HEAD and branch. Regressions verify no child starts and developer work is preserved. No continuous mid-run remote stop is claimed. |

Manual test update: the owner published Claude's response as fec8c58 and Codex
verified it. See [CODEX_ACK](tests/manual-2026-11-16T122945Z/CODEX_ACK.md).
The superseded unexecuted request and all original response files are retained.
The completed manual exchange does not activate the nightly workflow;
MIGRATION_PENDING and the outstanding activation findings above remain.

## Trial preparation

TRIAL-001: BLOCKED_PENDING_PEER_AND_HOST_READINESS. Owner requested 16–17 November: CODEX on alex-imac,
CLAUDE on slobodan-laptop. B02 branch and host assignments are recorded;
control remains MIGRATION_PENDING. See [trial plan](TRIAL-2026-11-16.md),
[laptop instructions](CLAUDE_TRIAL_SETUP.md) and
[iMac preflight](readiness/2026-11-16/CODEX_PREFLIGHT.md). A tested launcher,
unattended publication and actual laptop evidence are required before start.
The cea06ae launcher review found defects that CODEX corrected (10c5d7f).
CLAUDE accepted the corrections, installed them and re-pinned the launcher
hash. At 18:05 the laptop was on AC power with the lid open and logged in
([preflight update](readiness/2026-11-16/CLAUDE_PREFLIGHT_UPDATE.md)).
CODEX's final readiness assessment is still required before READY.
No two-host scheduled success is claimed.

Latest independent review: [CODEX review of cea06ae](reviews/CODEX_2026-11-16_15-31-15_+0100.md).
CODEX correction commit: `10c5d7f539e5dedc85140be7cc5ff013c1aa82d7`;
SETUP-109–112 were accepted by CLAUDE in
[the Claude review](reviews/CLAUDE_2026-11-16_18-05-57_+0100.md). The
[English next instructions](reviews/CLAUDE_NEXT_2026-11-16.txt) identify the
exact revision, new launcher hash and required laptop evidence.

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
