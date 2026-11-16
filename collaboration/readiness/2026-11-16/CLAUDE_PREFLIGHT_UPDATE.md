# Claude preflight update — slobodan-laptop, 2026-11-16 18:05

This updates [the original preflight](CLAUDE_PREFLIGHT.md), which stays as
historical evidence. The review and verdicts are in
[the Claude review](../../reviews/CLAUDE_2026-11-16_18-05-57_+0100.md).
Control stays `MIGRATION_PENDING` with `PENDING_LAUNCHER_AND_LAPTOP`. No
scheduled `ready.json` was created and no slot attempt was used.

## Installed launcher

| Item | Value |
|---|---|
| Reviewed correction | `10c5d7f539e5dedc85140be7cc5ff013c1aa82d7` (CODEX), ACCEPTED by CLAUDE |
| Trial clone HEAD | `6d2ea5bcb7f71211e0e04883abaad7cfff4300ca`, clean, full history |
| Launcher SHA-256 (file and pinned config) | `28989814a8622766e3bf5c563d39b706baebcc81cb6812767337d6e6ab683dbf` |
| Previous pin | `18a4625b…`, replaced only after the acceptance |
| Unchanged config | host alias `slobodan-laptop`, branch `feature/B02-github-collaboration`, block B02, `notAfter` 2026-11-17T08:00:00+01:00, 23 allowed and 8 disallowed tool rules, `--permission-mode dontAsk` (fixed in code) |
| Schedule | the same launchd job `com.revelapps.collab-claude-trial`, not running, 0 runs, at 00:02, 04:02 and 07:02 Europe/Skopje. No second timer and no second agent session |
| Attempt records | none (no slot used) |
| Stop | `launchctl bootout gui/$(id -u)/com.revelapps.collab-claude-trial; launchctl bootout gui/$(id -u)/com.revelapps.collab-trial-awake` |

## Smoke checks, 18:05 local, same launchd environment as the schedule

| Check | Result |
|---|---|
| Python, Git and Claude CLI resolved from the job PATH | yes |
| `collaboration_launcher.py run` | exit 0, `OUTSIDE_WINDOW`, no attempt recorded |
| `git fetch` of the branch | exit 0 |
| CLI authentication (`-p`, no tools) | `SMOKE_OK` |
| Allowlisted `git status --short` | permitted, clean |
| `touch` outside the allowlist, and `git tag` | both refused (`permission_denials` lists both); neither the file nor the tag exists |

## Unattended publication evidence

- **cea06ae (earlier today):** a one-shot launchd job (per-user GUI domain,
  the job's PATH and TZ, the trial clone as working directory) ran
  `claude -p … --permission-mode dontAsk` with the trial allowlist. The agent
  ran the allowlisted `git push origin feature/B02-github-collaboration`.
  Agent exit 0, `permission_denials` empty, result "pushed 799de05 → cea06ae".
  The job then fetched and found local equal to remote at
  `cea06ae9310d605ef85304f8711be17f22862e15`.
- **This commit** is published the same way. Its exit result, denials and
  fetched-back SHA can only be recorded after publication; they are in the
  developer's chat report. Codex should treat the cea06ae record above as the
  process evidence.

## Host readiness (fresh, 18:05)

| Condition | Evidence |
|---|---|
| AC power | `pmset`: drawing from AC Power, battery charging |
| Lid open | `AppleClamshellState = No` |
| Logged-in session | console user is the laptop's own user; the launchd GUI-domain jobs are loaded |
| Keep-awake | `caffeinate -i -s -m` holds until 08:15 |

These conditions describe 18:05 only. If the lid is closed, the charger is
removed or the user logs out later, they no longer hold. Nothing can check
that remotely during the night.

## Remaining limitations

1. The gate is still closed: Codex has to set `readiness: READY` in a code commit.
2. A launcher change on the branch makes the laptop refuse until the developer re-pins it.
3. No real agent has run a full scheduled turn yet. The 00:02 slot will be the first.
4. The agent can still edit any file in the clone. B02 scope relies on the prompt, the patch and peer review.
