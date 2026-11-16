# Review and approval

How a block gets from a pull request to `main`. Decision B21 sets the rules;
register DR-16 records how the details are applied until the product owner
confirms them.

## For every block

```mermaid
flowchart LR
  A[Block ready] --> B[Claude Code builds and tests]
  B --> C[Pull request]
  C --> D{CI green?}
  D -- no --> B
  D -- yes --> E{High-risk block?}
  E -- no --> F[Product owner or delegate merges]
  E -- yes --> G[Explicit approval] --> F
  F --> H{Last block of a phase?}
  H -- yes --> I[Human review] --> J[Next phase]
  H -- no --> K[Next block]
```

1. **Tests, lint and types** run locally and in CI for every block (decision
   B21). A red check is fixed, never bypassed.
2. **The pull request** carries the evidence: each acceptance criterion with
   the test that proves it, the commands run, migrations, security impact and
   remaining risks (`.github/PULL_REQUEST_TEMPLATE.md`).
3. **Merge:** for a normal block, the product owner or a named delegate merges
   once CI is green — while GitHub Actions is paused (register DR-38), once
   the `npm run ci:local` summary in the pull request has passed, with any
   `NOT RUN` job named. Claude Code never merges its own pull request.
4. **High-risk blocks** need explicit written approval before merge: blocks B03, B04,
   B05, B06, B12, B13, B25, B26, B28, B30, and any block with a destructive
   migration or a data-deleting job.
5. **Five human reviews** close the phases (`HUMAN-REVIEWS.md`).

## Optional: automated code review

An independent automated review (for example Codex) of each pull request is
**recommended but not required** (DR-16). If the product owner switches it on:

- it reviews the real diff against the block in the build plan, using
  `../../CODEX-REVIEW-GUIDE.md`;
- it runs in a different AI context than the builder, at most three iterations
  per block; after three without `PASS` a person decides;
- Claude Code answers every finding as **ACCEPTED**, **PARTIALLY ACCEPTED** or
  **REJECTED WITH TECHNICAL JUSTIFICATION**, in the pull request;
- BLOCKER and CRITICAL findings are always fixed; a disagreement about
  security, tenant isolation, capacity, data or money goes to the product
  owner instead of being settled by the two tools.

Severities: **BLOCKER** (data leak, data loss, cross-tenant access, AI writing
to the database) · **CRITICAL** (functionally wrong, architecture violated) ·
**MAJOR** (missing test, weak validation) · **MINOR** · **INFORMATIONAL**.

## Owner-enabled Codex/Claude mutual improvement

On 2026-11-16 the owner requested direct corrections by both agents and shared
files through GitHub (DR-76). The scoped protocol is
`collaboration/PROTOCOL.md`, with prompts, exact code SHA/patch receipts and
peer verdicts under `collaboration/`. For this mode, both agents may implement
confirmed defects in the designated already-merged block. Both may commit and
push that designated working branch for the next peer; the developer opens
and approves the eventual ordinary block PR. Main is never pushed or merged
by the loop. `BXX:` commits and `[BXX]` PRs remain unchanged; no `[NIGHTLY]`
validator exception is required. The implementation author updates affected
canonical docs, DEVELOPMENT-STATUS and the site; the peer records independent
verification in the handoff and shared STATUS. Three unsuccessful rounds on
one finding still escalate to a person. All high-risk and phase gates remain.

## When work stops for a person

Immediately, whatever stage the block is in:

1. a missing or unclear requirement, or a contradiction between documents;
2. an open register item the block depends on;
3. a destructive migration or data-deleting job without approval;
4. an acceptance criterion that proves unachievable;
5. a problem outside the block's scope that cannot wait as its own issue;
6. a disagreement about security, isolation, capacity, data or money.

The question goes into `DEVELOPMENT-STATUS.md` and the register; work on that
point waits for the answer.

## What a block may not do

- start before its prerequisites are merged;
- start in a new phase before that phase's review is approved;
- bundle two blocks in one pull request unless the product owner says so —
  never for blocks touching capacity, authorization, isolation, identity,
  import or migrations.
