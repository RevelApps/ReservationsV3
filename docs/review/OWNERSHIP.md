# Ownership and escalation

| Role | Who (fill in before B02) | Decides on |
|---|---|---|
| Product Owner | Alex | scope, open decisions (D1–D13), priority |
| Implementation owner | developer using Claude Code | technical execution within a block |
| Automated review loop | Codex in CI (`codex-review.yml`) | findings per iteration; never grants approval to merge |
| Independent engineer | Alex or another engineer | validation and approval of a finished round |
| Second reviewer (optional) | another developer | second opinion on heavy blocks |
| Security owner | `@guestit/security` | auth, isolation, import, CI configuration |
| Database owner | `@guestit/db-owners` | migrations and data model |

## Escalation

A disagreement between builder and reviewer is **not** settled silently when
it touches architecture, security, data integrity, financial integrity,
multistore isolation or reservation capacity. The Product Owner decides, after
hearing both sides, and the decision is recorded in the issue or in
`docs/product/PRODUCT-DECISIONS.md`.

## Authority over MAJOR findings

Only the independent engineer together with the Product Owner may accept a
MAJOR finding without a fix, with a documented reason in the PR. BLOCKER and
CRITICAL are never acceptable without a fix.
