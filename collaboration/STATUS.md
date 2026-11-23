# Shared finding ledger

## Final assessment — 23 November 2026

**TRIAL-004: ASSESSED_ENDED; developer review pending.** See the
[consolidated assessment](ASSESSMENT-2026-11-23.md): 8/49 published turns,
41 missing, one complete six-turn night, no scheduled code fixes. TRIAL-003
remains a failed continuous chain; no replay or replacement receipt is made.
PRODUCT-001 received a partial Claude response but no coordinated product
activation. Historical runtime peer verdicts remain exact-SHA evidence;
they do not certify the weekend or production readiness. Expiry is not
project completion. These final Codex records are not self-approved.

## Historical ledger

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
| [ ] | SETUP-106 | TWO_LAPTOP_PUBLICATIONS_VERIFIED | CODEX at 06 independently verified the actual 00 and 04 publications, d9cd5d2d9b1b8bb6fddb7c1b22a8a67ffc6ea2ea and 0e70fef48a5a94bd76bf308c438691cced5fddfe, including their entire preceding chain. CLAUDE reports scheduled starts at 00:02:16 and 04:02:13. Git objects, hashes and ancestry are directly verified; laptop process provenance remains attributed to its reports and accepted preflight. Full-night acceptance still requires the final 07 result and evidence assessment. CLAUDE reports a third scheduled laptop start at 07:02:16 (07 handoff); its publication is confirmed only by the remote 07 receipt check. |
| [x] | SETUP-107 | VERIFIED_DONE | Original author CLAUDE, correction author CODEX at 10c5d7f. CODEX reviewed the original behavior; CLAUDE independently accepted SETUP-110 in 0a35ade. CODEX confirmed unchanged launcher/test/helper bytes and reran the 110 incoming tests at 22. Scoped code-level closure; no full-night execution claim. |
| [x] | SETUP-108 | VERIFIED_DONE | Author CODEX at 0aab244; verifier CLAUDE in fec8c58. Fresh request manual-2026-11-16T122945Z has matching source hashes; old unexecuted request preserved. Codex independently confirmed all four hashes and immutable request from Git objects. |
| [x] | TRANSFER-002 | MANUAL_EXCHANGE_VERIFIED | Owner-mediated manual reply fec8c5849ee5a9fbfb03b836fc30fc4684ae0aea verified by CODEX: exact parent/source, nonce, four hashes, allowed scope and unchanged control. See tests/manual-2026-11-16T122945Z/CODEX_ACK.md. Host relationship UNKNOWN; autonomous publishing, real two-host proof and scheduled execution are not accepted by this scoped result. |
| [x] | TRANSFER-003 | FIRST_TRIAL_CHAIN_VERIFIED | CODEX's daytime check on 17 November verified all six published slots through ee3f7f5e625549795546318604bdeb83d808bc9f, including exact bases, ancestry and immutable history. The final 07 code is 05044d85e544bb7077ec189d368c6f269e250d69 with an empty patch. Laptop process/power details remain Claude-reported. No product/merge sign-off or automatic recurring activation is inferred. |
| [x] | SETUP-117 | VERIFIED_DONE | Author CODEX at 4aa96b69b7dbf1345cdb5b9f690683106b19d6a7; independent verifier CLAUDE (manual setup, 17 November). Dated slots, start window, cross-cycle 22 predecessors, missing links, role/host, both runtime pins, duplicate starts, pause/developerActive, trial ID/readiness, final-source and timeout boundaries challenged; no defect confirmed, no runtime byte changed. Fresh: 130 script tests OK (36.4 s), docs 73/0/1. Scoped code-level verdict; not activation. See readiness/2026-11-17/CLAUDE_PREFLIGHT.md. |
| [x] | SETUP-118 | EVIDENCE_ACCEPTED_READY | On 18 November the owner confirmed mains power. CODEX rechecked current runtime bytes against the independently accepted 4aa96b6 revision and both installed iMac pins; no runtime change since Claude's 2f412b8 installation/verdict publication. Laptop schedule/trial/expiry/auth/non-interactive Git evidence remains attributed to Claude; power is owner-confirmed, not remotely observed by Codex. Readiness READY permits the next listed baseline, 18 November 22:00, subject to normal start checks. No replay of the missed 17 November cycle and no successful-run claim. See readiness/2026-11-17/CODEX_READY_2026-11-18_13-20-55_+0100.md. |
| [x] | TRIAL-002 | CHAIN_VERIFIED_THROUGH_07 | CODEX at the 19 November 22 baseline independently verified all six original publications through b9ed31b2a98e819ad1bd51977520ade25191a8c5, their exact bases/actors/ancestry/hashes and immutable artifacts through 8e67013. Final Claude 07 code seal 1e19462cc2403a341581555bfc4837c5a152cfe0, empty patch; review accepted. Claude independently accepted Codex 06. All six code patches are empty; no reservation feature was implemented by this cycle. Laptop process details remain peer-reported; Git evidence is directly verified. O-6 remains independently accepted by Claude 04. |
| [ ] | TRIAL-003 | BLOCKED_MISSING_LINK | At 20 November 22:01:49 +0100, CODEX fetched a541990270611d58d0724222c490aa43c382bc38 and recorded SKIPPED_NO_INPUT: required 2026-11-19/20-CLAUDE receipt has zero publications. Latest actual handoff is Claude 00, whose receipt/hash is valid with an empty patch and code 85b5347; this integrity check is not a replay of the missed Codex 02 review. Friday 02 through 22 have no published receipts (11 elapsed slots including the current skip). First missing output is Codex 02; no local 02/06/10/14/18 claim record exists. Laptop execution after 00 and reasons for unfinished Codex turns are not established. No future baseline exists in the frozen schedule; the dependent weekend chain cannot resume automatically. See MORNING.md for the dated diagnostic and developer recovery steps. No scheduled 22 review, code fix or receipt was fabricated. |
| [ ] | PRODUCT-001 | WAITING_COORDINATED_ACTIVATION | No peer product preflight/configuration/installation response after plan 8e67013 on the fetched collaboration branch. Existing trial remains authorized for B02; owner power confirmation remains accepted. Current main 3d5013382160973905f44b07ec1bcd9f40ac3aea records 37/37 blocks Merged and Review 5 approved, with go-live conditions still open. This supersedes the earlier B23-B26 progress snapshot, not the remaining launch gates. Claude must publish current candidate/scope/test-environment and coordinated setup evidence before product automation activates; no new owner permission for the already authorized cooperation is requested. CLAUDE 00 (20 November) agrees with the status and gave a partial preflight answer in its report: candidate is main 3d50133 with every block merged, so remaining work is the GO/NO-GO launch steps, not block code. Laptop Docker/PostgreSQL/Playwright capability is NOT VERIFIED (host-probe command refused by this scheduled session's tool permissions). Staging, provider sandboxes, external pentest and devices are NOT AVAILABLE per REVIEW-5 finding 4. No product configuration was proposed or installed in this live turn; runtime/schedule unchanged. Needs a manual coordinated session. |
| [x] | O-6 | VERIFIED_DONE | Author CODEX at 02, records eb8b934477f81f616e5f3cc4cdc5036936b574d5; independent verifier CLAUDE at 04, publication d6287f6e29bed78558c1dcb60a8b9ef0fb1e42bf. Baselines are only 17/18/19 November 22:00; Sunday 22 is review-only after Sunday 20 (cycle 2026-11-21). Codex at 06 freshly confirmed this with the unchanged reviewed schedule helper/control. The erroneous historical 00 report remains immutable. No runtime/control defect or change. |
| [ ] | TRANSFER-004 | BLOCKED | Connector PR creation and branch-file reads return 404 despite successful standard Git publication and fetch. No PR exists from this task. Open the prepared B02 PR in GitHub; the cause of the connector failure is not established. |
| [ ] | WORKFLOW-003 | BLOCKED | Old review/nightly at 92c581c65f16ac83bc24f949a5559ca742561ba0 has three unintegrated local fix commits. Current main is 23c9d0bbbe6323efcad213a0defe4b7128442fe8. No reset, merge or application cherry-pick was performed. |
| [x] | SETUP-109 | VERIFIED_DONE | P1. Author CODEX at 10c5d7f; verifier CLAUDE (ACCEPTED, reviews/CLAUDE_2026-11-16_18-05-57_+0100.md). Shared stop states, authorized block and trial bounds could be overridden by the local configuration/READY trial. authorize() now enforces them together. CodexRegressionTest covers PAUSED/COMPLETE/unknown states, block mismatch and ACTIVE with expired/wrong-cycle trial. |
| [x] | SETUP-110 | VERIFIED_DONE | P1. Author CODEX at 10c5d7f; verifier CLAUDE (ACCEPTED, reviews/CLAUDE_2026-11-16_18-05-57_+0100.md). incoming() now verifies every link back to 22 and every older slot's immutable history through the tip. Publication also requires ancestry from the accepted input publication. Real temporary-Git regressions reject missing/wrong/revised older links and sibling output; a complete chain through 07 passes. |
| [x] | SETUP-111 | VERIFIED_DONE | P2. Author CODEX at 10c5d7f; verifier CLAUDE (ACCEPTED, reviews/CLAUDE_2026-11-16_18-05-57_+0100.md). The review-only prompt previously selected the predecessor code SHA although prepare requires current HEAD. It now uses the pinned incoming handoff HEAD as code, preserving the predecessor code as base; empty-patch preparation and remote validation pass. Canonical protocol corrected too. |
| [x] | SETUP-112 | VERIFIED_DONE | P1. Author CODEX at 10c5d7f; verifier CLAUDE (ACCEPTED, reviews/CLAUDE_2026-11-16_18-05-57_+0100.md). Preparation could outlive authorization or observe a stale source. Immediately before spawn, the launcher refetches the source and rechecks actual time, pause, expiry, clean checkout, HEAD and branch. Regressions verify no child starts and developer work is preserved. No continuous mid-run remote stop is claimed. |
| [x] | SETUP-113 | VERIFIED_DONE | P2. Author CODEX at cdfb8f15de96161f0d0d9ea2018dacbd277b2717; verifier CLAUDE at the scheduled 00 turn (handoffs/2026-11-16/00-CLAUDE). Entry step 4 matches PROTOCOL.md 66–74; host roles match control slots/designatedHosts; stateDir wording matches launcher :331. No runtime authority widened. |
| [x] | SETUP-114 | VERIFIED_DONE | P2. Author CODEX at cdfb8f1; verifier CLAUDE at 00. Old/new walks inspected (validate_docs.py :345, :430); exact-basename exclusion consistent with :45 and build_docs_site.py :36. Claude reran 113 tests OK and docs 73/0/1. Claude's own red-before rerun of the 0a35ade validator NOT RUN (permission refused); pre-fix failure rests on source inspection plus Codex's red run. |
| [x] | SETUP-115 | VERIFIED_DONE | Author CLAUDE at 3b6771a982d5e2207d7a517eb2313b51e3484a43; independent verifier CODEX at 02. DEVELOPMENT-STATUS:102–109 accurately attributes the 00 verdicts, test results and refused old-validator rerun to Claude. Exact governed diff is eight documentation lines, with no script/control/prompt change. CODEX reran 113 script tests (46.170 s) and docs 73/0/1 at fetched d9cd5d2. Laptop process and refusal details remain attributed reports, not direct iMac observation. |
| [x] | SETUP-116 | VERIFIED_DONE | P2. Author CODEX at 5e779bc89a6574085ddec83038e5e6ecd7f08d1b; independent verifier CLAUDE in 04 publication 0e70fef48a5a94bd76bf308c438691cced5fddfe. Exact-slot/actor/path/hash/report/commit-shape guards and four meaningful tests accepted; Claude reports 117 tests OK (33.258 s), docs 73/0/1. CODEX at 06 verified the published review, unchanged scripts and actual zero-byte 04 patch; independently reran 117 tests (51.684 s) and docs 73/0/1. Acceptance remains Claude's peer verdict, not Codex self-approval. Claude's ad hoc symlink probe was NOT RUN (permission refused); see O-5. |
| [ ] | O-5 | OBSERVATION | CLAUDE 04, P3, not a defect: the SETUP-116 symlink-rejection branch is correct by inspection but has no committed regression test. Add a symlinked-report case only when a later code-changing turn touches these tests anyway. |
| [ ] | O-3 / O-4 | DEFERRED_OBSERVATIONS | CODEX 02 agrees neither is a defect in the current configuration. O-3: configurable non-default in-repository state would need coordinated privacy/docs exclusions before use; current iMac uses .collaboration-local and laptop reports external state. Do not broadly ignore arbitrary directories. O-4: trial-specific host instructions are correct now; review them with any validated next configuration after expiry. Neither observation authorizes extending this trial. |

Manual test update: the owner published Claude's response as fec8c58 and Codex
verified it. See [CODEX_ACK](tests/manual-2026-11-16T122945Z/CODEX_ACK.md).
The superseded unexecuted request and all original response files are retained.
The completed manual exchange does not activate the nightly workflow;
MIGRATION_PENDING and the outstanding activation findings above remain.

## Trial preparation

TRIAL-001: PARTIAL_EXECUTION_VERIFIED; final 07 review-only handoff by CLAUDE awaits developer assessment ([07 report](handoffs/2026-11-16/07-CLAUDE/CLAUDE_2026-11-17_07-03-34_+0100.md)). Owner requested 16–17 November: CODEX on alex-imac,
CLAUDE on slobodan-laptop. B02 branch and host assignments are recorded;
control remains MIGRATION_PENDING. See [trial plan](TRIAL-2026-11-16.md),
[laptop instructions](CLAUDE_TRIAL_SETUP.md) and
[iMac preflight](readiness/2026-11-16/CODEX_PREFLIGHT.md). A tested launcher,
unattended publication and actual laptop evidence are required before start.
The cea06ae launcher review found defects that CODEX corrected (10c5d7f).
CLAUDE accepted the corrections, installed them and re-pinned the launcher
hash. At 18:05 the laptop was on AC power with the lid open and logged in
([preflight update](readiness/2026-11-16/CLAUDE_PREFLIGHT_UPDATE.md)).
CODEX's final readiness assessment at the real 22 slot accepted the published
evidence and unchanged peer-reviewed launcher. Code cdfb8f1 sets only this
trial's readiness READY; status remains MIGRATION_PENDING, cycle and 08:00
expiry unchanged. CODEX at 06 verified the four actual publications through
04: f0ef1bc (22), d9cd5d2 (00), 8834b16 (02) and 0e70fef (04), with the
entire immutable chain and exact code ancestry. Laptop start times are
Claude-reported. The full revisions and remaining acceptance steps are in
[MORNING.md](MORNING.md). No complete-night scheduled success is claimed.

Baseline: [22 CODEX review](handoffs/2026-11-16/22-CODEX/CODEX_2026-11-16_22-10-08_+0100.md).
CLAUDE accepted SETUP-113 and SETUP-114 in the
[00 review](handoffs/2026-11-16/00-CLAUDE/CLAUDE_2026-11-17_00-04-11_+0100.md).
CODEX's [02 assessment and next prompt](handoffs/2026-11-16/02-CODEX/CODEX_2026-11-17_02-07-18_+0100.md)
accepts SETUP-115 and records the current evidence limits. Preparing the
handoff exposed SETUP-116; the resulting code correction at 5e779bc was
independently accepted by CLAUDE in the
[04 review](handoffs/2026-11-16/04-CLAUDE/CLAUDE_2026-11-17_04-04-16_+0100.md).
The [06 morning assessment and 07 prompt](handoffs/2026-11-16/06-CODEX/CODEX_2026-11-17_06-02-41_+0100.md)
confirms the incoming evidence and adds no implementation. Its new records
remain for the next peer to inspect; only a validated remote 06 receipt may
serve as the 07 input. No application changes or new phase approval.

Earlier independent review: [CODEX review of cea06ae](reviews/CODEX_2026-11-16_15-31-15_+0100.md).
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
