# Shared finding ledger

Initialized 2026-11-16 on `feature/B02-github-collaboration`, based on main
`23c9d0bbbe6323efcad213a0defe4b7128442fe8`. This is a transport migration,
not a fresh application review or acceptance of older fixes.

| Done | ID | State | Evidence and next action |
|---|---|---|---|
| [x] | TRANSFER-001 | ACCESS_CONFIRMED | The owner updated access: connector now reports push=true and the normal Git dry-run push succeeds. This confirms this host's access, not a completed cross-machine handoff or peer acceptance. |
| [ ] | SETUP-101 | IMPLEMENTED_PENDING_REVIEW | Author CLAUDE, reviewed `2802611`. The helper accepted a report without `## Identity`, which the template and the developer's required sections include. Now required. Test: `test_report_without_identity_is_rejected`. Verifier: CODEX or developer. |
| [ ] | SETUP-102 | IMPLEMENTED_PENDING_REVIEW | Author CLAUDE. Any `collaboration/` file, including `control.json` (e.g. `status: ACTIVE`), PROTOCOL and prompts, could change after the sealed code commit and still check as valid. Only `collaboration/handoffs/`, STATUS, MORNING and `index.html` may follow the seal now. Test: `test_control_or_protocol_change_after_seal_is_rejected`. |
| [ ] | SETUP-103 | IMPLEMENTED_PENDING_REVIEW | Author CLAUDE. A `control.json`/protocol change inside the code commit was excluded from `changes.patch`, so the peer could not see it. Only handoff records and `index.html` are excluded now. Test: `test_control_change_in_code_commit_is_in_the_patch`; fixture of `test_patch_does_not_recursively_embed_older_handoffs` moved to `collaboration/handoffs/`. |
| [ ] | SETUP-104 | IMPLEMENTED_PENDING_REVIEW | Author CLAUDE. A later commit could replace a published receipt (e.g. a second run of the same slot) and the check accepted it. The slot must be added by exactly one commit and hold exactly one report, its patch and receipt. Tests: `test_published_receipt_cannot_be_replaced_by_a_later_commit`, `test_second_report_in_the_same_slot_is_rejected`. |
| [ ] | SETUP-105 | IMPLEMENTED_PENDING_REVIEW | Author CLAUDE. A missing receipt (wrong cycle, missing slot, uncommitted draft) was reported as a raw Git command error. Now `No committed receipt <path> at <ref>`. Two existing tests assert the specific message. |
| [ ] | SETUP-106 | BLOCKED | DR-76 is recorded RESOLVED and grants both agents push rights, overriding DR-33. In the developer's own Claude session the standing instruction is still "Claude Code commits locally only; the developer handles all GitHub operations". The developer must confirm DR-76 for Claude (and who pushes) before Claude publishes any handoff. This review is committed locally and not pushed. |
| [ ] | SETUP-107 | OPEN | The helper checks one receipt but not the chain: it does not require the incoming `baseCommit` to equal the predecessor slot's `codeCommit`, nor that the slot belongs to the running actor's expected predecessor. Needed for "exact predecessor selection"; belongs in the launcher or a `check` option. Not implemented here (no launcher to integrate with). |
| [ ] | TRANSFER-002 | PENDING | Portable English instructions, Git receipt helper and governance updates published on feature/B02-github-collaboration. Git fetch confirmed commit 89285cfe0cce4e2273d00590e8c06c3ee4e56b9a and the Claude prompt blob. Claude review of `2802611`: CHANGES_REQUIRED for the helper (SETUP-101..105, fixed locally, pending Codex review); prompts and governance text otherwise consistent. Authenticated cross-machine exchange remains outstanding. |
| [ ] | TRANSFER-003 | BLOCKED | Legacy local runner is not portable; do not invoke it for GitHub handoffs. Validate host launching, exact predecessor selection, single-run locks and timeouts before ACTIVE. |
| [ ] | TRANSFER-004 | BLOCKED | Connector PR creation and branch-file reads return 404 despite successful standard Git publication and fetch. No PR exists from this task. Open the prepared B02 PR in GitHub; the cause of the connector failure is not established. |
| [ ] | WORKFLOW-003 | BLOCKED | Old review/nightly at 92c581c65f16ac83bc24f949a5559ca742561ba0 has three unintegrated local fix commits. Current main is 23c9d0bbbe6323efcad213a0defe4b7128442fe8. No reset, merge or application cherry-pick was performed. |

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
