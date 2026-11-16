# Manual GitHub exchange test

The completed manual test is `manual-2026-11-16T122945Z` in
`collaboration/tests/manual-2026-11-16T122945Z/` on the shared setup branch
`feature/B02-github-collaboration`.

Result: **PASS for owner-mediated manual transport**. The developer published
Claude's response as `fec8c5849ee5a9fbfb03b836fc30fc4684ae0aea`; Codex fetched
and independently verified it. See
[CODEX_ACK](tests/manual-2026-11-16T122945Z/CODEX_ACK.md) for checks and limits.
Host relationship remains UNKNOWN. Preserve the request and response unchanged;
do not repeat this completed test or treat it as scheduled-launcher acceptance.

The previous request `manual-2026-11-16T122011Z` was not executed and is
superseded: the protocol changed in Claude's review, invalidating its expected
hash. Preserve it as history. Manual tests live under `collaboration/tests/`,
not the scheduled `collaboration/handoffs/` receipt directories.

## Three stages

1. **Codex → GitHub:** publish REQUEST.json and the timestamped CODEX report.
   The request contains a unique non-secret challenge and expected hashes of
   the standing prompts/protocol. Local helper tests must pass first.
2. **GitHub → Claude → GitHub:** Claude reads those files from its own clean
   checkout, calculates the hashes, runs the handoff tests, and commits
   CLAUDE_RESPONSE.json and an English report. For this test, the developer
   publishes Claude's local commit to the same branch, consistent with the
   standing rule in Claude's session. Record author CLAUDE and publisher
   DEVELOPER; this is an owner-mediated exchange, not autonomous agent pushing.
   The report must distinguish a genuinely different host from another
   checkout on the same host. No application or control changes are allowed.
3. **GitHub → Codex:** Codex fetches Claude's exact response commit and
   independently validates identity, hashes, scope and evidence, then publishes
   CODEX_ACK. Until that acknowledgement, the round trip is not complete.

No need to wait for a night slot. This diagnostic is explicitly manual and
does not fabricate a scheduled handoff or alter MIGRATION_PENDING. It tests
access and feedback transport. The launcher still needs its own tests for
actual time, predecessor selection, locking, duplicate prevention, timeouts
and the single 07:00 readiness check before automatic implementation resumes.

Claude can prepare and commit the reply without push permission. The developer
then pushes that actual commit, preserving authorship; Codex verifies it from
GitHub. If neither can publish it, report the blocker. Do not relabel an
owner-published reply as autonomous Claude publication. SETUP-106 remains an
activation issue for unattended publishing, not a reason to skip this test.
