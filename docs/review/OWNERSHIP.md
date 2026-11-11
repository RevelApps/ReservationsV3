# Ownership and escalation

Names marked "to be named" are register item DR-22 and are filled in before
block B01.

| Role | Who | Decides on |
|---|---|---|
| Product owner | Alex | scope, priorities, open register items, approval of high-risk blocks and of the five reviews |
| Merge delegate | to be named | merging normal blocks once CI is green (DR-16) |
| Implementation | Claude Code, with the developer who runs it | technical execution inside a block; never merges its own work |
| Reviewer for the five reviews | to be named | the phase reviews (`../engineering/HUMAN-REVIEWS.md`) |
| Security reviewer | to be named | sign-in, authorization, isolation, file uploads, integrations, CI configuration |
| Database owner | to be named | migrations and the data model |
| Automated review (optional) | Codex or similar, if switched on | findings only; never approval to merge |

## Escalation

A disagreement is **not** settled silently when it touches architecture,
security, data integrity, money, tenant isolation or reservation capacity. The
product owner decides after hearing both sides, and the decision goes into
`../decisions/DECISION-REGISTER.md` (or an ADR when it is architectural).

## Accepting a finding without a fix

Only the product owner, with the reviewer, may accept a MAJOR finding without a
fix, with the reason written in the pull request. BLOCKER and CRITICAL
findings are never accepted without a fix.
