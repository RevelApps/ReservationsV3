# Review loop: automated Codex round, then human validation

This replaces the older model where work halted after every build block for a
manual review. The quality loop is now **automated and iterative inside the
round**; the human steps in once the round has been argued out internally.

## What is a round?

**By default one build block = one round.** Blocks are deliberately small
because that protects the quality of generated code: small diffs, short
sessions, reviewable changes.

The Product Owner may **explicitly** assign two or three adjacent, low-risk
blocks as one round (for example B02 and B03). Rules:

- it is a Product Owner decision, never Claude Code's;
- it is stated in the round's issue, with the reason;
- it is **not** allowed for blocks touching capacity, authorization, tenant
  isolation, identity, import or migrations — there one block stays one round;
- an integration gate (G1–G5) always closes a round; you never bundle across
  one.

## The loop

```mermaid
flowchart TD
  A[Round assigned<br/>issue READY] --> B[Claude Code implements + tests<br/>backend and/or frontend]
  B --> C[Push → PR → CI]
  C --> D{CI green?}
  D -- no --> B
  D -- yes --> E[Automated Codex review<br/>iteration n]
  E --> F{Findings?}
  F -- BLOCKER/CRITICAL/MAJOR --> G[Claude Code judges each finding]
  G --> H[Fixes + new tests + push]
  H --> C
  F -- only MINOR/INFO or none --> I[Round internally complete]
  G -- escalation needed --> J[STOP: human decision]
  I --> K[Engineer validates]
  K -- approved --> L[Merge + tag + release next round]
  K -- rejected --> B
```

## The automated Codex round

- **Trigger:** every push to the PR branch where CI is green.
- **Input:** repository, PR number, block number, base and head SHA, the block
  from `../implementation/BUILD-PLAN.md`, the canonical documents and
  `../../CODEX-REVIEW-GUIDE.md`.
- **Output:** `reviews/BXX-REVIEW-RESULT-<n>.md` in the repository plus a PR
  comment with the status line. Each iteration has its own number so the
  discussion stays traceable.
- **Three iterations maximum.** If there is still no `PASS` after the third,
  the loop stops with status `ESCALATED` and human judgement is required.
  Endless ping-pong between two models does not produce quality.

## What Claude Code handles on its own

| Severity | Behaviour inside the loop |
|---|---|
| **BLOCKER** | always fix; never reject without a human decision |
| **CRITICAL** | always fix; rejection only via escalation |
| **MAJOR** | fix, or reject with technical justification in `BXX-RESPONSE-<n>.md` |
| **MINOR** | fix if it fits the scope, otherwise record as an issue |
| **INFORMATIONAL** | note it, do not fix inside the round |

Per finding Claude Code classifies: **ACCEPTED**, **PARTIALLY ACCEPTED** or
**REJECTED WITH TECHNICAL JUSTIFICATION** — recorded in GitHub, not in a
conversation.

## When the loop stops and a human steps in

Immediately, even mid-loop:

1. a disagreement about architecture, security, tenant isolation, data
   integrity, financial integrity or reservation capacity;
2. a missing product decision (`DECISION REQUIRED`);
3. contradictory canonical documentation;
4. three iterations without `PASS`;
5. an acceptance criterion that proves unachievable;
6. a finding outside the round's scope that cannot wait as a separate issue.

## The human validation gate

Only once the round is internally finished does the independent engineer step
in. They do not check whether it compiles — CI and Codex did that — but
whether it is **right**: `../review/ENGINEER-VALIDATION.md`.

The engineer returns one of three outcomes:

```
APPROVED — MERGE AND RELEASE NEXT ROUND
CHANGES REQUESTED — <what must happen>
BLOCKED — <reason, and the decision needed first>
```

**Merging happens only after `APPROVED`.** Claude Code never merges its own PR
and never starts the next round itself.

## What this does not change

- Blocks stay small and their acceptance criteria stay binary.
- Integration gates G1–G5 remain and are always judged by a human.
- All evidence stays in GitHub: CI output, review iterations, responses and
  the approval.
- AI boundaries, the constitution and the Engineering Standard remain in full
  force.
