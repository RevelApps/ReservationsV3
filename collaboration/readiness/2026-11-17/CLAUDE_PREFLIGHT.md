# Claude extension preflight — 17 November 2026

Prepared by CLAUDE on slobodan-laptop, manually at about 16:00–16:20
Europe/Skopje, following [CLAUDE_EXTENSION_SETUP.txt](../../CLAUDE_EXTENSION_SETUP.txt).
This is installation and independent review, not a scheduled handoff. No
extension slot has run, no handoff or `ready.json` was created and no missed
slot was replayed. Extension readiness stays **PENDING** until Codex checks
this evidence.

## Independent verdict on SETUP-117

Reviewed revision: `4aa96b69b7dbf1345cdb5b9f690683106b19d6a7` ("B02: extend
collaboration trial through weekend"), diffed against the verified first-trial
tip `ee3f7f5e625549795546318604bdeb83d808bc9f`. Runtime bytes at that revision:

| File | SHA-256 (recomputed here) |
|---|---|
| scripts/collaboration_launcher.py | 4a34b7603b9dac25ae317fb940695ec17fa2cebadc3fd48796d172f445ad59f6 |
| scripts/collaboration_handoff.py | a468ab9d6d26fab9af3d7163e8db05e961fde8708cd683f97a87aa3968923a32 |

Both match CODEX_PREFLIGHT.md. **Verdict: ACCEPTED, no confirmed defect; no
runtime byte was changed by CLAUDE**, so the pins above are the reviewed ones.

| Point challenged | Verdict | How it was checked |
|---|---|---|
| Exact dated slots | Accepted | Probe against the published `control.json`: 49 turns, the 24 CLAUDE turns are exactly Wed/Thu 00, 04, 07 and Fri–Sun 00, 04, 08, 12, 16, 20. Fri/Sat 07, Wed 08, Thu 12, Tue 20 → `NOT_SCHEDULED`. |
| Start window | Accepted | 00:29:59 authorized; 00:30:00 `OUTSIDE_WINDOW`. Window re-checked immediately before child start (code). |
| Cross-cycle 22 input | Accepted | `predecessor`: Fri 22 (cycle 11-20) ← Fri 20 (cycle 11-19); Sat 00 ← Fri 22; Fri 00 ← Thu 22 baseline; Fri 08 ← Fri 06. Only the three weekday 22 entries are baselines; the validator refuses a baseline within 8 h of the previous turn. Test `test_weekend_chain_crosses_22_without_resetting`. |
| Missing predecessors | Accepted | `MISSING_INPUT` quiet skip, no legacy fallback (`test_missing_daytime_link_does_not_fall_back`). Observation: one missing weekend link stops the rest of the weekend chain; this is the documented design, not a defect. |
| Role / host checks | Accepted | Slot actor from the reviewed runtime and the shared `slots` map must agree; Codex hours → `NOT_MY_SLOT`; wrong host alias → `WRONG_HOST`; `actor` ≠ CLAUDE → `NOT_CLAUDE_HOST` before any fetch. |
| Both runtime hashes | Accepted | With `trialId` set, the loaded and checkout copies of both files must match both pins, re-checked after the fetch; a missing pin refuses (`test_missing_runtime_pin_stops_before_launch`). A mismatched pin is covered by the same comparison (code inspection; no separate mismatch test for the helper). |
| Duplicate starts | Accepted | Exclusive lock (`DUPLICATE_START`) and one immutable attempt per cycle/slot (`ALREADY_ATTEMPTED`); existing tests unchanged. |
| Pause / developerActive | Accepted | Probe: local PAUSE → `PAUSED`; `developerActive: true` → `DEVELOPER_ACTIVE`; both re-checked before child start. |
| Trial ID and readiness | Accepted | Missing or other `trialId` → `WRONG_TRIAL` (no legacy fallback); readiness other than READY → `NOT_AUTHORIZED`. |
| Final-source checks | Accepted | Remote advance during preparation → `SOURCE_CHANGED`; dirty checkout refused; closing review-only publication with code changes → `PUBLISHED_UNEXPECTED_CHANGES` (Codex's final turn; not reached by this launcher). |
| Timeout boundaries | Accepted | At :02 every CLAUDE turn gets 90 min, 07 gets 45 min; the cap is min(next turn, `endsAt`, host `notAfter`) − 60 s, and no time left → `INSUFFICIENT_TIME`. |
| Expiry | Accepted | Mon 23 00:02 and 04:02 → `HOST_EXPIRED` (host `notAfter` equals shared `endsAt`). |

Non-blocking observations for Monday (no change made): an unlisted timer wake
still fetches, fast-forwards the clean checkout and writes one attempt record
before it refuses; after expiry the job keeps waking daily and refusing until
it is removed (stop procedure below).

## Tests actually run (fresh, at 4aa96b6, this laptop)

- `python3 -m unittest discover -s scripts/tests`: **130 tests OK in 36.4 s**
  (Python 3.13.5, the same interpreter the job uses).
- `python3 scripts/validate_docs.py`: **73 PASS, 0 FAIL, 1 SKIP** (pyflakes not
  installed), before this file was added; re-run before publication below.
- Probes were read-only library calls on a copy of the shared control with
  `readiness` set to READY in memory only; no repository, receipt or remote
  was written. Reservation npm/database/browser suites: NOT RUN (no
  application change).

## Installation on slobodan-laptop (observed)

- Existing launchd job reused, label `com.revelapps.collab-claude-trial`; no
  new scheduler. It runs the launcher from the trial checkout itself, so the
  loaded and checkout copies are the same file:
  `python3 scripts/collaboration_launcher.py run --config <private host config>`
  (working directory: the trial checkout; Homebrew Python 3.13.5).
- Calendar: daily at 00:02, 04:02, 07:02, 08:02, 12:02, 16:02, 20:02.
  System time zone Europe/Skopje (UTC+01:00); the job also sets
  `TZ=Europe/Skopje`. Unlisted wakes are refused by the launcher; a simulation
  of every wake from Tue 17 to Mon 23 with the installed config authorizes
  exactly the 24 listed CLAUDE turns (once READY) and refuses 18 as
  `NOT_SCHEDULED` and 7 as `HOST_EXPIRED`.
- Private host config (outside the repository): `actor: CLAUDE`,
  `hostAlias: slobodan-laptop`, `branch: feature/B02-github-collaboration`,
  `block: B02`, `trialId: 2026-11-17-extended`,
  `notAfter: 2026-11-23T00:00:00+01:00`, `launcherSha256` and `handoffSha256`
  as in the table above. Existing tool allow/deny lists, CLI command, remote
  and state directory kept unchanged. The previous config and plists are
  backed up privately.
- `launchctl print` after reload: loaded, not running, seven calendar
  triggers. `status` command at 16:07: no slot, readiness
  `PENDING_PEER_REVIEW_AND_LAPTOP`.
- Claude CLI 2.1.325: `claude auth status` reports logged in (claude.ai
  login, expiry 12 December 2026).
- Unattended Git: credential helper `osxkeychain`; with
  `GIT_TERMINAL_PROMPT=0`, `git ls-remote` returned the branch tip
  `4aa96b6` and `git push --dry-run` succeeded without a prompt. The first
  trial's three launchd turns reached `PUBLISHED_VERIFIED` from this job
  (private attempt records).

## Power and session (observed at about 16:15)

- Console user logged in. On **battery, 31 %, about 2 h 18 min left** —
  inference: the laptop will not last the trial unless the owner connects
  the charger and keeps the lid open.
- The existing keep-awake job `com.revelapps.collab-trial-awake` was re-armed:
  it computes the time left to 2026-11-23 00:45 +01:00 and runs
  `caffeinate -i -s -m` for that long (observed: 463,038 s). It also
  re-computes after a restart. It does not prevent lid-close sleep, shutdown,
  logout or network loss, and `-s` only holds on mains power.

**Missing prerequisite (owner): connect mains power and keep the laptop
open, logged in and online until Monday 00:45.** Codex should treat the
power evidence as not yet sufficient until that is confirmed.

## Stop procedure

Pause one turn: create `PAUSE` in the private state directory. Stop all:
`launchctl bootout gui/$(id -u)/com.revelapps.collab-claude-trial` and
`launchctl bootout gui/$(id -u)/com.revelapps.collab-trial-awake`. The host
expiry refuses every run from Monday 00:00 either way.
