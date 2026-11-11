# 0006 — Version-safe import rollback

- **Status:** Accepted · **Date:** 2026-09-23 · **Owner:** Architecture
- **Affects:** blocks B24, B25

## Context
An import can create records and update existing ones. If a rollback simply
restores the old values, it overwrites changes a staff member legitimately
made after the import. This was an RC2 finding.

## Decision
For every touched record the import stores: original value, imported value,
record version at write time, job reference and timestamp. Rollback:
- **created** reservations are cancelled, **created** guests archived — never
  hard-deleted;
- **updated** records are reverted only if the record version still matches
  the version the import left behind;
- if the version moved on, the row is **skipped** and listed in the rollback
  report with the reason;
- a partially failed rollback fails visibly and leaves a reconciliation
  report; it never pretends to be complete.

## Alternatives considered
| Alternative | Why not chosen |
|---|---|
| Blind restore | destroys legitimate human work |
| No rollback, manual repair only | unworkable at tens of thousands of rows |
| Snapshot of the whole database | too heavy; also touches data outside the import |

## Consequences
**Positive:** rollback is safe and explainable.
**Cost:** more storage per import row and a mandatory report.
**Enforces:** tests for the "a human changed it afterwards" scenario (B25).
