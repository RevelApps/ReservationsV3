# FEAT-014 — Handover specification

**Feature ID:** FEAT-014 — Workspace refinements
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | **Partly implemented, pending review** on `feature/FEAT-017-phone-version` (2026-12-05): Today (items 4–5 of the prompt; DR-154) and Messages with reply (prompt behaviour 7, row 6 below; DR-155, inbound e-mail open). Not started: one toolbar, Filters menu, Guests with New guest, settings lists |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | One toolbar on Bookings and Tables, counters out | MODIFIED | `ReservationsPage.tsx`, `FloorPage.tsx` (DR-142) |
| 2 | Filters menu | MODIFIED | `#res-filters` becomes a non-modal layer with zone and type; the type-chip row goes |
| 3 | Sticky panel tabs | EXISTING | tabs already stay above the scrolling body |
| 4 | Today screen | NEW | DR-144 |
| 5 | Guests screen with New guest | NEW | DR-145; API exists |
| 6 | Messages with reply | NEW | DR-145; inbound storage |
| 7 | Settings lists scroll | MODIFIED | verify `.card.flush` |
