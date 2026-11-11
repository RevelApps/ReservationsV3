# 0004 — TableAssignment is the single source for table assignment

- **Status:** Accepted · **Date:** 2026-09-23 · **Owner:** Architecture
- **Affects:** blocks B12, B13, B18, B19, B20

## Context
In RC2 assignment information lived both on the reservation (`table_id`) and
in a separate plan. Two sources eventually give two answers, certainly once an
optimizer starts planning along.

## Decision
`TableAssignment` is the **canonical entity**: at most one active assignment
per reservation, with state `provisional` or `final`, a lock flag and its
origin. The reservation keeps no separate table column as a second truth: what
is visible there is derived (generated column or view) from the active
assignment. All writes go through the assignment service, inside the same
transaction as the capacity check. History remains as inactive rows.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Table on the reservation, plan as cache | the cache falls behind and nobody knows which is right |
| Both writable with synchronisation | synchronisation fails exactly when it is busy |

## Consequences
**Positive:** one write path, provable with a test.
**Cost:** none from migration in version 2.0: Guestit Reservations is a new
application (ADR 0013), so there are no existing table columns to migrate.
`table_assignment` and its occupancy constraint are created with the capacity
engine in block B12; block B18 adds the staff assignment workflow. (Version 1.0
planned an expand-migrate-contract step in block B18.)
**Enforces:** a database constraint of one active assignment per reservation.
