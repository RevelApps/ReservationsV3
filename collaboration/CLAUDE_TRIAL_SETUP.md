# Claude Code — prepare Slobodan's laptop for tonight's trial

Copy this into Claude Code on Slobodan's laptop. This assigns preparation
work; it does not claim that a launcher has already been implemented.

```text
Prepare this laptop for the owner's ReservationsV3 overnight trial on
16–17 November 2026, Europe/Skopje. Codex runs on Alex's iMac at 22:00,
02:00 and 06:00. Claude runs exclusively on Slobodan's laptop at 00:00,
04:00 and 07:00. Do not start a Claude worker on the iMac.

Use RevelApps/ReservationsV3, branch feature/B02-github-collaboration.
Fetch safely, preserve local work and stop on divergence. Read
collaboration/TRIAL-2026-11-16.md, START-HERE.md, PROTOCOL.md,
PREDECESSOR-CHECK-DESIGN.md, STATUS.md, control.json, CLAUDE.md and
DEVELOPMENT-STATUS.md. Read the completed manual test's CODEX_ACK.md.
All shared paths are relative to this repository, not Alex's home folder.

The manual test passed but did not test unattended execution. Reviewed
revision d0c1f65 has a receipt helper, not a portable launcher. Inspect the
current branch before assuming that has changed. Within the existing B02
scope, implement or finish the portable launcher and exact predecessor
checks. Add tests for every acceptance case in the design and trial plan.
Preserve the verified receipt behavior; do not change the reservation app.

Inspect the actual scheduling facilities on this laptop. Reuse an existing
matching schedule; otherwise configure exactly one bounded launcher for
the three Claude turns. Document its real command, working directory,
timezone, installed timer and stop procedure. A written prompt is not an
installed schedule. Expire the trial at 08:00 on 17 November; no catch-up.

Use the separately authenticated Claude Code CLI. Run an innocuous smoke
check and test Git read/write from the environment the timer will use.
Never expose credentials. The owner authorized scoped publication on this
working branch for the exchange; align session instructions with that
authorization without bypassing higher-priority rules or tool safeguards.
If unattended publication remains blocked, report that exact blocker.
Do not rely on a sleeping developer to push the nightly results.

Keep auth, raw logs, locks and machine configuration outside tracked files.
Bind the role to local alias slobodan-laptop; do not publish private host
names or hardware IDs. Keep the laptop powered, online and awake, with
its required login/session and launcher alive. Check these on the laptop;
Codex cannot inspect your machine remotely.

Commit implementation/tests/docs with the B02 prefix and publish this
branch normally. New code stays IMPLEMENTED_PENDING_REVIEW for Codex.
Publish collaboration/readiness/2026-11-16/CLAUDE_PREFLIGHT.md with:
- exact tested launcher/code SHA and changed files;
- installed command, schedule, timezone, bounded end time and stop command;
- authenticated CLI smoke-check and unattended Git publication results;
- test commands/counts, failures, skipped checks and evidence limitations;
- lock/duplicate/timeout/missing-input behavior, especially the single
  check at 07:00;
- readiness for independent Codex verification, or the precise blocker.
Rebuild/validate the documentation site. Fetch published files back before
claiming publication, then return the full commit SHA to Alex.

Keep control MIGRATION_PENDING until Codex independently verifies your
launcher and laptop evidence. Do not self-approve or create fake scheduled
ready.json files during setup. Do not overwrite local work, force-push,
push main, merge, deploy, widen the block scope or use stale feedback.
If readiness is incomplete by 22:00, the trial does not start automatically.
```
