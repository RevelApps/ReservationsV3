# GitHub workflow

GitHub is the system of record. If information is not in the repository, an
issue, a PR or a CI run, it is not part of the controlled implementation
state.

## Branches

| Branch | Role |
|---|---|
| `main` | approved, integrated code; protected |
| `feature/BXX-<short-name>` | exactly one build block |
| `feature/BXX-<name>--<subtask>` | only when several people work on one block; merges into the block branch, not into `main` |

One block per branch. Never accumulate two blocks in the same branch. Review
always happens against one BXX integration PR, covering backend and frontend
changes of that block together.

## Merge protection on `main`

- no direct push; pull request only;
- required checks must pass: `docs-validate`, `pr-hygiene`,
  `build-lint-unit`, plus the block-specific suites;
- the `codex-review` check must be at `review:pass`;
- unresolved review conversations block the merge;
- at least one approval from an independent engineer (not the author, not the
  automated loop);
- approvals go stale on a new push;
- squash merge as the fixed strategy, with the PR title as commit message;
- force push to `main` disabled; deleting `main` disabled;
- CODEOWNERS review required for the paths in `.github/CODEOWNERS`.

## Issues

Every build block has one issue
(`.github/ISSUE_TEMPLATE/build-block.md`) with objective, feature IDs,
dependencies, acceptance criteria, security relevance, required tests, owner,
status and the linked PR. The issue describes **what**; the PR shows **how**.

Findings outside a block's scope become their own issue (`review-finding`)
with a severity. Contradictory documentation becomes a
`documentation-defect`: implementation on that point stops until it is
resolved.

## Project board

Columns: **BACKLOG → READY → IN DEVELOPMENT → PR OPEN → CI FAILED → CODEX
REVIEW → CHANGES REQUIRED → RE-REVIEW → ESCALATED → ENGINEER VALIDATION →
APPROVED → MERGED → DONE**.

`CODEX REVIEW`, `CHANGES REQUIRED` and `RE-REVIEW` run **automatically**; no
one waits for a human there. `ESCALATED` and `ENGINEER VALIDATION` are the two
columns where a human is up.

Each of B01–B26 sits in exactly one column, so project status is visible
without asking anyone.

## Labels

`build-block`, `block:BXX` (drives CI suite selection), `full-regression`,
`security`, `documentation-defect`, `review-finding`,
`severity:blocker|critical|major|minor|info`, and the loop status
`review:pass`, `review:changes-required`, `review:escalated`.

## Pull Request

Title: `[BXX] <Block name>`. Fill in the template completely, including base
and head SHA. The PR is the central review object for the block and links the
issue, feature IDs, architecture documents, test evidence, migration
information, security impact and the review results.

## Commits

Form: `BXX: <what changes>` — for example
`B12: enforce shared lock domain for overlapping services`. Not: `fix`,
`update`, `changes`. Every change is traceable from requirement → issue →
branch → commits → PR → CI → review → merge.

## CI strategy

| Layer | When | Content |
|---|---|---|
| Fast PR checks | every PR | documentation validation, PR hygiene, build, lint, unit |
| Block-specific | every PR, selected on `block:BXX` | integration, database, contract, concurrency, security, isolation, E2E — depending on the block |
| Integration checks | PRs touching capacity, isolation or import | wider than the block itself |
| Full regression | main, tags, nightly, label `full-regression`, mandatory at B26 | everything, including the prototype suite as reference behaviour |
| Release checks | on a tag | migrations up and down, performance, security |

Smart selection may make CI faster, but never at the cost of correctness:
blocks touching capacity, tenant isolation, auth or import always run the
heavy suites.

## Ownership

| Role | Responsibility |
|---|---|
| Implementation owner | builds the block (backend and frontend), writes tests, opens and maintains the PR |
| Automated review loop | independent findings per iteration (`codex-review.yml`) |
| Independent engineer | validates and approves a finished round |
| Product decision maker | open points and escalations |

Implementation and automated review never run in the same AI context.

## Review evidence in GitHub

The automated loop publishes a PR comment with the status line per iteration
and commits `reviews/BXX-REVIEW-RESULT-<n>.md`; Claude Code adds
`reviews/BXX-RESPONSE-<n>.md` with its judgement per finding. The engineer
closes with the validation line as a PR comment.

## Releases

- Every merged block PR gets a tag `bXX-merged`.
- Functional releases get `vMAJOR.MINOR.PATCH` with release notes: blocks
  included, migration version, rollback instructions and known limitations.
- At major milestones a GitHub Release may carry an exported ZIP as a formal
  archive. The repository remains the source of truth.

## ZIP files

Only for formal handover, release archive, disaster recovery, external audit
or a milestone snapshot. Day-to-day review happens **not** through ZIPs but
through repository, branch, PR, commits, CI and documentation.
