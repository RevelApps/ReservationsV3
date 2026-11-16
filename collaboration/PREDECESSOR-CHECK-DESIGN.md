# Exact predecessor verification — proposal for SETUP-107

Review state: CODEX found CHANGES_REQUIRED at cea06ae (SETUP-107 / SETUP-110).
The original CLAUDE implementation checked only the immediate link. CODEX
has corrected full-chain validation in `scripts/collaboration_launcher.py`,
with regressions in `scripts/tests/test_collaboration_launcher.py`. Those
corrections are IMPLEMENTED_PENDING_REVIEW by CLAUDE. The first-22 baseline
stays CODEX's turn and is not launched on the laptop.

Keep `check` as a validator for one sealed receipt. Add a separate incoming
context validation, called by the launcher before it acquires work or invokes
either agent. Its trusted inputs come from the actual clock, configured host,
shared control and fetched Git branch, not from the incoming report's prose.

1. Calculate the actual Europe/Skopje cycle, slot and actor. Enforce the first
   30 minutes and the configured host. Map 00→22 CODEX, 02→00 CLAUDE,
   04→02 CODEX, 06→04 CLAUDE, 07→06 CODEX, within the same evening cycle.
   At 22 use a separately recorded initial baseline in the designated block;
   previous-night reports are context, never a replacement scheduled input.
2. Pin the fetched branch tip before reading any files. Resolve the exact
   expected receipt from it and call the sealed-receipt validator. Missing,
   incomplete, wrong-role, wrong-cycle or source-changed input stops the run.
3. Validate each prior receipt at its original publication commit, not at a
   later tip with new code. Check branch ancestry and the same repository,
   cycle and designated block. The incoming handoff's baseCommit must equal
   its predecessor's codeCommit. Reject a different-but-valid ancestor.
   Walk every link back to the same cycle's 22 baseline, and check each older
   slot's immutable history through the current tip as well as its receipt at
   publication. Require each next code commit to descend from the preceding
   publication, not merely to name the same base code SHA.
4. Require the local clean checkout to match the selected incoming handoff
   commit before review or implementation. Record that exact predecessor
   receipt path and publication commit in the outgoing run context. The
   outgoing baseCommit must be the incoming codeCommit; the outgoing code
   must descend from the accepted incoming handoff commit.
5. Hold the host process lock, record one attempt per cycle/slot, and check
   control/pause, actual time and clean checkout again before launching.
   Refetch and compare the remote tip before starting the agent as well.
   Fetch and compare the remote tip
   before publication; a changed tip stops publication without force-pushing.
   The Git receipt does not replace a cross-host single-writer designation.
6. At 07 perform one check only. No completed 06 input means a quiet skip,
   not a retry or a fallback. An authenticated launch has a 90-minute limit
   at 00/04 and 45 minutes at 07; record partial/failure outcomes honestly.

Acceptance cases must cover: a valid consecutive chain; a valid but wrong
slot/actor/cycle; a receipt with the wrong base; an unrelated branch; a valid
old report used as fallback; changed remote code; a dirty checkout; duplicate
attempts and competing hosts; DST/local-time boundaries; pause; timeout; and
one missing-input check at 07. First-22 baseline creation needs its own tests.

This design does not authorize a new block or enable ACTIVE. The owner has
designated the B02 branch and trial hosts; readiness remains separate.
The manual exchange test can run independently and
does not claim to validate these launcher behaviors.
