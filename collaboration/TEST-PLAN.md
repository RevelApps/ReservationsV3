# Manual GitHub exchange test

The first live test is `manual-2026-11-16T122011Z` in
`collaboration/tests/manual-2026-11-16T122011Z/` on the shared setup branch
`feature/B02-github-collaboration`.

## Three stages

1. **Codex → GitHub:** publish REQUEST.json and the timestamped CODEX report.
   The request contains a unique non-secret challenge and expected hashes of
   the standing prompts/protocol. Local helper tests must pass first.
2. **GitHub → Claude → GitHub:** Claude reads those files from its own clean
   checkout, calculates the hashes, runs the handoff tests, and commits and
   publishes CLAUDE_RESPONSE.json and an English report to the same branch.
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

If Claude cannot publish from its environment, report that exact blocker.
Do not copy a locally prepared response into the repository and describe it
as an independently published remote reply.
