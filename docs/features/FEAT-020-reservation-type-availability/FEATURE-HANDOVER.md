# FEAT-020 — Handover specification

**Feature ID:** FEAT-020 — Reservation type availability: zones, weekdays and arrival times
**Version:** 1.0 (2026-12-03)
**Implementation prompt:** `FEATURE-PROMPT.md` (same directory)

| | |
|---|---|
| Specification status | **Approved** by the product owner, 2026-12-03 (handover-003) |
| Handover status | **Handed over** in handover-003 |
| Implementation status | not started |
| Previous handover | handover-002 |
| Gap analysis | `../../handover/handover-003/PLAN.md` |

## 1. Items

| # | Item | Kind | Detail |
|---|---|---|---|
| 1 | Zones, weekdays, arrival window per weekday on a type | NEW | `reservation_type_zone`, `reservation_type_day` (weekday 1–7, Monday = 1) |
| 2 | One engine for every channel | MODIFIED | constraint engine `Candidate` and availability queries gain the reservation type |
| 3 | Blocking message and override | MODIFIED | new codes; overridable with `reservation.overbook` (DR-139), audit `capacity.override` |
| 4 | Existing reservations untouched | UNCHANGED | PRODUCT-DECISIONS § 6 |
| 5 | Editor conveniences | NEW | `ReservationTypesPanel.tsx` |
