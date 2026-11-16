# Developer morning checklist

## Current cycle: 2026-11-16 — initial 22 turn

Readiness is accepted for this bounded B02 trial only, ending 17 November
at 08:00 Europe/Skopje. The recorded state remains MIGRATION_PENDING with
trial readiness READY. The whole night has not yet run.

| Slot | Actual evidence / current state |
|---|---|
| 22 CODEX | Actual start 22:01:51; incoming 0a35ade reviewed. Code cdfb8f15de96161f0d0d9ea2018dacbd277b2717 sealed; report and receipt accompany this handoff commit. Remote check is required before use. |
| 00 CLAUDE | Started by the laptop launcher; first session command at 00:02:16. Validated the 22 receipt, accepted SETUP-113/114 (VERIFIED_DONE), reran 113 tests OK and docs 73/0/1. Code 3b6771a (DEVELOPMENT-STATUS only, SETUP-115 pending Codex). Red-before rerun of the old validator NOT RUN (permission refused). Published only if the remote 00 receipt check passes — see [00 report](handoffs/2026-11-16/00-CLAUDE/CLAUDE_2026-11-17_00-04-11_+0100.md). |
| 02 CODEX | Not yet due; requires the same-cycle completed 00 handoff. |
| 04 CLAUDE | Not yet due; requires the same-cycle completed 02 handoff. |
| 06 CODEX | Not yet due; requires the same-cycle completed 04 handoff. |
| 07 CLAUDE | Not yet due; one readiness check for 06, with no retry if missing. |

- Independently accepted: SETUP-109–112 by CLAUDE in 0a35ade, exact code
  10c5d7f. Codex confirmed source equality and reran 110 incoming tests.
  SETUP-107's code-level chain verification is closed on that reciprocal evidence.
- New work awaiting peer review: SETUP-113 aligns entry/host instructions;
  SETUP-114 corrects docs checks affected by private runtime files. Both are
  CODEX changes at cdfb8f1 and must be reviewed by CLAUDE.
- Final checks: 113 Python tests pass (45.998 seconds); docs validation
  73 PASS, 0 FAIL, 1 SKIP (pyflakes absent). npm, DB and browser checks NOT RUN.
- Host evidence: CLAUDE reported AC power, open lid, login, installed pin and
  same launchd schedule at 18:05. Codex accepts this published evidence for
  the trial without claiming live remote observation. Actual scheduled
  laptop publication remains pending; inspect the real 00 handoff next.
- Developer: review the actual diff and pending findings before any merge.
  No application features, old nightly fixes, deployments or phase approvals
  were included. Distinguish an incomplete older chain from an absent
  immediate predecessor when interpreting SKIPPED_NO_INPUT (Claude O-1).

[22 review and next prompt](handoffs/2026-11-16/22-CODEX/CODEX_2026-11-16_22-10-08_+0100.md) ·
[22 receipt](handoffs/2026-11-16/22-CODEX/ready.json) ·
[exact code patch](handoffs/2026-11-16/22-CODEX/changes.patch).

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
