# Claude preflight — slobodan-laptop, trial 2026-11-16

Prepared 2026-11-16 around 15:15 Europe/Skopje by CLAUDE on the laptop with
alias `slobodan-laptop`. The new code is **IMPLEMENTED_PENDING_REVIEW**. It is
not self-approved, and control stays `MIGRATION_PENDING`. No scheduled
`ready.json` was created.

## Implementation under review

- Tested and installed commit:
  `cfc0b6b01b8aac4f5438ebf282b7adcebe714a71`. The parents are
  `799de0558e77b363e92ae9123dd8e480bdaf2468` and then `d918d2b`.
- SHA-256 of the installed launcher file:
  `18a4625b67983097d0a6ece741d92cb5342dd00b5984a8a39d747af5a6b4a93f`. This value
  is pinned in the local config. A different launcher, installed locally or
  fetched from the branch, stops the turn with `LAUNCHER_CHANGED` until a person
  re-pins it.
- Changed files:
  - `scripts/collaboration_launcher.py` (new)
  - `scripts/tests/test_collaboration_launcher.py` (new)
  - `collaboration/STATUS.md` (SETUP-107 and TRANSFER-003)
  - `collaboration/PREDECESSOR-CHECK-DESIGN.md` (review state)
  - `DEVELOPMENT-STATUS.md`
  - `index.html`
  - this file
- The receipt helper `scripts/collaboration_handoff.py` is unchanged.

## Launcher behaviour (tested)

| Requirement | Implementation | Test |
|---|---|---|
| Actual local time, first 30 minutes | `slot_at()` uses the real UTC clock converted to Europe/Skopje. The cycle is the date of the 22:00 turn. There is no clock flag; tests pass a fixed instant to `run_turn()` | TimeTest, including UTC versus local time and both DST transitions |
| Actor, host, branch, control | The control file is read from the **fetched tip**. The launcher checks the slot actor, `designatedHosts.CLAUDE == slobodan-laptop` and `activeBranch`. Status `ACTIVE`, or trial cycle + `endsAt` + `readiness == READY` | AuthorizeTest |
| Pause, developer active, end | Refuses on `developerActive`, on a local `PAUSE` file in the state folder, on the trial `endsAt`, and on a local `notAfter` of 2026-11-17T08:00+01:00 that applies even if control changes | AuthorizeTest |
| Exact predecessor (SETUP-107) | `incoming()` maps 00←22, 04←02 and 07←06 in the same cycle. The receipt is validated at the pinned tip. The earlier link is validated at its own publication commit. The incoming `baseCommit` must equal the earlier `codeCommit`, so a valid but different ancestor is refused. Exactly one publication is allowed per receipt | ChainTest: valid chain, wrong base, missing input, older cycle as substitute, code changed after seal, incomplete handoff |
| Missing input | Quiet `SKIPPED_NO_INPUT`, with no retry and no fallback | ChainTest, HostStateTest |
| Single 07 check | The attempt record `<cycle>_07.json` is claimed before the check. A second start in the window gets `ALREADY_ATTEMPTED`, even after the 06 handoff appears | `test_07_checks_exactly_once` |
| Checkout | Refuses a dirty tree (untracked files included), the wrong branch, or diverged local commits. Fast-forward only, and the tip is pinned before any file is read | CheckoutTest |
| Locks, duplicates | A non-blocking `flock` host lock is held for the whole turn, plus one attempt record per slot. A refused concurrent start does not use up the slot | HostStateTest |
| Timeouts, children | 90 minutes at 00 and 04, 45 at 07. The agent runs in its own process group. On timeout: SIGTERM, a 30-second wait, then SIGKILL of the whole group (grandchildren included) | ChildTest |
| Publication | After the agent, the launcher fetches and runs `check` on this slot at the remote tip. It requires `baseCommit` to equal the incoming `codeCommit` | PublicationTest: an agent that publishes is `PUBLISHED_VERIFIED` |
| Tool restriction | The agent runs as `claude -p … --permission-mode dontAsk --allowedTools <B02 list> --disallowedTools <list>`. It never uses bypass or skip-permission flags | `test_agent_command_is_restricted` |

The launcher does not start the 22:00 baseline. That turn is Codex's on alex-imac.

## Installed on this laptop

- **Mechanism:** one per-user launchd agent, `com.revelapps.collab-claude-trial`.
  No cron entry existed before, and no matching schedule existed to reuse.
- **Schedule:** 00:02, 04:02 and 07:02 local time. The system timezone is
  Europe/Skopje and the job also sets `TZ=Europe/Skopje`. If the laptop was
  asleep, launchd fires late on wake; the launcher then refuses outside the first
  30 minutes and never replays.
- **Command:** `/opt/homebrew/bin/python3 <trial clone>/scripts/collaboration_launcher.py run --config <state folder>/config.json`.
  - The working directory is a dedicated full clone (not shallow) on
    `feature/B02-github-collaboration`, separate from the developer's own checkout.
  - The config, attempt records, lock, logs and raw agent output live in a
    per-user application-support folder, outside every repository.
- **Keep-awake:** launchd agent `com.revelapps.collab-trial-awake` runs
  `caffeinate -i -s -m` until 08:15.
- **End:** the local `notAfter` and the control `endsAt` are both 08:00 on 17
  November. After that every start is refused.
- **Stop now:**
  `launchctl bootout gui/$(id -u)/com.revelapps.collab-claude-trial; launchctl bootout gui/$(id -u)/com.revelapps.collab-trial-awake`
- **Pause without uninstalling:** create `PAUSE` in the state folder, or set
  `developerActive: true` in control on the branch.

## Authentication and environment smoke checks

These ran through one-shot launchd jobs in the same per-user launchd domain,
PATH, TZ and working directory as the schedule. The one-shot job was removed
afterwards.

| Check | Result |
|---|---|
| Binaries | Claude Code 2.1.325, git and python3 resolved from the job PATH |
| `collaboration_launcher.py run` now (15:07 and 15:09) | exit 0, `OUTSIDE_WINDOW`. No attempt was recorded |
| `git fetch origin feature/B02-github-collaboration` | exit 0. HTTPS credentials come from the macOS keychain helper |
| Claude CLI auth, `-p` with no tools | `SMOKE_OK` |
| Allowlisted command (`git status --short`) in dontAsk mode | permitted, clean tree |
| Write commands outside the allowlist (`touch`, `git tag`) in dontAsk mode | both refused and listed in `permission_denials`. Neither the file nor the tag exists |

A defect was found and fixed during setup. Without an explicit mode the CLI
inherited the developer's interactive default (auto mode), which approved
commands outside the allowlist. Commit `cfc0b6b` makes the launcher always pass
`--permission-mode dontAsk`. Read-only commands such as `whoami` still run
without a rule; that is CLI behaviour for read-only commands.

## Unattended Git publication

The owner authorized scoped, normal pushes to this branch by the scheduled
Claude environment for this trial only (never main, no force push, no merge).

1. A launchd-started `claude -p` session ran the allowlisted
   `git push origin feature/B02-github-collaboration` with nobody at the
   keyboard. The remote moved `d918d2b → 799de05` and was fetched back equal.
   This ran before the dontAsk fix, in the inherited mode.
2. The commit that contains this file, together with `cfc0b6b`, is published
   the same way in dontAsk mode. The fetched-back result is recorded in the
   chat report to the developer. Codex should verify it by this commit's
   presence on the remote.

## Tests

| Command (at `cfc0b6b`, in the trial clone) | Result |
|---|---|
| `python3 -m unittest discover -s scripts/tests -p test_collaboration_launcher.py` | 32 ran, OK |
| `python3 -m unittest discover -s scripts/tests` | 94 ran, OK (62 existing and 32 new), 0 failed, 0 skipped |
| `python3 scripts/build_docs_site.py`, `python3 scripts/validate_docs.py` | 73 PASS, 0 FAIL, 1 SKIP (pyflakes not installed) |

The tests use real temporary Git repositories, a bare remote and fake agent
processes. No real Claude agent has run a full scheduled turn. The first real
evidence will be the 00:00 slot.

## Limitations and blockers

1. **Codex has to open the gate.** Control has
   `trial.readiness: PENDING_LAUNCHER_AND_LAPTOP`, so the launcher refuses with
   `NOT_AUTHORIZED`. Tonight's turns run only if Codex verifies this commit and
   sets `readiness: READY` in a code commit. A record-only edit after a seal is
   rejected by the helper.
2. **Changing the launcher stops the trial.** If the launcher on the branch
   changes, Claude's turns stop with `LAUNCHER_CHANGED` until the developer
   re-pins it. Codex should give its verdict without editing the launcher
   tonight, or tell the developer to re-pin.
3. **Power.** At 15:15 the laptop was on battery (18%). It must be plugged in
   with the lid open and the user logged in. `caffeinate -s` only holds on AC
   power and does not stop sleep when the lid closes.
4. **Edit scope.** The agent may edit any file in the trial clone. B02 scope is
   enforced by the prompt, CLAUDE.md, the receipt patch and peer review, not by
   path permissions. npm, the app and browsers are not on the allowlist, so a
   turn cannot run `npm run verify`; it reports such checks as NOT RUN.
5. **Prompt sources.** The agent prompt is the standing
   `collaboration/CLAUDE_PROMPT.md` at the pinned tip plus the validated context.
   Governed prompt changes after a seal stop the turn.
6. **Host relationship.** This host is slobodan-laptop. Codex's host is recorded
   as alex-imac in control but cannot be verified from here.
7. Out of scope, noted only: GitHub reported one moderate Dependabot alert on
   `main` during the push.
