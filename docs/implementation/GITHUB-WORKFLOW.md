# GitHub workflow

GitHub is the system of record: code, specifications, issues, pull requests, CI
results, review outcomes and decisions live there, not in a chat or on a
laptop. The organisation, repository and people are register item DR-22.

**Who does what (register DR-33, 2026-11-12).** Claude Code works locally:
branches, code, tests and local commits. The product owner pushes branches,
opens and merges pull requests and configures GitHub (branch protection,
settings, CODEOWNERS). The rules below describe the repository; the GitHub
steps in them are carried out by the product owner.

## Branches

| Branch | Role |
|---|---|
| `main` | merged, approved work; protected |
| `feature/BXX-<short-name>` | exactly one build block |

One block per branch and per pull request. Several people on one block may use
`feature/BXX-<name>--<task>` branches that merge into the block branch, never
into `main`.

## Protection on `main`

- pull requests only; no direct push, no force push, no deletion;
- required checks: `docs-validate`, `pr-hygiene`, `build-lint-unit`,
  `select-suites`, plus the block's suites from `block-tests.yml`; from block
  B02 also `contract-diff`, `migrations`, `security-scan` and
  `images / build-and-smoke` (the product owner adds them to branch protection
  after the B02 pull request has run them once — decision DR-34);
- unresolved review conversations block the merge;
- approval by the product owner or the merge delegate — never the author;
  high-risk blocks need the explicit approval described in
  `../engineering/REVIEW-LOOP.md`;
- approvals go stale on a new push;
- squash merge, with the pull-request title as the commit message;
- CODEOWNERS review for the paths in `.github/CODEOWNERS`.

The optional automated review (`codex-review.yml`) is a required check only if
the product owner switches it on (DR-16).

## Issues and the board

Every build block has one issue (`.github/ISSUE_TEMPLATE/build-block.md`): the
block's objective, features, prerequisites, acceptance criteria and owner. The
issue says **what**; the pull request shows **how**.

Board columns: **Backlog → Ready → In development → Pull request → Approval
(high-risk) → Merged**, plus **Blocked** and **Review #n** for the phase
reviews. Findings outside a block's scope become a `review-finding` issue;
contradictory documents a `documentation-defect` issue, and work on that point
stops until it is resolved.

## Labels

`build-block`, `block:BXX`, `high-risk`, `full-regression`, `security`,
`documentation-defect`, `review-finding`,
`severity:blocker|critical|major|minor|info`; if the automated review is on:
`review:pass`, `review:changes-required`, `review:escalated`.

## Pull requests and commits

- Title `[BXX] <Block name>`; the template filled in completely, including base
  and head SHA and the evidence per acceptance criterion.
- Commits `BXX: <what changes>` — for example
  `B12: enforce shared lock domain for overlapping services`. Not `fix`,
  `update` or `changes`.

## CI

| Workflow | When | What |
|---|---|---|
| `pr-checks.yml` | every pull request | documentation validation, PR hygiene, `npm run verify` |
| `block-tests.yml` | every pull request | the suites for the block in the title (`scripts/select_suites.py`) |
| `full-regression.yml` | `main`, tags, nightly, label `full-regression` | everything, including the prototype suite as reference behaviour |
| `codex-review.yml` | after green PR checks, only if switched on | the optional automated review |

Blocks touching capacity, isolation, sign-in or import always run the heavy
suites. Before block B01 the toolchain steps skip themselves; after B01 they
are required.

Deployment workflows (images, staging, production promotion) are added in
block B02 (`../operations/DEPLOYMENT-AND-OPERATIONS.md`).

## Releases

- Each merged block is visible in `DEVELOPMENT-STATUS.md` with its pull request.
- A release gets `vMAJOR.MINOR.PATCH` with notes: blocks included, migration
  version, rollback steps and known limitations. `v1.0.0` is tagged in block
  B26.
- ZIP files only for formal handovers, release archives and audits; day-to-day
  work happens in the repository.
