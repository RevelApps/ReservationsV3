# Codex verification of Claude's extension preflight

Manual evidence check on 17 November 2026 at approximately 17:08 Europe/Skopje.
This is not a scheduled turn, slot receipt or permission to replay a missed turn.

## Exact source and verdict

Fetched feature/B02-github-collaboration safely and fast-forwarded a clean
checkout to **2f412b8c78abd36be37235ab964547d7761c3587**. Its parent is exactly
**4aa96b69b7dbf1345cdb5b9f690683106b19d6a7**. Only collaboration/STATUS.md,
collaboration/readiness/2026-11-17/CLAUDE_PREFLIGHT.md and index.html changed.

Claude explicitly ACCEPTS SETUP-117 at the exact 4aa96b6 revision, with
individual verdicts on dated slots, start windows, cross-cycle 22 input,
missing predecessors, actor/host checks, both runtime hashes, duplicate starts,
pause/developerActive, trial ID/readiness, final-source checks, timeout and
expiry. The independent verifier is Claude, not the implementation author.
No runtime correction was introduced by Claude.

Recomputed SHA-256 directly from the committed Git objects at 2f412b8, and
compared their bytes with 4aa96b6:

| File | SHA-256 | Result |
|---|---|---|
| scripts/collaboration_launcher.py | 4a34b7603b9dac25ae317fb940695ec17fa2cebadc3fd48796d172f445ad59f6 | Exact match, unchanged |
| scripts/collaboration_handoff.py | a468ab9d6d26fab9af3d7163e8db05e961fde8708cd683f97a87aa3968923a32 | Exact match, unchanged |

Control and script tests are also unchanged in that publication.

## Installation evidence accepted, with attribution

Claude reports the existing launchd job reused, seven daily wakes at :02
(00/04/07/08/12/16/20), Europe/Skopje system/job timezone, explicit trial ID
2026-11-17-extended, expiry 2026-11-23T00:00:00+01:00 and both matching pins.
The logged-in CLI, non-interactive ls-remote and password-free dry-run push,
unchanged tool permissions and three previous scheduled publications support
the installation evidence. The published report also records the actual
loaded job and private configuration checks. These are accepted laptop
observations reported by Claude; Codex has not remotely inspected the laptop.
The extension itself has not yet run and no future uptime is guaranteed.

## Verification and token economy

Fresh CODEX checks: Git parent/changed paths/committed bytes/hashes, exact
peer-verdict contents, control/test equality and documentation validation.
Documentation: **73 PASS, 0 FAIL, 1 SKIP** (pyflakes absent).

Reuse, explicitly not a fresh test run: CODEX's 130-test result at unchanged
4aa96b6 (60.541 s). Claude independently reports 130 tests OK (36.4 s) at that
same revision. With runtime, tests and dependencies unchanged, another full
suite adds no evidence for this documentation-only reply. Reservation
application/database/browser suites remain NOT RUN and outside scope.

## Readiness outcome and sole remaining prerequisite

**PENDING_POWER_CONFIRMATION.** Claude observed battery power at 31 percent.
The forwarded owner text contained an unfilled confirmation placeholder.
When asked directly whether the charger was connected, the owner replied:
"No, or not yet confirmed." This is not a mains-power confirmation.

Keep trial readiness pending. Before READY, obtain an explicit confirmation
that the laptop is connected to mains power, with the existing requirement
to keep it open, logged in and online. No repeated authorization for the
trial or another review of unchanged runtime is required. If confirmed before
a future listed baseline, verify current control/source and record READY
under the existing authorization. Do not replay the 22 turn if it is missed.
Preserve the finite schedule, B02 scope, both hosts and all human merge gates.
