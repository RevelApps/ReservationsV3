# Codex and Claude collaboration

Start with [START-HERE.md](START-HERE.md). This directory is the shared record
for both agents, in the same GitHub repository as the code they inspect.
Paths are relative to the repository; neither agent needs another person's
home directory. GitHub stores the handoffs; an authenticated execution host
still runs each agent and its tests.

**Migration status: published on the setup branch; peer review pending.** This package was prepared on
2026-11-16 from `main` at `23c9d0bbbe6323efcad213a0defe4b7128442fe8`.
The initial write-access failure was resolved during setup: the connector now
reports push=true, a real push succeeded, and a subsequent Git fetch returned
the exact published commit and Claude prompt blob. The connector's PR-create
and branch-file API calls still return 404; no PR was created. Full
cross-machine execution and launcher activation remain pending. See
[MIGRATION.md](MIGRATION.md).

| Document | Purpose |
|---|---|
| [PROTOCOL.md](PROTOCOL.md) | Scope, schedule, Git handoffs, verification and approval |
| [CLAUDE_PROMPT.md](CLAUDE_PROMPT.md) | Standing English instructions for Claude Code |
| [CODEX_PROMPT.md](CODEX_PROMPT.md) | Standing English instructions for Codex |
| [STATUS.md](STATUS.md) | Stable findings, authors and independent verification |
| [MORNING.md](MORNING.md) | Developer checklist and current limitations |
| [VERIFICATION.md](VERIFICATION.md) | Executed setup checks and explicit limitations |
| [TEST-PLAN.md](TEST-PLAN.md) | Manual Codex → GitHub → Claude → GitHub → Codex test |
| [templates/HANDOFF.md](templates/HANDOFF.md) | Required report sections |
| `control.json` | Shared activation, branch, scope and stop state |

Only sanitized reports and evidence belong here. Credentials, raw agent
transcripts, local locks, dependencies and runtime binaries stay outside Git.
Old local files are preserved as an archive, not a second live inbox.
