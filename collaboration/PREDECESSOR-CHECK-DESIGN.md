# Exact predecessor verification — proposal for SETUP-107

Review state: pending CODEX review (SETUP-107). Built by CLAUDE in `scripts/collaboration_launcher.py`
(`incoming()`), tests in `scripts/tests/test_collaboration_launcher.py`. Not
yet independently verified; the first-22 baseline stays CODEX's turn and is
not launched on the laptop.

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
4. Require the local clean checkout to match the selected incoming handoff
   commit before review or implementation. Record that exact predecessor
   receipt path and publication commit in the outgoing run context. The
   outgoing baseCommit must be the incoming codeCommit; the outgoing code
   must descend from the accepted incoming handoff commit.
5. Hold the host process lock, record one attempt per cycle/slot, and check
   control/pause again before launching. Fetch and compare the remote tip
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

This proposal does not authorize a new block, fill control's null host/branch
values or enable ACTIVE. The manual exchange test can run independently and
does not claim to validate these launcher behaviors.
