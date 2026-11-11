# How to run a human review

For the reviewer of the five phase reviews and for anyone giving the explicit
approval a high-risk block needs. You do not redo the tests — CI did that — you
decide whether the work is **right** and belongs in `main`. Work from GitHub:
the pull requests, their evidence, `DEVELOPMENT-STATUS.md` and the register.

## For a high-risk block (about 30 minutes)

| # | Question | Where |
|---|---|---|
| 1 | Does the pull request deliver the block's objective and every acceptance criterion? | `../implementation/BUILD-PLAN.md` § BXX, the PR table |
| 2 | Is each criterion backed by **evidence** (a test and its output), not a claim? | PR, CI run |
| 3 | Does the diff stay inside the block? Unrelated files changed? | PR diff |
| 4 | Security, isolation, capacity or money touched — and is each covered by a test that would fail if it broke? | diff, tests |
| 5 | Is every migration reversible or explicitly marked, and is the rollback described? | PR migration section |
| 6 | Could someone understand the code without the AI conversation? | a sample of the diff |
| 7 | Are documents, contracts and ADRs updated in the same PR? | `docs/`, `packages/contracts/` |
| 8 | Are limitations, debt and open questions stated honestly? | PR, `DEVELOPMENT-STATUS.md` |

**Sampling:** read the heaviest file of the diff, one test that should prove an
acceptance criterion, and one place where the block touches isolation,
capacity or money. If you find something there, read wider.

## For a phase review

Everything above for the phase as a whole, plus the checklist in
`../engineering/HUMAN-REVIEWS.md`. Expect a few hours. Write the outcome in
`reviews/REVIEW-<n>.md`: findings with severity, the evidence you looked at,
and your verdict.

## Your verdict

Post one of these lines, with your reasons:

```
APPROVED — <what is approved, e.g. "merge B12" or "review #2 passed">
CHANGES REQUESTED — <what must happen>
BLOCKED — <reason, and which decision is needed first>
```

After `APPROVED` the block is merged, or the next phase may start. After
`CHANGES REQUESTED` the work goes back to Claude Code. After `BLOCKED` the
product owner decides first.

## Not your job

Style, naming and taste belong in the automated review or a separate issue.
You guard whether the work is correct, safe and fits the whole.
