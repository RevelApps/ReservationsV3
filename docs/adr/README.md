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
| 0001 | Reservations uses the Guestit Identity layer | Superseded by 0013 |
| 0002 | Tenant isolation with three locks | Accepted |
| 0003 | Shared lock domain for overlapping services | Accepted |
| 0004 | TableAssignment is the single source for table assignment | Accepted |
| 0005 | AI interprets, deterministic code writes | Accepted |
| 0006 | Version-safe import rollback | Accepted |
| 0007 | Local time plus timezone as storage, businessDate derived | Accepted, amended by 0016 |
| 0008 | Booking Experience caps under the experience row lock (block B32; FEAT-007) | Proposed |
| 0009, 0010 | POS event feed and module clients (FEAT-008) | deferred with the POS-facing API (post-launch) |
| 0011 | Google adapter as an integration module (block B33; FEAT-009) | Proposed |
| 0012 | Public booking domain and slug (FEAT-009) | Accepted |
| 0013 | Standalone application with its own identity | Accepted |
| 0014 | Technology stack | Accepted, amended by 0019 |
| 0015 | Inbound-only integration adapters | Accepted |
| 0016 | Time model: UTC instants, local business date, IANA zone | Accepted |
| 0017 | Public tenant provisioning (self-registration) | Accepted |
| 0018 | File storage and malware scanning (block B30) | Accepted |
| 0019 | Jobs processed by the api process (block B25; review #4) | Accepted |
| 0020 | Payments adapter for gift card sales (FEAT-025 P2; lifts B19 for gift card sales only) | Accepted (in principle, DR-174; the shop stays off in production until DR-174 g is settled) |
| 0021 | Anthropic Claude as the import AI provider (FEAT-027) | Accepted |
