# GitHub workflow

GitHub is the system of record: code, specifications, issues, pull requests, CI
results, review outcomes and decisions live there, not in a chat or on a
laptop. The organisation, repository and people are register item DR-22.

**Who does what (register DR-33, 2026-11-12).** Claude Code works locally:
branches, code, tests and local commits. The product owner pushes branches,
opens and merges pull requests and configures GitHub (branch protection,
settings, CODEOWNERS). The rules below describe the repository; the GitHub
steps in them are carried out by the product owner.

**Scoped exception, DR-76 (owner's mutual workflow request, 2026-11-16):**
Codex and Claude may commit and push the designated `feature/BXX-*` working
branch to exchange exact code and sanitized handoffs through GitHub. See
`collaboration/PROTOCOL.md`. This does not authorize direct main pushes,
automatic merges, settings changes, new blocks or bypassing human gates.
Ordinary daytime block publishing remains with the owner. The owner opens
and approves each application-fix PR under its actual block; no new NIGHTLY
category or weekly merge policy is introduced.

## Branches

| Branch | Role |
|---|---|
| `main` | merged, approved work; protected |
| `feature/BXX-<short-name>` | exactly one build block (the parts of block B22 count as blocks of their own: `B22a`, `B22b`, `B22c`; register DR-72) |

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

**Paused since 2026-11-13 (register DR-38).** Every job of every workflow
runs only when the repository variable `CI_ENABLED` is `true`; while it is
unset, all jobs are skipped and use no GitHub Actions minutes (the Actions
billing limit was reached). Meanwhile the merge gate is the local run:

```bash
git fetch origin
PR_TITLE="[BXX] <Block name>" TEST_DATABASE_ADMIN_URL=postgres://… npm run ci:local
```

`scripts/ci-local.mjs` runs the same jobs with the same commands on a clean,
committed tree — docs-validate, pr-hygiene, build-lint-unit, contract-diff,
migrations, security-scan, block tests (`npm run test:all`) and the image
build and smoke test — and prints a summary table for the pull request. A job
that cannot run on the machine (images without Docker, the secret scan
without gitleaks) is reported `NOT RUN`, and the verdict is then
`INCOMPLETE`, never `PASSED`. To switch CI back on, the product owner sets
`CI_ENABLED` to `true` (Settings → Secrets and variables → Actions →
Variables); no code change is needed.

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
