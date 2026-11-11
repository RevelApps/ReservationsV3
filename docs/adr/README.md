# Architecture Decision Records

Significant architecture decisions live here, not in a chat or a PR comment.
An ADR records the **reasoning**, so a decision is still traceable a year
later.

## When do you write one?

For decisions about: data ownership · authentication · tenancy · locking and
concurrency · messaging and events · caching · AI boundaries · import
semantics · technology choices · deprecation · shared contracts.

Not for: naming, formatting, or anything that touches one block and has no
consequences for other modules.

## Process

1. Copy `_TEMPLATE.md` to `NNNN-short-title.md` (incrementing number).
2. Status starts as `Proposed`.
3. The ADR travels in the PR of the block where the decision is made.
4. After approval: status `Accepted`, with date and owner.
5. If it supersedes an earlier ADR, set the old one to `Superseded by NNNN` —
   never delete it.

## Index

| ADR | Title | Status |
|---|---|---|
| 0001 | Reservations uses the Guestit Identity layer | Accepted |
| 0002 | Tenant isolation with three locks | Accepted |
| 0003 | Shared lock domain for overlapping services | Accepted |
| 0004 | TableAssignment is the single source for table assignment | Accepted |
| 0005 | AI interprets, deterministic code writes | Accepted |
| 0006 | Version-safe import rollback | Accepted |
| 0007 | Local time plus timezone as storage, businessDate derived | Accepted |
