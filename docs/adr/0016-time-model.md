# 0016 — Time model: UTC instants, local business date, IANA zone

- **Status:** Accepted · **Date:** 2026-11-11 · **Owner:** Product Owner + Architecture
- **Affects:** blocks B09, B12, B13, B14, B21, B26
- **Amends:** 0007 (storage and DST handling; the business-date rule stands)

## Context
ADR 0007 stored local date and time with the timezone and resolved an ambiguous
autumn time to its first occurrence. Decision T10 sets a stricter model.

## Decision
- Each location stores its **IANA time zone** (for example `Europe/Amsterdam`).
- A reservation stores an **unambiguous UTC instant** for its start, together with
  the location's **local business date** (the service day, per ADR 0007) and the
  zone it was computed in. The local wall-clock time is derived for display.
- A local time that **does not exist** (spring change) is rejected with a clear
  error.
- A local time that **occurs twice** (autumn change) is only accepted with an
  explicit choice of occurrence or offset; the interface shows both options.
- Server-local time is never used for restaurant logic.
- The model is ready for future overnight scheduling, but the two-day grid is
  not built in V1 (decision B15).

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Local time as the stored truth (ADR 0007) | decision T10 makes the instant unambiguous and the DST choice explicit |
| First occurrence by default | silently picks for the guest; T10 requires an explicit choice |

## Consequences
**Positive:** sorting and reporting on instants; no hidden DST guesses.
**Negative or cost:** the booking flow needs an extra choice on one night a year.
**What this blocks or enforces:** tests for Amsterdam's spring and autumn
changes, non-existent and ambiguous times, and cross-location calendars (T5).
