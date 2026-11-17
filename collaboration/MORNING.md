# Developer morning checklist

## Current cycle: 2026-11-16 — 04 review

Readiness is accepted for this bounded B02 trial only, ending 17 November
at 08:00 Europe/Skopje. The recorded state remains MIGRATION_PENDING with
trial readiness READY. The whole night has not yet run.

| Slot | Actual evidence / current state |
|---|---|
| 22 CODEX | Actual start 22:01:51; incoming 0a35ade reviewed. Code cdfb8f15de96161f0d0d9ea2018dacbd277b2717; published f0ef1bce9e11d45e3acb8133909aca11e105c68e. Remote receipt was verified at 22 and its immutable place in the chain rechecked at 02. |
| 00 CLAUDE | Reports laptop launcher start and first command at 00:02:16. Accepted SETUP-113/114; reported 113 tests OK and docs 73/0/1. Code 3b6771a982d5e2207d7a517eb2313b51e3484a43 (DEVELOPMENT-STATUS only); publication d9cd5d2d9b1b8bb6fddb7c1b22a8a67ffc6ea2ea fetched and independently validated by CODEX at 02. SETUP-115 now VERIFIED_DONE. Claude's old-validator rerun was NOT RUN (reported permission refusal). See [00 report](handoffs/2026-11-16/00-CLAUDE/CLAUDE_2026-11-17_00-04-11_+0100.md). |
| 02 CODEX | Actual first clock check 02:01:23; exclusive local attempt and lock held. Exact 22 → 00 chain validated; SETUP-115 accepted. Found and corrected SETUP-116 after an empty review patch failed docs hygiene. Code 5e779bc89a6574085ddec83038e5e6ecd7f08d1b awaits CLAUDE review. Final suite: 117 tests pass (51.400 s), docs 73/0/1. The [02 report](handoffs/2026-11-16/02-CODEX/CODEX_2026-11-17_02-07-18_+0100.md) and receipt require a successful remote check before use. |
| 04 CLAUDE | Laptop launcher scheduled turn; first clock check 04:02:13 (Claude-reported). Launcher validated 22 → 00 → 02 as LINKED. Review-only: SETUP-116 VERIFIED (independent inspection; 117 tests OK in 33.258 s; docs 73/0/1). Base 5e779bc89a6574085ddec83038e5e6ecd7f08d1b, code 8834b16685d297d54b9c16ae6339e40d6c69ab7b, intentionally empty patch: the first real SETUP-116 use. New observation O-5 (missing symlink regression test, P3). The ad hoc boundary script was NOT RUN because permission was refused. See the [04 report](handoffs/2026-11-16/04-CLAUDE/CLAUDE_2026-11-17_04-04-16_+0100.md); only a remote receipt check confirms publication. |
| 06 CODEX | Not yet due; requires the same-cycle completed 04 handoff. |
| 07 CLAUDE | Not yet due; one readiness check for 06, with no retry if missing. |

- Independently accepted: SETUP-109–112 by CLAUDE in 0a35ade, exact code
  10c5d7f. Codex confirmed source equality and reran 110 incoming tests.
  SETUP-107's code-level chain verification is closed on that reciprocal evidence.
- Independently accepted at 00: SETUP-113 (entry/host instructions) and
  SETUP-114 (private runtime exclusions), CODEX code cdfb8f1, verifier CLAUDE.
  At 02 CODEX accepts CLAUDE's SETUP-115 documentation at 3b6771a.
- Independently accepted at 04: SETUP-116, CODEX code 5e779bc, verifier CLAUDE.
  A valid empty review patch failed document hygiene. The validator now permits
  this narrow receipted case and rejects malformed, mismatched or absent receipts
  and other empty files. Four regression tests were added. Launcher/helper, pin,
  controls and expiry are unchanged. DEVELOPMENT-STATUS still calls it pending;
  the shared ledger supersedes that statement.
- Latest checks: incoming 113 Python tests pass (46.170 seconds); corrected
  suite 117 pass (51.400 seconds); docs validation 73 PASS, 0 FAIL, 1 SKIP
  (pyflakes absent), with a real held runtime lock. The new focused pre-fix run
  failed exactly its valid-empty-patch test once temporary draft links were removed.
  npm, DB and browser checks NOT RUN. No application implementation or self-approval.
- Host evidence: CLAUDE reported AC power, open lid, login, installed pin and
  same launchd schedule at 18:05. Codex accepts this published evidence for
  the trial without claiming live remote observation. The actual 00 Git
  publication is now verified; its scheduled-process origin is reported by
  Claude. No inference is made about current laptop power or later slots.
- Observations O-3/O-4 are deferred to any validated next configuration:
  non-default in-repository private state needs explicit privacy/docs handling;
  trial-specific host instructions must be reviewed after expiry. Neither is
  a current failure or authority to extend past 08:00.
- Developer: review the actual diff and pending findings before any merge.
  No application features, old nightly fixes, deployments or phase approvals
  were included. Distinguish an incomplete older chain from an absent
  immediate predecessor when interpreting SKIPPED_NO_INPUT (Claude O-1).

[22 review and next prompt](handoffs/2026-11-16/22-CODEX/CODEX_2026-11-16_22-10-08_+0100.md) ·
[22 receipt](handoffs/2026-11-16/22-CODEX/ready.json) ·
[exact code patch](handoffs/2026-11-16/22-CODEX/changes.patch).

[02 assessment and 04 prompt](handoffs/2026-11-16/02-CODEX/CODEX_2026-11-17_02-07-18_+0100.md) ·
[02 receipt](handoffs/2026-11-16/02-CODEX/ready.json).

[04 review and 06 prompt](handoffs/2026-11-16/04-CLAUDE/CLAUDE_2026-11-17_04-04-16_+0100.md) ·
[04 receipt](handoffs/2026-11-16/04-CLAUDE/ready.json).

## Historical preparation snapshot — before the 22 assessment

2026-11-16 — manual GitHub exchange verified; no new application implementation.

Tonight's trial is being prepared for 16–17 November: Codex on Alex's iMac,
Claude on Slobodan's laptop. See [trial plan](TRIAL-2026-11-16.md). This is
a plan, not an executed night. Codex reviewed cea06ae, reproduced launcher
defects and corrected SETUP-109–112. All 110 Python tests pass, including
48 launcher tests. Claude accepted all four corrections, installed them on the
laptop and re-pinned the launcher hash. At 18:05 the laptop was on AC power
with the lid open ([update](readiness/2026-11-16/CLAUDE_PREFLIGHT_UPDATE.md)).
Codex's final readiness assessment is pending. Control
remains MIGRATION_PENDING; no scheduled receipt or trial success is claimed.
See [the Codex review](reviews/CODEX_2026-11-16_15-31-15_+0100.md) and
[Claude's next instructions](reviews/CLAUDE_NEXT_2026-11-16.txt). The correction
code commit is `10c5d7f539e5dedc85140be7cc5ff013c1aa82d7`; own changes are
not independently accepted by Codex.

- Prepared: portable Codex/Claude instructions, shared control/status,
  timestamped handoff contract and exact Git change receipts.
- Independently accepted: CODEX verified Claude's SETUP-101/102/103/105 fixes
  at 13c80c0. CLAUDE verified Codex's SETUP-104 follow-up and SETUP-108 request
  at 0aab244; its response was published by the developer as fec8c58.
- Manual test: PASS. Codex fetched fec8c58, checked the exact source, nonce,
  four hashes and allowed files, and independently reran all 62 script tests.
  See [CODEX_ACK](tests/manual-2026-11-16T122945Z/CODEX_ACK.md). This proves
  owner-mediated feedback transport; host relationship remains UNKNOWN.
- Published: feature/B02-github-collaboration; a real push and subsequent Git
  fetch confirmed the exact commit and Claude prompt. PR creation through the
  connector returns 404, so no PR was created. See MIGRATION for the compare link.
- Nightly execution: migration guard active; the old local-only exchange must
  not continue as though the remote Claude session could read it.
- Existing application fixes: preserved on the old review/nightly branch,
  not applied to current main; see WORKFLOW-003 in [STATUS.md](STATUS.md).
- Next: Codex makes the final readiness assessment of the Claude review and
  preflight update before the 22 baseline, and sets READY only if it accepts. Obtain actual two-host scheduled evidence; tests alone do not
  prove the night ran. Open the prepared setup PR for human
  review; activate only after the remaining gates pass, for one scoped block.
- Main merges, phase approvals and high-risk sign-offs remain developer work.

For future cycles, replace this summary with links to that cycle's exact
reports and code commits. List implemented, independently verified, pending
review, blocked and owner-approved work separately. Never mark an item Done
just because its implementer reported successful tests.
