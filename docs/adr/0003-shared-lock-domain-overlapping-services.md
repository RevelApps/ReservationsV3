# 0003 — Shared lock domain for overlapping services

- **Status:** Accepted · **Date:** 2026-09-23 · **Owner:** Architecture
- **Affects:** blocks B12, B13, B15

## Context
A reservation is classified into exactly one operational service. Physical
capacity (zone, tables), however, is shared: two services can overlap in time.
A lock on "its own service" only lets two concurrent bookings in overlapping
services slip past each other, after which the room is jointly overfull. This
was an RC2 finding.

## Decision
A write that touches capacity takes the lock on **every** operational service
whose interval touches the reservation's time range, in a fixed order
(service day, then service id) to avoid deadlocks. The service limit still
counts per assigned service; physical capacity is checked across the shared
domain. On top of that, an exclusion constraint on (table, time range
including turn time) prevents double occupancy.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Lock one service | leaves the original leak in place |
| Lock the whole location per day | serialises every booking of a day; needlessly slow on busy locations |
| Optimistic retry only | high concurrency produces many retries and unpredictable latency |

## Consequences
**Positive:** overbooking through races is impossible, including across
overlap.
**Cost:** slightly more contention around service boundaries.
**Enforces:** fixed lock ordering and real parallel database tests (block B12).
