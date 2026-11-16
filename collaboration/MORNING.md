# Developer morning checklist

2026-11-16 — migration preparation; no new application implementation.

- Prepared: portable Codex/Claude instructions, shared control/status,
  timestamped handoff contract and exact Git change receipts.
- Independently accepted: none in this migration. Claude has not reviewed it.
- Publication access: initial 403 resolved; connector push=true and Git dry-run
  check succeeds. See the setup branch/PR for actual published contents.
- Nightly execution: migration guard active; the old local-only exchange must
  not continue as though the remote Claude session could read it.
- Existing application fixes: preserved on the old review/nightly branch,
  not applied to current main; see WORKFLOW-003 in [STATUS.md](STATUS.md).
- Next: publish the setup branch, let Claude fetch and inspect it, validate
  the portable launcher, then activate one explicitly scoped block branch.
- Main merges, phase approvals and high-risk sign-offs remain developer work.

For future cycles, replace this summary with links to that cycle's exact
reports and code commits. List implemented, independently verified, pending
review, blocked and owner-approved work separately. Never mark an item Done
just because its implementer reported successful tests.
