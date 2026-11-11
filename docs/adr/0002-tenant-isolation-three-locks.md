# 0002 — Tenant isolation with three locks

- **Status:** Accepted · **Date:** 2026-09-23 · **Owner:** Security
- **Affects:** blocks B04, B06, every data block

## Context
Guestit is multi-tenant and multi-store. A user of organisation A must never
reach data of B, not even by guessing an ID or manipulating a request. One
forgotten `WHERE` must not become a data breach.

## Decision
Isolation is enforced at three independent levels:
1. **API scope:** organisation and location come from the request context; an
   object outside scope returns **404**, not 403 (existence must not leak).
2. **Repository layer:** all queries go through repositories that add scope
   automatically; raw SQL without scope is a BLOCKER in review.
3. **Row Level Security** in PostgreSQL, driven by session variables.

Every module ships an isolation test: A sees nothing of B.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Application filters only | one mistake is one leak |
| Database per tenant | too expensive at hundreds of locations; migrations and reporting become heavy |
| RLS only | developers would see mistakes only in production; API scope fails early and clearly |

## Consequences
**Positive:** a leak requires three failures at once.
**Cost:** slightly more ceremony for every new table and query.
**Enforces:** every operational table has `location_id`, every tenant-wide
table `organisation_id`.
