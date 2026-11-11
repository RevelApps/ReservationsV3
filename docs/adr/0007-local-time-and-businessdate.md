# 0007 — Local time plus timezone as storage, businessDate derived

- **Status:** Accepted, amended by 0016 (2026-11-11) · **Date:** 2026-09-23 · **Owner:** Architecture

> **Amended.** The business-date rule below stands. Storage and DST handling follow ADR 0016 (decision T10): UTC instants plus the local business date and the IANA zone; non-existent local times are rejected; an ambiguous local time needs an explicit choice instead of "first occurrence".
- **Affects:** blocks B09, B12, B13, B21

## Context
Restaurant services run past midnight and opening hours change. Storing only a
UTC timestamp means "Saturday 19:00" shifts as soon as configuration or
daylight saving changes. At the same time reporting must sort and aggregate.

## Decision
A reservation stores the **location's local date and time** together with its
timezone; the UTC value is a derived column for sorting and reporting.
`businessDate` is the **service day** the arrival belongs to, not the calendar
date: Sunday 00:30 inside the Saturday service has businessDate Saturday.
Service boundaries are computed per day in the location timezone; at the
autumn transition a local time occurring twice resolves to the **first**
occurrence, visibly flagged in the UI.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Store UTC only | times shift on DST and on opening-hours changes |
| businessDate = calendar date | guests after midnight fall outside their own service |
| Store businessDate only | changing services freezes the classification and makes it wrong |

## Consequences
**Positive:** operationally correct days and reporting.
**Cost:** maintaining a derived column plus a recompute job on configuration
change.
**Enforces:** tests for midnight and both DST transitions (B09, B26).
