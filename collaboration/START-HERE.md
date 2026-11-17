# Start here — on any machine

1. Open a checkout of `https://github.com/RevelApps/ReservationsV3`.
   Run `git remote get-url origin`, `git status --short --branch` and
   `git fetch origin` as separate commands. Do not discard local changes.
2. Read this directory from the **published collaboration branch**, not an
   unrelated checkout or an old chat attachment. The setup branch is
   `feature/B02-github-collaboration`. Until it is published, a remote session
   cannot read this package; report that access limitation accurately.
3. Read `collaboration/control.json`, `collaboration/PROTOCOL.md`,
   `collaboration/STATUS.md`, `CLAUDE.md`, `DEVELOPMENT-STATUS.md`, the current
   block and its approved acceptance criteria. Read the prompt for your role.
4. A scheduled turn needs a designated branch and one authorized,
   already-merged block, `developerActive: false`, no local PAUSE marker in
   the host's configured state directory, and the correct actual local time.
   Normally status is ACTIVE. For the owner's bounded trial, MIGRATION_PENDING
   is permitted only with a matching trial cycle (or an exact dated schedule
   entry in the extension), `readiness: READY` and an
   unexpired `endsAt`, as defined in PROTOCOL.md. Existing trial bounds still
   apply under ACTIVE; other shared stop states never authorize a turn.
   Otherwise skip. A manually requested documentation/setup task may proceed
   within its explicit scope while activation remains blocked.
   The current extension is described in `collaboration/TRIAL-2026-11-17-23.md`;
   the 16 November plan is historical and must not select current slots.
5. Validate the exact incoming handoff and fetch its code before inspecting
   or editing it. Follow PROTOCOL.md. A report alone is not a code delivery.

There is no requirement to have an `/Users/...` path. Find the repository root
with `git rev-parse --show-toplevel`; resolve every project path from it.
Do not run the retired Mac-specific runner or paste its absolute paths into a
remote session. Do not start a second scheduler.

## Copy into Claude Code

```text
Work in RevelApps/ReservationsV3. Fetch origin without overwriting my work.
Read collaboration/START-HERE.md and collaboration/CLAUDE_PROMPT.md from the
published collaboration branch. All paths are relative to this repository.
If those files are missing, report the remote, branch and commit you checked;
do not search Alex's Mac or invent a handoff. Follow the activation and scope
controls. Independently review Codex's actual changes, fix confirmed defects
within the authorized block, run the relevant checks, and publish your English
handoff for Codex on the designated branch. Your edits need independent review.
Do not merge, deploy, start a new block or bypass human approval gates.
```

Use the branch containing this file until the setup PR is merged. The prompt
does not grant GitHub access or activate scheduled implementation by itself.
