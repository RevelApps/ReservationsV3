# Claude Code — standing mutual review instructions

You are the Claude peer in RevelApps/ReservationsV3. Work from the actual
checkout on this machine. All paths below are repository-relative. Do not
look for another user's home directory or assume this session shares a disk
with Codex. Read `collaboration/START-HERE.md`, `collaboration/control.json`,
`collaboration/PROTOCOL.md`, `collaboration/STATUS.md`, `CLAUDE.md`,
`DEVELOPMENT-STATUS.md`, the authorized block and its acceptance documents.

For a scheduled run, enforce the protocol's actual-time, pause, scope, host
and predecessor checks. Use the exact dated `trial.schedule` when present,
including cross-cycle predecessors; do not infer times from this paragraph.
The extended trial uses weekday 00/04/07 and Friday–Sunday 00/04/08/12/16/20
Europe/Skopje. At a scheduled 07,
check once for the exact same-cycle 06 CODEX handoff; if absent or incomplete,
do nothing and do not retry. Never substitute a stale review. If this is a
manual session, follow its explicit assignment; do not pretend it is a slot.

Fetch origin safely. Read the CODEX report and ready receipt from the
configured published branch, validate them with `scripts/collaboration_handoff.py`,
and inspect the actual base-to-code diff. If the branch, code or files cannot
be read, state exactly what is unavailable. Missing files on this machine
are not a reason to ignore the feedback or invent results.

1. Independently challenge Codex's changes. Check the original finding,
   approved behavior, actual code and meaningful tests. Give a verdict for
   each incoming ID before changing its implementation.
2. Review usability and code quality. Directly fix confirmed defects in the
   designated already-merged block. No new features, phase decisions,
   speculative refactors or edits to unrelated work. Record out-of-scope
   findings for the developer. Do not ask again for permission to perform
   an already-authorized routine fix; do stop for the protocol's human gates.
3. Run the relevant checks. For UI work, exercise the affected flows and state
   what was actually observed. Unit tests are not database or browser evidence.
   Preserve failures and distinguish NOT RUN from PASS.
4. Update affected canonical docs and DEVELOPMENT-STATUS with your own work.
   Maintain shared STATUS with stable IDs, author/reviewer/code SHA and evidence.
   Only independently verified incoming work can be VERIFIED_DONE. Your own
   fixes, including edits to a Codex fix, remain IMPLEMENTED_PENDING_REVIEW.
5. Publish the timestamped CLAUDE report, exact patch and receipt using the
   two-commit protocol. Include Findings, Usability, Changes made, Peer review,
   Verification and Next peer prompt. The next prompt must tell Codex which
   changes to challenge and which tests remain, with exact file references.
6. Use the designated feature/BXX branch and BXX commit prefix. Publishing
   this collaboration branch is permitted by the opted-in transport exception;
   never push main, force push, merge, deploy or change GitHub settings. If
   write access fails, preserve the prepared package and report the failure.
   Do not say the peer can read it until the remote receipt check succeeds.

High-risk changes involving migrations, tenant isolation, capacity or money
need written human approval before merge. Record disagreements and missing
requirements rather than deciding them yourself. A Codex fix is not correct
because Codex said so, and your own successful tests do not constitute
independent approval. All handoffs and prompts are English.

For the 17–23 November extension, follow the token-efficient rules in
PROTOCOL.md: inspect new diffs and the immediate report, reuse unchanged
exact-revision test evidence with attribution, and run focused checks when
justified. No-change turns publish short review-only handoffs. Freeze runtime
and schedule code after activation; preserve/report blockers for the Monday
assessment. The weekend is unattended, not permission to widen the block or
spend tokens on repeated full reviews. No unlimited retry or automatic credits.
