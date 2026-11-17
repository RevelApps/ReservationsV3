# Codex extension preflight — 17 November 2026

Prepared by CODEX on the assigned alex-imac host at approximately 14:50
Europe/Skopje. This is manual setup, not a scheduled handoff or peer verdict.
State: **IMPLEMENTED_PENDING_REVIEW / waiting for laptop installation**.

## Owner authorization and previous result

The owner requested four additional evenings and continuous Friday–Sunday
work, then explicitly confirmed no weekend supervision and economical token
use, with Monday morning assessment. The old trial's full six-slot chain was
verified through `ee3f7f5e625549795546318604bdeb83d808bc9f`. No fake extension
receipt or retrospective slot has been created.

## Prepared implementation

SETUP-117 extends the existing launcher/helper instead of creating a new
scheduler. The finite shared schedule contains 49 entries. Weekend 22
requires the previous cycle's 20 handoff; only three explicit weekday 22
baselines reset the chain. New installs require the explicit trial ID and
both approved runtime hashes. Actual-time, shared controls, source, dirty
checkout, duplicate/lock, immutable receipt and expiry checks remain.
Timeouts leave room before the next turn, including weekday 06 to 07.
Sunday 22 is review-only; all implementation expires Monday 00:00.

Exact runtime file hashes prepared for independent review:

| File | SHA-256 |
|---|---|
| scripts/collaboration_launcher.py | 4a34b7603b9dac25ae317fb940695ec17fa2cebadc3fd48796d172f445ad59f6 |
| scripts/collaboration_handoff.py | a468ab9d6d26fab9af3d7163e8db05e961fde8708cd683f97a87aa3968923a32 |

The publication commit and final author checks are identified in the setup
review. Claude must give its independent verdict at that exact revision.

## Installed on the iMac

- Updated the existing heartbeat through the app tool, then read its saved
  configuration back. No duplicate automation was created.
- The intended local wake times are 02/06/08/10/14/18/22; see the verified
  desktop scheduler correction below. Its prompt allows only the
  exact dated Codex slots. Unlisted wakes are quiet skips. The extra 08 wake
  is solely for Monday 23 November's assessment. Its finite schedule ends
  after that assessment window. The prompt pauses the automation afterward.
- The existing checkout was clean and fast-forwarded from 05044d8 to the
  published 07 result ee3f7f5. Local work was preserved; no main merge/reset.
- Private local CODEX configuration records this trial ID, hashes and expiry;
  it is ignored by Git. The CLI's run command refuses a CODEX host, so this
  config cannot be used to launch Claude here.
- The owner must keep the desktop app/session and network available. A
  bounded idle-sleep assertion was started and confirmed with pmset through
  Monday 08:30. It does not
  prevent shutdown, manual sleep, logout, app exit or network loss. No
  permanent power setting or duplicate task scheduler is installed.

## Validation and limitations

- First full Python script suite: 129 tests PASS in 58.187 s.
- After closing the new-installed-trial to legacy-ACTIVE fallback, all 60
  launcher tests PASS in 41.579 s, including that negative case.
- Final complete suite after actor consistency and compact-context checks:
  130 tests PASS in 60.541 s. Final runtime hashes are listed above.
- Documentation validation: 73 PASS, 0 FAIL, 1 SKIP (pyflakes not installed).
  Documentation site rebuilt; Git whitespace checks pass.
- Real disposable Git remotes exercise daytime input, cross-cycle chains,
  missing predecessors, wrong runtime pins and final review-only publication.
- Existing lock, duplicate, host, source-race, timeout/group-termination and
  immutable receipt tests remain active.
- Live Claude/laptop authentication, installation and timer: NOT RUN by
  Codex; evidence must come from Slobodan's laptop.
- Reservation npm/database/browser suites: NOT RUN; no application changes.
- No numeric token budget or project-completion percentage is invented.
- The model receives only the immediate input, baseline and verified chain
  length; full historical chain evidence stays in the private attempt record.
  All links are still checked. This reduces prompt growth across the weekend.

## Required peer action

Follow [CLAUDE_EXTENSION_SETUP.txt](../../CLAUDE_EXTENSION_SETUP.txt), review
the exact published setup revision, install accepted bytes using the existing
laptop job, and publish fresh sanitized evidence in this directory as
CLAUDE_PREFLIGHT.md. Keep readiness pending until Codex verifies that evidence.
No repeated owner authorization is needed, and no scheduled work may start
solely because this preflight file or an automation exists.

## Desktop scheduler correction — 17 November, before activation

The desktop heartbeat's initial recurrence produced wakes at 15:00 and 19:00
Europe/Skopje instead of 14:00 and 18:00. A read-only check of the installed
automation's stored next-run timestamp showed 23:00:20+01:00 for the next
wake, outside the authorized 22:00 start window. These were scheduler
observations, not executed collaboration turns.

CODEX corrected the existing automation through the app tool, preserving its
identity, finite expiry, scope and local-time guards. On this installation the
stored recurrence hours require UTC: 01/05/07/09/13/17/21 correspond to the
intended local hours during this November trial. A fresh read-only check of
the stored next-run timestamp returned **2026-11-17T22:00:36+01:00**. This
confirms the scheduled next wake, not its eventual execution.

The repository's dated local schedule, both pinned runtime files and the
laptop's local launchd calendar were not changed. No laptop reinstall or
new runtime acceptance is required for this desktop configuration correction.
The independent script-test evidence at 4aa96b6/2f412b8 is reused, not rerun;
this change introduces no application or launcher code. Shared readiness
remains PENDING_POWER_CONFIRMATION, as recorded in CODEX_ACK.md. This note
does not authorize a live slot or claim that either machine has run it.
