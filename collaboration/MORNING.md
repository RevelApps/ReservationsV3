# Developer morning checklist

2026-11-16 — migration preparation; no new application implementation.

- Prepared: portable Codex/Claude instructions, shared control/status,
  timestamped handoff contract and exact Git change receipts.
- Independently accepted: none in this migration. Claude has not reviewed it.
- Published: feature/B02-github-collaboration; a real push and subsequent Git
  fetch confirmed the exact commit and Claude prompt. PR creation through the
  connector returns 404, so no PR was created. See MIGRATION for the compare link.
- Nightly execution: migration guard active; the old local-only exchange must
  not continue as though the remote Claude session could read it.
- Existing application fixes: preserved on the old review/nightly branch,
  not applied to current main; see WORKFLOW-003 in [STATUS.md](STATUS.md).
- Next: open the prepared PR, let Claude fetch and inspect the branch, validate
  the portable launcher, then activate one explicitly scoped block branch.
- Main merges, phase approvals and high-risk sign-offs remain developer work.

For future cycles, replace this summary with links to that cycle's exact
reports and code commits. List implemented, independently verified, pending
review, blocked and owner-approved work separately. Never mark an item Done
just because its implementer reported successful tests.
