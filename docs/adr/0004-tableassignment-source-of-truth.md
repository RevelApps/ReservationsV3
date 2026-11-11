# 0004 — TableAssignment is the single source for table assignment

- **Status:** Accepted · **Date:** 2026-09-23 · **Owner:** Architecture
- **Affects:** B18, B19, B20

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
**Cost:** migration of existing table columns (B01 determines the size).
**Enforces:** a database constraint of one active assignment per reservation.
