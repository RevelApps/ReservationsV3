# Developer morning checklist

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
