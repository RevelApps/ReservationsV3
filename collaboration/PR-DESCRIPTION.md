# Prepared pull request

Title: **[B02] Share Codex and Claude handoffs through GitHub**

Base: `main`. Head: `feature/B02-github-collaboration`. Open as draft.

Claude on another machine cannot read the former Mac-only collaboration
directory. This adds repository-relative English prompts, the mutual review
protocol, shared status/control, a morning checklist and exact Git handoff
receipts. Agents review and fix confirmed in-scope defects, then submit their
own edits for independent verification.

The portable helper pins code commits, report and binary-patch hashes, cycle,
slot and actor, and rejects partial or altered handoffs. Governance records
the owner's scoped working-branch publishing exception while preserving BXX
naming, single-block scope and human merge/phase/high-risk approval. No
application reservation code or migration is changed.

Validation: 54 Python script tests pass, including 15 handoff tests and a
second-checkout clone. Documentation: 73 PASS, 0 FAIL, 1 SKIP (pyflakes not
installed), generated site rebuilt. PR naming/commit checks: 9 PASS.
Whitespace checks pass. Application, PostgreSQL, browser/E2E and container
suites were not run for this transport change; see VERIFICATION.

Activation remains MIGRATION_PENDING. The branch is published and fetched
successfully, but independent Claude review, an authenticated cross-machine
round trip and the portable scheduled launcher remain outstanding. The old
local runner is guarded against further execution while the existing schedule
stays registered. This does not move computation to GitHub. Older nightly
application fixes remain preserved and unintegrated.

Review collaboration/START-HERE.md and collaboration/CLAUDE_PROMPT.md before
merge. No new NIGHTLY PR category, automatic merge or CI activation is introduced.
