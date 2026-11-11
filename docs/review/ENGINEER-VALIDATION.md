# Validation by the independent engineer

You step in when a round is **internally finished**: CI green, the automated
Codex loop with no open BLOCKER, CRITICAL or unresolved MAJOR, and all
evidence in the repository. Your job is not to redo the review, but to decide
whether this work belongs in `main`.

Expect twenty to forty minutes per round. Work entirely from GitHub.

## What you check

| # | Question | Where |
|---|---|---|
| 1 | Is this what we wanted? Does the PR cover the block's objective and acceptance criteria? | issue, `docs/implementation/BUILD-PLAN.md` § BXX |
| 2 | Does every acceptance criterion show PASS with **evidence**, not a claim? | PR table, test output in `reviews/artifacts/BXX/` |
| 3 | Does the diff match the scope? Any files changed that have nothing to do with the block? | PR diff |
| 4 | Were review iterations settled on substance, or were findings written away? | `reviews/BXX-REVIEW-RESULT-*.md` and `BXX-RESPONSE-*.md` |
| 5 | Are rejected findings technically justified, and do you agree? | responses |
| 6 | Does this touch security, isolation, capacity or migrations? If so: extra attention, and were CODEOWNERS involved? | diff, CODEOWNERS |
| 7 | Is the migration reversible and the rollback described? | PR migration and rollback sections |
| 8 | Can you understand the code without the AI conversation? No over-engineering or dead code? | sample of the diff |
| 9 | Is documentation updated and is there an ADR where one belongs? | diff in `docs/` |
| 10 | Are open points stated honestly (limitations, technical debt, residual risk)? | PR and review file |

## Sampling rule

Do not read everything. Choose deliberately: the heaviest file in the diff,
one test that should prove an acceptance criterion, and one place where the
round touches capacity, isolation or money. If you find something there, widen
your reading.

## Your verdict

Post exactly one of these lines as a PR comment, plus your reasoning:

```
APPROVED — MERGE AND RELEASE NEXT ROUND
CHANGES REQUESTED — <what must happen>
BLOCKED — <reason, and which decision is needed first>
```

Only after `APPROVED` is the work merged and the next round released. With
`CHANGES REQUESTED` the round goes back into the loop; with `BLOCKED` a
decision is needed from the Product Owner first.

## When you are stricter

At an integration gate (after B07, B13, B17, B22, B26) you look wider than the
last round: cross-block consistency, architecture drift, duplicated logic,
database consistency, security, multistore, concurrency, observability,
performance and the full regression suite
(`../engineering/INTEGRATION-GATES.md`).

## What is not your job

Style, naming and taste: those belong in the automated loop or in a separate
issue. You guard whether the work is correct, safe, and fits the whole.
